package hostels

import (
	"context"
	"errors"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

const overallSlug = "overall"

func branchErr(status int, code, message string) error {
	return httpx.NewError(status, code, message, nil)
}

func openFirst() error { return branchErr(422, "HOSTEL_SCOPE_REQUIRED", "Open a hostel first.") }

// mainHostelOf is the route's own helper: the caller's open hostel, or its main hostel.
func (a *Admin) mainHostelOf(ctx context.Context, p *authz.Principal) (string, error) {
	if len(p.HostelIDs) == 0 || p.HostelIDs[0] == "" {
		return "", openFirst()
	}
	id, err := httpx.OID(p.HostelIDs[0], "hostel id")
	if err != nil {
		return "", err
	}
	main, err := a.billingHostel(ctx, id)
	return main.Hex(), err
}

func (a *Admin) billingHostel(ctx context.Context, id bson.ObjectID) (bson.ObjectID, error) {
	var h struct {
		Parent *bson.ObjectID `bson:"parentHostelId"`
	}
	err := a.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: id}}, options.FindOne().SetProjection(bson.D{{Key: "parentHostelId", Value: 1}})).Decode(&h)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return id, err
	}
	if h.Parent != nil {
		return *h.Parent, nil
	}
	return id, nil
}

type allowanceOut struct {
	Active   bool  `json:"active"`
	Cap      int   `json:"cap"`
	PlanName any   `json:"planName"`
	Used     int64 `json:"used"`
}

// catalog is the live plans section.
func (a *Admin) catalog(ctx context.Context) (plans.Catalog, error) {
	var catalog plans.Catalog
	raw, err := a.Config.Section(ctx, "plans")
	if err != nil {
		return catalog, err
	}
	err = platformconfig.Decode(raw, &catalog)
	return catalog, err
}

func (a *Admin) countBranches(ctx context.Context, main bson.ObjectID) (int64, error) {
	return a.DB.Collection("hostels").CountDocuments(ctx, bson.D{{Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}, {Key: "parentHostelId", Value: main}, {Key: "status", Value: bson.D{{Key: "$ne", Value: "REJECTED"}}}})
}

// allowance is getBranchAllowance.
func (a *Admin) allowance(ctx context.Context, main bson.ObjectID) (allowanceOut, error) {
	state, err := a.Billing.State(ctx, main)
	if err != nil {
		return allowanceOut{}, err
	}
	out := allowanceOut{PlanName: nil}
	if state != nil {
		out.Active = state.Subscription.Status == "ACTIVE"
		out.PlanName = state.Subscription.PlanName
	}
	catalog, err := a.catalog(ctx)
	if err != nil {
		return out, err
	}
	plan, trial, err := billing.BranchPlan(ctx, a.DB, catalog, main, time.Now())
	if err != nil {
		return out, err
	}
	if plan != nil {
		out.Cap = plan.MaxBranches
	}
	// The trial is everything in Max, branches included, before any plan is paid.
	if trial {
		out.Active = true
		if plan != nil {
			out.PlanName = plan.Name + " trial"
		}
	}
	out.Used, err = a.countBranches(ctx, main)
	return out, err
}

func coverOf(raw bson.Raw) any {
	if photos, ok := raw.Lookup("photos").ArrayOK(); ok {
		if u := ExteriorPhoto(bson.Raw(photos)); u != nil {
			return *u
		}
	}
	return nil
}

func strField(raw bson.Raw, path ...string) string { return rawStr(raw.Lookup(path...), "") }

type branchRow struct {
	Area      string `json:"area"`
	Label     string `json:"branchLabel"`
	City      string `json:"city"`
	CoverURL  any    `json:"coverUrl"`
	CreatedAt any    `json:"createdAt"`
	ID        string `json:"id"`
	Name      string `json:"name"`
	Slug      string `json:"slug"`
	Status    string `json:"status"`
}

