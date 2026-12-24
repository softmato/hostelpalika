package billing

import (
	"context"
	"errors"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
)

// checkoutQuiet is how long a started Softmato checkout blocks cancelling its
// invoice: a payment finished on that page after the void would be refused by
// settle (INVOICE_VOID) with the money already taken.
// ponytail: fixed window, store the session's own expiresAt if Softmato's TTL ever exceeds it.
const checkoutQuiet = 30 * time.Minute

// cancelInvoice is POST /billing/cancel-invoice: the owner withdraws the plan
// invoice they raised and never paid, so a different plan can be bought. Before
// it, an open invoice was a dead end — every renew answered "already open".
func (a *Admin) cancelInvoice(c *gin.Context) {
	p := authz.From(c)
	id, ok, err := firstHostel(p)
	if err == nil && !ok {
		err = noHostel()
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	actor, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	number, err := a.Service.cancelOpenInvoice(c, id, actor, time.Now())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, struct {
		InvoiceNumber string `json:"invoiceNumber"`
	}{number}, "Invoice cancelled")
}

func (s *Service) cancelOpenInvoice(ctx context.Context, hostelID, actor bson.ObjectID, now time.Time) (string, error) {
	inv, err := s.payableInvoice(ctx, hostelID, "")
	if err != nil {
		return "", err
	}
	// A team-filed hostel was published on the promise of this money; that debt is
	// not the owner's to withdraw.
	if inv.Source != "PUBLIC" {
		return "", payErr(409, "INVOICE_NOT_CANCELLABLE", "This invoice was raised by our team. Contact us to change it.")
	}
	if err := s.voidUnpaid(ctx, inv, &actor, now); err != nil {
		return "", err
	}
	// Undo what raising it did: a plan that was not running goes back to waiting
	// for a choice, or to ended when its paid period is over.
	var sub subRow
	if err := s.DB.Collection("hostelsubscriptions").FindOne(ctx, bson.D{{Key: "_id", Value: inv.SubscriptionID}}).Decode(&sub); err != nil {
		return "", err
	}
	// The add-ons on it go with it, unless they are already paid for.
	if len(inv.Addons) > 0 && len(sub.Addons) > 0 {
		for i := range sub.Addons {
			if row := &sub.Addons[i]; plans.BilledBySlug(inv.Addons, row.Slug) != nil && !plans.AddonCovered(row, now) {
				row.On = false
			}
		}
		if err := s.saveAddons(ctx, sub.ID, sub.Addons); err != nil {
			return "", err
		}
	}
	if sub.Status == "AWAITING_PAYMENT" {
		next := "PENDING_SELECTION"
		if sub.CurrentPeriodEnd != nil && !sub.CurrentPeriodEnd.After(now) {
			next = "EXPIRED"
		} else if sub.PlanID != nil && *sub.PlanID != "" {
			next = "SELECTED"
		}
		if _, err := s.DB.Collection("hostelsubscriptions").UpdateOne(ctx, bson.D{{Key: "_id", Value: sub.ID}, {Key: "status", Value: "AWAITING_PAYMENT"}},
			bson.D{{Key: "$set", Value: bson.D{{Key: "status", Value: next}, {Key: "updatedAt", Value: now.UTC().Truncate(time.Millisecond)}}}}); err != nil {
			return "", err
		}
	}
	return inv.InvoiceNumber, s.Audit.Write(ctx, entry(audit.Entry{Action: "SUBSCRIPTION_INVOICE_CANCELLED", EntityID: inv.ID.Hex(), EntityType: "SubscriptionInvoice", HostelID: inv.HostelID,
		Metadata: bson.D{{Key: "amount", Value: inv.Amount}, {Key: "invoiceNumber", Value: inv.InvoiceNumber}, {Key: "planId", Value: inv.PlanID}}}, &actor))
}

// voidUnpaid voids an open bill nobody has paid, or refuses: money may be on its way.
func (s *Service) voidUnpaid(ctx context.Context, inv *planInvoice, actor *bson.ObjectID, now time.Time) error {
	paid, err := s.settledTotal(ctx, bson.D{{Key: "invoiceId", Value: inv.ID}})
	if err != nil {
		return err
	}
	if paid > 0 || inv.Status != "OPEN" {
		return payErr(409, "INVOICE_PARTLY_PAID", "Part of this invoice is already paid, so it cannot be cancelled. Pay the rest, and the plan starts.")
	}
	err = s.DB.Collection("subscriptionpayments").FindOne(ctx, bson.D{{Key: "invoiceId", Value: inv.ID}, {Key: "$or", Value: bson.A{
		bson.D{{Key: "status", Value: "IN_REVIEW"}},
		bson.D{{Key: "status", Value: "PENDING"}, {Key: "createdAt", Value: bson.D{{Key: "$gte", Value: now.Add(-checkoutQuiet)}}}},
	}}}, options.FindOne().SetProjection(bson.D{{Key: "_id", Value: 1}})).Err()
	if err == nil {
		return payErr(409, "PAYMENT_IN_PROGRESS", "A payment for this invoice was started or sent for checking. Wait for it to finish; if it did not go through, try again in 30 minutes.")
	}
	if !errors.Is(err, mongo.ErrNoDocuments) {
		return err
	}
	// Softmato may hold money our webhook has not delivered yet.
	if s.Softmato != nil {
		for _, no := range inv.documentNumbers() {
			d, err := s.Softmato.GetInvoice(ctx, no)
			if err != nil {
				return payErr(503, "PAYMENT_CHECK_FAILED", "We could not confirm with our payment partner that nothing was paid. Try again in a minute.")
			}
			if d != nil && (d.PaidMinor > 0 || len(d.Payments) > 0) {
				return payErr(409, "INVOICE_PARTLY_PAID", "A payment for this invoice has reached us. Refresh the page to see it.")
			}
		}
	}
	at := now.UTC().Truncate(time.Millisecond)
	var by any
	if actor != nil {
		by = *actor
	}
	res, err := s.DB.Collection("subscriptioninvoices").UpdateOne(ctx, bson.D{{Key: "_id", Value: inv.ID}, {Key: "status", Value: "OPEN"}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "status", Value: "VOID"}, {Key: "voidedAt", Value: at}, {Key: "voidedBy", Value: by}, {Key: "updatedAt", Value: at}}}})
	if err != nil {
		return err
	}
	if res.MatchedCount == 0 {
		return payErr(409, "NO_OPEN_INVOICE", "There is no outstanding invoice to pay.")
	}
	return nil
}
