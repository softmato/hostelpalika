package financeadmin

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/modules/opsscope"
	platauth "github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/money"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/realtime"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// The undo list: bills voided and fines waived, and the two owner-only undos, each
// behind the owner's password. TS: corrections.service.ts and the two routes.
func (h *Handler) registerCorrections(v1 *gin.RouterGroup) {
	v1.GET("/hostel-admin/finance/corrections", h.corrections)
	v1.POST("/hostel-admin/finance/invoices/:id/restore", h.restoreInvoice)
	v1.POST("/hostel-admin/finance/invoices/:id/restore-fine", h.restoreFine)
}

const correctionsLimit = 200

type correctionLine struct {
	Amount      float64 `bson:"amount" json:"amount"`
	Basis       string  `bson:"basis" json:"basis"`
	Description string  `bson:"description" json:"description"`
}

type correctionDoc struct {
	ID         bson.ObjectID `bson:"_id"`
	FineWaiver *struct {
		Amount *float64       `bson:"amount"`
		At     *time.Time     `bson:"at"`
		By     *bson.ObjectID `bson:"by"`
	} `bson:"fineWaiver"`
	Lines      []correctionLine `bson:"lines"`
	Period     *string          `bson:"period"`
	ResidentID bson.ObjectID    `bson:"residentId"`
	Status     string           `bson:"status"`
	Total      float64          `bson:"totalAmount"`
	UpdatedAt  *time.Time       `bson:"updatedAt"`
	VoidReason *string          `bson:"voidReason"`
	VoidedAt   *time.Time       `bson:"voidedAt"`
	VoidedBy   *bson.ObjectID   `bson:"voidedBy"`
}

func (h *Handler) corrections(c *gin.Context) {
	p, err := h.Guards.RequireHostelCapability(c, "viewPayments")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	hostel, err := opsscope.HostelID(p, requestedHostel(valid.Query(c)))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := h.listCorrections(c, hostel)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, out, "Corrections")
}

