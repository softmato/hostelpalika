package nativebranding

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/modules/residents"
)

// dead is Resend's suppression list: addresses that bounced for good, or that we put there. The
// ones who marked us as spam are on it too; nothing is wrong with their address, so they are left out.
func (r *Resend) dead(ctx context.Context) ([]string, error) {
	var out []string
	for after := ""; ; {
		var page struct {
			HasMore bool `json:"has_more"`
			Data    []struct{ ID, Email, Origin string }
		}
		path := "/suppressions?limit=100"
		if after != "" {
			path += "&after=" + url.QueryEscape(after)
		}
		if err := r.call(ctx, http.MethodGet, path, nil, &page); err != nil {
			return nil, err
		}
		for _, d := range page.Data {
			if d.Origin != "complaint" {
				out = append(out, d.Email)
			}
		}
		if !page.HasMore || len(page.Data) == 0 {
			return out, nil
		}
		after = page.Data[len(page.Data)-1].ID
	}
}

// watchDead copies Resend's list, so we stop mailing those addresses, and tells each hostel once
// whose email to correct. Their page keeps saying it (hostelresidents.Get).
func (h *Handler) watchDead(ctx context.Context) error {
	if h.Resend == nil || h.Mail == nil {
		return nil
	}
	addrs, err := h.Resend.dead(ctx)
	if err != nil {
		return err
	}
	fresh, err := h.Mail.SetDead(ctx, addrs, h.now())
	if err != nil || len(fresh) == 0 || h.Notify == nil {
		return err
	}
	// The same address our mail goes to: residents.ResolveContact.
	var users []struct {
		ID bson.ObjectID `bson:"_id"`
	}
	cur, err := h.DB.Collection("users").Find(ctx, bson.D{{Key: "email", Value: bson.D{{Key: "$in", Value: fresh}}}}, options.Find().SetProjection(bson.D{{Key: "_id", Value: 1}}))
	if err != nil {
		return err
	}
	if err := cur.All(ctx, &users); err != nil {
		return err
	}
	logins := make(bson.A, len(users))
	for i, u := range users {
		logins[i] = u.ID
	}
	var rows []struct {
		HostelID bson.ObjectID `bson:"hostelId"`
		First    string        `bson:"firstName"`
		Last     string        `bson:"lastName"`
	}
	cur, err = h.DB.Collection("residents").Find(ctx, bson.D{{Key: "isDeleted", Value: false}, {Key: "status", Value: bson.D{{Key: "$ne", Value: "MOVED_OUT"}}}, {Key: "$or", Value: bson.A{
		bson.D{{Key: "email", Value: bson.D{{Key: "$in", Value: fresh}}}},
		bson.D{{Key: "email", Value: bson.D{{Key: "$in", Value: bson.A{nil, ""}}}}, {Key: "userId", Value: bson.D{{Key: "$in", Value: logins}}}},
	}}}, options.Find().SetSort(bson.D{{Key: "firstName", Value: 1}, {Key: "_id", Value: 1}}))
	if err != nil {
		return err
	}
	if err := cur.All(ctx, &rows); err != nil {
		return err
	}
	names := map[bson.ObjectID][]string{}
	for _, r := range rows {
		names[r.HostelID] = append(names[r.HostelID], strings.TrimSpace(r.First+" "+r.Last))
	}
	for hostel, who := range names {
		admins, err := residents.HostelAdminContacts(ctx, h.DB, hostel)
		if err != nil {
			return err
		}
		title, body := "An email does not work", who[0]+" does not get our emails. Please correct their email."
		if len(who) > 1 {
			title, body = strconv.Itoa(len(who))+" emails do not work", strings.Join(who, ", ")+" do not get our emails. Please correct their emails."
		}
		for _, a := range admins {
			if a.UserID == "" {
				continue
			}
			if _, err := h.Notify.CreateInApp(ctx, notifications.Input{ActionURL: "/hostel-admin/residents", Body: body, Category: "RESIDENT", HostelID: hostel.Hex(), Title: title, UserID: a.UserID}); err != nil {
				return err
			}
		}
	}
	return nil
}
