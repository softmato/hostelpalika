package financeadmin

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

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
	return ordered.Map{{Key: "signerName", Value: s.Name}, {Key: "signerTitle", Value: s.Title}}
}

func (h *Handler) readReceiptSettings(c *gin.Context, hostel bson.ObjectID) (ordered.Map, error) {
	v, err := finance.ReceiptSignerFor(c, h.DB, hostel)
	if err != nil {
		return nil, err
	}
	return ordered.Map{{Key: "branch", Value: v.Branch}, {Key: "inherited", Value: v.Inherited}, {Key: "settings", Value: signerMap(v.Effective)}}, nil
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
	var name, title string
	if !inherit {
		name, _ = f.Str("signerName", valid.S{Trim: true, Max: 60})
		title, _ = f.Str("signerTitle", valid.S{Trim: true, Max: 40})
	}
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	hostel, actor, ok := h.receiptScope(c, "manageFeeSchedule", requested)
	if !ok {
		return
	}
	if inherit {
		err = h.upsertSettings(c, hostel, actor, bson.D{}, bson.D{{Key: "receipt", Value: ""}})
	} else {
		err = h.upsertSettings(c, hostel, actor, bson.D{{Key: "receipt", Value: bson.D{{Key: "signerName", Value: name}, {Key: "signerTitle", Value: title}}}}, nil)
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
		signer = finance.Signer{Name: trimTo(c.Query("signerName"), 60), Title: trimTo(c.Query("signerTitle"), 40)}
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