func (h *Handler) findCorrections(ctx context.Context, filter bson.D, sort bson.D) ([]correctionDoc, error) {
	cur, err := h.DB.Collection("invoices").Find(ctx, filter, options.Find().SetSort(sort).SetLimit(correctionsLimit).SetProjection(bson.D{
		{Key: "fineWaiver", Value: 1}, {Key: "lines", Value: 1}, {Key: "period", Value: 1}, {Key: "residentId", Value: 1}, {Key: "status", Value: 1}, {Key: "totalAmount", Value: 1},
		{Key: "updatedAt", Value: 1}, {Key: "voidReason", Value: 1}, {Key: "voidedAt", Value: 1}, {Key: "voidedBy", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var rows []correctionDoc
	return rows, cur.All(ctx, &rows)
}

func (h *Handler) listCorrections(ctx context.Context, hostel bson.ObjectID) (ordered.Map, error) {
	voided, err := h.findCorrections(ctx, bson.D{{Key: "hostelId", Value: hostel}, {Key: "status", Value: "VOID"}}, bson.D{{Key: "voidedAt", Value: -1}, {Key: "_id", Value: -1}})
	if err != nil {
		return nil, err
	}
	waived, err := h.findCorrections(ctx, bson.D{{Key: "fineWaived", Value: true}, {Key: "hostelId", Value: hostel}, {Key: "status", Value: bson.D{{Key: "$ne", Value: "VOID"}}}},
		bson.D{{Key: "fineWaiver.at", Value: -1}, {Key: "_id", Value: -1}})
	if err != nil {
		return nil, err
	}
	residentIDs, userIDs := bson.A{}, bson.A{}
	for _, r := range append(append([]correctionDoc{}, voided...), waived...) {
		residentIDs = append(residentIDs, r.ResidentID)
		if r.VoidedBy != nil {
			userIDs = append(userIDs, *r.VoidedBy)
		}
		if r.FineWaiver != nil && r.FineWaiver.By != nil {
			userIDs = append(userIDs, *r.FineWaiver.By)
		}
	}
	type person struct {
		ID         bson.ObjectID `bson:"_id"`
		FirstName  string        `bson:"firstName"`
		LastName   string        `bson:"lastName"`
		Name       string        `bson:"name"`
		RoomNumber *string       `bson:"roomNumber"`
	}
	load := func(coll string, ids bson.A, fields bson.D) (map[bson.ObjectID]person, error) {
		out := map[bson.ObjectID]person{}
		if len(ids) == 0 {
			return out, nil
		}
		cur, err := h.DB.Collection(coll).Find(ctx, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}}, options.Find().SetProjection(fields))
		if err != nil {
			return nil, err
		}
		var rows []person
		if err := cur.All(ctx, &rows); err != nil {
			return nil, err
		}
		for _, r := range rows {
			out[r.ID] = r
		}
		return out, nil
	}
	residents, err := load("residents", residentIDs, bson.D{{Key: "firstName", Value: 1}, {Key: "lastName", Value: 1}, {Key: "roomNumber", Value: 1}})
	if err != nil {
		return nil, err
	}
	users, err := load("users", userIDs, bson.D{{Key: "name", Value: 1}})
	if err != nil {
		return nil, err
	}
	shape := func(r correctionDoc, void bool) ordered.Map {
		var amount, at, by, reason, period, room any
		var when *time.Time
		var who *bson.ObjectID
		if void {
			amount, when, who = r.Total, r.VoidedAt, r.VoidedBy
			if r.VoidReason != nil {
				reason = *r.VoidReason
			}
		} else {
			when = r.UpdatedAt
			if w := r.FineWaiver; w != nil {
				if w.Amount != nil {
					amount = *w.Amount
				}
				if w.At != nil {
					when = w.At
				}
				who = w.By
			}
		}
		if when != nil {
			at = httpx.ISO(*when)
		}
		if who != nil {
			if u, ok := users[*who]; ok && u.Name != "" {
				by = u.Name
			}
		}
		if r.Period != nil {
			period = *r.Period
		}
		res := residents[r.ResidentID]
		name := strings.TrimSpace(res.FirstName + " " + res.LastName)
		if name == "" {
			name = "Resident"
		}
		if res.RoomNumber != nil {
			room = *res.RoomNumber
		}
		lines := r.Lines
		if lines == nil {
			lines = []correctionLine{}
		}
		return ordered.Map{{Key: "amount", Value: amount}, {Key: "at", Value: at}, {Key: "by", Value: by}, {Key: "id", Value: r.ID.Hex()}, {Key: "lines", Value: lines},
			{Key: "period", Value: period}, {Key: "reason", Value: reason},
			{Key: "resident", Value: ordered.Map{{Key: "id", Value: r.ResidentID.Hex()}, {Key: "name", Value: name}, {Key: "roomNumber", Value: room}}},
			{Key: "status", Value: r.Status}, {Key: "totalAmount", Value: r.Total}}
	}
	outVoided := make([]ordered.Map, len(voided))
	for i, r := range voided {
		outVoided[i] = shape(r, true)
	}
	outWaived := make([]ordered.Map, len(waived))
	for i, r := range waived {
		outWaived[i] = shape(r, false)
	}
	return ordered.Map{{Key: "voided", Value: outVoided}, {Key: "waived", Value: outWaived}}, nil
}

// confirmPassword: the owner types their password again before an undo that puts
// money back on a resident's bill. A Google-only account has none, and is told so.
func (h *Handler) confirmPassword(ctx context.Context, p *authz.Principal, password string) error {
	id, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		return err
	}
	var u struct {
		Hash string `bson:"passwordHash"`
	}
	err = h.DB.Collection("users").FindOne(ctx, bson.D{{Key: "_id", Value: id}}, options.FindOne().SetProjection(bson.D{{Key: "passwordHash", Value: 1}})).Decode(&u)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return err
	}
	if u.Hash == "" {
		return finance.Err("PASSWORD_NOT_SET", "Your account signs in without a password. Set one in Profile first.")
	}
	if !platauth.VerifyPassword(password, u.Hash) {
		return finance.Err("PASSWORD_INCORRECT", "That password is not right.")
	}
	return nil
}

// ownerWithPassword is the guard both undos share: the owner, and their password.
func (h *Handler) ownerWithPassword(c *gin.Context) (*authz.Principal, bool) {
	p, err := h.Guards.RequireHostelAdmin(c)
	if err != nil {
		httpx.Fail(c, err)
		return nil, false
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return nil, false
	}
	f := valid.NewForm(body)
	password, _ := f.Str("password", valid.S{Min: 1, MinMsg: "Type your password.", Max: 256})
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return nil, false
	}
	if err := h.confirmPassword(c, p, password); err != nil {
		httpx.Fail(c, err)
		return nil, false
	}
	return p, true
}

func (h *Handler) restoreInvoice(c *gin.Context) {
	p, ok := h.ownerWithPassword(c)
	if !ok {
		return
	}
	out, err := h.Ledger.RestoreInvoice(c, c.Param("id"), p)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, out, "Bill restored")
}

