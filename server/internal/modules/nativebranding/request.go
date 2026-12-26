package nativebranding

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// inbox is where platform staff read what people send. An owner's request is a SALES row in
// it: nobody has a second place to look, and closing the row there closes the request.
const inbox = "feedbacks"

// addressWords is NATIVE_ADDRESS_NAMES.
var addressWords = map[string]string{"own": "their own domain", "ours": "a name under hostelpalika.com"}

// yourAddressWords is the same in a mail about one package.
var yourAddressWords = map[string]string{"own": "Own domain", "ours": "A name under hostelpalika.com"}

// wanted is the package an owner built, on our page or in the portal (TS: NativePackage).
type wanted struct {
	Address     string         `bson:"address" json:"address"`
	AppID       string         `bson:"appId,omitempty" json:"appId,omitempty"` // after com.softmato.
	Color       string         `bson:"color" json:"color"`
	Cycle       string         `bson:"cycle" json:"cycle"`
	Host        string         `bson:"host,omitempty" json:"host,omitempty"` // the web address they would like
	IconAssetID *bson.ObjectID `bson:"iconAssetId,omitempty" json:"iconAssetId,omitempty"`
	IconURL     string         `bson:"iconUrl,omitempty" json:"iconUrl,omitempty"`
	LogoAssetID *bson.ObjectID `bson:"logoAssetId,omitempty" json:"logoAssetId,omitempty"`
	LogoURL     string         `bson:"logoUrl,omitempty" json:"logoUrl,omitempty"`
	Message     string         `bson:"message" json:"message"`
	Name        string         `bson:"name" json:"name"`
	Parts       []string       `bson:"parts" json:"parts"`
}

// wantedFrom reads a package somebody built, with the logo and icon they uploaded for it.
// `main` is whose it is: a name it has already is not taken.
func (h *Handler) wantedFrom(c *gin.Context, f *valid.Form, main bson.ObjectID) (w wanted, err error) {
	w.Address, _ = f.Enum("address", false, nil, "own", "ours")
	w.Color, _ = f.Str("color", valid.S{Trim: true, Lower: true})
	w.Cycle, _ = f.Enum("cycle", false, nil, string(plans.Monthly), string(plans.HalfYearly), string(plans.Annual))
	w.Message, _ = f.Str("message", valid.S{Opt: true, Trim: true, Max: 1000})
	w.Name, _ = f.Str("name", valid.S{Trim: true, Min: 2, MinMsg: "Write the name people should see.", Max: 40})
	w.AppID, _ = f.Str("appId", valid.S{Opt: true, Trim: true, Lower: true, Max: 31})
	if w.AppID != "" {
		if why, err := h.nameTaken(c, w.AppID, main); err != nil {
			return w, err
		} else if why != "" {
			f.Is.Add("appId", why)
		}
	}
	w.Host, _ = f.Str("host", valid.S{Opt: true, Trim: true, Lower: true, Max: 253})
	if w.Host != "" {
		why, err := h.hostTaken(c, w.Host, main)
		if err != nil {
			return w, err
		}
		if why == "" && h.ours(w.Host) != (w.Address == "ours") {
			why = "Write the whole address, like portal.yourhostel.com."
		}
		if why != "" {
			f.Is.Add("host", why)
		}
	}
	if w.Color != "" && !nativebrand.IsColor(w.Color) {
		f.Is.Add("color", "Use a colour like #1a2b3c.")
	}
	var sent bool
	if w.Parts, sent = partsOf(f); !sent {
		f.Is.Add("parts", "Choose the package.")
	}
	for _, x := range []struct {
		key string
		id  **bson.ObjectID
		url *string
	}{{"iconAssetId", &w.IconAssetID, &w.IconURL}, {"logoAssetId", &w.LogoAssetID, &w.LogoURL}} {
		if asset, ok := f.Str(x.key, valid.S{Opt: true}); ok && asset != "" {
			id, url, err := h.logo(c, asset)
			if err != nil {
				return w, err
			}
			*x.id, *x.url = &id, url
		}
	}
	return w, f.Err()
}

// nameTaken says why a hostel cannot have an app id, or "". It is for good: the app's id in
// the store never changes.
func (h *Handler) nameTaken(ctx context.Context, slug string, except bson.ObjectID) (string, error) {
	if !slugRe.MatchString(slug) {
		return "Use 3 to 31 small letters and numbers, starting with a letter.", nil
	}
	if slug == "hostelpalika" {
		return "This name is our own app's.", nil
	}
	n, err := h.DB.Collection(nativebrand.Collection).CountDocuments(ctx, bson.D{{Key: "slug", Value: slug}, {Key: "hostelId", Value: bson.D{{Key: "$ne", Value: except}}}})
	if err != nil || n == 0 {
		return "", err
	}
	return "This one is taken.", nil
}