type mainRow struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Slug      string `json:"slug"`
	Status    string `json:"status"`
	Area      string `json:"area"`
	Label     string `json:"branchLabel"`
	City      string `json:"city"`
	CoverURL  any    `json:"coverUrl"`
	PanNumber any    `json:"panNumber"`
}

type branchListOut struct {
	Allowance allowanceOut `json:"allowance"`
	Branches  []branchRow  `json:"branches"`
	Main      mainRow      `json:"main"`
}

func (a *Admin) branchList(c *gin.Context) {
	p := authz.From(c)
	mainID, err := a.mainHostelOf(c, p)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	main, err := ResolveOwned(c, a.DB, mainID, p.OwnerUserID())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	cur, err := a.DB.Collection("hostels").Find(c, bson.D{{Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}, {Key: "parentHostelId", Value: main.ID}},
		options.Find().SetSort(bson.D{{Key: "createdAt", Value: 1}}).SetLimit(200).SetProjection(bson.D{{Key: "branchLabel", Value: 1}, {Key: "name", Value: 1}, {Key: "slug", Value: 1}, {Key: "status", Value: 1},
			{Key: "location.area", Value: 1}, {Key: "location.city", Value: 1}, {Key: "photos.kind", Value: 1}, {Key: "photos.url", Value: 1}, {Key: "createdAt", Value: 1}}))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var rows []bson.Raw
	if err := cur.All(c, &rows); err != nil {
		httpx.Fail(c, err)
		return
	}
	allowance, err := a.allowance(c, main.ID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var pan bson.Raw
	err = a.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: main.ID}}, options.FindOne().SetProjection(bson.D{{Key: "branchLabel", Value: 1}, {Key: "panNumber", Value: 1}, {Key: "location", Value: 1}, {Key: "photos.kind", Value: 1}, {Key: "photos.url", Value: 1}})).Decode(&pan)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		httpx.Fail(c, err)
		return
	}
	out := branchListOut{Allowance: allowance, Branches: []branchRow{}}
	for _, r := range rows {
		id, _ := r.Lookup("_id").ObjectIDOK()
		out.Branches = append(out.Branches, branchRow{strField(r, "location", "area"), strField(r, "branchLabel"), strField(r, "location", "city"), coverOf(r), rawDate(r.Lookup("createdAt")), id.Hex(),
			strField(r, "name"), strField(r, "slug"), strField(r, "status")})
	}
	var panOut any
	if s, ok := pan.Lookup("panNumber").StringValueOK(); ok {
		panOut = s
	}
	out.Main = mainRow{main.ID.Hex(), main.Name, main.Slug, main.Status, strField(pan, "location", "area"), strField(pan, "branchLabel"), strField(pan, "location", "city"), coverOf(pan), panOut}
	httpx.OK(c, out, "Branches loaded")
}

