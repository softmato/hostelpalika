package reports

import (
	"context"
	"sort"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// perfDetails is what only the PDF prints: the people and bills behind the
// month's figures, so the owner can act on the report without opening the app.
// Kept out of the screen's JSON (the contract suite pins that shape).
type perfDetails struct {
	Rent       []perfRent     `json:"rent"`
	Received   []perfReceived `json:"received"`
	Owing      []perfOwing    `json:"owing"`
	MovedIn    []perfMove     `json:"movedIn"`
	MovedOut   []perfMove     `json:"movedOut"`
	Rooms      []perfRoom     `json:"rooms"`
	Complaints []perfIssue    `json:"complaints"`
	Repairs    []perfIssue    `json:"repairs"`
}

// perfRent is one resident's bills for the month, added up.
type perfRent struct {
	Name   string     `json:"name"`
	Room   string     `json:"room"`
	Billed float64    `json:"billed"`
	Paid   float64    `json:"paid"`
	Method string     `json:"method"`
	PaidOn *time.Time `json:"paidOn"`
}

// perfReceived is one payment settled in the month, whichever month it paid for.
type perfReceived struct {
	At      time.Time `json:"at"`
	Name    string    `json:"name"`
	Room    string    `json:"room"`
	Method  string    `json:"method"`
	Receipt string    `json:"receipt"`
	Amount  float64   `json:"amount"`
}

// perfOwing is everything one resident still owes, across every month.
type perfOwing struct {
	Name   string  `json:"name"`
	Room   string  `json:"room"`
	Owed   float64 `json:"owed"`
	Bills  int64   `json:"bills"`
	Oldest string  `json:"oldest"`
}

type perfMove struct {
	At   *time.Time `json:"at"`
	Name string     `json:"name"`
	Room string     `json:"room"`
}

type perfRoom struct {
	Hostel   string  `json:"hostel"`
	Type     string  `json:"type"`
	Rooms    float64 `json:"rooms"`
	Beds     float64 `json:"beds"`
	Occupied float64 `json:"occupied"`
	Free     float64 `json:"free"`
}

type perfIssue struct {
	At       *time.Time `json:"at"`
	Title    string     `json:"title"`
	Category string     `json:"category"`
	Status   string     `json:"status"`
	Priority string     `json:"priority"`
	Late     bool       `json:"late"`
}

type perfPerson struct {
	ID       bson.ObjectID `bson:"_id"`
	First    string        `bson:"firstName"`
	Last     string        `bson:"lastName"`
	Full     *string       `bson:"fullName"`
	RoomNo   *string       `bson:"roomNumber"`
	RoomType string        `bson:"roomType"`
	MoveIn   *time.Time    `bson:"moveInDate"`
}

func (p perfPerson) name() string {
	if p.Full != nil && strings.TrimSpace(*p.Full) != "" {
		return strings.TrimSpace(*p.Full)
	}
	if n := strings.TrimSpace(p.First + " " + p.Last); n != "" {
		return n
	}
	return "Resident"
}

func (p perfPerson) room() string {
	no := ""
	if p.RoomNo != nil {
		no = *p.RoomNo
	}
	// The column is headed Room: "204, Double Sharing", not "Room 204, ...".
	return strings.TrimPrefix(finance.RoomLabel(no, p.RoomType), "Room ")
}

// performanceDetails reads the month's people and bills for the PDF.
func (a *Admin) performanceDetails(ctx context.Context, s scope, month string) (*perfDetails, error) {
	now := time.Now().UTC()
	window, err := bs.PeriodBounds(month)
	if err != nil {
		return nil, err
	}
	end := window.End
	if end.After(now) {
		end = now
	}
	inWindow := bson.D{{Key: "$gte", Value: window.Start}, {Key: "$lte", Value: end}}
	var (
		bills []struct {
			Resident bson.ObjectID `bson:"residentId"`
			Total    float64       `bson:"totalAmount"`
			Paid     float64       `bson:"paidAmount"`
			Method   *string       `bson:"method"`
			PaidDate *time.Time    `bson:"paidDate"`
		}
		owing []struct {
			Resident bson.ObjectID `bson:"_id"`
			Owed     float64       `bson:"owed"`
			Bills    int64         `bson:"bills"`
			Oldest   *string       `bson:"oldest"`
		}
		events []struct {
			ID       bson.ObjectID  `bson:"_id"`
			Amount   float64        `bson:"amount"`
			Provider string         `bson:"provider"`
			Resident *bson.ObjectID `bson:"residentId"`
			At       time.Time      `bson:"settledAt"`
		}
		arrived    []perfPerson
		checklists []struct {
			Resident bson.ObjectID `bson:"residentId"`
			At       *time.Time    `bson:"completedAt"`
		}
		done       []bson.ObjectID
		hostels    []hostelBeds
		complaints []struct {
			Title    string     `bson:"title"`
			Category string     `bson:"category"`
			Status   string     `bson:"status"`
			At       *time.Time `bson:"createdAt"`
			Due      time.Time  `bson:"slaDueAt"`
		}
		repairs []struct {
			Title    string     `bson:"title"`
			Category string     `bson:"category"`
			Status   string     `bson:"status"`
			Priority string     `bson:"priority"`
			At       *time.Time `bson:"createdAt"`
		}
	)
	find := func(out any, coll string, filter bson.D, sortBy bson.D) func(context.Context) error {
		return func(ctx context.Context) error {
			cur, err := a.DB.Collection(coll).Find(ctx, filter, options.Find().SetSort(sortBy))
			if err != nil {
				return err
			}
			return cur.All(ctx, out)
		}
	}
	err = all(ctx,
		func(ctx context.Context) error {
			cur, err := a.invoices(ctx, ledgerOf(s).forPeriod(month).join(finance.JoinBalance|finance.JoinSettled).stages())
			if err != nil {
				return err
			}
			return cur.All(ctx, &bills)
		},
		func(ctx context.Context) error {
			cur, err := a.invoices(ctx, ledgerOf(s).join(finance.JoinBalance).stages(
				bson.D{{Key: "$match", Value: bson.D{{Key: "$expr", Value: bson.D{{Key: "$gt", Value: bson.A{"$totalAmount", "$paidAmount"}}}}}}},
				bson.D{{Key: "$group", Value: bson.D{{Key: "_id", Value: "$residentId"},
					{Key: "owed", Value: bson.D{{Key: "$sum", Value: bson.D{{Key: "$subtract", Value: bson.A{"$totalAmount", "$paidAmount"}}}}}},
					{Key: "bills", Value: bson.D{{Key: "$sum", Value: 1}}},
					{Key: "oldest", Value: bson.D{{Key: "$min", Value: "$period"}}}}}},
				bson.D{{Key: "$sort", Value: bson.D{{Key: "owed", Value: -1}}}}))
			if err != nil {
				return err
			}
			return cur.All(ctx, &owing)
		},
		find(&events, "paymentevents", s.with(bson.E{Key: "direction", Value: "CREDIT"}, bson.E{Key: "status", Value: "SETTLED"}, bson.E{Key: "settledAt", Value: inWindow}), bson.D{{Key: "settledAt", Value: 1}}),
		find(&arrived, "residents", s.live(bson.E{Key: "moveInDate", Value: inWindow}), bson.D{{Key: "moveInDate", Value: 1}}),
		find(&checklists, "moveoutchecklists", s.with(bson.E{Key: "completedAt", Value: inWindow}), bson.D{{Key: "completedAt", Value: 1}}),
		func(ctx context.Context) error {
			return a.DB.Collection("moveoutchecklists").Distinct(ctx, "residentId", s.with(bson.E{Key: "completedAt", Value: bson.D{{Key: "$ne", Value: nil}}})).Decode(&done)
		},
		a.hostels(&hostels, s.ids),
		find(&complaints, "complaints", s.with(bson.E{Key: "status", Value: openStatuses}), bson.D{{Key: "slaDueAt", Value: 1}}),
		find(&repairs, "maintenancerequests", s.live(bson.E{Key: "status", Value: bson.D{{Key: "$nin", Value: bson.A{"COMPLETED", "CANCELLED"}}}}), bson.D{{Key: "createdAt", Value: 1}}),
	)
	if err != nil {
		return nil, err
	}
	if done == nil {
		done = []bson.ObjectID{}
	}
	var leftByStatus []perfPerson
	if err := find(&leftByStatus, "residents", s.live(bson.E{Key: "_id", Value: bson.D{{Key: "$nin", Value: done}}}, bson.E{Key: "status", Value: "MOVED_OUT"}, bson.E{Key: "updatedAt", Value: inWindow}), bson.D{{Key: "updatedAt", Value: 1}})(ctx); err != nil {
		return nil, err
	}

	// Everyone the lists name, read once.
	want := map[bson.ObjectID]bool{}
	for _, b := range bills {
		want[b.Resident] = true
	}
	for _, o := range owing {
		want[o.Resident] = true
	}
	for _, e := range events {
		if e.Resident != nil {
			want[*e.Resident] = true
		}
	}
	for _, c := range checklists {
		want[c.Resident] = true
	}
	people := map[bson.ObjectID]perfPerson{}
	if len(want) > 0 {
		ids := make(bson.A, 0, len(want))
		for id := range want {
			ids = append(ids, id)
		}
		var found []perfPerson
		if err := find(&found, "residents", bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}}, bson.D{})(ctx); err != nil {
			return nil, err
		}
		for _, p := range found {
			people[p.ID] = p
		}
	}
	person := func(id bson.ObjectID) perfPerson {
		if p, ok := people[id]; ok {
			return p
		}
		return perfPerson{}
	}

	out := &perfDetails{Rent: []perfRent{}, Received: []perfReceived{}, Owing: []perfOwing{}, MovedIn: []perfMove{}, MovedOut: []perfMove{}, Rooms: []perfRoom{}, Complaints: []perfIssue{}, Repairs: []perfIssue{}}

	byResident := map[bson.ObjectID]*perfRent{}
	order := []bson.ObjectID{}
	for _, b := range bills {
		row := byResident[b.Resident]
		if row == nil {
			p := person(b.Resident)
			row = &perfRent{Name: p.name(), Room: p.room()}
			byResident[b.Resident] = row
			order = append(order, b.Resident)
		}
		row.Billed += b.Total
		row.Paid += b.Paid
		if b.PaidDate != nil && (row.PaidOn == nil || b.PaidDate.After(*row.PaidOn)) {
			row.PaidOn = b.PaidDate
			if b.Method != nil {
				row.Method = *b.Method
			}
		}
	}
	for _, id := range order {
		out.Rent = append(out.Rent, *byResident[id])
	}
	// Who still owes first, the most first; then by name.
	sort.SliceStable(out.Rent, func(i, j int) bool {
		oi, oj := out.Rent[i].Billed-out.Rent[i].Paid, out.Rent[j].Billed-out.Rent[j].Paid
		if oi != oj {
			return oi > oj
		}
		return out.Rent[i].Name < out.Rent[j].Name
	})

	if len(events) > 0 {
		ids := make(bson.A, len(events))
		for i, e := range events {
			ids[i] = e.ID
		}
		var receipts []struct {
			Event  bson.ObjectID `bson:"eventId"`
			Number string        `bson:"receiptNumber"`
		}
		if err := find(&receipts, "receipts", bson.D{{Key: "eventId", Value: bson.D{{Key: "$in", Value: ids}}}, {Key: "voidedAt", Value: nil}}, bson.D{})(ctx); err != nil {
			return nil, err
		}
		numbers := map[bson.ObjectID]string{}
		for _, r := range receipts {
			numbers[r.Event] = r.Number
		}
		for _, e := range events {
			row := perfReceived{At: e.At, Amount: e.Amount, Method: e.Provider, Receipt: numbers[e.ID], Name: "-"}
			if e.Resident != nil {
				p := person(*e.Resident)
				row.Name, row.Room = p.name(), p.room()
			}
			out.Received = append(out.Received, row)
		}
	}

	for _, o := range owing {
		p := person(o.Resident)
		row := perfOwing{Name: p.name(), Room: p.room(), Owed: o.Owed, Bills: o.Bills}
		if o.Oldest != nil {
			row.Oldest = *o.Oldest
		}
		out.Owing = append(out.Owing, row)
	}

	for _, p := range arrived {
		out.MovedIn = append(out.MovedIn, perfMove{At: p.MoveIn, Name: p.name(), Room: p.room()})
	}
	for _, c := range checklists {
		p := person(c.Resident)
		out.MovedOut = append(out.MovedOut, perfMove{At: c.At, Name: p.name(), Room: p.room()})
	}
	for _, p := range leftByStatus {
		out.MovedOut = append(out.MovedOut, perfMove{Name: p.name(), Room: p.room()})
	}

	for _, h := range hostels {
		for _, r := range h.Rooms {
			beds := r.BedsPerRoom * r.Rooms
			row := perfRoom{Type: "Unknown", Rooms: r.Rooms, Beds: beds, Free: r.VacantBeds, Occupied: max(beds-r.VacantBeds, 0)}
			if r.RoomType != nil && *r.RoomType != "" {
				row.Type = *r.RoomType
			}
			if len(hostels) > 1 {
				row.Hostel = h.Name
			}
			out.Rooms = append(out.Rooms, row)
		}
	}

	for _, c := range complaints {
		out.Complaints = append(out.Complaints, perfIssue{At: c.At, Title: c.Title, Category: c.Category, Status: c.Status, Late: c.Due.Before(now)})
	}
	for _, r := range repairs {
		out.Repairs = append(out.Repairs, perfIssue{At: r.At, Title: r.Title, Category: r.Category, Status: r.Status, Priority: r.Priority})
	}
	return out, nil
}

// withDetails adds the PDF's lists to a report Performance built, for the
// month it settled on.
func (a *Admin) withDetails(ctx context.Context, s scope, report ordered.Map) (ordered.Map, error) {
	period, _ := report.Get("period")
	pm, _ := period.(ordered.Map)
	month, _ := pm.Get("month")
	m, _ := month.(string)
	details, err := a.performanceDetails(ctx, s, m)
	if err != nil {
		return nil, err
	}
	return report.Set("details", details), nil
}
