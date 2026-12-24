package email

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// Mail that cannot go yet waits here: a client's while its mail domain does not work
// (docs/NATIVE_BRANDING.md §7), and any hostel's or ours while Resend and Brevo take no more
// (spare.go). Either server writes a row; the index drops it after a week.
const heldMails = "heldmails"

type heldMail struct {
	ID       bson.ObjectID `bson:"_id"`
	Since    time.Time     `bson:"createdAt"`
	HostelID bson.ObjectID `bson:"hostelId"`
	Mail     struct {
		Attachments []Attachment `bson:"attachments"`
		Category    Category     `bson:"category"`
		HTML        string       `bson:"html"`
		Ours        bool         `bson:"ours"`
		ReplyTo     string       `bson:"replyTo"`
		Subject     string       `bson:"subject"`
		To          []string     `bson:"to"`
		Unsubscribe *Unsubscribe `bson:"unsubscribe"`
	} `bson:"mail"`
}

// hold keeps a mail as it was before it was dressed, so it goes with the look of its day.
func (s *Sender) hold(ctx context.Context, m Message) error {
	if s.DB == nil {
		return errors.New("no database")
	}
	since := m.since // a mail that waits again keeps its first day, so its week ends
	if since.IsZero() {
		since = time.Now()
	}
	row := bson.D{{Key: "createdAt", Value: since}, {Key: "mail", Value: bson.D{{Key: "attachments", Value: m.Attachments}, {Key: "category", Value: m.Category}, {Key: "html", Value: m.HTML},
		{Key: "ours", Value: m.Ours}, {Key: "replyTo", Value: m.ReplyTo}, {Key: "subject", Value: m.Subject}, {Key: "to", Value: m.To}, {Key: "unsubscribe", Value: m.Unsubscribe}}}}
	if m.HostelID != "" { // ours to a person has none
		hostel, err := bson.ObjectIDFromHex(m.HostelID)
		if err != nil {
			return err
		}
		row = append(row, bson.E{Key: "hostelId", Value: hostel})
	}
	_, err := s.DB.Collection(heldMails).InsertOne(context.WithoutCancel(ctx), row)
	return err
}

var domainGone = regexp.MustCompile(`(?i)domain is not verified`)

// refused is Resend saying a client's records are gone, between two checks: the domain is
// marked broken, so the mail is tried once more and waits, or leaves from ours when it cannot.
// A wrong key is a 403 too, and is not this. The next check tells people.
func (s *Sender) refused(ctx context.Context, status int, answer []byte, domain string) bool {
	if domain == "" || status != http.StatusForbidden || !domainGone.Match(answer) {
		return false
	}
	_, err := s.DB.Collection(nativebrand.Collection).UpdateOne(ctx, bson.D{{Key: "mail.domain", Value: domain}, {Key: "mail.status", Value: "ACTIVE"}}, bson.D{{Key: "$set", Value: bson.D{{Key: "mail.status", Value: "BROKEN"}}}})
	nativebrand.For(s.DB).Forget()
	if err != nil {
		slog.ErrorContext(ctx, "native brands: broken mail domain not marked", "domain", domain, "err", err)
	}
	return err == nil
}

// Release sends what waited and no longer has to: the domain works again, the brand is off and
// mail leaves from ours, or the limit is over. An error says mail still waits for that.
func (s *Sender) Release(ctx context.Context) (sent int, err error) {
	cur, err := s.DB.Collection(heldMails).Find(ctx, bson.D{}, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}))
	if err != nil {
		return 0, err
	}
	defer cur.Close(ctx)
	brands, later := nativebrand.For(s.DB), 0
	full := false // for mail from a client's own domain, which only Resend takes
	for cur.Next(ctx) {
		var h heldMail
		if err := cur.Decode(&h); err != nil {
			return sent, err
		}
		theirs := false
		if !h.Mail.Ours {
			// Asked for every mail: the one before may have found the domain broken again.
			client, err := brands.Client(ctx, h.HostelID.Hex())
			if err != nil {
				return sent, err
			}
			if client != nil && client.Mail.Route(false) == nativebrand.Hold {
				continue
			}
			theirs = client != nil && client.Mail.Route(false) == nativebrand.Theirs
		}
		if theirs && full {
			later++
			continue
		}
		r, err := s.sendHeld(ctx, h, cur.Current)
		if err != nil {
			return sent, err
		}
		if r.Sent && !r.Held {
			sent++
		}
		if r.later {
			later++
		}
		if r.full && !theirs {
			break // for every mail after it too: Brevo was asked as well
		}
		full = full || r.full
	}
	if err := cur.Err(); err != nil || later == 0 {
		return sent, err
	}
	n, err := s.DB.Collection(heldMails).CountDocuments(ctx, bson.D{})
	if err != nil {
		return sent, err
	}
	return sent, fmt.Errorf("%d mails wait, because Resend and Brevo take no more now. They are tried every hour, for a week", n)
}

// sendHeld sends one mail that waited. Taken first, so a second run cannot send it twice, and
// put back when it did not go. Once taken it is finished, even if the job's own time is over.
func (s *Sender) sendHeld(ctx context.Context, h heldMail, row bson.Raw) (Result, error) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
	defer cancel()
	gone, err := s.DB.Collection(heldMails).DeleteOne(ctx, bson.D{{Key: "_id", Value: h.ID}})
	if err != nil || gone.DeletedCount == 0 {
		return Result{}, err
	}
	m, hostel := h.Mail, ""
	if !h.HostelID.IsZero() {
		hostel = h.HostelID.Hex()
	}
	r := s.Send(ctx, Message{HostelID: hostel, Ours: m.Ours, waited: true, since: h.Since, Category: m.Category, To: m.To, Subject: m.Subject, HTML: m.HTML, ReplyTo: m.ReplyTo, Attachments: m.Attachments, Unsubscribe: m.Unsubscribe})
	if !r.Sent && r.Reason != ReasonDead {
		_, err = s.DB.Collection(heldMails).InsertOne(context.WithoutCancel(ctx), row)
	}
	return r, err
}
