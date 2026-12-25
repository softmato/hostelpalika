package nativebranding

import (
	"net/http"
	"slices"
	"strings"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// The owner's own page for Native Branding. The status is read on both servers
// (modules/native-brand/native-owner.service.ts); changes and DNS checks are Go's alone.

// owned lets only the hostel's owner through and names their main hostel, as the superadmin's
// routes do in their path, so both desks run the same code.
func (h *Handler) owned(c *gin.Context) {
	main, err := h.Billing.OwnedHostel(c)
	if err != nil {
		httpx.Fail(c, err)
		c.Abort()
		return
	}
	c.Params = append(c.Params, gin.Param{Key: "hostelId", Value: main.Hex()})
}

type signedView struct {
	RefCode    string  `json:"refCode"`
	SignedAt   *string `json:"signedAt"`
	SignerName string  `json:"signerName"`
}

func oldCopy(r *record) *string {
	if r.Agreement.SignedAt != nil {
		return nil
	}
	return orNull(r.Agreement.RefCode)
}

func viewSigned(r *record) *signedView {
	if r.Agreement.SignedAt == nil {
		return nil
	}
	return &signedView{r.Agreement.RefCode, iso(r.Agreement.SignedAt), r.Agreement.SignerName}
}

type ownerApp struct {
	StoreURL  *string `json:"storeUrl"`
	UpdatedAt *string `json:"updatedAt"`
	Version   *int64  `json:"version"`
}

// ownerBrand leaves out what is only ours: why it was switched off, testers, signing keys.
type ownerBrand struct {
	Agreement  *signedView          `json:"agreement"`
	App        ownerApp             `json:"app"`
	Bills      []billing.NativeOpen `json:"bills"`
	Cycle      *string              `json:"cycle"`
	DaysLeft   *int                 `json:"daysLeft"`
	End        *string              `json:"end"`
	GraceUntil *string              `json:"graceUntil"`
	Host       *string              `json:"host"`
	Look       look                 `json:"look"`
	Mail       mailView             `json:"mail"`
	OffSince   *string              `json:"offSince"`
	Parts      []string             `json:"parts"`  // of its package, beside the web portal
	Paused     bool                 `json:"paused"` // switched off by us: paying does not bring it back
	Start      *string              `json:"start"`
	State      nativebrand.State    `json:"state"`
}

// mineOwned is GET /hostel-admin/native-branding: where the owner's brand stands, or what one costs.
func (h *Handler) mineOwned(c *gin.Context) {
	id, _ := bson.ObjectIDFromHex(c.Param("hostelId"))
	out := struct {
		Brand   *ownerBrand       `json:"brand"`
		Hostel  string            `json:"hostelName"`
		Price   plans.NativePrice `json:"price"`
		Request *ownRequest       `json:"request,omitempty"` // sent to us, and waiting
	}{}
	var hostel hostelRef
	err := h.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: id}}).Decode(&hostel)
	out.Hostel = hostel.Name
	var r record
	if err == nil {
		err = h.DB.Collection(nativebrand.Collection).FindOne(c, bson.D{{Key: "hostelId", Value: id}}).Decode(&r)
	}
	switch err {
	case nil:
		out.Price = r.Price
		out.Brand, err = h.ownerView(c, &r)
	case mongo.ErrNoDocuments:
		var list plans.NativeList
		list, err = h.Billing.NativeList(c)
		out.Price = list.NativePrice
	}
	if err == nil {
		var rows []requestRow
		if rows, err = h.requests(c, bson.E{Key: "hostelId", Value: id}); len(rows) > 0 {
			out.Request = &ownRequest{rows[0].Package, httpx.ISO(rows[0].SentAt)}
		}
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, out, "Native Branding loaded")
}

func (h *Handler) ownerView(c *gin.Context, r *record) (*ownerBrand, error) {
	money, err := h.Billing.NativeMoney(c, r.HostelID)
	if err != nil {
		return nil, err
	}
	releases, err := h.releases(c)
	if err != nil {
		return nil, err
	}
	now := h.Now()
	v := r.view(hostelRef{}, now)
	out := &ownerBrand{Agreement: viewSigned(r), App: ownerApp{StoreURL: v.Android.StoreURL}, Bills: money.Open, Cycle: v.Cycle, End: v.End, GraceUntil: v.GraceUntil, Host: v.Host, Look: v.Brand,
		Mail: v.Mail, OffSince: v.OffSince, Parts: v.Parts, Paused: r.OffAt != nil, Start: v.Start, State: v.State}
	if rel := releases[r.Slug]; rel != nil {
		out.App.Version, out.App.UpdatedAt = rel.Number, rel.At
	}
	if r.Period.End != nil {
		days := max(0, bs.DaysBetween(now, *r.Period.End))
		out.DaysLeft = &days
	}
	return out, nil
}

// step is one line of docs/NATIVE_BRANDING.md §11. Hand: nothing here can see it, so
// somebody of ours ticks it.
type step struct {
	Done bool   `json:"done"`
	Hand bool   `json:"hand"`
	Key  string `json:"key"`
	More int64  `json:"more,omitempty"` // the first period was paid, and costs this much more now
}