func (a *Admin) branchDetails(c *gin.Context) {
	p := authz.From(c)
	if len(p.HostelIDs) == 0 || p.HostelIDs[0] == "" {
		httpx.Fail(c, openFirst())
		return
	}
	mainID, err := a.mainHostelOf(c, p)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	main, err := ResolveOwned(c, a.DB, mainID, p.OwnerUserID())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	notFound := branchErr(404, "HOSTEL_NOT_FOUND", "Branch not found.")
	branchID, err := bson.ObjectIDFromHex(c.Param("branchId"))
	if err != nil {
		httpx.Fail(c, notFound)
		return
	}
	var h bson.Raw
	err = a.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: branchID}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}},
		{Key: "$or", Value: bson.A{bson.D{{Key: "_id", Value: main.ID}}, bson.D{{Key: "parentHostelId", Value: main.ID}}}}}).Decode(&h)
	if errors.Is(err, mongo.ErrNoDocuments) {
		httpx.Fail(c, notFound)
		return
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	dcur, err := a.DB.Collection("hosteldocuments").Find(c, bson.D{{Key: "hostelId", Value: branchID}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}},
		options.Find().SetProjection(bson.D{{Key: "documentType", Value: 1}, {Key: "status", Value: 1}, {Key: "rejectionReason", Value: 1}}).SetLimit(100))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var docs []bson.Raw
	if err := dcur.All(c, &docs); err != nil {
		httpx.Fail(c, err)
		return
	}
	saved := SerializeHostel(h, time.Now())
	photos := []any{}
	if arr, ok := h.Lookup("photos").ArrayOK(); ok {
		vals, _ := arr.Values()
		for _, pv := range vals {
			ph, ok := pv.DocumentOK()
			if !ok {
				continue
			}
			url := rawStr(ph.Lookup("url"), "")
			asset := rawID(ph.Lookup("fileAssetId"))
			if url == "" {
				if id, ok := asset.(string); ok {
					url = "/api/v1/files/" + id + "/url"
				}
			}
			photos = append(photos, ordered.Map{{Key: "alt", Value: rawStr(ph.Lookup("alt"), "")}, {Key: "fileAssetId", Value: asset}, {Key: "id", Value: rawID(ph.Lookup("_id"))},
				{Key: "kind", Value: rawStr(ph.Lookup("kind"), "INTERIOR")}, {Key: "mediumUrl", Value: rawStr(ph.Lookup("mediumUrl"), "")}, {Key: "roomType", Value: rawStr(ph.Lookup("roomType"), "")}, {Key: "url", Value: url}})
		}
	}
	rooms := []any{}
	if arr, ok := h.Lookup("roomConfigurations").ArrayOK(); ok {
		vals, _ := arr.Values()
		for _, rv := range vals {
			r, ok := rv.DocumentOK()
			if !ok {
				continue
			}
			rooms = append(rooms, ordered.Map{{Key: "roomType", Value: passRaw(r.Lookup("roomType"))}, {Key: "rooms", Value: passRaw(r.Lookup("rooms"))}, {Key: "bedsPerRoom", Value: passRaw(r.Lookup("bedsPerRoom"))},
				{Key: "vacantBeds", Value: passRaw(r.Lookup("vacantBeds"))}, {Key: "monthlyRent", Value: passRaw(r.Lookup("monthlyRent"))}, {Key: "securityDeposit", Value: passRaw(r.Lookup("securityDeposit"))},
				{Key: "mealInclusion", Value: passRaw(r.Lookup("mealInclusion"))}})
		}
	}
	saved = saved.Set("photos", photos)
	saved = saved.Set("yearEstablished", orStr(h.Lookup("yearEstablished")))
	saved = saved.Set("securityDeposit", passRaw(h.Lookup("securityDeposit")))
	saved = saved.Set("shortStays", passRaw(h.Lookup("shortStays")))
	saved = saved.Set("roomConfigurations", rooms)
	saved = saved.Set("branchLabel", orStr(h.Lookup("branchLabel")))
	outDocs := []any{}
	for _, d := range docs {
		id, _ := d.Lookup("_id").ObjectIDOK()
		outDocs = append(outDocs, ordered.Map{{Key: "id", Value: id.Hex()}, {Key: "type", Value: passRaw(d.Lookup("documentType"))}, {Key: "status", Value: passRaw(d.Lookup("status"))},
			{Key: "rejectionReason", Value: rawStr(d.Lookup("rejectionReason"), "")}})
	}
	httpx.OK(c, ordered.Map{{Key: "hostel", Value: saved}, {Key: "main", Value: ordered.Map{{Key: "id", Value: main.ID.Hex()}, {Key: "name", Value: main.Name}, {Key: "slug", Value: main.Slug}}},
		{Key: "documents", Value: outDocs}}, "Branch details loaded")
}

// passRaw is `field` as lean + JSON.stringify writes it: absent stays absent.
func passRaw(v bson.RawValue) any {
	if v.Type == 0 {
		return ordered.Undefined
	}
	return ordered.FromBSON(v)
}