// hostTaken says why a hostel cannot have an address, or "".
func (h *Handler) hostTaken(ctx context.Context, host string, except bson.ObjectID) (string, error) {
	switch {
	case !under(host):
		return "Write the whole address, like portal.yourhostel.com.", nil
	case h.kept(host):
		return "We use this name ourselves.", nil
	}
	n, err := h.DB.Collection(nativebrand.Collection).CountDocuments(ctx, bson.D{{Key: "web.host", Value: host}, {Key: "hostelId", Value: bson.D{{Key: "$ne", Value: except}}}})
	if err != nil || n == 0 {
		return "", err
	}
	return "This one is taken.", nil
}

// nameFree is GET /public/native-names/:name: whether an app id, or with ?address=1 a name
// under ours, can still be had, while somebody types it. Each one that is taken is public
// already: on Google Play, or as a website.
func (h *Handler) nameFree(c *gin.Context) {
	var why string
	err := error(nil)
	if h.Limiter != nil {
		err = h.Limiter.Check(c, "native-name", 60, time.Minute)
	}
	if err == nil {
		name := strings.ToLower(c.Param("name"))
		if c.Query("address") != "" {
			why, err = h.hostTaken(c, name+"."+h.domain(), bson.ObjectID{})
		} else {
			why, err = h.nameTaken(c, name, bson.ObjectID{})
		}
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"free": why == "", "why": why}, "Checked")
}

type requestRow struct {
	ID       bson.ObjectID `bson:"_id"`
	HostelID bson.ObjectID `bson:"hostelId"`
	Contact  struct {
		Name  string `bson:"name" json:"name"`
		Phone string `bson:"phone" json:"phone"`
	} `bson:"contact"`
	Package wanted    `bson:"nativePackage"`
	Status  string    `bson:"status"`
	SentAt  time.Time `bson:"createdAt"`
}

// waiting finds the requests nobody has dealt with yet.
func waiting(more ...bson.E) bson.D {
	return append(bson.D{{Key: "kind", Value: "SALES"}, {Key: "nativePackage", Value: bson.D{{Key: "$exists", Value: true}}}, {Key: "status", Value: bson.D{{Key: "$ne", Value: "DONE"}}}}, more...)
}

func (h *Handler) requests(c *gin.Context, more ...bson.E) ([]requestRow, error) {
	cur, err := h.DB.Collection(inbox).Find(c, waiting(more...), options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}))
	rows := []requestRow{}
	if err == nil {
		err = cur.All(c, &rows)
	}
	return rows, err
}

// ownRequest is what the owner sees of the one that waits.
type ownRequest struct {
	wanted
	SentAt string `json:"sentAt"`
}

// ask is POST /hostel-admin/native-branding/request: the owner sends us the package they
// built. It is for the main hostel, whichever branch they are looking at. Sent again, it takes
// the place of the one that waits.
func (h *Handler) ask(c *gin.Context) {
	id, _ := bson.ObjectIDFromHex(c.Param("hostelId"))
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	w, err := h.wantedFrom(c, valid.NewForm(body), id)
	if err == nil {
		owner, _ := bson.ObjectIDFromHex(authz.From(c).OwnerUserID()) // not us, when we sent it for them in a support session
		err = h.keep(c, id, owner, w)
	}
	if err == nil {
		h.tell(c, id, news{what: "REQUESTED", w: &w})
		err = h.changed(c, id, "NATIVE_BRAND_REQUESTED", bson.D{{Key: "parts", Value: w.Parts}, {Key: "cycle", Value: w.Cycle}})
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.Write(c, http.StatusCreated, gin.H{"request": ownRequest{w, httpx.ISO(h.now())}}, "Sent. We will contact you.")
}

// keep writes down what a hostel wants, as the one request of it that waits.
func (h *Handler) keep(c *gin.Context, id, owner bson.ObjectID, w wanted) error {
	list, err := h.Billing.NativeList(c)
	var hostel hostelRef
	if err == nil {
		err = h.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: id}}).Decode(&hostel)
	}
	who, _ := bson.ObjectIDFromHex(authz.From(c).UserID)
	var user struct {
		Name  string `bson:"name"`
		Phone string `bson:"phone"`
	}
	if err == nil {
		err = h.DB.Collection("users").FindOne(c, bson.D{{Key: "_id", Value: owner}}).Decode(&user)
	}
	if err != nil {
		return err
	}
	said := []string{"Native Branding for " + hostel.Name, list.Lead(w.Parts, plans.Cycle(w.Cycle), w.Address == "ours") + "\nAddress: " + addressWords[w.Address]}
	if w.Message != "" {
		said = append(said, w.Message)
	}
	now := h.now()
	// ponytail: two sends in the same instant can leave two rows. Both show, and starting the client closes both.
	_, err = h.DB.Collection(inbox).UpdateOne(c, waiting(bson.E{Key: "hostelId", Value: id}), bson.D{
		{Key: "$set", Value: bson.D{{Key: "contact", Value: bson.D{{Key: "name", Value: user.Name}, {Key: "phone", Value: user.Phone}}}, {Key: "nativePackage", Value: w},
			{Key: "message", Value: strings.Join(said, "\n\n")}, {Key: "page", Value: "/hostel-admin/settings"}, {Key: "platform", Value: "WEB"}, {Key: "role", Value: string(authz.From(c).Role)},
			{Key: "userId", Value: who}, {Key: "status", Value: "NEW"}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}}},
		{Key: "$setOnInsert", Value: bson.D{{Key: "screenshotAssetIds", Value: bson.A{}}, {Key: "__v", Value: 0}}},
	}, options.UpdateOne().SetUpsert(true))
	return err
}

