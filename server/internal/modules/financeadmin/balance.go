package financeadmin

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/opsscope"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/realtime"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// Balance adjustments: balance-adjustment.service. The owner corrects the
// statement balance (opening balance + money in − money out): add money, take
// it out, or set the balance to a figure, which the server turns into the
// difference from the statement itself. Owner only, own login, a reason and the
// account PIN on the request. Each one is a statement line and a finance audit
// row, and none is ever edited or deleted: a wrong one is undone by another.

type storedAdjustment struct {
	ID            bson.ObjectID `bson:"_id"`
	Mode          string        `bson:"mode"`
	Amount        int64         `bson:"amount"`
	BalanceBefore *int64        `bson:"balanceBefore"`
	BalanceAfter  *int64        `bson:"balanceAfter"`
	Reason        string        `bson:"reason"`
	At            time.Time     `bson:"at"`
	ByName        string        `bson:"byName"`
}

var pinRe = regexp.MustCompile(`^\d{4}$`)

// pinField is the app lock PIN on a write that asks for it.
var pinField = valid.S{Re: pinRe, ReMsg: "Enter your 4-digit PIN."}

// checkPin checks the PIN of whoever is asking, against their own account.
func (h *Handler) checkPin(ctx context.Context, p *authz.Principal, pin string) error {
	if h.LockPin == nil {
		return errors.New("finance: no PIN check wired")
	}
	return h.LockPin(ctx, p.UserID, pin)
}

func (h *Handler) registerBalance(v1 *gin.RouterGroup) {
	v1.GET("/hostel-admin/finance/balance-adjustments", h.getBalance)
	v1.POST("/hostel-admin/finance/balance-adjustments", h.postBalance)
}

// newestFirst is listBalanceAdjustments' order.
func newestFirst(rows []storedAdjustment) []storedAdjustment {
	out := append([]storedAdjustment(nil), rows...)
	sort.SliceStable(out, func(i, j int) bool { return out[i].At.After(out[j].At) })
	return out
}

// adjustmentsJSON is listBalanceAdjustments.
func adjustmentsJSON(rows []storedAdjustment) []ordered.Map {
	out := make([]ordered.Map, 0, len(rows))
	for _, r := range newestFirst(rows) {
		out = append(out, ordered.Map{{Key: "amount", Value: r.Amount}, {Key: "at", Value: httpx.ISO(r.At)},
			{Key: "balanceAfter", Value: r.BalanceAfter}, {Key: "balanceBefore", Value: r.BalanceBefore},
			{Key: "by", Value: r.ByName}, {Key: "id", Value: r.ID.Hex()}, {Key: "mode", Value: r.Mode}, {Key: "reason", Value: r.Reason}})
	}
	return out
}

// ledgerAdjustments is the ledger's slimmer copy: what the statement draws.
func ledgerAdjustments(rows []storedAdjustment) []ordered.Map {
	out := make([]ordered.Map, 0, len(rows))
	for _, r := range newestFirst(rows) {
		out = append(out, ordered.Map{{Key: "amount", Value: r.Amount}, {Key: "at", Value: httpx.ISO(r.At)},
			{Key: "id", Value: r.ID.Hex()}, {Key: "mode", Value: r.Mode}, {Key: "reason", Value: r.Reason}})
	}
	return out
}

// currentBalance is the statement's closing balance from the lines the PDF
// prints; nil when the ledger was truncated and any total would be short.
func (h *Handler) currentBalance(ctx context.Context, hostel bson.ObjectID, owner string) (*int64, error) {
	l, err := h.loadLedger(ctx, hostel, owner, false)
	if err != nil || l.Truncated {
		return nil, err
	}
	var sum int64
	for _, line := range ledgerLines(l) {
		sum += signedAmount(line)
	}
	return &sum, nil
}

func (h *Handler) balanceView(ctx context.Context, hostel bson.ObjectID, owner string) (ordered.Map, error) {
	balance, err := h.currentBalance(ctx, hostel, owner)
	if err != nil {
		return nil, err
	}
	s, err := h.settings(ctx, hostel)
	if err != nil {
		return nil, err
	}
	return ordered.Map{{Key: "adjustments", Value: adjustmentsJSON(s.BalanceAdjustments)}, {Key: "balance", Value: balance}}, nil
}

