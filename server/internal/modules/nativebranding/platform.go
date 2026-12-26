package nativebranding

import (
	"errors"
	"log/slog"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

type record struct {
	nativebrand.Row `bson:",inline"`
	Agreement       struct {
		RefCode    string     `bson:"refCode"`
		SignedAt   *time.Time `bson:"signedAt"`
		SignerName string     `bson:"signerName"`
	} `bson:"agreement"`
	Checklist []string  `bson:"checklist"` // steps ticked by hand
	Offer     *offer    `bson:"offer"`     // our price for a change they asked for
	OffReason string    `bson:"offReason"`
	CreatedAt time.Time `bson:"createdAt"`
	Problem   *said     `bson:"problem"` // what the owner found while testing, until it is ready again
	Updates   []said    `bson:"updates"` // what we told them about the work, oldest first
}

// said is something one side wrote to the other.
type said struct {
	At   time.Time `bson:"at"`
	Text string    `bson:"text"`
}

type saidView struct {
	At   string `json:"at"`
	Text string `json:"text"`
}

// flow is where a client is on its way to live. Superadmin and the owner see the same.
type flow struct {
	Approved bool                 `json:"approved"`   // they tried it, and it is right
	Change   *offerView           `json:"change"`     // what they asked for since, with our price
	PayBy    *string              `json:"payBy"`      // the last day for the first period, while it is not paid
	Problem  *saidView            `json:"problem"`    // what they found while testing
	First    int64                `json:"setupFirst"` // of the setup, paid before the work starts
	SetupFee int64                `json:"setupFee"`
	Paid     int64                `json:"setupPaid"`
	Payments []billing.NativePaid `json:"payments"` // that came in, newest first
	TestEnds *string              `json:"testEnds"` // the last day to try it
	TestOver bool                 `json:"testOver"` // and it has passed: paused until the rest of the setup is paid
	Updates  []saidView           `json:"updates"`  // newest first
}

func (r *record) flow(money billing.NativeMoney, now time.Time) flow {
	out := flow{Approved: r.ApprovedAt != nil, Change: r.Offer.view(), PayBy: iso(r.Period.PayBy), First: r.First(), SetupFee: r.Price.Setup, Paid: money.SetupPaid, Payments: money.Paid, TestEnds: iso(r.Testing.End), TestOver: r.TestOver(now), Updates: []saidView{}}
	if r.Problem != nil {
		out.Problem = &saidView{httpx.ISO(r.Problem.At), r.Problem.Text}
	}
	for _, u := range slices.Backward(r.Updates) {
		out.Updates = append(out.Updates, saidView{httpx.ISO(u.At), u.Text})
	}
	return out
}

type hostelRef struct {
	ID     bson.ObjectID  `bson:"_id" json:"id"`
	Name   string         `bson:"name" json:"name"`
	Slug   string         `bson:"slug" json:"slug"`
	Parent *bson.ObjectID `bson:"parentHostelId" json:"-"`
}

type look struct {
	Color        string  `json:"color"`
	IconAssetID  *string `json:"iconAssetId"`
	IconURL      *string `json:"iconUrl"`
	LogoAssetID  *string `json:"logoAssetId"`
	LogoURL      *string `json:"logoUrl"`
	Name         string  `json:"name"`
	ShortName    string  `json:"shortName"`
	SupportEmail string  `json:"supportEmail"`
	SupportPhone string  `json:"supportPhone"`
}

// app is the client's Android app: who may open their links, and where it is in the store.
type app struct {
	Certificates []string `json:"certificates"`
	Package      *string  `json:"package"`
	StoreURL     *string  `json:"storeUrl"`
}

type view struct {
	Agreement  *signedView       `json:"agreement"`
	OldCopy    *string           `json:"oldCopy"` // signed before a price changed, and still to be read
	Android    app               `json:"android"`
	Brand      look              `json:"brand"`
	CreatedAt  string            `json:"createdAt"`
	Cycle      *string           `json:"cycle"`
	End        *string           `json:"end"`
	EndedAt    *string           `json:"endedAt"`
	GraceUntil *string           `json:"graceUntil"`
	Host       *string           `json:"host"`
	Hostel     hostelRef         `json:"hostel"`
	Mail       mailView          `json:"mail"`
	OffAt      *string           `json:"offAt"` // our manual switch
	OffReason  string            `json:"offReason"`
	OffSince   *string           `json:"offSince"` // off, or will be, for whatever reason
	Parts      []string          `json:"parts"`    // of its package, beside the web portal
	Price      plans.NativePrice `json:"price"`
	Release    *release          `json:"release"` // what the Release button last did for their app
	Slug       string            `json:"slug"`
	Start      *string           `json:"start"`
	State      nativebrand.State `json:"state"`

	// Only when one brand is asked for: each is a question of its own.
	*flow
	Bills   []billing.NativeOpen `json:"bills,omitempty"`
	Quote   *quote               `json:"quote,omitempty"`   // what the change that waits costs at our list
	Request *askedFor            `json:"request,omitempty"` // what its owner sent us last
	Steps   []step               `json:"steps,omitempty"`
	Testers []tester             `json:"testers,omitempty"`
}

func hexOf(id *bson.ObjectID) *string {
	if id == nil {
		return nil
	}
	s := id.Hex()
	return &s
}

func iso(t *time.Time) *string {
	if t == nil {
		return nil
	}
	s := httpx.ISO(*t)
	return &s
}

func (r *record) view(hostel hostelRef, now time.Time) view {
	s := r.Status(now)
	return view{Agreement: viewSigned(r), OldCopy: oldCopy(r), Android: app{append([]string{}, r.Android.Certificates...), orNull(r.Android.Package), orNull(r.Android.StoreURL)},
		Brand:     look{Color: r.Brand.Color, IconAssetID: hexOf(r.Brand.IconAssetID), IconURL: orNull(r.Brand.IconURL), LogoAssetID: hexOf(r.Brand.LogoAssetID), LogoURL: orNull(r.Brand.LogoURL), Name: r.Brand.Name, ShortName: r.Brand.ShortName, SupportEmail: r.Brand.SupportEmail, SupportPhone: r.Brand.SupportPhone},
		CreatedAt: httpx.ISO(r.CreatedAt), Cycle: r.Period.Cycle, End: iso(r.Period.End), EndedAt: iso(s.EndedAt), GraceUntil: iso(s.GraceUntil), Host: orNull(r.Web.Host), Hostel: hostel, Mail: viewMail(r.Mail),
		OffAt: iso(r.OffAt), OffReason: r.OffReason, OffSince: iso(s.OffSince), Parts: slices.DeleteFunc(slices.Clone(plans.NativeParts), func(x string) bool { return !r.Has(x) }), Price: r.Price, Slug: r.Slug, Start: iso(r.Period.Start), State: s.State}
}

func (h *Handler) views(c *gin.Context, rows []record) ([]view, error) {
	ids := bson.A{}
	for _, r := range rows {
		ids = append(ids, r.HostelID)
	}
	byID, err := h.hostelsOf(c, ids)
	if err != nil {
		return nil, err
	}
	releases, err := h.releases(c)
	if err != nil {
		return nil, err
	}
	now, out := h.Now(), []view{}
	for i := range rows {
		ref, ok := byID[rows[i].HostelID]
		if !ok {
			ref = hostelRef{ID: rows[i].HostelID, Name: rows[i].Slug}
		}
		v := rows[i].view(ref, now)
		v.Release = releases[v.Slug]
		out = append(out, v)
	}
	return out, nil
}

// answer sends one brand as it now stands in the database.
func (h *Handler) answer(c *gin.Context, hostelID bson.ObjectID, message string) {
	var r record
	err := h.DB.Collection(nativebrand.Collection).FindOne(c, bson.D{{Key: "hostelId", Value: hostelID}}).Decode(&r)
	if errors.Is(err, mongo.ErrNoDocuments) {
		err = errNone
	}
	if c.FullPath() != "" && strings.Contains(c.FullPath(), "/hostel-admin/") {
		var mine *ownerBrand
		if err == nil {
			mine, err = h.ownerView(c, &r)
		}
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		httpx.OK(c, gin.H{"brand": mine}, message)
		return
	}
	var out []view
	if err == nil {
		out, err = h.views(c, []record{r})
	}
	var money billing.NativeMoney
	if err == nil {
		money, err = h.Billing.NativeMoney(c, hostelID)
	}
	if err == nil {
		at := r.flow(money, h.Now())
		out[0].Bills, out[0].Steps, out[0].flow = money.Open, r.steps(money, out[0].Release), &at
		out[0].Testers, err = h.testers(c, &r)
	}
	if err == nil {
		out[0].Request, err = h.lastAsked(c, out[0].Hostel)
	}
	var want *wanted
	if err == nil {
		want, err = h.toPrice(c, &r)
	}
	if err == nil && want != nil {
		var list plans.NativeList
		if list, err = h.Billing.NativeList(c); err == nil {
			q := h.quote(&r.Row, want, list)
			out[0].Quote = &q
		}
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"brand": out[0]}, message)
}

