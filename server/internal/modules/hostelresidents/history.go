package hostelresidents

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// Resident edit history (owner, 2026-12-17): a resident who leaves owing money
// can rewrite their own ID card, and the hostel's file shows that card live. Every
// change to what a hostel holds on a person keeps the old value here, so staff can
// still see who they were.
//
// One row per save, per hostel. The values are personal data, so `changes` is a
// sealed JSON array (the detailsData key and layout); `fields` and `assetIds` stay
// plain so the list and the file guard can read them without decrypting.
// Mirrors apps/web/src/modules/residents/resident-history.ts.

const historyCollection = "residenthistories"

// Change is one field's before and after. Files carry their asset id.
type Change struct {
	Field string `json:"field"`
	From  any    `json:"from"`
	To    any    `json:"to"`
}

const (
	HistoryStaff = "STAFF"         // a hostel's staff edited their row
	HistoryCard  = "RESIDENT_CARD" // the resident changed their own ID card
)

// cardFileFields are the ID card's files; a replaced one stays viewable through
// the history row (files/assets.go residentCardFile).
var cardFileFields = map[string]bool{"photoAssetId": true, "signatureAssetId": true, "idDocumentAssetId": true}

func (s *Service) recordHistory(ctx context.Context, hostel, resident bson.ObjectID, source string, actor *bson.ObjectID, changes []Change) error {
	if len(changes) == 0 || s.Personal == nil {
		return nil
	}
	plain, err := json.Marshal(changes)
	if err != nil {
		return err
	}
	sealed, err := s.Personal.Encrypt(plain)
	if err != nil {
		return err
	}
	fields, assets := bson.A{}, bson.A{}
	for _, c := range changes {
		fields = append(fields, c.Field)
		if cardFileFields[c.Field] {
			for _, v := range []any{c.From, c.To} {
				if id, ok := v.(string); ok {
					if oid, err := bson.ObjectIDFromHex(id); err == nil {
						assets = append(assets, oid)
					}
				}
			}
		}
	}
	at := now()
	_, err = s.DB.Collection(historyCollection).InsertOne(ctx, bson.D{
		{Key: "hostelId", Value: hostel}, {Key: "residentId", Value: resident}, {Key: "source", Value: source},
		{Key: "actorId", Value: actor}, {Key: "fields", Value: fields}, {Key: "assetIds", Value: assets},
		{Key: "changes", Value: sealed}, {Key: "createdAt", Value: at}, {Key: "updatedAt", Value: at}, {Key: "__v", Value: 0},
	})
	return err
}

// staffChanges is what an Update moved on the row itself.
func staffChanges(before, after *Resident) []Change {
	var out []Change
	add := func(field string, from, to any) {
		if fmt.Sprint(from) != fmt.Sprint(to) {
			out = append(out, Change{field, from, to})
		}
	}
	add("firstName", before.FirstName, after.FirstName)
	add("lastName", before.LastName, after.LastName)
	add("phone", before.Phone, after.Phone)
	add("email", before.Email, after.Email)
	add("roomType", before.RoomType, after.RoomType)
	add("residentType", deref(before.ResidentType), deref(after.ResidentType))
	add("monthlyFee", num(before.MonthlyFee), num(after.MonthlyFee))
	add("depositAmount", before.DepositAmount, after.DepositAmount)
	add("moveInDate", day(before.MoveInDate), day(after.MoveInDate))
	return out
}

func deref(s *string) any {
	if s == nil {
		return nil
	}
	return *s
}

func num(f *float64) any {
	if f == nil {
		return nil
	}
	return *f
}

func day(t time.Time) string { return t.UTC().Format("2006-01-02") }

// cardSnapshot is an ID card as history compares it: its fields plus its files.
type cardSnapshot struct {
	fields ordered.Map
	files  map[string]string
}

func (s *Service) snapshotCard(rec *profileRec) cardSnapshot {
	snap := cardSnapshot{files: map[string]string{}}
	if rec == nil {
		return snap
	}
	if rec.EncryptedData != "" {
		if m, err := s.readProfile(rec); err == nil {
			snap.fields = m
		}
	}
	for k, v := range map[string]*bson.ObjectID{"photoAssetId": rec.PhotoAssetID, "signatureAssetId": rec.SignatureAssetID, "idDocumentAssetId": rec.IDDocumentAssetID} {
		if v != nil {
			snap.files[k] = v.Hex()
		}
	}
	return snap
}

// cardChanges compares two snapshots. A drawn signature is an image in a string:
// it is recorded as changed, not copied twice into every row.
func cardChanges(before, after cardSnapshot) []Change {
	var out []Change
	keys := map[string]bool{}
	for _, m := range []ordered.Map{before.fields, after.fields} {
		for _, kv := range m {
			keys[kv.Key] = true
		}
	}
	for k := range keys {
		from, _ := before.fields.Get(k)
		to, _ := after.fields.Get(k)
		if same(from, to) {
			continue
		}
		if k == "signature" {
			from, to = marker(from), marker(to)
		}
		out = append(out, Change{k, from, to})
	}
	for _, k := range []string{"photoAssetId", "signatureAssetId", "idDocumentAssetId"} {
		if before.files[k] != after.files[k] {
			out = append(out, Change{k, orNil(before.files[k]), orNil(after.files[k])})
		}
	}
	sortChanges(out)
	return out
}