// orStr is `hostel.yearEstablished ?? ""`.
func orStr(v bson.RawValue) any {
	if v.Type == 0 || v.Type == bson.TypeNull {
		return ""
	}
	return ordered.FromBSON(v)
}

// ---- names ----

type nameRow struct {
	Area     string `json:"area"`
	City     string `json:"city"`
	Label    string `json:"branchLabel"`
	CoverURL any    `json:"coverUrl"`
	ID       string `json:"id"`
	IsBranch bool   `json:"isBranch"`
	Name     string `json:"name"`
}

type namesOut struct {
	Current any       `json:"current"`
	Hostels []nameRow `json:"hostels"`
}

func (a *Admin) branchNames(c *gin.Context) {
	p := authz.From(c)
	all := p.AllHostelIDs
	if all == nil {
		all = p.HostelIDs
	}
	ids := objectIDs(all)
	var current any
	if len(p.HostelIDs) > 0 {
		current = p.HostelIDs[0]
	}
	if len(ids) == 0 {
		httpx.OK(c, namesOut{current, []nameRow{}}, "Branch names loaded")
		return
	}
	cur, err := a.DB.Collection("hostels").Find(c, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}}, options.Find().SetProjection(bson.D{{Key: "parentHostelId", Value: 1}}))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var own []struct {
		ID     bson.ObjectID  `bson:"_id"`
		Parent *bson.ObjectID `bson:"parentHostelId"`
	}
	if err := cur.All(c, &own); err != nil {
		httpx.Fail(c, err)
		return
	}
	groups := bson.A{}
	for _, h := range own {
		if h.Parent != nil {
			groups = append(groups, *h.Parent)
		} else {
			groups = append(groups, h.ID)
		}
	}
	hcur, err := a.DB.Collection("hostels").Find(c, bson.D{{Key: "$or", Value: bson.A{bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: groups}}}}, bson.D{{Key: "parentHostelId", Value: bson.D{{Key: "$in", Value: groups}}}}}},
		{Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}},
		options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}).SetLimit(500).SetProjection(bson.D{{Key: "branchLabel", Value: 1}, {Key: "location.area", Value: 1}, {Key: "location.city", Value: 1}, {Key: "name", Value: 1}, {Key: "parentHostelId", Value: 1},
			{Key: "photos.kind", Value: 1}, {Key: "photos.url", Value: 1}}))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var rows []bson.Raw
	if err := hcur.All(c, &rows); err != nil {
		httpx.Fail(c, err)
		return
	}
	out := namesOut{current, []nameRow{}}
	for _, r := range rows {
		id, _ := r.Lookup("_id").ObjectIDOK()
		_, isBranch := r.Lookup("parentHostelId").ObjectIDOK()
		out.Hostels = append(out.Hostels, nameRow{strField(r, "location", "area"), strField(r, "location", "city"), strField(r, "branchLabel"), coverOf(r), id.Hex(), isBranch, strField(r, "name")})
	}
	// Main hostel first, then branches in the order they were added.
	sort.SliceStable(out.Hostels, func(i, j int) bool { return !out.Hostels[i].IsBranch && out.Hostels[j].IsBranch })
	httpx.OK(c, out, "Branch names loaded")
}

// ---- summary ----

type summaryRow struct {
	Area             string  `json:"area"`
	City             string  `json:"city"`
	Label            string  `json:"branchLabel"`
	Beds             float64 `json:"beds"`
	Collected        int64   `json:"collected"`
	CoverURL         any     `json:"coverUrl"`
	Due              int64   `json:"due"`
	ID               string  `json:"id"`
	IsBranch         bool    `json:"isBranch"`
	Name             string  `json:"name"`
	OccupancyPercent any     `json:"occupancyPercent"`
	OpenComplaints   int64   `json:"openComplaints"`
	Residents        int64   `json:"residents"`
	Slug             string  `json:"slug"`
	Status           string  `json:"status"`
	// TotalDue is every unpaid bill still open, all months — not just this one.
	TotalDue int64 `json:"totalDue"`
}

