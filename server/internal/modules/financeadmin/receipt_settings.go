package financeadmin

import (
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/modules/opsscope"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/pdf"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// Bills & receipts settings: receipt-settings.service. What the receipt prints
// under its signature line. A branch that sets none uses its main hostel's, so
// the main hostel's style is every branch's default.

func (h *Handler) registerReceiptSettings(v1 *gin.RouterGroup) {
	v1.GET("/hostel-admin/finance/receipt-settings", h.getReceiptSettings)
	v1.PUT("/hostel-admin/finance/receipt-settings", h.putReceiptSettings)
	v1.GET("/hostel-admin/finance/receipt-settings/preview", h.previewReceipt)
}

func signerMap(s finance.Signer) ordered.Map {
	return ordered.Map{{Key: "signerName", Value: s.Name}, {Key: "signerTitle", Value: s.Title}, {Key: "panNumber", Value: s.PAN}}
}

func (h *Handler) readReceiptSettings(c *gin.Context, hostel bson.ObjectID) (ordered.Map, error) {
	v, err := finance.ReceiptSignerFor(c, h.DB, hostel)
	if err != nil {
		return nil, err
	}
	branches := 0
	if !v.Branch {
		ids, err := h.branchIDs(c, hostel)
		if err != nil {
			return nil, err
		}
		branches = len(ids)
	}
	return ordered.Map{{Key: "branch", Value: v.Branch}, {Key: "branches", Value: branches}, {Key: "default", Value: v.Default}, {Key: "inherited", Value: v.Inherited},
		{Key: "settings", Value: signerMap(v.Effective)}}, nil
}

// branchIDs are the main hostel's live branches.
func (h *Handler) branchIDs(c *gin.Context, main bson.ObjectID) ([]bson.ObjectID, error) {
	cur, err := h.DB.Collection("hostels").Find(c, bson.D{{Key: "parentHostelId", Value: main}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}},
		options.Find().SetProjection(bson.D{{Key: "_id", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID bson.ObjectID `bson:"_id"`
	}
	if err := cur.All(c, &rows); err != nil {
		return nil, err
	}
	ids := make([]bson.ObjectID, len(rows))
	for i, r := range rows {
		ids[i] = r.ID
	}
	return ids, nil
}

func (h *Handler) receiptScope(c *gin.Context, capability authz.Capability, requested string) (bson.ObjectID, bson.ObjectID, bool) {
	p, err := h.Guards.RequireHostelCapability(c, capability)
	if err != nil {
		httpx.Fail(c, err)
		return bson.ObjectID{}, bson.ObjectID{}, false
	}
	hostel, err := opsscope.HostelID(p, requested)
	if err != nil {
		httpx.Fail(c, err)
		return bson.ObjectID{}, bson.ObjectID{}, false
	}
	actor, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		httpx.Fail(c, err)
		return bson.ObjectID{}, bson.ObjectID{}, false
	}
	return hostel, actor, true
}

func (h *Handler) getReceiptSettings(c *gin.Context) {
	hostel, _, ok := h.receiptScope(c, "viewPayments", c.Query("hostelId"))
	if !ok {
		return
	}
	out, err := h.readReceiptSettings(c, hostel)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, out, "Receipt settings")
}

// putReceiptSettings saves this hostel's signer; `inherit: true` drops a
// branch's own so it follows its main hostel again.
func (h *Handler) putReceiptSettings(c *gin.Context) {
	// Who first: an anonymous write is a 401, never a 422 about its body.
	if _, err := h.Guards.RequireHostelCapability(c, "manageFeeSchedule"); err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	requested, _ := f.Str("hostelId", valid.S{Opt: true})
	inherit, _ := f.Bool("inherit", true, nil)
	// On the main hostel: ALL puts it on every branch (they drop their own),
	// THIS keeps every branch's receipt as it prints today.
	scope, _ := f.Enum("scope", true, nil, "ALL", "THIS")
	var name, title, pan string
	if !inherit {
		name, _ = f.Str("signerName", valid.S{Trim: true, Max: 60})
		title, _ = f.Str("signerTitle", valid.S{Trim: true, Max: 40})
		pan, _ = f.Str("panNumber", valid.S{Opt: true, Trim: true, Re: regexp.MustCompile(`^(\d{9})?$`), ReMsg: "A PAN/VAT number is 9 digits."})
	}
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	hostel, actor, ok := h.receiptScope(c, "manageFeeSchedule", requested)
	if !ok {
		return
	}
	signerDoc := func(sg finance.Signer) bson.D {
		return bson.D{{Key: "receipt", Value: bson.D{{Key: "signerName", Value: sg.Name}, {Key: "signerTitle", Value: sg.Title}, {Key: "panNumber", Value: sg.PAN}}}}
	}
	if inherit {
		err = h.upsertSettings(c, hostel, actor, bson.D{}, bson.D{{Key: "receipt", Value: ""}})
	} else {
		var branches []bson.ObjectID
		if v, verr := finance.ReceiptSignerFor(c, h.DB, hostel); verr != nil {
			err = verr
		} else if !v.Branch {
			branches, err = h.branchIDs(c, hostel)
		}
		if err == nil && scope != "ALL" {
			// THIS: a branch following the main hostel keeps what it prints now, as its own.
			for _, b := range branches {
				bv, berr := finance.ReceiptSignerFor(c, h.DB, b)
				if berr != nil {
					err = berr
					break
				}
				if bv.Own == (finance.Signer{}) {
					if err = h.upsertSettings(c, b, actor, signerDoc(bv.Effective), nil); err != nil {
						break
					}
				}
			}
		}
		if err == nil && scope == "ALL" && len(branches) > 0 {
			_, err = h.DB.Collection("hostelsettings").UpdateMany(c, bson.D{{Key: "hostelId", Value: bson.D{{Key: "$in", Value: branches}}}},
				bson.D{{Key: "$unset", Value: bson.D{{Key: "receipt", Value: ""}}}})
		}
		if err == nil {
			err = h.upsertSettings(c, hostel, actor, signerDoc(finance.Signer{Name: name, Title: title, PAN: pan}), nil)
		}
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := h.readReceiptSettings(c, hostel)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, out, "Saved")
}

// previewReceipt is a sample receipt on the hostel's letterhead, signed with
// ?signerName=&signerTitle= (unsaved edits) or, without them, what is saved.
func (h *Handler) previewReceipt(c *gin.Context) {
	hostel, _, ok := h.receiptScope(c, "viewPayments", c.Query("hostelId"))
	if !ok {
		return
	}
	v, err := finance.ReceiptSignerFor(c, h.DB, hostel)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	signer := v.Effective
	if _, edited := c.GetQuery("signerName"); edited {
		signer = finance.Signer{Name: trimTo(c.Query("signerName"), 60), Title: trimTo(c.Query("signerTitle"), 40), PAN: trimTo(c.Query("panNumber"), 9)}
	}
	var hn struct {
		Name string `bson:"name"`
	}
	_ = h.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: hostel}}).Decode(&hn)
	head := pdf.HeadFor(c, hostel)
	if head == nil {
		head = pdf.NewLetterhead(hn.Name, "", nil, nil, false)
	}
	in := finance.ReceiptInput{Amount: 15000, ReceiptNumber: "RCP-SMP-0000-00-00001", IssuedAt: time.Now(), HostelName: hn.Name, ResidentName: "Sample Resident",
		Room: "Room 101, Double Sharing", Purpose: "Monthly rent", HasBill: true, BillTotal: 15000, StillDue: 0, Way: "CASH", ReceivedBy: "Staff member"}
	in.ApplySigner(signer)
	b, err := finance.RenderReceiptDoc(in, head)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Header("Content-Disposition", `inline; filename="sample-receipt.pdf"`)
	c.Header("Cache-Control", "private, no-store")
	c.Data(http.StatusOK, "application/pdf", b)
}

func trimTo(s string, n int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) > n {
		r = r[:n]
	}
	return string(r)
}
