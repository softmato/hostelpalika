package nativebranding

import (
	"context"
	"errors"
	"log/slog"
	"net/url"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// WatchMail is the native-mail job: it looks at every live client's mail domain, tells
// superadmin and the owner once a day while one does not work, and sends what waited. Mail that
// still waits because Resend and Brevo are full fails the job, so superadmin hears of it.
func (h *Handler) WatchMail(ctx context.Context) (ordered.Map, error) {
	h.store().Forget()
	rows, err := h.store().All(ctx)
	if err != nil {
		return nil, err
	}
	looked, told := 0, 0
	for _, kept := range rows {
		row := *kept // askResend writes on it, and the kept one is everybody's
		if row.Mail.Domain == "" || !row.Status(h.now()).State.Shows() {
			continue
		}
		if h.Resend != nil {
			// Not answering says nothing about the domain, so what we knew stands.
			if err := h.askResend(ctx, &row); errors.Is(err, errMailChanged) {
				continue
			} else if err != nil {
				slog.ErrorContext(ctx, "native brands: resend", "domain", row.Mail.Domain, "err", err)
			}
			looked++
		}
		if row.Mail.Route(false) != nativebrand.Hold {
			continue
		}
		today := bs.NepalDayKey(h.now())
		claim, err := h.DB.Collection(nativebrand.Collection).UpdateOne(ctx, bson.D{{Key: "hostelId", Value: row.HostelID}, {Key: "mail.toldOn", Value: bson.D{{Key: "$ne", Value: today}}}}, bson.D{{Key: "$set", Value: bson.D{{Key: "mail.toldOn", Value: today}}}})
		if err != nil {
			return nil, err
		}
		if claim.ModifiedCount == 0 {
			continue
		}
		if err := h.tellMailBroken(ctx, &row); err != nil {
			return nil, err
		}
		told++
	}
	if err := h.watchDead(ctx); err != nil {
		slog.ErrorContext(ctx, "dead email addresses not read from Resend", "err", err)
	}
	sent, err := h.Mail.Release(ctx)
	if err != nil {
		return nil, err
	}
	return ordered.Map{{Key: "looked", Value: looked}, {Key: "sent", Value: sent}, {Key: "told", Value: told}}, nil
}

func (h *Handler) tellMailBroken(ctx context.Context, row *nativebrand.Row) error {
	type person struct {
		ID    bson.ObjectID `bson:"_id"`
		Email string        `bson:"email"`
	}
	var hostel struct {
		Name    string         `bson:"name"`
		OwnerID *bson.ObjectID `bson:"ownerId"`
		Slug    string         `bson:"slug"`
	}
	if err := h.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: row.HostelID}}).Decode(&hostel); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return err
	}
	tell := func(filter bson.D, path string) error {
		cur, err := h.DB.Collection("users").Find(ctx, append(filter, bson.E{Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}, bson.E{Key: "status", Value: "ACTIVE"}))
		if err != nil {
			return err
		}
		var people []person
		if err := cur.All(ctx, &people); err != nil {
			return err
		}
		m := email.NativeMailBroken(h.SiteURL+path, row.Mail.Domain, hostel.Name, missing(row.Mail.Records))
		for _, p := range people {
			if p.Email != "" {
				h.Mail.Notify(ctx, email.Notification{HostelID: row.HostelID.Hex(), Ours: true, Action: "native_mail_broken", To: p.Email, Subject: m.Subject, HTML: m.HTML, Category: m.Category})
			}
			if h.Notify == nil {
				continue
			}
			if _, err := h.Notify.CreateInApp(ctx, notifications.Input{ActionURL: path, Body: row.Mail.Domain + " is missing its DNS records. Codes and password resets still go; other mail waits.", Category: "GENERAL",
				Data: ordered.Map{{Key: "type", Value: "NATIVE_MAIL_BROKEN"}}, Kind: "ACTION", Priority: "HIGH", Title: hostel.Name + ": mail domain stopped working", UserID: p.ID.Hex()}); err != nil {
				slog.ErrorContext(ctx, "native brands: alert not delivered", "err", err)
			}
		}
		return nil
	}
	if err := tell(bson.D{{Key: "role", Value: "SUPERADMIN"}}, "/platform/native-branding/"+row.HostelID.Hex()); err != nil || hostel.OwnerID == nil {
		return err
	}
	return tell(bson.D{{Key: "_id", Value: *hostel.OwnerID}}, "/"+url.PathEscape(hostel.Slug)+"/admin/billing")
}

func missing(records []nativebrand.MailRecord) []email.DNSRecord {
	out := []email.DNSRecord{}
	for _, r := range records {
		if !r.OK {
			out = append(out, email.DNSRecord{Type: r.Type, Name: r.Name, Value: r.Value, Priority: r.Priority})
		}
	}
	return out
}

// release sends what waited, once the answer to the superadmin who fixed it is out.
func (h *Handler) release(ctx context.Context) {
	if h.Mail == nil || h.BG == nil {
		return
	}
	h.BG.After(ctx, func(ctx context.Context) error {
		ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		defer cancel()
		_, err := h.Mail.Release(ctx)
		return err
	})
}
