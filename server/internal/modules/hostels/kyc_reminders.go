package hostels

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// kycStepLabel is the step's title on the KYC screens (`hostel-admin-kyc-page.tsx` STEPS).
var kycStepLabel = map[string]string{
	"details": "Hostel details", "photos": "Photos (at least 3)", "rates": "Room types & rent", "rooms": "Rooms & floors",
	"documents": "Documents (owner ID and PAN / VAT)", "payout": "Booking payout", "payments": "Rent payments",
	"opening": "Opening balance", "food": "Weekly food", "rules": "House rules", "facilities": "Facilities",
	"location": "Map pin", "agreement": "Agreement",
}

var kathmanduZone = time.FixedZone("Asia/Kathmandu", 5*3600+45*60)

// kycReminderText is the daily nudge for a KYC not yet sent: what is still
// required, then the optional steps left. ok is false when there is nothing to say.
func kycReminderText(k *kycOut) (title, body string, ok bool) {
	if k == nil || k.Review == nil || (k.Review.Status != "DRAFT" && k.Review.Status != "REJECTED") {
		return "", "", false
	}
	if len(k.Review.Missing) == 0 {
		if k.Review.Status == "REJECTED" {
			return "Send your KYC again", "Every required step is done. Open KYC and tap Submit to send it for review.", true
		}
		return "Your KYC is ready to send", "Every required step is done. Open KYC and tap Submit to send it for review.", true
	}
	required := make([]string, 0, len(k.Review.Missing))
	for _, key := range k.Review.Missing {
		required = append(required, kycStepLabel[key])
	}
	optional := []string{}
	for _, s := range k.Steps {
		if !s.Done && !s.Required {
			optional = append(optional, kycStepLabel[s.Key])
		}
	}
	body = "Still needed: " + strings.Join(required, ", ") + "."
	if len(optional) > 0 {
		body += " Also left: " + strings.Join(optional, ", ") + "."
	}
	return "Complete your KYC", body, true
}

// KycReminders sends each hostel whose KYC is not sent yet one bell and push a
// day, naming the steps left. It rides the payment-reminders job; kycRemindedOn
// (the Kathmandu date) is claimed first, so a re-run on the same day sends nothing.
func (a *Admin) KycReminders(ctx context.Context, n *notifications.Service, now time.Time) (ordered.Map, error) {
	today := now.In(kathmanduZone).Format("2006-01-02")
	cur, err := a.DB.Collection("hostels").Find(ctx, bson.D{
		{Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}},
		{Key: "isDemoData", Value: bson.D{{Key: "$ne", Value: true}}},
		{Key: "ownerId", Value: bson.D{{Key: "$ne", Value: nil}}},
		{Key: "kyc.status", Value: bson.D{{Key: "$nin", Value: bson.A{"SUBMITTED", "APPROVED"}}}},
		{Key: "kycRemindedOn", Value: bson.D{{Key: "$ne", Value: today}}},
		// kycOf's needsReview: a quick sign-up, or any hostel not verified yet.
		{Key: "$or", Value: bson.A{
			bson.D{{Key: "kyc.required", Value: true}},
			bson.D{{Key: "verificationStatus", Value: bson.D{{Key: "$nin", Value: bson.A{nil, "", "VERIFIED"}}}}},
		}},
	}, options.Find().SetProjection(bson.D{{Key: "ownerId", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID      bson.ObjectID `bson:"_id"`
		OwnerID bson.ObjectID `bson:"ownerId"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	sent := 0
	for _, h := range rows {
		k, err := a.kycOf(ctx, h.ID, "")
		if err != nil {
			slog.WarnContext(ctx, "kyc reminder: read failed", "category", "jobs", "hostelId", h.ID.Hex(), "error", err.Error())
			continue
		}
		title, body, ok := kycReminderText(k)
		if !ok {
			continue
		}
		res, err := a.DB.Collection("hostels").UpdateOne(ctx, bson.D{{Key: "_id", Value: h.ID}, {Key: "kycRemindedOn", Value: bson.D{{Key: "$ne", Value: today}}}},
			bson.D{{Key: "$set", Value: bson.D{{Key: "kycRemindedOn", Value: today}}}})
		if err != nil {
			return nil, err
		}
		if res.ModifiedCount == 0 || n == nil {
			continue
		}
		if _, err := n.CreateInApp(ctx, notifications.Input{ActionURL: "/hostel-admin/kyc", Body: body, Category: "GENERAL",
			Data:     ordered.Map{{Key: "hostelId", Value: h.ID.Hex()}, {Key: "type", Value: "HOSTEL_KYC"}},
			HostelID: h.ID.Hex(), Priority: "HIGH", Title: title, UserID: h.OwnerID.Hex()}); err != nil {
			slog.WarnContext(ctx, "kyc reminder: notify failed", "category", "jobs", "hostelId", h.ID.Hex(), "error", err.Error())
			continue
		}
		sent++
	}
	return ordered.Map{{Key: "checked", Value: len(rows)}, {Key: "sent", Value: sent}}, nil
}