type summaryOut struct {
	Hostels []summaryRow `json:"hostels"`
	Period  string       `json:"period"`
}

// countsBy groups one count per hostel in a single aggregate.
func (a *Admin) countsBy(ctx context.Context, coll string, match bson.D) (map[bson.ObjectID]int64, error) {
	cur, err := a.DB.Collection(coll).Aggregate(ctx, bson.A{bson.D{{Key: "$match", Value: match}}, bson.D{{Key: "$group", Value: bson.D{{Key: "_id", Value: "$hostelId"}, {Key: "n", Value: bson.D{{Key: "$sum", Value: 1}}}}}}})
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID bson.ObjectID `bson:"_id"`
		N  int64         `bson:"n"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	out := map[bson.ObjectID]int64{}
	for _, r := range rows {
		out[r.ID] = r.N
	}
	return out, nil
}

// totalsBy is collectionTotals per hostel for one period: the billed sum and the
// settled sum, voided invoices left out.
// totalsBy sums billed, paid and still-open per hostel; period "" is every month.
func (a *Admin) totalsBy(ctx context.Context, ids []bson.ObjectID, period string) (map[bson.ObjectID][3]int64, error) {
	settled := bson.D{{Key: "$ifNull", Value: bson.A{bson.D{{Key: "$arrayElemAt", Value: bson.A{"$balance.settledAmount", 0}}}, 0}}}
	open := bson.D{{Key: "$max", Value: bson.A{0, bson.D{{Key: "$subtract", Value: bson.A{"$totalAmount", settled}}}}}}
	group := bson.D{{Key: "_id", Value: "$hostelId"}, {Key: "dueAmount", Value: bson.D{{Key: "$sum", Value: "$totalAmount"}}}, {Key: "paidAmount", Value: bson.D{{Key: "$sum", Value: settled}}}, {Key: "openAmount", Value: bson.D{{Key: "$sum", Value: open}}}}
	match := bson.D{{Key: "hostelId", Value: bson.D{{Key: "$in", Value: ids}}}, {Key: "status", Value: bson.D{{Key: "$ne", Value: "VOID"}}}}
	if period != "" {
		match = append(match, bson.E{Key: "period", Value: period})
	}
	cur, err := a.DB.Collection("invoices").Aggregate(ctx, bson.A{
		bson.D{{Key: "$match", Value: match}},
		bson.D{{Key: "$lookup", Value: bson.D{{Key: "as", Value: "balance"}, {Key: "foreignField", Value: "invoiceId"}, {Key: "from", Value: "invoicebalances"}, {Key: "localField", Value: "_id"}}}},
		bson.D{{Key: "$group", Value: group}},
	})
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID   bson.ObjectID `bson:"_id"`
		Due  int64         `bson:"dueAmount"`
		Paid int64         `bson:"paidAmount"`
		Open int64         `bson:"openAmount"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	out := map[bson.ObjectID][3]int64{}
	for _, r := range rows {
		out[r.ID] = [3]int64{r.Due, r.Paid, r.Open}
	}
	return out, nil
}