func same(a, b any) bool {
	ja, _ := json.Marshal(a)
	jb, _ := json.Marshal(b)
	return bytes.Equal(ja, jb) || (isBlank(a) && isBlank(b))
}

func isBlank(v any) bool {
	s, ok := v.(string)
	return v == nil || (ok && strings.TrimSpace(s) == "")
}

func marker(v any) any {
	if isBlank(v) {
		return nil
	}
	return "(drawn signature)"
}

func orNil(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func sortChanges(c []Change) {
	for i := 1; i < len(c); i++ {
		for j := i; j > 0 && c[j].Field < c[j-1].Field; j-- {
			c[j], c[j-1] = c[j-1], c[j]
		}
	}
}

// trackCard records what a card save changed, against the card before it.
func (s *Service) trackCard(ctx context.Context, user bson.ObjectID, before cardSnapshot) {
	after, err := s.profileOf(ctx, user)
	if err != nil {
		slog.ErrorContext(ctx, "resident history: card", "err", err)
		return
	}
	s.recordCardChange(ctx, user, before, s.snapshotCard(after))
}

// recordCardChange writes the change onto every hostel row this person has, so
// each hostel keeps its own copy of who they were.
func (s *Service) recordCardChange(ctx context.Context, user bson.ObjectID, before, after cardSnapshot) {
	changes := cardChanges(before, after)
	if len(changes) == 0 {
		return
	}
	cur, err := s.DB.Collection("residents").Find(ctx, bson.D{{Key: "userId", Value: user}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}},
		options.Find().SetProjection(bson.D{{Key: "_id", Value: 1}, {Key: "hostelId", Value: 1}}))
	if err != nil {
		slog.ErrorContext(ctx, "resident history: rows", "err", err)
		return
	}
	var rows []struct {
		ID       bson.ObjectID `bson:"_id"`
		HostelID bson.ObjectID `bson:"hostelId"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		slog.ErrorContext(ctx, "resident history: rows", "err", err)
		return
	}
	for _, r := range rows {
		if err := s.recordHistory(ctx, r.HostelID, r.ID, HistoryCard, &user, changes); err != nil {
			slog.ErrorContext(ctx, "resident history: write", "err", err)
		}
	}
}

// History is GET /hostel-admin/residents/:id/history: newest first, the last 200.
func (s *Service) History(ctx context.Context, id, hostelID string, p *authz.Principal) (ordered.Map, error) {
	r, err := s.find(ctx, id, p, hostelID)
	if err != nil {
		return nil, err
	}
	cur, err := s.DB.Collection(historyCollection).Find(ctx, bson.D{{Key: "hostelId", Value: r.HostelID}, {Key: "residentId", Value: r.ID}},
		options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}, {Key: "_id", Value: -1}}).SetLimit(200))
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID        bson.ObjectID  `bson:"_id"`
		Source    string         `bson:"source"`
		ActorID   *bson.ObjectID `bson:"actorId"`
		Changes   string         `bson:"changes"`
		CreatedAt time.Time      `bson:"createdAt"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	actors := bson.A{}
	for _, row := range rows {
		if row.ActorID != nil {
			actors = append(actors, *row.ActorID)
		}
	}
	names := map[bson.ObjectID]string{}
	if len(actors) > 0 {
		uc, err := s.DB.Collection("users").Find(ctx, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: actors}}}}, options.Find().SetProjection(bson.D{{Key: "name", Value: 1}}))
		if err != nil {
			return nil, err
		}
		var us []struct {
			ID   bson.ObjectID `bson:"_id"`
			Name string        `bson:"name"`
		}
		if err := uc.All(ctx, &us); err != nil {
			return nil, err
		}
		for _, u := range us {
			names[u.ID] = u.Name
		}
	}
	out := bson.A{}
	for _, row := range rows {
		changes := []Change{}
		if s.Personal != nil {
			if raw, err := s.Personal.Decrypt(row.Changes); err == nil {
				_ = json.Unmarshal(raw, &changes)
			}
		}
		var actor any
		if row.ActorID != nil {
			actor = ordered.Map{{Key: "id", Value: row.ActorID.Hex()}, {Key: "name", Value: names[*row.ActorID]}}
		}
		cs := bson.A{}
		for _, c := range changes {
			cs = append(cs, ordered.Map{{Key: "field", Value: c.Field}, {Key: "from", Value: c.From}, {Key: "to", Value: c.To}})
		}
		out = append(out, ordered.Map{{Key: "id", Value: row.ID.Hex()}, {Key: "at", Value: row.CreatedAt}, {Key: "source", Value: row.Source},
			{Key: "actor", Value: actor}, {Key: "changes", Value: cs}})
	}
	return ordered.Map{{Key: "history", Value: out}}, nil
}
