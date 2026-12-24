package fixture

import (
	"context"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"golang.org/x/crypto/bcrypt"
)

// Native Branding (group native-brand): one brand in each state an address can be asked
// about. HostelKyc is the live one, so its resident's screens wear it. NativePayHostel is
// the one whose owner renews and pays; it has a second admin, who may not.
var (
	NativePreviewHostel = gid(30, 1)
	NativePayHostel     = gid(30, 10)
	NativeBranch        = gid(30, 20) // of HostelKyc
)

func init() {
	groupSeeds["native-brand"] = func(ctx context.Context, db *mongo.Database, now time.Time) error {
		day := 24 * time.Hour
		brand := func(n int, hostel bson.ObjectID, slug, stage string, end, offAt any) any {
			return d{{Key: "_id", Value: gid(30, 100+n)}, {Key: "hostelId", Value: hostel}, {Key: "slug", Value: slug}, {Key: "stage", Value: stage},
				{Key: "price", Value: d{{Key: "annual", Value: 100000}, {Key: "halfYearly", Value: 55000}, {Key: "monthly", Value: 10000}, {Key: "setup", Value: 35000}}},
				{Key: "period", Value: d{{Key: "cycle", Value: "monthly"}, {Key: "start", Value: nil}, {Key: "end", Value: end}}}, {Key: "offAt", Value: offAt},
				{Key: "brand", Value: d{{Key: "name", Value: "Brand " + slug}, {Key: "shortName", Value: slug}, {Key: "color", Value: "#7a1f2b"}, {Key: "logoUrl", Value: "https://files.example.test/" + slug + ".png"},
					{Key: "iconUrl", Value: ""}, {Key: "supportEmail", Value: "help@" + slug + ".test"}, {Key: "supportPhone", Value: ""}}},
				{Key: "web", Value: d{{Key: "host", Value: "portal." + slug + ".test"}, {Key: "status", Value: "ACTIVE"}}},
				{Key: "android", Value: d{{Key: "package", Value: "com.softmato." + slug}, {Key: "storeUrl", Value: nil}}},
				{Key: "ios", Value: d{{Key: "bundleId", Value: "com.softmato." + slug + ".ios"}, {Key: "storeUrl", Value: "https://apps.apple.com/app/" + slug}}},
				{Key: "testers", Value: bson.A{UserPublic}}, {Key: "createdAt", Value: fixedAt}, {Key: "updatedAt", Value: fixedAt}, {Key: "__v", Value: 0}}
		}
		end := time.Date(2030, 1, 14, 18, 14, 59, 999_000_000, time.UTC) // the end of 30 Poush 2086
		owner, partner := gid(30, 11), gid(30, 12)
		member := func(n int, user bson.ObjectID) any {
			return d{{Key: "_id", Value: gid(30, n)}, {Key: "hostelId", Value: NativePayHostel}, {Key: "userId", Value: user}, {Key: "role", Value: "HOSTEL_ADMIN"}, {Key: "status", Value: "ACTIVE"}, {Key: "createdAt", Value: fixedAt}}
		}
		// Works at a branch of the live client and at a hostel that is nobody's client.
		pass, err := bcrypt.GenerateFromPassword([]byte(Password), 4)
		if err != nil {
			return err
		}
		twoHomes := append(setupUser(gid(30, 21), "two.homes@contract.test", "WARDEN", bson.A{NativeBranch, HostelSuspended}, now), bson.E{Key: "passwordHash", Value: string(pass)})
		// Only at the client that is off, and there and at one more.
		offHome := append(setupUser(gid(30, 22), "off.home@contract.test", "WARDEN", bson.A{gid(30, 3)}, now), bson.E{Key: "passwordHash", Value: string(pass)})
		offTwo := append(setupUser(gid(30, 23), "off.two@contract.test", "WARDEN", bson.A{gid(30, 3), HostelSuspended}, now), bson.E{Key: "passwordHash", Value: string(pass)})
		// Codes already on their way (move.json), to our address; the secret is 43 times "s".
		// "expired-code", "blocked-code", "borrowed-code" and "returned-code", as their hashes.
		moving := func(n int, hash string, user bson.ObjectID, temp any, left time.Duration) any {
			return d{{Key: "_id", Value: gid(30, 50+n)}, {Key: "codeHash", Value: hash}, {Key: "challenge", Value: "1kuTyfG2DrM45ctBXWo2vZIO3Q6bNvfqXHMNDhD_FH8"}, {Key: "to", Value: ""},
				{Key: "userId", Value: user}, {Key: "sessionId", Value: gid(30, 40+n)}, {Key: "temporaryCredentialId", Value: temp}, {Key: "createdAt", Value: now}, {Key: "expiresAt", Value: now.Add(left)}}
		}
		leaving := func(n int, user bson.ObjectID) any {
			return d{{Key: "_id", Value: gid(30, 40+n)}, {Key: "userId", Value: user}, {Key: "revokedAt", Value: nil}, {Key: "expiresAt", Value: now.Add(day)}, {Key: "createdAt", Value: now}}
		}
		old := func(n int, hostel bson.ObjectID, field, value string) any {
			return d{{Key: "_id", Value: gid(30, n)}, {Key: "hostelId", Value: hostel}, {Key: field, Value: value}, {Key: "createdAt", Value: fixedAt}}
		}
		return insertAll(ctx, db, map[string][]any{
			"movecodes": {
				moving(1, "tzYnmU3wjjgyKIYFzuBhWOR4JVdsi91KncIB6PiZNPM", UserResident, nil, -time.Second),
				moving(2, "SJjDs7XxUU4uE7oNtpAaeiGu-ErsnU-PvRnvi2hj6HU", UserInactive, nil, time.Hour),
				moving(3, "A1L4zulkQZMVUNr7hFjBPD3Lqi5GFnCor2wDnL-bL68", UserPublic, oid("e1"), time.Hour),
				moving(4, "0bwcPm5Xt2iHVShQdzA-vR7ftgRrCzde6J-UPDUdjVM", UserPublic, oid("e2"), time.Hour),
			},
			"sessions": {leaving(1, UserResident), leaving(2, UserInactive), leaving(3, UserPublic), leaving(4, UserPublic)},
			"hostels": {d{{Key: "_id", Value: NativeBranch}, {Key: "name", Value: "Live Branch"}, {Key: "slug", Value: "live-branch"}, {Key: "ownerId", Value: UserAdmin}, {Key: "parentHostelId", Value: HostelKyc}, {Key: "isDeleted", Value: false},
				{Key: "status", Value: "PUBLISHED"}, {Key: "verificationStatus", Value: "VERIFIED"}, {Key: "createdAt", Value: fixedAt}, {Key: "updatedAt", Value: fixedAt}, {Key: "__v", Value: 0}}, d{{Key: "_id", Value: NativePayHostel}, {Key: "name", Value: "Native Pay"}, {Key: "slug", Value: "native-pay"}, {Key: "ownerId", Value: owner}, {Key: "parentHostelId", Value: nil}, {Key: "isDeleted", Value: false},
				{Key: "status", Value: "PUBLISHED"}, {Key: "verificationStatus", Value: "VERIFIED"}, {Key: "createdAt", Value: fixedAt}, {Key: "updatedAt", Value: fixedAt}, {Key: "__v", Value: 0}}},
			"users":         {setupUser(owner, "native.owner@contract.test", "HOSTEL_ADMIN", bson.A{NativePayHostel}, now), setupUser(partner, "native.partner@contract.test", "HOSTEL_ADMIN", bson.A{NativePayHostel}, now), twoHomes, offHome, offTwo},
			"hostelmembers": {member(13, owner), member(14, partner)},
			"hostelsubscriptions": {d{{Key: "_id", Value: gid(30, 15)}, {Key: "hostelId", Value: NativePayHostel}, {Key: "status", Value: "ACTIVE"}, {Key: "planId", Value: "pro"}, {Key: "planName", Value: "Pro"}, {Key: "cycle", Value: "annual"}, {Key: "cycleMonths", Value: 12},
				{Key: "source", Value: "PUBLIC"}, {Key: "currentPeriodEnd", Value: end}, {Key: "dueBy", Value: nil}, {Key: "createdAt", Value: fixedAt}, {Key: "updatedAt", Value: fixedAt}, {Key: "__v", Value: 0}}},
			"fileassets": {d{{Key: "_id", Value: gid(30, 16)}, {Key: "ownerId", Value: owner}, {Key: "isDeleted", Value: false}, {Key: "status", Value: "ACTIVE"}, {Key: "kind", Value: "PAYMENT_PROOF"}, {Key: "uploadCompletedAt", Value: now.Add(-time.Hour)}, {Key: "createdAt", Value: fixedAt}}},
			// Links to our site from before a hostel had an address of its own (links.json).
			"residentjoinlinks":  {old(61, NativeBranch, "token", "livejoin0001"), old(62, HostelSuspended, "token", "plainjoin001")},
			"admissionformlinks": {old(63, HostelKyc, "token", "liveform0001"), old(64, gid(30, 3), "token", "offform00001")},
			"paymentintents":     {old(65, HostelKyc, "reference", "TXN-LIVE-0001")},
			"cookaccounts":       {old(66, HostelKyc, "invitationToken", "live-cook-token-000001")},
			"guardianaccesses":   {old(67, HostelKyc, "invitationToken", "live-guardian-token-01")},
			"nativebrands": {
				brand(10, NativePayHostel, "pay", "LIVE", end, nil),
				brand(1, HostelKyc, "live", "LIVE", now.Add(20*day), nil),
				brand(2, NativePreviewHostel, "preview", "PREVIEW", nil, nil),
				brand(3, gid(30, 3), "off", "LIVE", now.Add(20*day), now.Add(-day)),
				brand(4, gid(30, 4), "grace", "LIVE", now.Add(-day), nil),
				brand(5, gid(30, 5), "lapsed", "LIVE", now.Add(-10*day), nil),
				brand(6, gid(30, 6), "gone", "LIVE", now.Add(-60*day), nil),
				brand(7, gid(30, 7), "setup", "SETUP", nil, nil),
			}})
	}
}