func (a *Admin) summary(c context.Context, p *authz.Principal) (summaryOut, error) {
	all := p.AllHostelIDs
	if all == nil {
		all = p.HostelIDs
	}
	ids := objectIDs(all)
	period, err := bs.CurrentPeriod(time.Now())
	if err != nil {
		return summaryOut{}, err
	}
	if len(ids) == 0 {
		return summaryOut{[]summaryRow{}, period}, nil
	}
	cur, err := a.DB.Collection("hostels").Find(c, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}},
		options.Find().SetProjection(bson.D{{Key: "branchLabel", Value: 1}, {Key: "capacitySummary", Value: 1}, {Key: "location.area", Value: 1}, {Key: "location.city", Value: 1}, {Key: "name", Value: 1}, {Key: "parentHostelId", Value: 1},
			{Key: "photos.kind", Value: 1}, {Key: "photos.url", Value: 1}, {Key: "slug", Value: 1}, {Key: "status", Value: 1}}))
	if err != nil {
		return summaryOut{}, err
	}
	var hostels []bson.Raw
	if err := cur.All(c, &hostels); err != nil {
		return summaryOut{}, err
	}
	found := make([]bson.ObjectID, 0, len(hostels))
	exterior := map[bson.ObjectID]any{}
	for _, h := range hostels {
		id, _ := h.Lookup("_id").ObjectIDOK()
		found = append(found, id)
		exterior[id] = coverOf(h)
	}
	residents, err := a.countsBy(c, "residents", bson.D{{Key: "hostelId", Value: bson.D{{Key: "$in", Value: found}}}, {Key: "isDeleted", Value: false}, {Key: "status", Value: bson.D{{Key: "$ne", Value: "MOVED_OUT"}}}})
	var complaints map[bson.ObjectID]int64
	var money, allTime map[bson.ObjectID][3]int64
	if err == nil {
		complaints, err = a.countsBy(c, "complaints", bson.D{{Key: "hostelId", Value: bson.D{{Key: "$in", Value: found}}}, {Key: "status", Value: bson.D{{Key: "$in", Value: bson.A{"PENDING", "IN_PROGRESS"}}}}})
	}
	if err == nil {
		money, err = a.totalsBy(c, found, period)
	}
	if err == nil {
		allTime, err = a.totalsBy(c, found, "")
	}
	if err != nil {
		return summaryOut{}, err
	}
	rows := make([]summaryRow, 0, len(hostels))
	for _, h := range hostels {
		id, _ := h.Lookup("_id").ObjectIDOK()
		_, isBranch := h.Lookup("parentHostelId").ObjectIDOK()
		beds := rawNum(h.Lookup("capacitySummary", "totalBeds"), 0)
		vacant := rawNum(h.Lookup("capacitySummary", "vacantBeds"), 0)
		var occupancy any
		if beds > 0 {
			occupancy = math.Floor((beds-vacant)/beds*100 + 0.5)
		}
		// A branch shows only its own photo; without one the client draws the branch mark,
		// never the main hostel's building, which read as the branch being that hostel.
		cover := exterior[id]
		m := money[id]
		rows = append(rows, summaryRow{strField(h, "location", "area"), strField(h, "location", "city"), strField(h, "branchLabel"), beds, m[1], cover, max(0, m[0]-m[1]), id.Hex(), isBranch, strField(h, "name"), occupancy,
			complaints[id], residents[id], strField(h, "slug"), strField(h, "status"), allTime[id][2]})
	}
	order := map[string]int{}
	for i, id := range all {
		order[id] = i
	}
	sort.SliceStable(rows, func(i, j int) bool {
		if rows[i].IsBranch != rows[j].IsBranch {
			return !rows[i].IsBranch
		}
		return order[rows[i].ID] < order[rows[j].ID]
	})
	return summaryOut{rows, period}, nil
}