// askedFor is one waiting request as superadmin sees it.
type askedFor struct {
	Contact any       `json:"contact"`
	Hostel  hostelRef `json:"hostel"`
	ID      string    `json:"id"` // of the inbox row
	Package wanted    `json:"package"`
	SentAt  string    `json:"sentAt"`
	Waiting bool      `json:"waiting"` // nobody has dealt with it yet
}

func (r requestRow) asked(hostel hostelRef) askedFor {
	return askedFor{r.Contact, hostel, r.ID.Hex(), r.Package, httpx.ISO(r.SentAt), r.Status != "DONE"}
}

func (h *Handler) asked(c *gin.Context) ([]askedFor, error) {
	rows, err := h.requests(c)
	if err != nil {
		return nil, err
	}
	ids := bson.A{}
	for _, r := range rows {
		ids = append(ids, r.HostelID)
	}
	byID, err := h.hostelsOf(c, ids)
	if err != nil {
		return nil, err
	}
	out := []askedFor{}
	for _, r := range rows {
		if ref, ok := byID[r.HostelID]; ok { // a hostel deleted since has nothing to set up
			out = append(out, r.asked(ref))
		}
	}
	return out, nil
}

// lastAsked is what a client's owner sent us last, dealt with or not: while we set the client
// up, it is still what they want and what they do not.
func (h *Handler) lastAsked(c *gin.Context, hostel hostelRef) (*askedFor, error) {
	var r requestRow
	err := h.DB.Collection(inbox).FindOne(c, bson.D{{Key: "kind", Value: "SALES"}, {Key: "hostelId", Value: hostel.ID}, {Key: "nativePackage", Value: bson.D{{Key: "$exists", Value: true}}}},
		options.FindOne().SetSort(bson.D{{Key: "createdAt", Value: -1}})).Decode(&r)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	out := r.asked(hostel)
	return &out, nil
}

// waiting is what the hostel's owner asked for, if we have not set it up yet.
func (h *Handler) waiting(c *gin.Context, hostelID bson.ObjectID) (*wanted, error) {
	rows, err := h.requests(c, bson.E{Key: "hostelId", Value: hostelID})
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	return &rows[0].Package, nil
}

// look: a colour that white text cannot be read on becomes the nearest one that works.
func (w wanted) look() bson.D {
	if fine, nearest := nativebrand.Readable(w.Color); !fine {
		w.Color = nearest
	}
	out := bson.D{{Key: "name", Value: w.Name}, {Key: "color", Value: w.Color}}
	if w.IconAssetID != nil {
		out = append(out, bson.E{Key: "iconAssetId", Value: w.IconAssetID}, bson.E{Key: "iconUrl", Value: w.IconURL})
	}
	if w.LogoAssetID != nil {
		out = append(out, bson.E{Key: "logoAssetId", Value: w.LogoAssetID}, bson.E{Key: "logoUrl", Value: w.LogoURL})
	}
	return out
}

// closeRequests: the client is started, so what its owner sent is dealt with.
func (h *Handler) closeRequests(c *gin.Context, hostelID, actor bson.ObjectID, now time.Time) error {
	_, err := h.DB.Collection(inbox).UpdateMany(c, waiting(bson.E{Key: "hostelId", Value: hostelID}),
		bson.D{{Key: "$set", Value: bson.D{{Key: "status", Value: "DONE"}, {Key: "handledBy", Value: actor}, {Key: "handledAt", Value: now}, {Key: "updatedAt", Value: now}}}})
	return err
}

func (h *Handler) hostelsOf(c *gin.Context, ids bson.A) (map[bson.ObjectID]hostelRef, error) {
	cur, err := h.DB.Collection("hostels").Find(c, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}}, options.Find().SetProjection(bson.D{{Key: "name", Value: 1}, {Key: "slug", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var hostels []hostelRef
	if err := cur.All(c, &hostels); err != nil {
		return nil, err
	}
	byID := map[bson.ObjectID]hostelRef{}
	for _, x := range hostels {
		byID[x.ID] = x
	}
	return byID, nil
}