// handSteps are the ones ticked by hand, kept in `checklist`.
var handSteps = []string{"playAccount", "googleSignIn", "firebase", "approved"}

// steps is how far a client is from its lead to live, in the order it happens. What its
// package does not have is not a step. How each is done: packages/shared/src/plans/native-guide.ts.
func (r *record) steps(money billing.NativeMoney, rel *release) []step {
	ticked := map[string]bool{}
	for _, k := range r.Checklist {
		ticked[k] = true
	}
	b := r.Brand
	more := max(0, r.Price.For(money.FirstCycle)-money.FirstPaid)
	all := []step{
		{Key: "agreement", Done: r.Agreement.SignedAt != nil},
		{Key: "setupHalf", Done: money.SetupPaid*2 >= r.Price.Setup},
		{Key: "look", Done: b.Name != "" && b.ShortName != "" && b.LogoURL != "" && b.Color != "" && b.SupportEmail != "" && b.SupportPhone != ""},
		{Key: "address", Done: r.Web.Host != "" && r.Web.Status == "ACTIVE"},
		{Key: "mail", Done: r.Mail.Status == "ACTIVE"},
		{Key: "playAccount", Done: ticked["playAccount"], Hand: true},
		{Key: "appKey", Done: len(r.Android.Certificates) > 0},
		{Key: "googleSignIn", Done: ticked["googleSignIn"], Hand: true},
		{Key: "firebase", Done: ticked["firebase"], Hand: true},
		{Key: "app", Done: rel != nil && rel.Number != nil && !rel.NeedsBuild},
		{Key: "preview", Done: r.Stage != nativebrand.Setup},
		{Key: "approved", Done: ticked["approved"], Hand: true},
		{Key: "setupRest", Done: money.SetupPaid >= r.Price.Setup},
		{Key: "period", Done: r.Period.End != nil || (money.FirstCycle != "" && more == 0), More: more},
		{Key: "store", Done: r.Android.StoreURL != ""},
		{Key: "live", Done: r.Stage == nativebrand.Live},
	}
	of := map[string]string{"mail": plans.NativeMail, "playAccount": plans.NativeAndroid, "appKey": plans.NativeAndroid, "googleSignIn": plans.NativeAndroid, "firebase": plans.NativeAndroid, "app": plans.NativeAndroid, "store": plans.NativeAndroid}
	return slices.DeleteFunc(all, func(s step) bool { return of[s.Key] != "" && !r.Has(of[s.Key]) })
}

type tester struct {
	Email *string       `bson:"email" json:"email"`
	ID    bson.ObjectID `bson:"_id" json:"id"`
	Name  string        `bson:"name" json:"name"`
}

func (h *Handler) testers(c *gin.Context, r *record) ([]tester, error) {
	out := []tester{}
	if len(r.Testers) == 0 {
		return out, nil
	}
	cur, err := h.DB.Collection("users").Find(c, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: r.Testers}}}})
	if err != nil {
		return nil, err
	}
	return out, cur.All(c, &out)
}

// setTester lets one account see the brand while it is in Preview, or no longer.
func (h *Handler) setTester(c *gin.Context) {
	row, ok := h.brandOf(c)
	if !ok {
		return
	}
	var err error
	var change, meta bson.D
	action := "NATIVE_BRAND_TESTER_REMOVED"
	if c.Request.Method == http.MethodDelete {
		var id bson.ObjectID
		id, err = httpx.OID(c.Param("userId"), "user id")
		change, meta = bson.D{{Key: "$pull", Value: bson.D{{Key: "testers", Value: id}}}}, bson.D{{Key: "userId", Value: id}}
	} else {
		var id bson.ObjectID
		id, err = h.accountOf(c)
		change, action, meta = bson.D{{Key: "$addToSet", Value: bson.D{{Key: "testers", Value: id}}}}, "NATIVE_BRAND_TESTER_ADDED", bson.D{{Key: "userId", Value: id}}
	}
	if err == nil {
		_, err = h.DB.Collection(nativebrand.Collection).UpdateOne(c, bson.D{{Key: "_id", Value: row.ID}}, change)
	}
	if err == nil {
		err = h.changed(c, row.HostelID, action, meta)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	h.answer(c, row.HostelID, "Testers saved")
}

func (h *Handler) accountOf(c *gin.Context) (bson.ObjectID, error) {
	var none bson.ObjectID
	body, err := valid.Body(c)
	if err != nil {
		return none, err
	}
	f := valid.NewForm(body)
	who, _ := f.Str("account", valid.S{Trim: true, Min: 3, MinMsg: "Write their email or phone number.", Max: 120})
	if err := f.Err(); err != nil {
		return none, err
	}
	var u tester
	err = h.DB.Collection("users").FindOne(c, bson.D{{Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}, {Key: "$or", Value: bson.A{bson.D{{Key: "email", Value: strings.ToLower(who)}}, bson.D{{Key: "phone", Value: who}}}}}).Decode(&u)
	if err == mongo.ErrNoDocuments {
		err = httpx.NewError(404, "ACCOUNT_NOT_FOUND", "No account uses this email or phone number.", nil)
	}
	return u.ID, err
}