func (a *Admin) branchSummary(c *gin.Context) {
	out, err := a.summary(c, authz.From(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, out, "Branches summary loaded")
}

// BranchFigure is one branch of the all-branches summary.
type BranchFigure struct {
	ID, Name                  string
	IsBranch                  bool
	Residents, Collected, Due int64
}

// BranchFigures is getBranchesSummary for the all-branches documents.
func (a *Admin) BranchFigures(ctx context.Context, p *authz.Principal) ([]BranchFigure, error) {
	out, err := a.summary(ctx, p)
	if err != nil {
		return nil, err
	}
	res := make([]BranchFigure, len(out.Hostels))
	for i, r := range out.Hostels {
		res[i] = BranchFigure{r.ID, r.Name, r.IsBranch, r.Residents, r.Collected, r.Due}
	}
	return res, nil
}

// ---- request a branch ----

func (a *Admin) uniqueBranchSlug(ctx context.Context, name, area string) (string, error) {
	base := strings.Trim(nonSlug.ReplaceAllString(strings.ToLower(name+"-"+area), "-"), "-")
	if len(base) > 60 {
		base = base[:60]
	}
	if base == "" {
		base = "hostel"
	}
	for attempt := 0; attempt < 20; attempt++ {
		slug := base
		if attempt > 0 {
			slug = base + "-" + strconv.Itoa(attempt+1)
		}
		if slug == overallSlug {
			continue
		}
		n, err := a.DB.Collection("hostels").CountDocuments(ctx, bson.D{{Key: "slug", Value: slug}}, options.Count().SetLimit(1))
		if err != nil {
			return "", err
		}
		if n == 0 {
			return slug, nil
		}
	}
	id := bson.NewObjectID().Hex()
	return base + "-" + id[len(id)-6:], nil
}

var nonSlug = regexp.MustCompile(`[^a-z0-9]+`)

func (a *Admin) branchRequest(c *gin.Context) {
	p := authz.From(c)
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	in, err := ParseBranch(body)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	mainID, err := a.mainHostelOf(c, p)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := a.requestBranch(c, mainID, in, p)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.Write(c, 201, out, "Branch added")
}

type requestedOut struct {
	Branch struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Status string `json:"status"`
	} `json:"branch"`
}

// requestBranch starts a branch the way a quick sign-up starts a hostel: DRAFT,
// unlisted and KYC-locked until a superadmin approves the branch's own KYC. It
// rides the main hostel's plan, so it has no trial of its own.
func (a *Admin) requestBranch(c *gin.Context, mainHostelID string, in Branch, p *authz.Principal) (*requestedOut, error) {
	owned, err := ResolveOwned(c, a.DB, mainHostelID, p.OwnerUserID())
	if err != nil {
		return nil, err
	}
	var main struct {
		ID      bson.ObjectID `bson:"_id"`
		OwnerID bson.ObjectID `bson:"ownerId"`
		Contact struct {
			Phone *string `bson:"phone"`
			Email *string `bson:"email"`
		} `bson:"contact"`
		Parent     *bson.ObjectID `bson:"parentHostelId"`
		Suspension bson.D         `bson:"suspension"`
	}
	if err := a.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: owned.ID}}).Decode(&main); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return nil, branchErr(404, "HOSTEL_NOT_FOUND", "Hostel not found.")
		}
		return nil, err
	}
	if main.Parent != nil {
		return nil, branchErr(409, "BRANCH_OF_BRANCH", "This hostel is itself a branch. Add branches from the main hostel.")
	}
	actor, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		return nil, err
	}
	// The main hostel's phone and email to start from; the KYC can change them.
	contact := bson.D{}
	if main.Contact.Email != nil {
		contact = append(contact, bson.E{Key: "email", Value: *main.Contact.Email})
	}
	if main.Contact.Phone != nil {
		contact = append(contact, bson.E{Key: "phone", Value: *main.Contact.Phone})
	}
	fields := bson.D{{Key: "name", Value: in.Name}, {Key: "ownerId", Value: main.OwnerID}, {Key: "parentHostelId", Value: main.ID},
		{Key: "branchLabel", Value: in.Label}, {Key: "contact", Value: contact}, {Key: "status", Value: "DRAFT"}, {Key: "verificationStatus", Value: "UNVERIFIED"},
		{Key: "createdBy", Value: actor}, {Key: "updatedBy", Value: actor}, {Key: "kyc", Value: bson.D{{Key: "required", Value: true}, {Key: "status", Value: "DRAFT"}}}}
	if len(main.Suspension) > 0 {
		// Rides the main plan, so it starts on the same suspension clock.
		fields = append(fields, bson.E{Key: "suspension", Value: main.Suspension})
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	branchID, twin, err := a.draftBranch(c, main.ID, in, fields, now)
	if err != nil {
		return nil, err
	}
	// The owner works in the branch from now on — its KYC is done from inside it —
	// so it joins their hostels here, not at approval. The token heals at refresh.
	if _, err := a.DB.Collection("users").UpdateOne(c, bson.D{{Key: "_id", Value: main.OwnerID}}, bson.D{{Key: "$addToSet", Value: bson.D{{Key: "hostelIds", Value: branchID}}}}); err != nil {
		return nil, err
	}
	out := &requestedOut{}
	out.Branch.ID, out.Branch.Name, out.Branch.Status = branchID.Hex(), in.Name, "DRAFT"
	if twin {
		return out, nil
	}
	if err := a.Audit.Write(c, audit.Entry{Action: "HOSTEL_BRANCH_REQUESTED", ActorID: actor, EntityID: branchID.Hex(), EntityType: "Hostel", HostelID: branchID,
		Metadata: bson.D{{Key: "mainHostelId", Value: main.ID.Hex()}}}); err != nil {
		return nil, err
	}
	return out, nil
}

