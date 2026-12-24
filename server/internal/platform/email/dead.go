package email

import (
	"context"
	"log/slog"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

// ReasonDead is a mail to an address that does not work.
const ReasonDead = "dead_address"

// DeadAddresses is which of these do not work: Resend's own list of what bounced, copied every
// hour (SetDead). TS: deadAddresses.
func DeadAddresses(ctx context.Context, db *mongo.Database, addrs ...string) (map[string]bool, error) {
	asked := make(bson.A, len(addrs))
	for i, a := range addrs {
		asked[i] = normalize(a)
	}
	return deadRows(ctx, db, bson.E{Key: "email", Value: bson.D{{Key: "$in", Value: asked}}})
}

func deadRows(ctx context.Context, db *mongo.Database, and ...bson.E) (map[string]bool, error) {
	cur, err := db.Collection("emailpreferences").Find(ctx, append(bson.D{{Key: "deadAt", Value: bson.D{{Key: "$type", Value: "date"}}}}, and...),
		options.Find().SetProjection(bson.D{{Key: "email", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var rows []struct {
		Email string `bson:"email"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	out := make(map[string]bool, len(rows))
	for _, r := range rows {
		out[r.Email] = true
	}
	return out, nil
}

// SetDead makes this the list of addresses that do not work, and answers those that are new on it.
func (s *Sender) SetDead(ctx context.Context, addrs []string, now time.Time) ([]string, error) {
	known, err := deadRows(ctx, s.DB)
	if err != nil {
		return nil, err
	}
	var fresh []string
	var writes []mongo.WriteModel
	listed := map[string]bool{}
	for _, a := range addrs {
		a = normalize(a)
		if listed[a] {
			continue
		}
		listed[a] = true
		if known[a] {
			continue
		}
		fresh = append(fresh, a)
		writes = append(writes, mongo.NewUpdateOneModel().SetUpsert(true).SetFilter(bson.D{{Key: "email", Value: a}}).SetUpdate(bson.D{
			{Key: "$set", Value: bson.D{{Key: "deadAt", Value: now}, {Key: "updatedAt", Value: now}}},
			{Key: "$setOnInsert", Value: bson.D{{Key: "createdAt", Value: now}, {Key: "mutedTopics", Value: bson.A{}}}},
		}))
	}
	for a := range known {
		if !listed[a] { // somebody took it off the list: it works again
			writes = append(writes, mongo.NewUpdateOneModel().SetFilter(bson.D{{Key: "email", Value: a}}).SetUpdate(bson.D{{Key: "$unset", Value: bson.D{{Key: "deadAt", Value: ""}}}, {Key: "$set", Value: bson.D{{Key: "updatedAt", Value: now}}}}))
		}
	}
	if len(writes) == 0 {
		return nil, nil
	}
	_, err = s.DB.Collection("emailpreferences").BulkWrite(ctx, writes, options.BulkWrite().SetOrdered(false))
	return fresh, err
}

// reachable is who of them mail can arrive at. A code or an SOS is always tried.
func (s *Sender) reachable(ctx context.Context, m Message) []string {
	if s.DB == nil || m.Urgent || m.Category == Security || len(m.To) == 0 {
		return m.To
	}
	dead, err := DeadAddresses(ctx, s.DB, m.To...)
	if err != nil {
		slog.WarnContext(ctx, "dead addresses not read, so the mail goes to all", "err", err)
	}
	if len(dead) == 0 {
		return m.To
	}
	var to []string
	for _, a := range m.To {
		if !dead[normalize(a)] {
			to = append(to, a)
		}
	}
	return to
}