var errNone = httpx.NewError(404, "NATIVE_BRAND_NOT_FOUND", "This hostel has no Native Branding.", nil)

func (h *Handler) list(c *gin.Context) {
	cur, err := h.DB.Collection(nativebrand.Collection).Find(c, bson.D{}, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}))
	var rows []record
	if err == nil {
		err = cur.All(c, &rows)
	}
	var out []view
	var releases map[string]*release
	if err == nil {
		out, err = h.views(c, rows)
	}
	if err == nil {
		releases, err = h.releases(c)
	}
	var asked []askedFor
	if err == nil {
		asked, err = h.asked(c)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"brands": out, "ours": releases[ourApp], "requests": asked}, "Native brands loaded")
}

func (h *Handler) get(c *gin.Context) {
	id, err := httpx.OID(c.Param("hostelId"), "hostel id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	h.answer(c, id, "Native brand loaded")
}

// slugRe is the model's match: the name also ends the app id, com.softmato.<slug>.
var slugRe = regexp.MustCompile(`^[a-z][a-z0-9]{2,30}$`)

// create starts a client: its main hostel, a slug that never changes, its package, and what
// that costs today, which stays theirs when the list changes. What the owner asked for is
// where it begins, and is dealt with by this. On the website we build the package on the same
// page as an owner, and send all of it; the app starts a client from its owner's request.
func (h *Handler) create(c *gin.Context) {
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	hostel, _ := f.Str("hostelId", valid.S{})
	slug, sent := f.Str("slug", valid.S{Trim: true, Lower: true})
	if sent {
		why, err := h.nameTaken(c, slug, bson.ObjectID{})
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		if why != "" {
			f.Is.Add("slug", why)
		}
	}
	parts, chosen := partsOf(f)
	if !chosen {
		parts = plans.NativeParts
	}
	terms := termsFrom(f)
	var built *wanted
	if f.Present("address") {
		w, err := h.wantedFrom(c, f, bson.ObjectID{})
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		built = &w
	}
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	id, err := httpx.OID(hostel, "hostel id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	main, err := billing.BillingHostelID(c, h.DB, id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var owned struct {
		Owner bson.ObjectID `bson:"ownerId"`
	}
	err = h.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: main}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}}).Decode(&owned)
	if errors.Is(err, mongo.ErrNoDocuments) {
		err = httpx.NewError(404, "HOSTEL_NOT_FOUND", "Hostel was not found.", nil)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	list, err := h.Billing.NativeList(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	want := built
	if want == nil {
		if want, err = h.waiting(c, main); err != nil {
			httpx.Fail(c, err)
			return
		}
	}
	look, ours, period, web := bson.D{}, false, bson.D{}, bson.D{}
	if want != nil {
		// A name under ours needs nothing from anybody, so it is theirs from the first day. It is
		// asked again here: the request may have waited while somebody else took it.
		if want.Address == "ours" && want.Host != "" {
			if why, err := h.hostTaken(c, want.Host, bson.ObjectID{}); err != nil {
				httpx.Fail(c, err)
				return
			} else if why == "" {
				web = bson.D{{Key: "host", Value: want.Host}, {Key: "status", Value: "PENDING"}}
			}
		}
		look, ours, period = want.look(), want.Address == "ours", bson.D{{Key: "cycle", Value: want.Cycle}} // what the first bill is for
	}
	testers := bson.A{} // the owner tries it first
	if !owned.Owner.IsZero() {
		testers = append(testers, owned.Owner)
	}
	actor, _ := bson.ObjectIDFromHex(authz.From(c).UserID)
	now := h.now()
	price := agreed(list.Package(parts, ours), terms)
	var first *int64
	for _, e := range terms {
		if v, ok := e.Value.(int64); ok && e.Key == "setupFirst" {
			first = &v
		}
	}
	_, err = h.DB.Collection(nativebrand.Collection).InsertOne(c, bson.D{{Key: "hostelId", Value: main}, {Key: "slug", Value: slug}, {Key: "stage", Value: nativebrand.Setup}, {Key: "parts", Value: parts}, {Key: "ours", Value: ours}, {Key: "price", Value: price}, {Key: "setupFirst", Value: first}, {Key: "toldParts", Value: plans.NativeParts}, {Key: "brand", Value: look}, {Key: "period", Value: period}, {Key: "web", Value: web},
		{Key: "android", Value: bson.D{{Key: "package", Value: "com.softmato." + slug}}}, {Key: "ios", Value: bson.D{{Key: "bundleId", Value: "com.softmato." + slug}}},
		{Key: "testers", Value: testers}, {Key: "checklist", Value: bson.A{}},
		{Key: "createdBy", Value: actor}, {Key: "updatedBy", Value: actor}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}, {Key: "__v", Value: 0}})
	if mongo.IsDuplicateKeyError(err) {
		err = httpx.NewError(409, "NATIVE_BRAND_EXISTS", "This hostel already has Native Branding, or the short name is taken.", nil)
	}
	if err == nil && built != nil {
		err = h.keep(c, main, owned.Owner, *built)
	}
	if err == nil {
		err = h.closeRequests(c, main, actor, now)
	}
	if err == nil {
		err = h.changed(c, main, "NATIVE_BRAND_CREATED", bson.D{{Key: "slug", Value: slug}})
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	// Accepted: the first part of the setup is theirs to pay. Without its bill the owner still
	// has a Pay button, which makes it.
	if price.First(first) > 0 {
		if _, err := h.Billing.RaiseNativeBill(c, main, billing.NativeBill{Setup: true}, &actor, now); err != nil {
			slog.ErrorContext(c, "native_setup_bill_failed", "hostelId", main.Hex(), "err", err)
		}
	}
	h.tell(c, main, news{what: "ACCEPTED"})
	h.answer(c, main, "Native Branding started")
}

// partsOf reads the parts of a package, when they were sent.
func partsOf(f *valid.Form) ([]string, bool) {
	list, sent := f.Array("parts", true, false)
	parts, ok := plans.NativePartsFrom(list)
	if !ok {
		f.Is.Add("parts", "Not a part of a package.")
	}
	return parts, sent
}

// certRe is the model's match for a certificate's SHA-256, as Google writes it.
var certRe = regexp.MustCompile(`^([0-9A-F]{2}:){31}[0-9A-F]{2}$`)

// changed clears what is remembered and writes the change down.
func (h *Handler) changed(c *gin.Context, hostelID bson.ObjectID, action string, meta bson.D) error {
	h.store().Forget()
	actor, _ := bson.ObjectIDFromHex(authz.From(c).UserID)
	return h.Audit.Write(c, audit.Entry{Action: action, ActorID: actor, EntityID: hostelID.Hex(), EntityType: "NativeBrand", HostelID: hostelID, Metadata: meta})
}

// write updates one brand. False: nothing matched.
func (h *Handler) write(c *gin.Context, filter, set bson.D) (bool, error) {
	actor, _ := bson.ObjectIDFromHex(authz.From(c).UserID)
	set = append(set, bson.E{Key: "updatedBy", Value: actor}, bson.E{Key: "updatedAt", Value: h.now()})
	res, err := h.DB.Collection(nativebrand.Collection).UpdateOne(c, filter, bson.D{{Key: "$set", Value: set}})
	return err == nil && res.MatchedCount > 0, err
}

// update changes the client's look. Only the fields that were sent change. The owner changes
// the look and the support contact; the name is on their app and their agreement, so it, the
// prices, the app and the steps are ours.
func (h *Handler) update(c *gin.Context) { h.save(c, true) }

func (h *Handler) updateOwn(c *gin.Context) { h.save(c, false) }

func (h *Handler) save(c *gin.Context, ours bool) {
	id, err := httpx.OID(c.Param("hostelId"), "hostel id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	set, fields := bson.D{}, bson.A{}
	put := func(key string, value any) {
		set, fields = append(set, bson.E{Key: "brand." + key, Value: value}), append(fields, key)
	}
	for _, x := range []struct {
		key string
		max int
	}{{"name", 40}, {"shortName", 12}, {"supportPhone", 20}} {
		if x.key != "supportPhone" && !ours {
			continue
		}
		if v, ok := f.Str(x.key, valid.S{Opt: true, Trim: true, Max: x.max}); ok {
			put(x.key, v)
		}
	}
	if v, ok := f.Str("supportEmail", valid.S{Opt: true, Trim: true, Lower: true, Max: 120}); ok {
		if v != "" && !valid.IsEmail(v) {
			f.Is.Add("supportEmail", valid.Format("email"))
		}
		put("supportEmail", v)
	}
	if v, ok := f.Str("color", valid.S{Opt: true, Trim: true, Lower: true}); ok {
		switch {
		case v == "":
		case !nativebrand.IsColor(v):
			f.Is.Add("color", "Use a colour like #1a2b3c.")
		default:
			if fine, nearest := nativebrand.Readable(v); !fine {
				httpx.Fail(c, httpx.NewError(422, "COLOR_TOO_LIGHT", "White text cannot be read on "+v+". The nearest shade that works is "+nearest+".", gin.H{"nearest": nearest}))
				return
			}
		}
		put("color", v)
	}
	for _, x := range []string{"logo", "icon"} {
		if v, present := f.M[x+"AssetId"]; present && v == nil {
			put(x+"AssetId", nil)
			put(x+"Url", "")
		} else if v, ok := f.Str(x+"AssetId", valid.S{Opt: true}); ok {
			asset, url, err := h.logo(c, v)
			if err != nil {
				httpx.Fail(c, err)
				return
			}
			put(x+"AssetId", asset)
			put(x+"Url", url)
		}
	}
	if ours {
		h.oursOnly(f, &set, &fields)
	}
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	// Built with it: from now on the owner asks for another look, and hears its price first.
	if !ours && slices.ContainsFunc(set, func(e bson.E) bool { return !strings.HasPrefix(e.Key, "brand.support") }) {
		row, ok := h.brandOf(c)
		if ok && row.Stage != nativebrand.Setup {
			httpx.Fail(c, httpx.NewError(409, "NATIVE_LOOK_BUILT", "Your branding is built with this look. Send us the change, and we tell you its price first.", nil))
		}
		if !ok || row.Stage != nativebrand.Setup {
			return
		}
	}
	found := true
	if len(set) > 0 {
		found, err = h.put(c, id, set)
		if err == nil && found {
			err = h.changed(c, id, "NATIVE_BRAND_UPDATED", bson.D{{Key: "fields", Value: fields}})
		}
		if err == nil && found && len(termsOtherThan(set)) > 0 {
			err = h.reprice(c, id)
		}
	}
	if err == nil && !found {
		err = errNone
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	h.answer(c, id, "Brand saved")
}

// mailStays: taken out of the package while it is connected, their domain would go on sending unpaid.
func (h *Handler) mailStays(c *gin.Context, id bson.ObjectID, parts []string) error {
	if slices.Contains(parts, plans.NativeMail) {
		return nil
	}
	n, err := h.DB.Collection(nativebrand.Collection).CountDocuments(c, bson.D{{Key: "hostelId", Value: id}, {Key: "mail.domain", Value: bson.D{{Key: "$type", Value: "string"}}}})
	if err == nil && n > 0 {
		err = errMailStillThere
	}
	return err
}

// put writes a change to a brand. The signed agreement names the package and its prices: others
// need another signature. The signed copy stays. In one write with the new terms, or the owner
// could sign the old ones in between. False: there is no such brand.
func (h *Handler) put(c *gin.Context, id bson.ObjectID, set bson.D) (found bool, err error) {
	one := bson.D{{Key: "hostelId", Value: id}}
	if at := slices.IndexFunc(set, func(e bson.E) bool { return e.Key == "parts" }); at >= 0 {
		if err := h.mailStays(c, id, set[at].Value.([]string)); err != nil {
			return false, err
		}
	}
	if other := termsOtherThan(set); len(other) > 0 {
		found, err = h.write(c, append(slices.Clone(one), bson.E{Key: "$or", Value: other}), append(slices.Clone(set), bson.E{Key: "agreement.signedAt", Value: nil}))
	}
	if err == nil && !found {
		found, err = h.write(c, one, set)
	}
	return found, err
}

// reprice gives the open bills the price agreed now. What was saved stands when that fails:
// trying again finishes it, and so does the morning job.
func (h *Handler) reprice(c *gin.Context, id bson.ObjectID) error {
	actor, _ := bson.ObjectIDFromHex(authz.From(c).UserID)
	err := h.Billing.RepriceNative(c, id, &actor, h.now())
	if err == nil {
		return nil
	}
	slog.ErrorContext(c, "native_reprice_failed", "hostelId", id.Hex(), "message", err.Error())
	return httpx.NewError(503, "NATIVE_BILL_NOT_CHANGED", "Saved, but the open bill still has the old price. Try again in a minute, or it changes by itself in the morning.", nil)
}

// termsOtherThan matches a brand whose package or price is about to change.
func termsOtherThan(set bson.D) bson.A {
	out := bson.A{}
	for _, e := range set {
		if e.Key == "parts" {
			same := bson.A{e.Value}
			if slices.Equal(e.Value.([]string), plans.NativeFirst) {
				same = append(same, nil) // what none written there stands for
			}
			out = append(out, bson.D{{Key: e.Key, Value: bson.D{{Key: "$nin", Value: same}}}})
		}
		if strings.HasPrefix(e.Key, "price.") || e.Key == "setupFirst" {
			out = append(out, bson.D{{Key: e.Key, Value: bson.D{{Key: "$ne", Value: e.Value}}}})
		}
	}
	return out
}

// termsFrom reads what we agreed with one client: its prices, and how much of the setup is paid
// before the work starts (null: half).
func termsFrom(f *valid.Form) (set bson.D) {
	for _, x := range []struct {
		key string
		min float64
	}{{"annual", 1}, {"halfYearly", 1}, {"monthly", 1}, {"setup", 0}} {
		f.Nest("price", true, func(p *valid.Form) {
			if v, ok := p.Num(x.key, valid.N{Opt: true, Int: true, Min: &x.min}); ok {
				set = append(set, bson.E{Key: "price." + x.key, Value: int64(v)})
			}
		})
	}
	var none float64
	if v, sent := f.M["setupFirst"]; sent && v == nil {
		set = append(set, bson.E{Key: "setupFirst", Value: nil})
	} else if v, ok := f.Num("setupFirst", valid.N{Opt: true, Int: true, Min: &none}); ok {
		set = append(set, bson.E{Key: "setupFirst", Value: int64(v)})
	}
	return set
}

// agreed is a price with what we agreed with this client in it.
func agreed(p plans.NativePrice, terms bson.D) plans.NativePrice {
	of := map[string]*int64{"price.annual": &p.Annual, "price.halfYearly": &p.HalfYearly, "price.monthly": &p.Monthly, "price.setup": &p.Setup}
	for _, e := range terms {
		if to := of[e.Key]; to != nil {
			*to = e.Value.(int64)
		}
	}
	return p
}

// oursOnly is what only we change: the package, the prices, the app and the steps ticked by hand.
func (h *Handler) oursOnly(f *valid.Form, to *bson.D, named *bson.A) {
	set, fields := *to, *named
	if parts, ok := partsOf(f); ok {
		set, fields = append(set, bson.E{Key: "parts", Value: parts}), append(fields, "parts")
	}
	for _, e := range termsFrom(f) {
		set, fields = append(set, e), append(fields, e.Key)
	}
	f.Nest("android", true, func(a *valid.Form) {
		if list, ok := a.Array("certificates", true, false); ok {
			certs := bson.A{}
			for _, v := range list {
				one, _ := v.(string)
				one = strings.ToUpper(strings.TrimSpace(one))
				if !certRe.MatchString(one) {
					a.Is.Add("certificates", "Use SHA-256 fingerprints: 32 pairs, like AA:BB:CC.")
				}
				certs = append(certs, one)
			}
			a.Size("certificates", len(certs), 0, 5, "", false)
			set, fields = append(set, bson.E{Key: "android.certificates", Value: certs}), append(fields, "android.certificates")
		}
		if v, ok := a.Str("storeUrl", valid.S{Opt: true, Trim: true, Max: 300}); ok {
			if v != "" && !strings.HasPrefix(v, "https://play.google.com/store/apps/") {
				a.Is.Add("storeUrl", "Use the app's link on Google Play.")
			}
			set, fields = append(set, bson.E{Key: "android.storeUrl", Value: orNull(v)}), append(fields, "android.storeUrl")
		}
	})
	if list, ok := f.Array("checklist", true, false); ok {
		ticked := bson.A{}
		for _, v := range list {
			one, _ := v.(string)
			if !slices.Contains(handSteps, one) {
				f.Is.Add("checklist", "Not a step that is ticked by hand.")
			}
			ticked = append(ticked, one)
		}
		set, fields = append(set, bson.E{Key: "checklist", Value: ticked}), append(fields, "checklist")
	}
	*to, *named = set, fields
}

// preview shows the brand to its testers, or puts it back to being set up. Once live, the
// dates and our switch decide.
func (h *Handler) preview(c *gin.Context) {
	row, ok := h.brandOf(c)
	if !ok {
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	on, _ := f.Bool("on", false, nil)
	all, _ := f.Bool("all", true, nil)
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	if all {
		h.openToAll(c, row, on)
		return
	}
	// Ready to test: the days start now, also when they start again after a problem was fixed.
	to, testing := nativebrand.Setup, bson.D{}
	if now := h.now(); on {
		to, testing = nativebrand.Preview, bson.D{{Key: "start", Value: now}, {Key: "end", Value: bs.DayEnd(now, nativebrand.TestDays)}}
	}
	moved, err := h.write(c, bson.D{{Key: "_id", Value: row.ID}, {Key: "stage", Value: bson.D{{Key: "$in", Value: bson.A{nativebrand.Setup, nativebrand.Preview}}}}},
		bson.D{{Key: "stage", Value: to}, {Key: "testing", Value: testing}, {Key: "problem", Value: nil}, {Key: "approvedAt", Value: nil}, {Key: "openAt", Value: nil}})
	if err == nil && !moved {
		err = httpx.NewError(409, "NATIVE_ALREADY_LIVE", "This brand is already live.", nil)
	}
	if err == nil {
		err = h.changed(c, row.HostelID, "NATIVE_BRAND_STAGE_CHANGED", bson.D{{Key: "stage", Value: to}})
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if on {
		h.tell(c, row.HostelID, news{what: "READY"})
	}
	h.answer(c, row.HostelID, "Saved")
}

// logo is an uploaded image in the public bucket. Its address is worked out here, never
// taken from the request.
func (h *Handler) logo(c *gin.Context, asset string) (bson.ObjectID, string, error) {
	bad := httpx.NewError(422, "INVALID_LOGO", "Upload the logo as an image first.", nil)
	id, err := bson.ObjectIDFromHex(asset)
	if err != nil {
		return id, "", bad
	}
	var row struct {
		Bucket string `bson:"bucket"`
		Key    string `bson:"key"`
		Mime   string `bson:"mimeType"`
	}
	err = h.DB.Collection("fileassets").FindOne(c, bson.D{{Key: "_id", Value: id}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}}).Decode(&row)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return id, "", bad
	}
	if err != nil {
		return id, "", err
	}
	public, err := h.R2.PublicBucket()
	if err != nil {
		return id, "", err
	}
	if row.Bucket != public || !strings.HasPrefix(row.Mime, "image/") {
		return id, "", bad
	}
	url, err := h.R2.PublicURL(row.Key)
	return id, url, err
}

// toggle is our manual switch, whatever the dates say. Off needs a reason. Turning on
// again gives back only what the dates still allow.
func (h *Handler) toggle(c *gin.Context) {
	id, err := httpx.OID(c.Param("hostelId"), "hostel id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	on, _ := f.Bool("on", false, nil)
	reason := ""
	if !on {
		reason, _ = f.Str("reason", valid.S{Trim: true, Min: 3, MinMsg: "Say why.", Max: 500})
	}
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	// Matching on the other position: pressing it twice keeps the first time and reason.
	filter := bson.D{{Key: "hostelId", Value: id}, {Key: "offAt", Value: nil}}
	set, action, meta := bson.D{{Key: "offAt", Value: h.now()}, {Key: "offReason", Value: reason}}, "NATIVE_BRAND_SWITCHED_OFF", bson.D{{Key: "reason", Value: reason}}
	if on {
		filter[1].Value = bson.D{{Key: "$ne", Value: nil}}
		set, action, meta = bson.D{{Key: "offAt", Value: nil}, {Key: "offReason", Value: nil}}, "NATIVE_BRAND_SWITCHED_ON", nil
	}
	moved, err := h.write(c, filter, set)
	if err == nil && moved {
		err = h.changed(c, id, action, meta)
	}
	if err == nil && on { // a period's bill kept its old price while it was off
		err = h.reprice(c, id)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	message := "Native Branding is off"
	if on {
		message = "Native Branding is on"
	}
	h.answer(c, id, message)
}

// bill raises a client's next bill: the first part of the setup fee and then the rest, or a period.
func (h *Handler) bill(c *gin.Context) {
	id, err := httpx.OID(c.Param("hostelId"), "hostel id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	kind, _ := f.Enum("kind", false, nil, "setup", "period")
	b := billing.NativeBill{Setup: kind == "setup"}
	if kind == "period" {
		b.Cycle = billing.NativeCycle(f, "cycle", false)
	}
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	actor, err := httpx.OID(authz.From(c).UserID, "user id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	inv, err := h.Billing.RaiseNativeBill(c, id, b, &actor, h.now())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, struct {
		Bill billing.NativeBillOut `json:"bill"`
	}{billing.NativeBillView(inv)}, "Bill ready")
}

// openToAll gives everybody in the hostel the portal before the day it goes live, while the app
// waits for Google, or takes it back. No period runs and nothing is billed until goLive.
func (h *Handler) openToAll(c *gin.Context, row *nativebrand.Row, on bool) {
	id, now := row.HostelID, h.now()
	var at *time.Time
	err := func() error {
		if !on {
			return nil
		}
		at = &now
		if row.Has(plans.NativeMail) && row.Mail.Status != "ACTIVE" {
			return errMailNotReady
		}
		if row.Web.Host == "" || row.Web.Status != "ACTIVE" {
			return errAddressNotReady
		}
		if signed, err := h.Billing.NativeSigned(c, id); err != nil {
			return err
		} else if !signed {
			return errNotSigned
		}
		money, err := h.Billing.NativeMoney(c, id)
		if err == nil && (row.ApprovedAt == nil || money.SetupPaid < row.Price.Setup) {
			err = errNotApproved
		}
		return err
	}()
	if err == nil {
		var moved bool
		if moved, err = h.write(c, bson.D{{Key: "_id", Value: row.ID}, {Key: "stage", Value: nativebrand.Preview}}, bson.D{{Key: "openAt", Value: at}}); err == nil && !moved {
			err = errNothingToTry
		}
	}
	if err == nil {
		err = h.changed(c, id, "NATIVE_BRAND_OPENED", bson.D{{Key: "on", Value: on}})
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if on && row.OpenAt == nil {
		h.tell(c, id, news{what: "OPENED"})
	}
	h.answer(c, id, "Saved")
}

// goLive starts the first period today. `free` names its length when nothing is charged. Mail
// from us needs no domain of theirs. TS: nativeCanGoLive, for the button.
func (h *Handler) goLive(c *gin.Context) {
	row, ok := h.brandOf(c)
	if !ok {
		return
	}
	id := row.HostelID
	if row.Has(plans.NativeMail) && row.Mail.Status != "ACTIVE" {
		httpx.Fail(c, errMailNotReady)
		return
	}
	// From this moment every link in their mail opens there.
	if row.Web.Host == "" || row.Web.Status != "ACTIVE" {
		httpx.Fail(c, errAddressNotReady)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	free := billing.NativeCycle(f, "free", true)
	if err = f.Err(); err == nil && free == "" { // a free start is our own demo, or a gift
		var signed bool
		if signed, err = h.Billing.NativeSigned(c, id); err == nil && !signed {
			err = errNotSigned
		}
	}
	if err == nil {
		err = h.Billing.NativeGoLive(c, id, free, h.now())
	}
	if err == nil {
		err = h.changed(c, id, "NATIVE_BRAND_WENT_LIVE", bson.D{{Key: "free", Value: string(free)}})
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if free == "" {
		h.tell(c, id, news{what: billing.NativeWentLive})
	}
	h.answer(c, id, "Native Branding is live")
}
