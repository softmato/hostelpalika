package financeadmin

import (
	"errors"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/opsscope"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// Bills & receipts settings: receipt-settings.service. What the receipt prints
// under its signature line; empty falls back to the staff member who took the
// money and "Received by".

func (h *Handler) registerReceiptSettings(v1 *gin.RouterGroup) {
	v1.GET("/hostel-admin/finance/receipt-settings", h.getReceiptSettings)
	v1.PUT("/hostel-admin/finance/receipt-settings", h.putReceiptSettings)
}

func (h *Handler) readReceiptSettings(c *gin.Context, hostel bson.ObjectID) (ordered.Map, error) {
	var s struct {
		Receipt struct {
			SignerName  string `bson:"signerName"`
			SignerTitle string `bson:"signerTitle"`
		} `bson:"receipt"`
	}
	err := h.DB.Collection("hostelsettings").FindOne(c, bson.D{{Key: "hostelId", Value: hostel}},
		options.FindOne().SetProjection(bson.D{{Key: "receipt", Value: 1}})).Decode(&s)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return nil, err
	}
	return ordered.Map{{Key: "settings", Value: ordered.Map{{Key: "signerName", Value: s.Receipt.SignerName}, {Key: "signerTitle", Value: s.Receipt.SignerTitle}}}}, nil
}

func (h *Handler) getReceiptSettings(c *gin.Context) {
	p, err := h.Guards.RequireHostelCapability(c, "viewPayments")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	hostel, err := opsscope.HostelID(p, c.Query("hostelId"))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := h.readReceiptSettings(c, hostel)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, out, "Receipt settings")
}

func (h *Handler) putReceiptSettings(c *gin.Context) {
	p, err := h.Guards.RequireHostelCapability(c, "manageFeeSchedule")
	if err != nil {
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
	name, _ := f.Str("signerName", valid.S{Trim: true, Max: 60})
	title, _ := f.Str("signerTitle", valid.S{Trim: true, Max: 40})
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	hostel, err := opsscope.HostelID(p, requested)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	actor, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	set := bson.D{{Key: "receipt", Value: bson.D{{Key: "signerName", Value: name}, {Key: "signerTitle", Value: title}}}}
	if err := h.upsertSettings(c, hostel, actor, set, nil); err != nil {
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