// draftBranch adds the branch, or hands back the draft a first tap already made: same
// name and label, still a draft (twin). Writing the main hostel's row first makes two
// requests at once wait for each other, so neither a twin nor one branch more than the
// plan allows gets in between the checks and the insert (MV-17; $inc: see draftHostel).
func (a *Admin) draftBranch(ctx context.Context, main bson.ObjectID, in Branch, fields bson.D, now time.Time) (id bson.ObjectID, twin bool, err error) {
	hostels := a.DB.Collection("hostels")
	err = appmongo.InTx(ctx, a.DB, func(ctx context.Context) error {
		id, twin = bson.NewObjectID(), false
		if _, err := hostels.UpdateOne(ctx, bson.D{{Key: "_id", Value: main}}, bson.D{{Key: "$inc", Value: bson.D{{Key: "__v", Value: 1}}}}); err != nil {
			return err
		}
		var first struct {
			ID bson.ObjectID `bson:"_id"`
		}
		err := hostels.FindOne(ctx, bson.D{{Key: "parentHostelId", Value: main}, {Key: "name", Value: in.Name}, {Key: "branchLabel", Value: in.Label}, {Key: "status", Value: "DRAFT"}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}},
			options.FindOne().SetProjection(bson.D{{Key: "_id", Value: 1}})).Decode(&first)
		if err == nil {
			id, twin = first.ID, true
			return nil
		}
		if !errors.Is(err, mongo.ErrNoDocuments) {
			return err
		}
		allowance, err := a.allowance(ctx, main)
		if err != nil {
			return err
		}
		planName := "This plan"
		if s, ok := allowance.PlanName.(string); ok {
			planName = s
		}
		if allowance.Cap == 0 {
			return branchErr(409, "PLAN_HAS_NO_BRANCHES", "Branches come with the plan that includes them. "+planName+" has none.")
		}
		if !allowance.Active {
			return branchErr(409, "PLAN_NOT_ACTIVE", "The main hostel's plan has to be active — clear any due first.")
		}
		if allowance.Used >= int64(allowance.Cap) {
			noun := "branches"
			if allowance.Cap == 1 {
				noun = "branch"
			}
			return branchErr(409, "BRANCH_LIMIT_REACHED", planName+" includes "+strconv.Itoa(allowance.Cap)+" "+noun+", and you have "+strconv.Itoa(int(allowance.Used))+".")
		}
		slug, err := a.uniqueBranchSlug(ctx, in.Name, "")
		if err != nil {
			return err
		}
		_, err = hostels.InsertOne(ctx, NewHostelDoc(id, append(bson.D{{Key: "slug", Value: slug}}, fields...), now))
		return err
	})
	return id, twin, err
}
