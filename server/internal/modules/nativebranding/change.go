package nativebranding

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// A client asks for another package, name, logo or colour with the same form a new one uses.
// We put a price on it, they say yes or no, and only then does anything change. A live client's
// look changes once the change is paid, so neither side is ahead of the other.

// offer is our price for a change, on the client's row until it is done.
type offer struct {
	AgreedAt *time.Time        `bson:"agreedAt"` // they said yes, and it waits for their payment
	At       time.Time         `bson:"at"`
	Once     int64             `bson:"once"` // to pay once, for the change itself
	Package  wanted            `bson:"package"`
	Price    plans.NativePrice `bson:"price"` // for each period from then on
}

type offerView struct {
	Agreed  bool              `json:"agreed"`
	At      string            `json:"at"`
	Once    int64             `json:"once"`
	Package wanted            `json:"package"`
	Price   plans.NativePrice `json:"price"`
}

func (o *offer) view() *offerView {
	if o == nil {
		return nil
	}
	return &offerView{o.AgreedAt != nil, httpx.ISO(o.At), o.Once, o.Package, o.Price}
}

// quote is what a change costs at today's list: once, and for each period.
type quote struct {
	Once  int64             `json:"once"`
	Price plans.NativePrice `json:"price"`
}

func (h *Handler) quote(row *nativebrand.Row, want *wanted, list plans.NativeList) quote {
	hadOurs := h.ours(row.Web.Host) || row.Web.Host == "" && row.Price == list.Package(row.Parts, true)
	if row.Ours != nil {
		hadOurs = *row.Ours
	}
	from, to := list.Package(row.Parts, hadOurs), list.Package(want.Parts, want.Address == "ours")
	return quote{max(0, to.Setup-from.Setup), row.Price.Moved(from, to)}
}

// toPrice is the change that waits for our price: what they sent last, or the one we priced and
// they have not answered.
func (h *Handler) toPrice(c *gin.Context, r *record) (*wanted, error) {
	want, err := h.waiting(c, r.HostelID)
	if err == nil && want == nil && r.Offer != nil && r.Offer.AgreedAt == nil {
		want = &r.Offer.Package
	}
	return want, err
}

func (h *Handler) recordOf(c *gin.Context) (*record, bool) {
	row, ok := h.brandOf(c)
	if !ok {
		return nil, false
	}
	var r record
	if err := h.DB.Collection(nativebrand.Collection).FindOne(c, bson.D{{Key: "_id", Value: row.ID}}).Decode(&r); err != nil {
		httpx.Fail(c, err)
		return nil, false
	}
	return &r, true
}

