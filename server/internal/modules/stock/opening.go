package stock

import (
	"context"
	"errors"
	"maps"
	"sync"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/background"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

// opening is a hostel's stock history up to a cut, already added up, so a screen reads
// the slips since then and not every slip ever written (MV-18). Nothing has to tell it
// about a change: every write to a slip sets updatedAt, so the read that uses an opening
// also asks for older slips changed since, and one is enough to throw it away.
type opening struct {
	cut     time.Time // slips made before this are in here, all but `waiting`
	read    time.Time // older slips changed after this are not
	expires time.Time

	avg     map[bson.ObjectID]float64 // unrounded, as the walk left it
	held    map[bson.ObjectID]float64
	at      map[itemPlace]openingAt
	bills   map[bson.ObjectID]supplierBills
	waiting bson.A // a send or a count nobody has answered: the screen still needs the slip
}

type itemPlace struct{ item, place bson.ObjectID }

type openingAt struct {
	left      float64
	counted   *float64
	countedAt *time.Time
}

// supplierBills is what one supplier has billed: owed is the part not paid on the bill.
type supplierBills struct {
	count        int
	billed, owed float64
	last         time.Time
}

const (
	openingMin = 200 // fewer old slips than this are as quick to read as to skip
	// openingLife covers the one change updatedAt cannot show: slips deleted with a purged branch.
	openingLife = 24 * time.Hour
	// openingSettle is how long a slip must have been still: a write may land a moment
	// after its own updatedAt, and another server's clock may run behind.
	openingSettle = 5 * time.Minute
)

// ponytail: in this process's memory, one server runs. A second one would only add up its own.
var openings = struct {
	sync.Mutex
	m map[string]*opening
}{m: map[string]*opening{}}

func keptOpening(key string) *opening {
	openings.Lock()
	defer openings.Unlock()
	if o := openings.m[key]; o != nil && time.Now().Before(o.expires) {
		return o
	}
	return nil
}

func keepOpening(key string, o *opening) {
	openings.Lock()
	defer openings.Unlock()
	maps.DeleteFunc(openings.m, func(_ string, x *opening) bool { return time.Now().After(x.expires) })
	if o == nil {
		delete(openings.m, key)
		return
	}
	openings.m[key] = o
}

// book is one group's items and the slips that matter from a month on.
type book struct {
	items []item
	docs  []entry
	kinds map[bson.ObjectID]string
	open  *opening // what came before docs; nil = docs is everything
}

// readBook reads for screens that show `from` (a BS month) and later.
func readBook(ctx context.Context, db *mongo.Database, group bson.ObjectID, from string) (*book, error) {
	b := &book{}
	unread := errors.New("stock was not read") // stands only if a read panics
	itemsErr, docsErr := unread, unread
	background.Parallel(ctx, func() {
		cur, err := db.Collection("stockitems").Find(ctx, bson.D{{Key: "groupHostelId", Value: group}}, options.Find().SetSort(bson.D{{Key: "active", Value: -1}, {Key: "name", Value: 1}}))
		if err == nil {
			err = cur.All(ctx, &b.items)
		}
		itemsErr = err
	}, func() {
		b.docs, b.open, docsErr = readSlips(ctx, db, group, from)
	})
	if err := errors.Join(itemsErr, docsErr); err != nil {
		return nil, err
	}
	b.kinds = make(map[bson.ObjectID]string, len(b.items))
	for i := range b.items {
		b.kinds[b.items[i].ID] = b.items[i].Kind
	}
	if b.open == nil {
		if cut, ok := openingCut(from); ok {
			keepOpening(openingKey(db, group, from), openingOf(b.docs, b.kinds, cut, from, time.Now().Add(-openingSettle)))
		}
	}
	return b, nil
}

func openingKey(db *mongo.Database, group bson.ObjectID, from string) string {
	return db.Name() + ":" + group.Hex() + ":" + from
}

// openingCut is midnight in Nepal at the start of the month before `from`: the month in
// between keeps "used lately" lists full on the first of a month.
func openingCut(from string) (time.Time, bool) {
	month, err := bs.AddMonths(from, -1)
	if err != nil {
		return time.Time{}, false
	}
	bounds, err := bs.PeriodBounds(month)
	return bounds.Start.Add(-345 * time.Minute), err == nil
}

func readSlips(ctx context.Context, db *mongo.Database, group bson.ObjectID, from string) ([]entry, *opening, error) {
	find := func(extra ...bson.E) ([]entry, error) {
		cur, err := db.Collection("stockentries").Find(ctx, append(bson.D{{Key: "groupHostelId", Value: group}}, extra...), options.Find().SetSort(bson.D{{Key: "createdAt", Value: 1}}))
		if err != nil {
			return nil, err
		}
		var docs []entry
		return docs, cur.All(ctx, &docs)
	}
	if o := keptOpening(openingKey(db, group, from)); o != nil {
		docs, err := find(bson.E{Key: "$or", Value: bson.A{
			bson.D{{Key: "createdAt", Value: bson.D{{Key: "$gte", Value: o.cut}}}},
			bson.D{{Key: "updatedAt", Value: bson.D{{Key: "$gte", Value: o.read}}}},
			bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: o.waiting}}}}}})
		if err != nil {
			return nil, nil, err
		}
		if !o.changed(docs) {
			return docs, o, nil
		}
	}
	docs, err := find()
	return docs, nil, err
}