func (h *Handler) getBalance(c *gin.Context) {
	p, err := h.Guards.RequireHostelAdmin(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	hostel, err := opsscope.HostelID(p, c.Query("hostelId"))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := h.balanceView(c, hostel, p.UserID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, out, "Balance")
}

func (h *Handler) postBalance(c *gin.Context) {
	p, err := h.Guards.RequireHostelAdmin(c)
	if err == nil {
		err = authz.AssertPrimaryCredential(p)
	}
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
	n, _ := f.Num("amount", valid.N{Coerce: true, Int: true, Min: valid.P(-1_000_000_000), Max: valid.P(1_000_000_000)})
	requested, _ := f.Str("hostelId", valid.S{Opt: true})
	mode, _ := f.Enum("mode", false, nil, "ADD", "REMOVE", "SET")
	pin, _ := f.Str("pin", pinField)
	reason, _ := f.Str("reason", valid.S{Trim: true, Min: 10, MinMsg: "Say why, in a few words (10 letters at least).", Max: 300})
	// The schema's refine: runs only once every field parsed.
	if f.Err() == nil && mode != "SET" && n <= 0 {
		f.Is.Add("amount", "Type an amount above zero.")
	}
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
	// The PIN first: a wrong one must not even read the books.
	if err := h.checkPin(c, p, pin); err != nil {
		httpx.Fail(c, err)
		return
	}
	before, err := h.currentBalance(c, hostel, p.UserID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	amount := int64(n)
	switch mode {
	case "REMOVE":
		amount = -amount
	case "SET":
		if before == nil {
			httpx.Fail(c, httpx.NewError(http.StatusConflict, "BALANCE_UNKNOWN", "The statement is too long to total here. Use Add or Remove instead.", nil))
			return
		}
		amount -= *before
	}
	if amount == 0 {
		httpx.Fail(c, httpx.NewError(http.StatusUnprocessableEntity, "BALANCE_UNCHANGED", "The balance is already that amount.", nil))
		return
	}
	var after *int64
	if before != nil {
		v := *before + amount
		after = &v
	}
	var user struct {
		Name string `bson:"name"`
	}
	_ = h.DB.Collection("users").FindOne(c, bson.D{{Key: "_id", Value: actor}}, options.FindOne().SetProjection(bson.D{{Key: "name", Value: 1}})).Decode(&user)
	now := nowMS()
	row := bson.D{{Key: "_id", Value: bson.NewObjectID()}, {Key: "mode", Value: mode}, {Key: "amount", Value: amount},
		{Key: "balanceBefore", Value: before}, {Key: "balanceAfter", Value: after}, {Key: "reason", Value: reason},
		{Key: "at", Value: now}, {Key: "by", Value: actor}, {Key: "byName", Value: user.Name}}
	_, err = h.DB.Collection("hostelsettings").UpdateOne(c, bson.D{{Key: "hostelId", Value: hostel}}, bson.D{
		{Key: "$push", Value: bson.D{{Key: "balanceAdjustments", Value: row}}},
		{Key: "$set", Value: bson.D{{Key: "updatedBy", Value: actor}, {Key: "updatedAt", Value: now}}},
		{Key: "$setOnInsert", Value: bson.D{{Key: "createdBy", Value: actor}, {Key: "createdAt", Value: now}, {Key: "__v", Value: 0}}},
	}, options.UpdateOne().SetUpsert(true))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	in := audit.Finance{Action: "BALANCE_ADJUSTED", EntityID: hostel.Hex(), EntityType: "Hostel", HostelID: hostel,
		Reason: fmt.Sprintf("%s %d: %s", mode, amount, reason), Source: "BALANCE_ADJUSTMENT"}
	if before != nil {
		in.AmountBefore = *before
	}
	if after != nil {
		in.AmountAfter = *after
	}
	if err := h.Audit.WriteFinance(c, actor, string(p.Role), in); err != nil {
		httpx.Fail(c, err)
		return
	}
	// The statement, Home's figure and every open finance screen read it.
	realtime.PublishResourceChange(c, h.RT, h.Cache, realtime.Change{HostelIDs: []string{hostel.Hex()}, Topics: []realtime.Topic{realtime.Payments}})
	s, err := h.settings(c, hostel)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, ordered.Map{{Key: "adjustments", Value: adjustmentsJSON(s.BalanceAdjustments)}, {Key: "balance", Value: after}}, "Balance adjusted")
}
