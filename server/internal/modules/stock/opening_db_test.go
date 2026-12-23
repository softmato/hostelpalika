package stock

import (
	"context"
	"math/rand"
	"reflect"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

// MV-18: read from an opening, the figures are those of the whole history to the last
// digit, and stay so when an old slip is cancelled, received or approved afterwards.
func TestOpeningMatchesWholeHistory(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	client, err := mongo.Connect(options.Client().ApplyURI(fixture.URI).SetServerSelectionTimeout(2 * time.Second))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = client.Disconnect(context.Background()) }()
	if err := client.Ping(ctx, nil); err != nil {
		t.Skip("no local Mongo:", err)
	}
	db := client.Database("hostelpalika_opening_test")
	_ = db.Drop(ctx)
	defer func() { _ = db.Drop(context.Background()) }()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	rnd := rand.New(rand.NewSource(18))
	group, branch := bson.NewObjectID(), bson.NewObjectID()
	places := []bson.ObjectID{group, branch}
	suppliers := []bson.ObjectID{bson.NewObjectID(), bson.NewObjectID()}
	items := make([]bson.ObjectID, 6)
	for i := range items {
		items[i] = bson.NewObjectID()
		kind := "STORE"
		if i == 5 {
			kind = "DAILY"
		}
		_, err := db.Collection("stockitems").InsertOne(ctx, bson.M{"_id": items[i], "groupHostelId": group, "active": true, "kind": kind, "name": "Item", "unit": "KG"})
		must(err)
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	qty := func() float64 { return roundQty(rnd.Float64()*20 + 0.01) }
	const slips = 1500
	step := 240 * 24 * time.Hour / slips
	docs := make([]any, slips)
	for i := range docs {
		at := now.Add(-time.Duration(slips-i) * step)
		here := rnd.Intn(2)
		kind := []string{"BUY", "BUY", "OPENING", "USE", "USE", "USE", "WASTE", "COUNT", "SEND", "SEND"}[rnd.Intn(10)]
		l := bson.M{"itemId": items[rnd.Intn(len(items))], "name": "Item", "qty": qty(), "unit": "KG"}
		d := bson.M{"_id": bson.NewObjectID(), "groupHostelId": group, "hostelId": places[here], "kind": kind, "status": "DONE", "createdAt": at, "updatedAt": at, "on": bs.Today(at).AddDate(0, 0, -rnd.Intn(4)), "recordedBy": group}
		switch kind {
		case "BUY":
			l["rate"] = float64(10 + rnd.Intn(200))
			d["supplierId"], d["total"], d["paid"] = suppliers[rnd.Intn(2)], float64(500+rnd.Intn(500)), float64(rnd.Intn(500))
		case "COUNT":
			if rnd.Intn(2) == 0 {
				l["systemQty"] = qty()
			}
			if rnd.Intn(4) == 0 {
				d["status"] = "PENDING"
			}
		case "SEND":
			d["toHostelId"], d["status"] = places[1-here], "PENDING"
			if got := at.Add(time.Duration(rnd.Intn(45*24)) * time.Hour); got.Before(now.Add(-time.Hour)) {
				d["status"], d["receivedAt"], d["updatedAt"] = "RECEIVED", got, got
				l["receivedQty"] = qty()
			}
		}
		if rnd.Intn(15) == 0 {
			d["status"] = "CANCELLED"
		}
		d["lines"] = bson.A{l}
		docs[i] = d
	}
	_, err = db.Collection("stockentries").InsertMany(ctx, docs)
	must(err)

	current, _ := bs.CurrentPeriod(now)
	same := func(when string, wantOpening bool) {
		t.Helper()
		var all []entry
		cur, err := db.Collection("stockentries").Find(ctx, bson.M{"groupHostelId": group}, options.Find().SetSort(bson.D{{Key: "createdAt", Value: 1}}))
		must(err)
		must(cur.All(ctx, &all))
		for _, back := range []int{0, 1, 4} {
			from, _ := bs.AddMonths(current, -back)
			for range 2 { // the first read may have to make the opening
				b, err := readBook(ctx, db, group, from)
				must(err)
				whole := foldStock(all, b.kinds, places, from, current, nil)
				got := foldStock(b.docs, b.kinds, places, from, current, b.open)
				for _, id := range items {
					if !reflect.DeepEqual(whole.avgCost(id), got.avgCost(id)) {
						t.Fatalf("%s, from %s: average cost differs", when, from)
					}
					for _, place := range places {
						if w, g := whole.figures(id, place), got.figures(id, place); !reflect.DeepEqual(w, g) {
							t.Fatalf("%s, from %s, opening %v:\nwhole %+v\ngot   %+v", when, from, b.open != nil, w, g)
						}
					}
				}
				if w, g := billsBySupplier(all, nil), billsBySupplier(b.docs, b.open); !reflect.DeepEqual(w, g) {
					t.Fatalf("%s, from %s: suppliers %+v, want %+v", when, from, g, w)
				}
			}
			b, err := readBook(ctx, db, group, from)
			must(err)
			if used := b.open != nil && len(b.docs) < len(all); used != wantOpening {
				t.Fatalf("%s, from %s: opening used %v, read %d of %d slips", when, from, used, len(b.docs), len(all))
			}
			if back == 0 {
				t.Logf("%s: read %d of %d slips", when, len(b.docs), len(all))
			}
		}
	}
	same("quiet", true)

	// Changes to slips from long ago, each noticed on the very next read.
	old := bson.M{"$lt": now.AddDate(0, -7, 0)}
	change := func(filter, set bson.M) {
		t.Helper()
		filter["createdAt"] = old
		set["updatedAt"] = time.Now().Add(-time.Minute) // stamped a minute before it landed
		res, err := db.Collection("stockentries").UpdateOne(ctx, filter, bson.M{"$set": set})
		must(err)
		if res.ModifiedCount != 1 {
			t.Fatalf("nothing to change: %v", filter)
		}
	}
	change(bson.M{"kind": "BUY", "status": "DONE"}, bson.M{"status": "CANCELLED"})
	same("an old buy cancelled", false)
	change(bson.M{"kind": "COUNT", "status": "PENDING"}, bson.M{"status": "DONE"})
	same("an old count approved", false)

	// Once those have been still for a while, there is an opening again; a send that
	// was on its way when it was made arrives now.
	_, err = db.Collection("stockentries").UpdateMany(ctx, bson.M{"updatedAt": bson.M{"$gt": now.Add(-10 * time.Minute)}}, bson.M{"$set": bson.M{"updatedAt": now.Add(-10 * time.Minute)}})
	must(err)
	waiting, sent := bson.NewObjectID(), now.AddDate(0, -7, -2)
	_, err = db.Collection("stockentries").InsertOne(ctx, bson.M{"_id": waiting, "groupHostelId": group, "hostelId": group, "toHostelId": branch, "kind": "SEND", "status": "PENDING", "createdAt": sent, "updatedAt": sent, "on": bs.Today(sent), "recordedBy": group, "lines": bson.A{bson.M{"itemId": items[0], "name": "Item", "qty": 3.5, "unit": "KG"}}})
	must(err)
	openings.m = map[string]*opening{}
	same("settled again", true)
	change(bson.M{"_id": waiting}, bson.M{"status": "RECEIVED", "receivedAt": time.Now()})
	same("an old send received", false)
}
