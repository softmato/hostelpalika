package fixture

import (
	"context"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
)

// Native Branding (group native-brand): one brand in each state an address can be asked
// about. HostelKyc is the live one, so its resident's screens wear it.
var NativePreviewHostel = gid(30, 1)

func init() {
	groupSeeds["native-brand"] = func(ctx context.Context, db *mongo.Database, now time.Time) error {
		day := 24 * time.Hour
		brand := func(n int, hostel bson.ObjectID, slug, stage string, end, offAt any) any {
			return d{{Key: "_id", Value: gid(30, 100+n)}, {Key: "hostelId", Value: hostel}, {Key: "slug", Value: slug}, {Key: "stage", Value: stage},
				{Key: "price", Value: d{{Key: "annual", Value: 100000}, {Key: "halfYearly", Value: 55000}, {Key: "monthly", Value: 10000}, {Key: "setup", Value: 35000}}},
				{Key: "period", Value: d{{Key: "cycle", Value: "monthly"}, {Key: "start", Value: nil}, {Key: "end", Value: end}}}, {Key: "offAt", Value: offAt},
				{Key: "brand", Value: d{{Key: "name", Value: "Brand " + slug}, {Key: "shortName", Value: slug}, {Key: "color", Value: "#7a1f2b"}, {Key: "logoUrl", Value: "https://files.example.test/" + slug + ".png"},
					{Key: "iconUrl", Value: ""}, {Key: "supportEmail", Value: "help@" + slug + ".test"}, {Key: "supportPhone", Value: ""}}},
				{Key: "web", Value: d{{Key: "host", Value: "portal." + slug + ".test"}}},
				{Key: "android", Value: d{{Key: "package", Value: "com.softmato." + slug}, {Key: "storeUrl", Value: nil}}},
				{Key: "ios", Value: d{{Key: "bundleId", Value: "com.softmato." + slug + ".ios"}, {Key: "storeUrl", Value: "https://apps.apple.com/app/" + slug}}},
				{Key: "testers", Value: bson.A{UserPublic}}, {Key: "createdAt", Value: fixedAt}, {Key: "updatedAt", Value: fixedAt}, {Key: "__v", Value: 0}}
		}
		return insertAll(ctx, db, map[string][]any{"nativebrands": {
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
