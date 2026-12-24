package nativebranding

import (
	"context"
	"errors"
	"log/slog"
	"net/url"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// WatchMail is the native-mail job: it looks at every live client's mail domain, sends what
// waited, looks at their web addresses, and tells superadmin and the owner once a day while one
// of the two does not work. Mail that still waits because Resend and Brevo are full fails the
// job, so superadmin hears of it.
func (h *Handler) WatchMail(ctx context.Context) (ordered.Map, error) {
	h.store().Forget()
	rows, err := h.store().All(ctx)
	if err != nil {
		return nil, err
	}
	looked := 0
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
	}
	if err := h.watchDead(ctx); err != nil {
		slog.ErrorContext(ctx, "dead email addresses not read from Resend", "err", err)
	}
	sent, err := h.Mail.Release(ctx)
	// Mail first: an address that hangs takes its time. And people are told whatever failed.
	err = errors.Join(err, h.watchAddresses(ctx, rows))
	told, e := h.tellBroken(ctx)
	if err = errors.Join(err, e); err != nil {
		return nil, err
	}
	return ordered.Map{{Key: "looked", Value: looked}, {Key: "sent", Value: sent}, {Key: "told", Value: told}}, nil
}

// watchAddresses asks every live client's web address, as the Check button does. When it did not
// answer twice in a row, links open on ours, until it answers again (Row.Opens).
func (h *Handler) watchAddresses(ctx context.Context, rows []*nativebrand.Row) error {
	brands := h.DB.Collection(nativebrand.Collection)
	for _, row := range rows {
		if row.Web.Host == "" || !row.Status(h.now()).State.Shows() {
			continue
		}
		answers := h.opens(ctx, row.Web.Host)
		if ctx.Err() != nil {
			return ctx.Err() // the job's time is over, which says nothing about the address
		}
		// The host too: it may have been changed meanwhile.
		change := func(set bson.D, when ...bson.E) (bool, error) {
			res, err := brands.UpdateOne(ctx, append(bson.D{{Key: "hostelId", Value: row.HostelID}, {Key: "web.host", Value: row.Web.Host}}, when...), bson.D{{Key: "$set", Value: set}})
			return err == nil && res.MatchedCount > 0, err
		}
		if answers {
			if _, err := change(bson.D{{Key: "web.failingSince", Value: nil}, {Key: "web.status", Value: "ACTIVE"}}); err != nil {
				return err
			}
			continue
		}
		again, err := change(bson.D{{Key: "web.status", Value: "BROKEN"}}, bson.E{Key: "web.status", Value: "ACTIVE"}, bson.E{Key: "web.failingSince", Value: bson.D{{Key: "$ne", Value: nil}}})
		if err == nil && !again {
			_, err = change(bson.D{{Key: "web.failingSince", Value: h.now()}}, bson.E{Key: "web.failingSince", Value: nil})
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// tellBroken tells people once a day of every live client's mail domain and web address that
// stopped working. It reads them again: the mail just sent may have found a domain refused.
func (h *Handler) tellBroken(ctx context.Context) (told int, err error) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute) // also when the job's time is over
	defer cancel()
	h.store().Forget()
	rows, err := h.store().All(ctx)
	if err != nil {
		return 0, err
	}
	today := bs.NepalDayKey(h.now())
	for _, row := range rows {
		if !row.Status(h.now()).State.Shows() {
			continue
		}
		for _, part := range []struct {
			toldOn string
			broken bool
			tell   func(context.Context, *nativebrand.Row) error
		}{{"mail.toldOn", row.Mail.Route(false) == nativebrand.Hold, h.tellMailBroken}, {"web.toldOn", row.Web.Host != "" && row.Web.Status == "BROKEN", h.tellAddressBroken}} {
			if !part.broken {
				continue
			}
			claim, err := h.DB.Collection(nativebrand.Collection).UpdateOne(ctx, bson.D{{Key: "hostelId", Value: row.HostelID}, {Key: part.toldOn, Value: bson.D{{Key: "$ne", Value: today}}}}, bson.D{{Key: "$set", Value: bson.D{{Key: part.toldOn, Value: today}}}})
			if err != nil {
				return told, err
			}
			if claim.ModifiedCount == 0 {
				continue
			}
			if err := part.tell(ctx, row); err != nil {
				return told, err
			}
			told++
		}
	}
	return told, nil
}

func (h *Handler) tellMailBroken(ctx context.Context, row *nativebrand.Row) error {
	return h.tellPeople(ctx, row, "native_mail_broken", "mail domain stopped working", row.Mail.Domain+" no longer works for mail. Codes and password resets still go; other mail waits.",
		func(url, hostel string) email.Content {
			return email.NativeMailBroken(url, row.Mail.Domain, hostel, missing(row.Mail.Records))
		})
}

func (h *Handler) tellAddressBroken(ctx context.Context, row *nativebrand.Row) error {
	target := ""
	if !h.ours(row.Web.Host) {
		target = "clients." + h.domain()
	}
	return h.tellPeople(ctx, row, "native_address_broken", "web address stopped working", row.Web.Host+" does not open. Links in mails open on HostelPalika until it works again.",
		func(url, hostel string) email.Content {
			return email.NativeAddressBroken(url, row.Web.Host, hostel, target)
		})
}

// tellPeople is the mail and the bell to superadmin and the owner, each with their own page.
func (h *Handler) tellPeople(ctx context.Context, row *nativebrand.Row, action, title, body string, mail func(url, hostel string) email.Content) error {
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
		m := mail(h.SiteURL+path, hostel.Name)
		for _, p := range people {
			if p.Email != "" {
				h.Mail.Notify(ctx, email.Notification{HostelID: row.HostelID.Hex(), Ours: true, Action: action, To: p.Email, Subject: m.Subject, HTML: m.HTML, Category: m.Category})
			}
			if h.Notify == nil {
				continue
			}
			if _, err := h.Notify.CreateInApp(ctx, notifications.Input{ActionURL: path, Body: body, Category: "GENERAL",
				Data: ordered.Map{{Key: "type", Value: strings.ToUpper(action)}}, Kind: "ACTION", Priority: "HIGH", Title: hostel.Name + ": " + title, UserID: p.ID.Hex()}); err != nil {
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
