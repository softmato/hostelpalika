package financeadmin

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"slices"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/modules/hostels"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	mongox "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// One Fonepay for several branches. An owner whose branches bank into one
// account has one terminal, one login and one key registered with the bank, and
// the private key is never shown, so the server carries it across.
//
// A branch that shares holds a sealed copy, marked with where it came from
// (`gateways[].sharedFrom`), so checkout, health and settlement read it like any
// other setup. The source is the only place it is edited: every save there is
// copied on, on/off included, and the sharing branch can only stop sharing.
// Bills never mix: a payment's label comes from the bill code, whose prefix is
// unique to one hostel.

const fonepay = "FONEPAY"

// shareReach is the hostels whose Fonepay p may hand to a branch: an owner's
// own, not only the one the request is narrowed to. Nobody else has any.
func shareReach(p *authz.Principal) []bson.ObjectID {
	out := []bson.ObjectID{}
	if p.Role != authz.HostelAdmin || p.TemporaryCredentialID != "" {
		return out
	}
	all := p.AllHostelIDs
	if len(all) == 0 {
		all = p.HostelIDs
	}
	for _, id := range all {
		if oid, err := bson.ObjectIDFromHex(id); err == nil {
			out = append(out, oid)
		}
	}
	return out
}

func sharedWithFilter(source bson.ObjectID) bson.D {
	return bson.D{{Key: "gateways", Value: bson.D{{Key: "$elemMatch", Value: bson.D{{Key: "provider", Value: fonepay}, {Key: "sharedFrom", Value: source}}}}}}
}

type sharingProfile struct {
	HostelID bson.ObjectID `bson:"hostelId"`
	Gateways []gatewayDoc  `bson:"gateways"`
}