// changed: a slip this opening added up is no longer what it was.
func (o *opening) changed(docs []entry) bool {
	for i := range docs {
		if docs[i].CreatedAt.Before(o.cut) && !docs[i].UpdatedAt.Before(o.read) {
			return true
		}
	}
	return false
}

// openingOf adds up the slips made before cut, or answers nil: too few to be worth it,
// one still settling, or one dated inside the months the screens show.
func openingOf(docs []entry, kinds map[bson.ObjectID]string, cut time.Time, from string, read time.Time) *opening {
	var old []entry
	seen := map[bson.ObjectID]bool{}
	o := &opening{cut: cut, read: read, expires: time.Now().Add(openingLife), avg: map[bson.ObjectID]float64{}, at: map[itemPlace]openingAt{}, waiting: bson.A{}}
	for i := range docs {
		e := docs[i]
		if !e.CreatedAt.Before(cut) {
			continue
		}
		if !e.UpdatedAt.Before(read) || periodOf(e.On) >= from {
			return nil
		}
		if e.Status == "RECEIVED" && e.ReceivedAt != nil && !e.ReceivedAt.Before(cut) {
			e.Status = "PENDING" // sent before the cut, arrived after: the arrival is not in here
		}
		if e.Status == "PENDING" {
			o.waiting = append(o.waiting, e.ID)
		}
		seen[e.HostelID] = true
		if e.ToHostelID != nil {
			seen[*e.ToHostelID] = true
		}
		old = append(old, e)
	}
	if len(old) < openingMin {
		return nil
	}
	places := make([]bson.ObjectID, 0, len(seen))
	for id := range seen {
		places = append(places, id)
	}
	f := foldStock(old, kinds, places, from, from, nil)
	o.held, o.bills = f.held, billsBySupplier(old, nil)
	for id, c := range f.raw {
		o.avg[id] = *c
	}
	for k, left := range f.left {
		row := f.at(k.item, k.place)
		o.at[k] = openingAt{left, row.Counted, row.CountedAt}
	}
	return o
}

// billsBySupplier is what each supplier has billed since the beginning.
func billsBySupplier(docs []entry, open *opening) map[bson.ObjectID]supplierBills {
	out := map[bson.ObjectID]supplierBills{}
	if open != nil {
		out = maps.Clone(open.bills)
	}
	for i := range docs {
		e := &docs[i]
		if e.Kind != "BUY" || e.Status == "CANCELLED" || e.SupplierID == nil || (open != nil && e.CreatedAt.Before(open.cut)) {
			continue
		}
		paid, total, _ := billMoney(e)
		b := out[*e.SupplierID]
		b.count++
		b.billed += total
		b.owed += total - paid
		if e.On.After(b.last) {
			b.last = e.On
		}
		out[*e.SupplierID] = b
	}
	return out
}
