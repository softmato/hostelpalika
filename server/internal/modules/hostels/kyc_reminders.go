package hostels

import (
	"context"
	"log/slog"
	"net/url"
	"strconv"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// kycStepLabel is each required step as the one next thing to do.
var kycStepLabel = map[string]string{
	"details": "Boys, girls or co-living", "location": "Map pin", "rates": "Room types and rent",
	"photos": "Add 3 photos", "documents": "Owner ID and PAN / VAT", "agreement": "Sign the agreement",
}

var kathmanduZone = time.FixedZone("Asia/Kathmandu", 5*3600+45*60)

// kycReminderText is the daily nudge for a KYC not yet sent: how many steps are
// left and the next one only. ok is false when there is nothing to say.
func kycReminderText(k *kycOut) (title, body string, ok bool) {
	if k == nil || k.Review == nil || (k.Review.Status != "DRAFT" && k.Review.Status != "REJECTED") {
		return "", "", false
	}
	if len(k.Review.Missing) == 0 {
		if k.Review.Status == "REJECTED" {
			return "Send your KYC again", "Every required step is done. Open KYC and tap Send KYC.", true
		}
		return "Your KYC is ready to send", "Every required step is done. Open KYC and tap Send KYC.", true
	}
	left := strconv.Itoa(len(k.Review.Missing)) + " steps left"
	if len(k.Review.Missing) == 1 {
		left = "1 step left"
	}
	return "Complete your KYC: " + left, "Next: " + kycStepLabel[k.Review.Missing[0]] + ".", true
}

// kycEmailDue is the days the nudge also goes by email, counted from sign-up: 1,
// 3, then every 7th for 12 weeks. The bell and push carry the daily repeat. A day
// the trial-ending email goes out (3 days before, and the last day) is left to it.
func kycEmailDue(createdAt, now time.Time, trialEndsAt *time.Time) bool {
	if trialEndsAt != nil {
		if left := bs.DaysBetween(now, *trialEndsAt); left == 3 || left == 0 {
			return false
		}
	}
	day := bs.DaysBetween(createdAt, now)
	return day == 1 || day == 3 || (day > 0 && day <= 84 && day%7 == 0)
}

// kycReminderEmail sends the nudge to the owner's inbox; an address can turn it off.
func (a *Admin) kycReminderEmail(ctx context.Context, hostel, owner bson.ObjectID, name, slug string, k *kycOut) {
	var u struct {
		Email string `bson:"email"`
		Name  string `bson:"name"`
	}
	if err := a.DB.Collection("users").FindOne(ctx, bson.D{{Key: "_id", Value: owner}},
		options.FindOne().SetProjection(bson.D{{Key: "email", Value: 1}, {Key: "name", Value: 1}})).Decode(&u); err != nil || u.Email == "" {
		return
	}
	next := ""
	if len(k.Review.Missing) > 0 {
		next = kycStepLabel[k.Review.Missing[0]]
	}
	m := email.HostelKycReminder(name, strings.TrimRight(a.Outbound, "/")+"/"+url.PathEscape(slug)+"/admin/kyc", next, u.Name, len(k.Review.Missing), a.supportPhone(ctx))
	a.Mail.Notify(ctx, email.Notification{HostelID: hostel.Hex(), Ours: true, Action: "kyc_reminder", Category: m.Category, HTML: m.HTML, Subject: m.Subject, To: u.Email, Topic: "KYC_REMINDERS"})
}

// KycReminders sends each hostel whose KYC is not sent yet one bell and push a
// day, naming the next step, and an email on kycEmailDue's days. It rides the payment-reminders job; kycRemindedOn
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
	}, options.Find().SetProjection(bson.D{{Key: "createdAt", Value: 1}, {Key: "kyc.trialEndsAt", Value: 1}, {Key: "name", Value: 1}, {Key: "ownerId", Value: 1}, {Key: "slug", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID        bson.ObjectID `bson:"_id"`
		CreatedAt time.Time     `bson:"createdAt"`
		Kyc       struct {
			TrialEndsAt *time.Time `bson:"trialEndsAt"`
		} `bson:"kyc"`
		Name    string        `bson:"name"`
		OwnerID bson.ObjectID `bson:"ownerId"`
		Slug    string        `bson:"slug"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	sent := 0
	for _, h := range rows {
		k, err := a.kycOf(ctx, h.ID)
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
		if res.ModifiedCount == 0 {
			continue
		}
		if a.Mail != nil && kycEmailDue(h.CreatedAt, now, h.Kyc.TrialEndsAt) {
			a.kycReminderEmail(ctx, h.ID, h.OwnerID, h.Name, h.Slug, k)
		}
		if n == nil {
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