func (h *Handler) sharingProfiles(ctx context.Context, filter bson.D) ([]sharingProfile, error) {
	cur, err := h.DB.Collection("hostelpaymentprofiles").Find(ctx, filter, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}).SetProjection(bson.D{{Key: "hostelId", Value: 1}, {Key: "gateways", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var rows []sharingProfile
	return rows, cur.All(ctx, &rows)
}

// followers is every branch using source's Fonepay.
func (h *Handler) followers(ctx context.Context, source bson.ObjectID) ([]bson.ObjectID, error) {
	rows, err := h.sharingProfiles(ctx, sharedWithFilter(source))
	out := make([]bson.ObjectID, len(rows))
	for i, r := range rows {
		out[i] = r.HostelID
	}
	return out, err
}

// assertReachesFollowers refuses a change to source's Fonepay by somebody who does
// not run every branch using it: the change is copied on, so a warden trusted with
// one branch's payments could send another branch's rent to their own account.
func (h *Handler) assertReachesFollowers(ctx context.Context, p *authz.Principal, source bson.ObjectID) error {
	ids, err := h.followers(ctx, source)
	if err != nil {
		return err
	}
	live, err := h.branchFaces(ctx, ids)
	if err != nil {
		return err
	}
	reach := shareReach(p)
	for id := range live {
		if !slices.Contains(reach, id) {
			return finance.Err("GATEWAY_SHARED", "Other branches take payments through this Fonepay, so only the owner of all of them can change it.")
		}
	}
	return nil
}

// branchFace is how a hostel is shown next to its siblings.
type branchFace struct {
	Cover *string // first exterior photo
	Name  string
}

// branchFaces is each hostel's name and photo; deleted ones are left out.
func (h *Handler) branchFaces(ctx context.Context, ids []bson.ObjectID) (map[bson.ObjectID]branchFace, error) {
	out := map[bson.ObjectID]branchFace{}
	if len(ids) == 0 {
		return out, nil
	}
	cur, err := h.DB.Collection("hostels").Find(ctx, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}, {Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}},
		options.Find().SetProjection(bson.D{{Key: "branchLabel", Value: 1}, {Key: "name", Value: 1}, {Key: "parentHostelId", Value: 1}, {Key: "photos", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID     bson.ObjectID  `bson:"_id"`
		Label  string         `bson:"branchLabel"`
		Name   string         `bson:"name"`
		Parent *bson.ObjectID `bson:"parentHostelId"`
		Photos bson.Raw       `bson:"photos"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	for _, r := range rows {
		face := branchFace{Name: r.Name}
		if r.Photos != nil {
			face.Cover = hostels.ExteriorPhoto(r.Photos)
		}
		switch {
		case r.Parent == nil:
			face.Name = r.Name + " (main)"
		case r.Label != "":
			face.Name = r.Label
		}
		out[r.ID] = face
	}
	return out, nil
}

func (h *Handler) shareable(g *gatewayDoc) bool {
	return h.payable(g) && g.Mode == "LIVE" && g.SharedFrom == nil
}

// sharingView is the Fonepay row's `sharing`: whose setup this branch uses, who
// uses this one's, and the other branches whose own Fonepay it could use.
func (h *Handler) sharingView(ctx context.Context, p *authz.Principal, hostel bson.ObjectID, g *gatewayDoc) (ordered.Map, error) {
	reach := shareReach(p)
	filter := sharedWithFilter(hostel)
	if len(reach) > 0 {
		filter = bson.D{{Key: "$or", Value: bson.A{filter, bson.D{{Key: "hostelId", Value: bson.D{{Key: "$in", Value: reach}}}}}}}
	}
	rows, err := h.sharingProfiles(ctx, filter)
	if err != nil {
		return nil, err
	}
	ids := []bson.ObjectID{}
	for _, r := range rows {
		ids = append(ids, r.HostelID)
	}
	if g != nil && g.SharedFrom != nil {
		ids = append(ids, *g.SharedFrom)
	}
	faces, err := h.branchFaces(ctx, ids)
	if err != nil {
		return nil, err
	}
	usedBy := func(source bson.ObjectID) []string {
		out := []string{}
		for _, r := range rows {
			if f := findGateway(r.Gateways, fonepay); f != nil && f.SharedFrom != nil && *f.SharedFrom == source && faces[r.HostelID].Name != "" {
				out = append(out, faces[r.HostelID].Name)
			}
		}
		return out
	}
	var from any
	if g != nil && g.SharedFrom != nil {
		face := faces[*g.SharedFrom]
		if face.Name == "" {
			face.Name = "Another branch"
		}
		from = ordered.Map{{Key: "coverUrl", Value: strOrNil(face.Cover)}, {Key: "id", Value: g.SharedFrom.Hex()}, {Key: "name", Value: face.Name}}
	}
	sources := []ordered.Map{}
	for _, r := range rows {
		f := findGateway(r.Gateways, fonepay)
		if r.HostelID == hostel || !slices.Contains(reach, r.HostelID) || faces[r.HostelID].Name == "" || !h.shareable(f) {
			continue
		}
		sources = append(sources, ordered.Map{{Key: "coverUrl", Value: strOrNil(faces[r.HostelID].Cover)}, {Key: "id", Value: r.HostelID.Hex()}, {Key: "merchantCode", Value: strOrNil(f.MerchantCode)}, {Key: "name", Value: faces[r.HostelID].Name}, {Key: "usedBy", Value: usedBy(r.HostelID)}})
	}
	return ordered.Map{{Key: "from", Value: from}, {Key: "sources", Value: sources}, {Key: "usedBy", Value: usedBy(hostel)}}, nil
}

// useSharedGateway points hostel at another of the owner's branches. The login
// is tried first, so a branch never starts on a setup Fonepay refuses.
func (h *Handler) useSharedGateway(c *gin.Context, p *authz.Principal, hostel bson.ObjectID, useFrom, pin string) error {
	source, err := bson.ObjectIDFromHex(useFrom)
	unavailable := finance.Err("GATEWAY_NOT_CONFIGURED", "That branch does not have its own Fonepay taking payments.")
	if err != nil || source == hostel || !slices.Contains(shareReach(p), source) {
		return unavailable
	}
	list, err := h.gatewayDocs(c, source)
	if err != nil {
		return err
	}
	if !h.shareable(findGateway(list, fonepay)) {
		return unavailable
	}
	using, err := h.followers(c, hostel)
	if err != nil {
		return err
	}
	if len(using) > 0 {
		return finance.Err("GATEWAY_SHARED", "Other branches use this branch's Fonepay. Stop sharing it there first.")
	}
	if err := h.confirmPayoutPin(c, p, pin); err != nil {
		return err
	}
	if h.Fonepay == nil {
		return errors.New("payment gateways: no Fonepay adapter wired")
	}
	creds, err := h.fonepayCredentials(c, source)
	if err != nil {
		return err
	}
	if err := h.Fonepay.TestLogin(c, creds); err != nil {
		return err
	}
	return h.copyGateway(c, p, source, hostel)
}

// copyGateway makes branch's Fonepay the same as source's: terminal, key, login
// and on/off. All of it lands or none, so a branch never signs with one key and
// logs in with another.
func (h *Handler) copyGateway(ctx context.Context, p *authz.Principal, source, branch bson.ObjectID) error {
	changed := false
	err := mongox.InTx(ctx, h.DB, func(ctx context.Context) error {
		changed = false
		list, err := h.gatewayDocs(ctx, source)
		if err != nil {
			return err
		}
		src := findGateway(list, fonepay)
		if src == nil || src.SharedFrom != nil {
			return finance.Err("GATEWAY_NOT_CONFIGURED", "That branch no longer has its own Fonepay.")
		}
		if list, err = h.gatewayDocs(ctx, branch); err != nil {
			return err
		}
		old := findGateway(list, fonepay)
		changed = old == nil || old.SharedFrom == nil || *old.SharedFrom != source || strOrNil(old.MerchantCode) != strOrNil(src.MerchantCode)
		for _, purpose := range credentialPurposes(fonepay) {
			plain, err := h.readSecret(ctx, source, fonepay, purpose)
			if err != nil {
				return err
			}
			if plain == "" {
				continue
			}
			// An unreadable old copy is replaced like a different one.
			if held, err := h.readSecret(ctx, branch, fonepay, purpose); err == nil && held == plain {
				continue
			}
			if _, _, err := h.storeSecret(ctx, p, branch, fonepay, purpose, plain); err != nil {
				return err
			}
			changed = true
		}
		next := *src
		next.SharedFrom = &source
		if next.EnabledAt != nil {
			// A QR older than enabledAt is never handed out again, so a new setup starts a new one.
			at := nowMS()
			next.EnabledAt = &at
			if !changed && old.EnabledAt != nil {
				next.EnabledAt = old.EnabledAt
			}
		}
		return h.writeGateway(ctx, branch, &next, p)
	})
	if err != nil {
		return err
	}
	if err := h.auditProfile(ctx, p, branch, audit.Finance{Action: "GATEWAY_CONFIG_UPDATED", Reason: fonepay + " copied from hostel " + source.Hex(), Source: "GATEWAY_CONFIG_EDITOR"}); err != nil {
		return err
	}
	if changed {
		h.alertPayoutChange(ctx, branch, fonepay, p)
	}
	return nil
}

// syncFollowers carries a change of source's Fonepay to every branch using it.
// Every branch is tried; the first failure is returned, and saving again retries.
func (h *Handler) syncFollowers(ctx context.Context, p *authz.Principal, source bson.ObjectID) error {
	ids, err := h.followers(ctx, source)
	if err != nil {
		return err
	}
	for _, id := range ids {
		err = errors.Join(err, h.copyGateway(ctx, p, source, id))
	}
	if err != nil {
		slog.ErrorContext(ctx, "gateway_share_sync_failed", "category", "payments", "hostelId", source.Hex(), "error", err.Error())
		return httpx.NewError(http.StatusInternalServerError, "GATEWAY_SHARE_FAILED", "Saved here, but not in every branch that uses this Fonepay. Save again.", nil)
	}
	return nil
}