// accept is POST /platform/native-brands/:hostelId/accept: our price for the change a client
// asked for. Sent again, it is another price, until they answer.
func (h *Handler) accept(c *gin.Context) {
	r, ok := h.recordOf(c)
	if !ok {
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	terms := termsFrom(f)
	var none float64
	once, priced := f.Num("once", valid.N{Opt: true, Int: true, Min: &none})
	err = f.Err()
	var want *wanted
	if err == nil {
		if want, err = h.toPrice(c, r); err == nil && want == nil {
			err = httpx.NewError(409, "NATIVE_NOTHING_ASKED", "There is no change to accept.", nil)
		}
	}
	var list plans.NativeList
	if err == nil {
		err = h.mailStays(c, r.HostelID, want.Parts)
	}
	if err == nil {
		list, err = h.Billing.NativeList(c)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	q := h.quote(&r.Row, want, list)
	if priced {
		q.Once = int64(once)
	}
	now := h.now()
	actor, _ := bson.ObjectIDFromHex(authz.From(c).UserID)
	// Not over one they agreed to a moment ago: that one has a bill. A new request replaces it.
	free := bson.D{{Key: "_id", Value: r.ID}}
	if r.Offer != nil {
		free = append(free, bson.E{Key: "offer.at", Value: r.Offer.At}, bson.E{Key: "offer.agreedAt", Value: r.Offer.AgreedAt})
	}
	o := offer{At: now, Once: q.Once, Package: *want, Price: agreed(q.Price, terms)}
	found, err := h.write(c, free, bson.D{{Key: "offer", Value: o}})
	if err == nil && !found {
		err = errOfferMoved
	}
	if err == nil {
		err = h.closeRequests(c, r.HostelID, actor, now)
	}
	if err == nil {
		err = h.changed(c, r.HostelID, "NATIVE_BRAND_CHANGE_PRICED", bson.D{{Key: "once", Value: o.Once}, {Key: "parts", Value: want.Parts}})
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	h.tell(c, r.HostelID, news{what: "CHANGE_PRICED", offer: &o})
	h.answer(c, r.HostelID, "Price sent")
}

var errOfferMoved = httpx.NewError(409, "NATIVE_CHANGE_MOVED", "This has changed since you opened it. Look at it again.", nil)

// decide is POST /hostel-admin/native-branding/change: the owner's yes or no to our price. `at`
// says which price they read.
func (h *Handler) decide(c *gin.Context) {
	r, ok := h.recordOf(c)
	if !ok {
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	at, _ := f.Str("at", valid.S{Max: 40})
	yes, said := f.M["yes"].(bool)
	if !said {
		f.Is.Add("yes", "Say yes or no.")
	}
	if err = f.Err(); err == nil && (r.Offer == nil || r.Offer.AgreedAt != nil || httpx.ISO(r.Offer.At) != at) {
		err = errOfferMoved
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	id, o, what := r.HostelID, r.Offer, "CHANGE_REFUSED"
	set := bson.D{{Key: "offer", Value: nil}}
	if yes {
		what = "CHANGE_AGREED"
		if set, err = h.agreedTo(c, r); err != nil {
			httpx.Fail(c, err)
			return
		}
	}
	found, err := h.write(c, bson.D{{Key: "_id", Value: r.ID}, {Key: "offer.at", Value: o.At}, {Key: "offer.agreedAt", Value: nil}}, set)
	if err == nil && !found {
		err = errOfferMoved
	}
	if err == nil {
		err = h.changed(c, id, "NATIVE_BRAND_"+what, bson.D{{Key: "once", Value: o.Once}, {Key: "parts", Value: o.Package.Parts}})
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if yes {
		if err := h.reprice(c, id); err != nil { // the morning job does it again
			slog.ErrorContext(c, "native_change_reprice_failed", "hostelId", id.Hex(), "err", err)
		}
		if r.Stage == nativebrand.Live && o.Once > 0 {
			actor, _ := bson.ObjectIDFromHex(authz.From(c).UserID)
			if _, err := h.Billing.RaiseNativeBill(c, id, billing.NativeBill{Setup: true}, &actor, h.now()); err != nil { // they still have a Pay button, which makes it
				slog.ErrorContext(c, "native_change_bill_failed", "hostelId", id.Hex(), "err", err)
			}
		}
	}
	h.tell(c, id, news{what: what, offer: o})
	h.answer(c, id, "Saved")
}

// agreedTo is what their yes writes: the package and its prices, and the look too, unless it
// waits for a live client's payment. Another package or period price is signed again; a fee for
// a new colour is not. Their address stays: moving it stops the old one for everybody, so we do
// that under Address on a day that suits them.
func (h *Handler) agreedTo(c *gin.Context, r *record) (bson.D, error) {
	o, live := r.Offer, r.Stage == nativebrand.Live
	money, err := h.Billing.NativeMoney(c, r.HostelID)
	if err != nil {
		return nil, err
	}
	list, err := h.Billing.NativeList(c)
	if err != nil {
		return nil, err
	}
	parts, ours := append([]string{}, o.Package.Parts...), o.Package.Address == "ours"
	setup := money.SetupBilled // live: what came before is settled
	if !live {
		// A part left out before it is built is not paid for.
		setup = max(money.SetupBilled, r.Price.Setup+min(0, list.Package(parts, false).Setup-list.Package(r.Parts, false).Setup))
	}
	set := bson.D{{Key: "parts", Value: parts}, {Key: "ours", Value: ours}, {Key: "price.annual", Value: o.Price.Annual}, {Key: "price.halfYearly", Value: o.Price.HalfYearly}, {Key: "price.monthly", Value: o.Price.Monthly}, {Key: "price.setup", Value: setup + o.Once}}
	was := r.Price
	was.Setup = o.Price.Setup
	if was != o.Price || slices.ContainsFunc(plans.NativeParts, func(x string) bool { return r.Has(x) != slices.Contains(parts, x) }) {
		set = append(set, bson.E{Key: "agreement.signedAt", Value: nil})
	}
	if live {
		set = append(set, bson.E{Key: "setupFirst", Value: setup + o.Once}) // one bill, also for a client who paid no setup
	} else {
		set = append(set, bson.E{Key: "period.cycle", Value: o.Package.Cycle}) // what the first bill is for
	}
	if r.Web.Host == "" && ours && o.Package.Host != "" {
		why, err := h.hostTaken(c, o.Package.Host, r.HostelID)
		if err != nil {
			return nil, err
		}
		if why == "" {
			set = append(set, bson.E{Key: "web.host", Value: o.Package.Host}, bson.E{Key: "web.status", Value: "PENDING"})
		}
	}
	if live && o.Once > 0 {
		return append(set, bson.E{Key: "offer.agreedAt", Value: h.now()}), nil
	}
	return append(append(set, onBrand(&o.Package)...), bson.E{Key: "offer", Value: nil}), nil
}

func onBrand(w *wanted) (set bson.D) {
	for _, e := range w.look() {
		set = append(set, bson.E{Key: "brand." + e.Key, Value: e.Value})
	}
	return set
}

// changePaid: a live client's change is paid, so their new look goes on.
func (h *Handler) changePaid(ctx context.Context, main bson.ObjectID) {
	var r record
	all := h.DB.Collection(nativebrand.Collection)
	err := all.FindOne(ctx, bson.D{{Key: "hostelId", Value: main}}).Decode(&r)
	if err == nil && (r.Offer == nil || r.Offer.AgreedAt == nil) {
		return // the setup was paid for something else
	}
	if err == nil {
		_, err = all.UpdateOne(ctx, bson.D{{Key: "_id", Value: r.ID}, {Key: "offer.at", Value: r.Offer.At}}, bson.D{{Key: "$set", Value: append(onBrand(&r.Offer.Package), bson.E{Key: "offer", Value: nil}, bson.E{Key: "updatedAt", Value: h.now()})}})
	}
	if err != nil {
		slog.ErrorContext(ctx, "native_change_not_applied", "hostelId", main.Hex(), "err", err)
		return
	}
	h.store().Forget()
	h.tell(ctx, main, news{what: billing.NativeChangePaid, offer: r.Offer})
}

// newParts tells a client, once, what can be added to a package since they last heard: the day
// we ship a part, such as SMS in their name, the morning job tells everybody who is live.
func (h *Handler) newParts(ctx context.Context, main bson.ObjectID) {
	var r record
	all := h.DB.Collection(nativebrand.Collection)
	err := all.FindOne(ctx, bson.D{{Key: "hostelId", Value: main}}).Decode(&r)
	list, listErr := h.Billing.NativeList(ctx)
	if err == nil {
		err = listErr
	}
	fresh := r.NewParts()
	if err == nil && len(fresh) > 0 {
		_, err = all.UpdateOne(ctx, bson.D{{Key: "_id", Value: r.ID}}, bson.D{{Key: "$set", Value: bson.D{{Key: "toldParts", Value: plans.NativeParts}}}})
	}
	if err != nil {
		slog.ErrorContext(ctx, "native_new_parts_not_told", "hostelId", main.Hex(), "err", err)
		return
	}
	if len(fresh) == 0 {
		return
	}
	h.store().Forget()
	h.tell(ctx, main, news{what: billing.NativeNewParts, parts: fresh, list: list})
}

// changes says what is different in a package somebody asked for, in a few words each.
func (r *record) changes(w *wanted) string {
	out := []string{}
	for _, x := range plans.NativeParts {
		if has, wants := r.Has(x), slices.Contains(w.Parts, x); has != wants {
			out = append(out, map[bool]string{false: "without ", true: "with "}[wants]+plans.NativePartNames[x])
		}
	}
	if w.Name != r.Brand.Name {
		out = append(out, "the name "+w.Name)
	}
	for _, e := range w.look() {
		switch {
		case e.Key == "color" && e.Value != r.Brand.Color:
			out = append(out, "a new colour")
		case e.Key == "logoUrl" && e.Value != r.Brand.LogoURL:
			out = append(out, "a new logo")
		case e.Key == "iconUrl" && e.Value != r.Brand.IconURL:
			out = append(out, "a new icon")
		}
	}
	if w.Host != "" && w.Host != r.Web.Host {
		out = append(out, "the address "+w.Host)
	}
	if len(out) == 0 {
		return "What you wrote to us"
	}
	s := strings.Join(out, ", ")
	return strings.ToUpper(s[:1]) + s[1:]
}
