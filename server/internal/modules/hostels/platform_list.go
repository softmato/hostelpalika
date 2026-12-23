package hostels

import (
	"context"
	"regexp"
	"slices"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// The list's server-side reading of the two superadmin hostel pages, so they page
// on the server and their tab counts stay right past one page of hostels.
//
//   - stage is hostel-approval-rules.ts: pending = awaiting our decision, owner =
//     still with the owner (KYC unsent or sent back, an older draft never
//     submitted or asked for more), approved (published too), rejected. Support
//     adds live = approved or published and not suspended, and suspended = by
//     status or by a plan suspension that has started, its grace days included.
//   - billable is Subscriptions: approved, published or suspended main hostels.
//   - plan is a Subscriptions tab, read from the hostel's plan as it stands
//     (standingOf on that page), only with billable.
//
// Counts ignore stage, plan, search and city, so the tiles and tabs stay put
// while the reviewer narrows the table.

const expiringWithin = 14 * 24 * time.Hour

type listFilter struct {
	Archived       bool
	Status, Verify *string
	Stage, Plan    *string
	Billable       bool
	Search, City   *string
	Now            time.Time
	Skip, Limit    int
}

type listResult struct {
	IDs      []bson.ObjectID
	Total    int
	Stages   map[string]int
	Access   map[string]int
	Plans    map[string]int
	Cities   []string
	Branches map[bson.ObjectID]int
}

var (
	undecided = bson.D{{Key: "$in", Value: bson.A{"$status", bson.A{"DRAFT", "PENDING_APPROVAL"}}}}
	isDate    = func(path string) bson.D {
		return bson.D{{Key: "$eq", Value: bson.A{bson.D{{Key: "$type", Value: path}}, "date"}}}
	}
	eq = func(a, b any) bson.D { return bson.D{{Key: "$eq", Value: bson.A{a, b}}} }
)

// stageExpr is isWithOwner / isAwaitingDecision / isApproved, over the hostel and
// its newest application ($_app).
func stageExpr() bson.D {
	app := bson.D{{Key: "$ifNull", Value: bson.A{bson.D{{Key: "$first", Value: "$_app.status"}}, ""}}}
	withOwner := bson.D{{Key: "$cond", Value: bson.A{
		eq("$kyc.required", true),
		bson.D{{Key: "$ne", Value: bson.A{bson.D{{Key: "$ifNull", Value: bson.A{"$kyc.status", "DRAFT"}}}, "SUBMITTED"}}},
		bson.D{{Key: "$or", Value: bson.A{
			eq(app, "NEEDS_MORE_INFO"),
			bson.D{{Key: "$and", Value: bson.A{eq("$status", "DRAFT"), bson.D{{Key: "$ne", Value: bson.A{app, "PENDING"}}}}}},
		}}},
	}}}
	return bson.D{{Key: "$switch", Value: bson.D{{Key: "branches", Value: bson.A{
		bson.D{{Key: "case", Value: bson.D{{Key: "$and", Value: bson.A{undecided, withOwner}}}}, {Key: "then", Value: "owner"}},
		bson.D{{Key: "case", Value: undecided}, {Key: "then", Value: "pending"}},
		bson.D{{Key: "case", Value: bson.D{{Key: "$in", Value: bson.A{"$status", bson.A{"APPROVED", "PUBLISHED"}}}}}, {Key: "then", Value: "approved"}},
		bson.D{{Key: "case", Value: eq("$status", "REJECTED")}, {Key: "then", Value: "rejected"}},
	}}, {Key: "default", Value: "other"}}}}
}

// planTabExpr is standingOf on the Subscriptions page folded into its tabs:
// active (ACTIVE, LIFETIME), attention (DUE, EXPIRED, UNPAID), free (TRIAL,
// FREE), none (no plan, CANCELLED). $_plan is the hostel's plan row.
func planTabExpr(now time.Time) bson.D {
	cpe := "$_plan.currentPeriodEnd"
	future := func(path string) bson.D {
		return bson.D{{Key: "$and", Value: bson.A{isDate(path), bson.D{{Key: "$gt", Value: bson.A{path, now}}}}}}
	}
	within := func(path string) bson.D {
		return bson.D{{Key: "$and", Value: bson.A{isDate(path), bson.D{{Key: "$lte", Value: bson.A{cpe, path}}}}}}
	}
	when := func(c any, then string) bson.D { return bson.D{{Key: "case", Value: c}, {Key: "then", Value: then}} }
	status := "$_plan.status"
	active := bson.D{{Key: "$switch", Value: bson.D{{Key: "branches", Value: bson.A{
		when(bson.D{{Key: "$not", Value: bson.A{future(cpe)}}}, "attention"),
		when(within("$_plan.trialEndsAt"), "free"),
		when(within("$_plan.freeUntil"), "free"),
	}}, {Key: "default", Value: "active"}}}}
	return bson.D{{Key: "$switch", Value: bson.D{{Key: "branches", Value: bson.A{
		when(eq(bson.D{{Key: "$type", Value: "$_plan"}}, "missing"), "none"),
		when(eq("$_plan.lifetime", true), "active"),
		when(eq(status, "CANCELLED"), "none"),
		when(eq(status, "PAST_DUE"), "attention"),
		bson.D{{Key: "case", Value: eq(status, "ACTIVE")}, {Key: "then", Value: active}},
		when(eq(status, "EXPIRED"), "attention"),
		when(future("$_plan.freeUntil"), "free"),
		when(future("$_plan.trialEndsAt"), "free"),
	}}, {Key: "default", Value: "attention"}}}}
}

// suspendedExpr is Suspension.Stage(now) != "": started, with a grace end.
func suspendedExpr(now time.Time) bson.D {
	return bson.D{{Key: "$and", Value: bson.A{isDate("$suspension.startedAt"), isDate("$suspension.graceEndsAt"),
		bson.D{{Key: "$lte", Value: bson.A{"$suspension.startedAt", now}}}}}}
}

// accessExpr is live / suspended, read after $_stage.
func accessExpr(now time.Time) bson.D {
	return bson.D{{Key: "$switch", Value: bson.D{{Key: "branches", Value: bson.A{
		bson.D{{Key: "case", Value: bson.D{{Key: "$or", Value: bson.A{eq("$status", "SUSPENDED"), suspendedExpr(now)}}}}, {Key: "then", Value: "suspended"}},
		bson.D{{Key: "case", Value: eq("$_stage", "approved")}, {Key: "then", Value: "live"}},
	}}, {Key: "default", Value: "other"}}}}
}

// suspendedQuery is suspendedExpr as a $match.
func suspendedQuery(now time.Time) bson.D {
	return bson.D{{Key: "suspension.startedAt", Value: bson.D{{Key: "$lte", Value: now}}}, {Key: "suspension.graceEndsAt", Value: bson.D{{Key: "$type", Value: "date"}}}}
}

func (f listFilter) pipeline() bson.A {
	base := bson.D{{Key: "isDeleted", Value: f.Archived}}
	if f.Status != nil {
		base = append(base, bson.E{Key: "status", Value: *f.Status})
	}
	if f.Verify != nil {
		base = append(base, bson.E{Key: "verificationStatus", Value: *f.Verify})
	}
	if f.Billable {
		base = append(base, bson.E{Key: "parentHostelId", Value: nil}, bson.E{Key: "$or", Value: bson.A{
			bson.D{{Key: "status", Value: bson.D{{Key: "$in", Value: bson.A{"APPROVED", "PUBLISHED", "SUSPENDED"}}}}},
			suspendedQuery(f.Now),
		}})
	}
	// Only what the stage, tabs, search and sort read: $facet holds every matched
	// row in memory, and the page's rows are read whole afterwards (pageRows).
	keep := bson.D{}
	for _, k := range []string{"createdAt", "status", "kyc.required", "kyc.status", "name", "slug", "location.area", "location.city", "suspension.startedAt", "suspension.graceEndsAt"} {
		keep = append(keep, bson.E{Key: k, Value: 1})
	}
	p := bson.A{
		bson.D{{Key: "$match", Value: base}},
		bson.D{{Key: "$project", Value: keep}},
		bson.D{{Key: "$lookup", Value: bson.D{{Key: "from", Value: "hostelapplications"}, {Key: "localField", Value: "_id"}, {Key: "foreignField", Value: "hostelId"},
			{Key: "pipeline", Value: bson.A{
				bson.D{{Key: "$match", Value: bson.D{{Key: "isDeleted", Value: false}}}},
				bson.D{{Key: "$sort", Value: bson.D{{Key: "createdAt", Value: -1}}}},
				bson.D{{Key: "$limit", Value: 1}},
				bson.D{{Key: "$project", Value: bson.D{{Key: "_id", Value: 0}, {Key: "status", Value: 1}}}},
			}}, {Key: "as", Value: "_app"}}}},
		bson.D{{Key: "$addFields", Value: bson.D{{Key: "_stage", Value: stageExpr()}}}},
		bson.D{{Key: "$addFields", Value: bson.D{{Key: "_access", Value: accessExpr(f.Now)}}}},
	}
	narrow := bson.D{}
	if f.Stage != nil {
		field := "_stage"
		if *f.Stage == "live" || *f.Stage == "suspended" {
			field = "_access"
		}
		narrow = append(narrow, bson.E{Key: field, Value: *f.Stage})
	}
	if f.City != nil && *f.City != "" {
		narrow = append(narrow, bson.E{Key: "location.city", Value: *f.City})
	}
	searchIn := []string{"name", "slug", "location.area", "location.city"}
	facets := bson.D{
		{Key: "stages", Value: bson.A{bson.D{{Key: "$group", Value: bson.D{{Key: "_id", Value: "$_stage"}, {Key: "n", Value: bson.D{{Key: "$sum", Value: 1}}}}}}}},
		{Key: "access", Value: bson.A{bson.D{{Key: "$group", Value: bson.D{{Key: "_id", Value: "$_access"}, {Key: "n", Value: bson.D{{Key: "$sum", Value: 1}}}}}}}},
		{Key: "cities", Value: bson.A{bson.D{{Key: "$group", Value: bson.D{{Key: "_id", Value: "$location.city"}}}}}},
	}
	if f.Billable {
		p = append(p,
			bson.D{{Key: "$lookup", Value: bson.D{{Key: "from", Value: "hostelsubscriptions"}, {Key: "localField", Value: "_id"}, {Key: "foreignField", Value: "hostelId"}, {Key: "as", Value: "_plan"}}}},
			bson.D{{Key: "$addFields", Value: bson.D{{Key: "_plan", Value: bson.D{{Key: "$first", Value: "$_plan"}}}}}},
			bson.D{{Key: "$addFields", Value: bson.D{
				{Key: "_tab", Value: planTabExpr(f.Now)},
				{Key: "_suspended", Value: suspendedExpr(f.Now)},
				// An ACTIVE paid period that runs out within the fortnight.
				{Key: "_expiring", Value: bson.D{{Key: "$and", Value: bson.A{
					eq("$_plan.status", "ACTIVE"), bson.D{{Key: "$ne", Value: bson.A{"$_plan.lifetime", true}}},
					isDate("$_plan.currentPeriodEnd"), bson.D{{Key: "$gt", Value: bson.A{"$_plan.currentPeriodEnd", f.Now}}},
					bson.D{{Key: "$lt", Value: bson.A{"$_plan.currentPeriodEnd", f.Now.Add(expiringWithin)}}},
					bson.D{{Key: "$not", Value: bson.A{bson.D{{Key: "$and", Value: bson.A{isDate("$_plan.trialEndsAt"), bson.D{{Key: "$lte", Value: bson.A{"$_plan.currentPeriodEnd", "$_plan.trialEndsAt"}}}}}}}}},
					bson.D{{Key: "$not", Value: bson.A{bson.D{{Key: "$and", Value: bson.A{isDate("$_plan.freeUntil"), bson.D{{Key: "$lte", Value: bson.A{"$_plan.currentPeriodEnd", "$_plan.freeUntil"}}}}}}}}},
				}}}},
			}}},
		)
		searchIn = append(searchIn, "_plan.planName")
		if f.Plan != nil {
			if *f.Plan == "suspended" {
				narrow = append(narrow, bson.E{Key: "_suspended", Value: true})
			} else {
				narrow = append(narrow, bson.E{Key: "_tab", Value: *f.Plan})
			}
		}
		count := func(cond bson.D) bson.D {
			return bson.D{{Key: "$sum", Value: bson.D{{Key: "$cond", Value: bson.A{cond, 1, 0}}}}}
		}
		facets = append(facets, bson.E{Key: "plans", Value: bson.A{bson.D{{Key: "$group", Value: bson.D{{Key: "_id", Value: nil},
			{Key: "active", Value: count(eq("$_tab", "active"))}, {Key: "attention", Value: count(eq("$_tab", "attention"))},
			{Key: "expiring", Value: count(eq("$_expiring", true))}, {Key: "free", Value: count(eq("$_tab", "free"))},
			{Key: "none", Value: count(eq("$_tab", "none"))}, {Key: "suspended", Value: count(eq("$_suspended", true))},
		}}}}})
	}
	if f.Search != nil && *f.Search != "" {
		re := bson.Regex{Pattern: regexp.QuoteMeta(*f.Search), Options: "i"}
		or := bson.A{}
		for _, path := range searchIn {
			or = append(or, bson.D{{Key: path, Value: re}})
		}
		narrow = append(narrow, bson.E{Key: "$or", Value: or})
	}
	facets = append(facets,
		bson.E{Key: "rows", Value: bson.A{
			bson.D{{Key: "$match", Value: narrow}},
			// _id breaks createdAt ties, so a row never shows on two pages or none.
			bson.D{{Key: "$sort", Value: bson.D{{Key: "createdAt", Value: -1}, {Key: "_id", Value: -1}}}},
			bson.D{{Key: "$skip", Value: f.Skip}},
			bson.D{{Key: "$limit", Value: f.Limit}},
			bson.D{{Key: "$project", Value: bson.D{{Key: "_id", Value: 1}}}},
		}},
		bson.E{Key: "total", Value: bson.A{bson.D{{Key: "$match", Value: narrow}}, bson.D{{Key: "$count", Value: "n"}}}},
	)
	return append(p, bson.D{{Key: "$facet", Value: facets}})
}

func (p *Platform) runList(ctx context.Context, f listFilter) (*listResult, error) {
	cur, err := p.DB.Collection("hostels").Aggregate(ctx, f.pipeline())
	if err != nil {
		return nil, err
	}
	type tally []struct {
		ID string `bson:"_id"`
		N  int    `bson:"n"`
	}
	var out []struct {
		Stages tally `bson:"stages"`
		Access tally `bson:"access"`
		Cities []struct {
			ID *string `bson:"_id"`
		} `bson:"cities"`
		Plans []map[string]any `bson:"plans"`
		Rows  []struct {
			ID bson.ObjectID `bson:"_id"`
		} `bson:"rows"`
		Total []struct {
			N int `bson:"n"`
		} `bson:"total"`
	}
	if err := cur.All(ctx, &out); err != nil {
		return nil, err
	}
	res := &listResult{Stages: map[string]int{}, Access: map[string]int{}, Cities: []string{}, Branches: map[bson.ObjectID]int{}}
	if len(out) == 0 {
		return res, nil
	}
	o := out[0]
	for _, s := range o.Stages {
		res.Stages[s.ID] += s.N
	}
	for _, a := range o.Access {
		res.Access[a.ID] += a.N
	}
	for _, c := range o.Cities {
		if c.ID != nil && *c.ID != "" {
			res.Cities = append(res.Cities, *c.ID)
		}
	}
	slices.Sort(res.Cities)
	if len(o.Total) > 0 {
		res.Total = o.Total[0].N
	}
	for _, r := range o.Rows {
		res.IDs = append(res.IDs, r.ID)
	}
	if f.Billable {
		res.Plans = map[string]int{}
		if len(o.Plans) > 0 {
			for _, k := range []string{"active", "attention", "expiring", "free", "none", "suspended"} {
				res.Plans[k] = toInt(o.Plans[0][k])
			}
		}
		if res.Branches, err = p.liveBranches(ctx, res.IDs); err != nil {
			return nil, err
		}
	}
	return res, nil
}

func toInt(v any) int {
	switch n := v.(type) {
	case int32:
		return int(n)
	case int64:
		return int(n)
	case float64:
		return int(n)
	}
	return 0
}

// liveBranches counts each main hostel's approved or published branches: a
// branch bills to its main hostel.
func (p *Platform) liveBranches(ctx context.Context, mains []bson.ObjectID) (map[bson.ObjectID]int, error) {
	out := map[bson.ObjectID]int{}
	if len(mains) == 0 {
		return out, nil
	}
	cur, err := p.DB.Collection("hostels").Aggregate(ctx, bson.A{
		bson.D{{Key: "$match", Value: bson.D{{Key: "parentHostelId", Value: bson.D{{Key: "$in", Value: mains}}}, {Key: "isDeleted", Value: false},
			{Key: "status", Value: bson.D{{Key: "$in", Value: bson.A{"APPROVED", "PUBLISHED"}}}}}}},
		bson.D{{Key: "$group", Value: bson.D{{Key: "_id", Value: "$parentHostelId"}, {Key: "n", Value: bson.D{{Key: "$sum", Value: 1}}}}}},
	})
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID bson.ObjectID `bson:"_id"`
		N  int           `bson:"n"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	for _, r := range rows {
		out[r.ID] = r.N
	}
	return out, nil
}

// pageRows reads the page's hostels whole, in the page's order.
func (p *Platform) pageRows(ctx context.Context, ids []bson.ObjectID) ([]bson.Raw, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	cur, err := p.DB.Collection("hostels").Find(ctx, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}}, options.Find())
	if err != nil {
		return nil, err
	}
	var raws []bson.Raw
	if err := cur.All(ctx, &raws); err != nil {
		return nil, err
	}
	by := make(map[bson.ObjectID]bson.Raw, len(raws))
	for _, r := range raws {
		id, _ := hostelDoc{r}.oid("_id")
		by[id] = r
	}
	rows := make([]bson.Raw, 0, len(ids))
	for _, id := range ids {
		if r, ok := by[id]; ok {
			rows = append(rows, r)
		}
	}
	return rows, nil
}

func (r *listResult) countsMap() ordered.Map {
	all := 0
	for _, n := range r.Stages {
		all += n
	}
	return ordered.Map{{Key: "all", Value: all}, {Key: "approved", Value: r.Stages["approved"]}, {Key: "live", Value: r.Access["live"]},
		{Key: "owner", Value: r.Stages["owner"]}, {Key: "pending", Value: r.Stages["pending"]}, {Key: "rejected", Value: r.Stages["rejected"]},
		{Key: "suspended", Value: r.Access["suspended"]}}
}

func (r *listResult) plansMap() ordered.Map {
	return ordered.Map{{Key: "active", Value: r.Plans["active"]}, {Key: "attention", Value: r.Plans["attention"]}, {Key: "expiring", Value: r.Plans["expiring"]},
		{Key: "free", Value: r.Plans["free"]}, {Key: "none", Value: r.Plans["none"]}, {Key: "suspended", Value: r.Plans["suspended"]}}
}
