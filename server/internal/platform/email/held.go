package email

import (
	"context"
	"log/slog"
	"net/http"
	"regexp"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// A client's own mail waits here while its mail domain does not work (docs/NATIVE_BRANDING.md
// §7). Either server writes a row; the index drops it after a week.
const heldMails = "heldmails"

type heldMail struct {
	ID       bson.ObjectID `bson:"_id"`
	HostelID bson.ObjectID `bson:"hostelId"`
	Mail     struct {
		Attachments []Attachment `bson:"attachments"`
		Category    Category     `bson:"category"`
		HTML        string       `bson:"html"`
		ReplyTo     string       `bson:"replyTo"`
		Subject     string       `bson:"subject"`
		To          []string     `bson:"to"`
		Unsubscribe *Unsubscribe `bson:"unsubscribe"`
	} `bson:"mail"`
}

// hold keeps a mail as it was before it was dressed, so it goes with the look of its day.
func (s *Sender) hold(ctx context.Context, m Message) error {
	hostel, err := bson.ObjectIDFromHex(m.HostelID)
	if err != nil {
		return err
	}
	_, err = s.DB.Collection(heldMails).InsertOne(ctx, bson.D{{Key: "createdAt", Value: time.Now()}, {Key: "hostelId", Value: hostel}, {Key: "mail", Value: bson.D{{Key: "attachments", Value: m.Attachments},
		{Key: "category", Value: m.Category}, {Key: "html", Value: m.HTML}, {Key: "replyTo", Value: m.ReplyTo}, {Key: "subject", Value: m.Subject}, {Key: "to", Value: m.To}, {Key: "unsubscribe", Value: m.Unsubscribe}}}})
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

// Release sends what waited and no longer has to: the domain works again, or the brand is
// off and mail leaves from ours.
func (s *Sender) Release(ctx context.Context) (sent int, err error) {
	cur, err := s.DB.Collection(heldMails).Find(ctx, bson.D{}, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}))
	if err != nil {
		return 0, err
	}
	defer cur.Close(ctx)
	brands := nativebrand.For(s.DB)
	for cur.Next(ctx) {
		var h heldMail
		if err := cur.Decode(&h); err != nil {
			return sent, err
		}
		// Asked for every mail: the one before may have found the domain broken again.
		client, err := brands.Client(ctx, h.HostelID.Hex())
		if err != nil {
			return sent, err
		}
		if client != nil && client.Mail.Route(false) == nativebrand.Hold {
			continue
		}
		went, err := s.sendHeld(ctx, h, cur.Current)
		if err != nil {
			return sent, err
		}
		if went {
			sent++
		}
	}
	return sent, cur.Err()
}

// sendHeld sends one mail that waited. Taken first, so a second run cannot send it twice, and
// put back when it did not go. Once taken it is finished, even if the job's own time is over.
func (s *Sender) sendHeld(ctx context.Context, h heldMail, row bson.Raw) (bool, error) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
	defer cancel()
	gone, err := s.DB.Collection(heldMails).DeleteOne(ctx, bson.D{{Key: "_id", Value: h.ID}})
	if err != nil || gone.DeletedCount == 0 {
		return false, err
	}
	m := h.Mail
	r := s.Send(ctx, Message{HostelID: h.HostelID.Hex(), Category: m.Category, To: m.To, Subject: m.Subject, HTML: m.HTML, ReplyTo: m.ReplyTo, Attachments: m.Attachments, Unsubscribe: m.Unsubscribe})
	if !r.Sent {
		_, err = s.DB.Collection(heldMails).InsertOne(context.WithoutCancel(ctx), row)
	}
	return r.Sent && !r.Held, err
}