// restoreFine undoes waiveFine: the bill is fined again as if never waived, brought up
// to today when the hostel's fine is on, and keeps growing from here.
func (h *Handler) restoreFine(c *gin.Context) {
	p, ok := h.ownerWithPassword(c)
	if !ok {
		return
	}
	id, err := bson.ObjectIDFromHex(c.Param("id"))
	if err != nil {
		httpx.Fail(c, finance.Err("INVOICE_NOT_FOUND", "Invoice was not found."))
		return
	}
	var inv struct {
		ID         bson.ObjectID `bson:"_id"`
		DueDate    *time.Time    `bson:"dueDate"`
		FineWaived bool          `bson:"fineWaived"`
		HostelID   bson.ObjectID `bson:"hostelId"`
		Lines      []bson.Raw    `bson:"lines"`
		ResidentID bson.ObjectID `bson:"residentId"`
		Status     string        `bson:"status"`
	}
	err = h.DB.Collection("invoices").FindOne(c, bson.D{{Key: "_id", Value: id}, {Key: "hostelId", Value: bson.D{{Key: "$in", Value: scopeOf(p)}}}}).Decode(&inv)
	switch {
	case errors.Is(err, mongo.ErrNoDocuments):
		err = finance.Err("INVOICE_NOT_FOUND", "Invoice was not found.")
	case err == nil && !inv.FineWaived:
		err = finance.Err("FINE_NOT_WAIVED", "This bill's fine is not waived.")
	case err == nil && (inv.Status == "PAID" || inv.Status == "VOID"):
		err = finance.Err("INVOICE_ALREADY_PAID", "This bill is closed. Its fine cannot come back.")
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	set := bson.D{{Key: "fineWaived", Value: false}}
	var total *int64
	s, err := h.settings(c, inv.HostelID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	rule, enabledAt := readLateFine(s)
	if rule.Enabled && inv.DueDate != nil {
		others := bson.A{}
		var base int64
		mode, rate := rule.Mode, rule.Rate
		for _, l := range inv.Lines {
			if b, _ := l.Lookup("basis").StringValueOK(); b == "FINE" {
				if m, ok := l.Lookup("fineMode").StringValueOK(); ok {
					mode = m
				}
				if r, ok := l.Lookup("fineRate").AsFloat64OK(); ok {
					rate = r
				}
				continue
			}
			others = append(others, l)
			if v, ok := l.Lookup("amount").AsInt64OK(); ok {
				base += v
			} else if f, ok := l.Lookup("amount").AsFloat64OK(); ok {
				base += int64(f)
			}
		}
		if line, ok := lateFineLine(base, *inv.DueDate, enabledAt, mode, time.Now(), rate); ok {
			t := base + line.amount
			total = &t
			lines := append(others, bson.D{{Key: "amount", Value: jsNumber(float64(line.amount))}, {Key: "basis", Value: "FINE"}, {Key: "bedType", Value: nil}, {Key: "description", Value: line.description},
				{Key: "fineMode", Value: line.mode}, {Key: "fineRate", Value: jsNumber(line.rate)}})
			set = append(set, bson.E{Key: "lines", Value: lines}, bson.E{Key: "totalAmount", Value: jsNumber(float64(t))})
		}
	}
	actor, _ := bson.ObjectIDFromHex(p.UserID)
	set = append(set, bson.E{Key: "updatedBy", Value: actor}, bson.E{Key: "updatedAt", Value: nowMS()})
	if _, err := h.DB.Collection("invoices").UpdateOne(c, bson.D{{Key: "_id", Value: id}}, bson.D{{Key: "$set", Value: set}, {Key: "$unset", Value: bson.D{{Key: "fineWaiver", Value: ""}}}}); err != nil {
		httpx.Fail(c, err)
		return
	}
	if _, err := h.Ledger.RecomputeInvoiceBalance(c, id); err != nil {
		httpx.Fail(c, err)
		return
	}
	realtime.PublishResourceChange(c, h.RT, h.Cache, realtime.Change{HostelIDs: []string{inv.HostelID.Hex()}, Topics: []realtime.Topic{realtime.Payments}})
	said := "The late fine waiver on your bill was undone."
	if total != nil {
		said = "The late fine is back on your bill. It is now Rs " + money.GroupUS(*total) + "."
	}
	h.Ledger.NotifyResident(c, inv.HostelID, inv.ResidentID, "Late fine back", said, ordered.Map{{Key: "invoiceId", Value: id.Hex()}, {Key: "type", Value: "LATE_FINE_RESTORED"}})
	httpx.OK(c, ordered.Map{{Key: "invoiceId", Value: id.Hex()}}, "Fine back on the bill")
}
