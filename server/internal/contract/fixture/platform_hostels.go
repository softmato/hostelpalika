package fixture

import (
	"context"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
)

// The superadmin's hostel queue (group 13): a hostel waiting for approval with its
// owner and application, a branch waiting (superadmin only), an archived hostel in
// its grace period and one whose grace ran out.
var (
	PlatHostelPending  = gid(13, 1)
	PlatOwnerPending   = gid(13, 2)
	PlatHostelArchived = gid(13, 3)
	PlatOwnerArchived  = gid(13, 4)
	PlatBranchPending  = gid(13, 5)
	PlatHostelOverdue  = gid(13, 6)

	// One row per branch of the list's stage and plan readings (stage, billable,
	// plan): turned down, sent back for documents, and three approved customers on
	// a trial, a paid period ending this week (with a live branch) and past due.
	PlatHostelRejected = gid(13, 8)
	PlatHostelSentBack = gid(13, 9)
	PlatHostelTrial    = gid(13, 11)
	PlatHostelExpiring = gid(13, 12)
	PlatHostelPastDue  = gid(13, 13)
	PlatBranchLive     = gid(13, 17)
)

// listStageDocs are the rows behind the list's stage, billable and plan cases.
func listStageDocs(now time.Time) (hostels, apps, plans []any) {
	day := 24 * time.Hour
	approved := []e{{Key: "status", Value: "APPROVED"}, {Key: "parentHostelId", Value: nil}}
	hostels = []any{
		hostelRow(PlatHostelRejected, PlatOwnerArchived, "Turned Down Hostel", "turned-down-hostel-kalanki", "Kalanki", 6000, 8000, fixedAt,
			e{Key: "status", Value: "REJECTED"}, e{Key: "verificationStatus", Value: "REJECTED"}, e{Key: "parentHostelId", Value: nil}),
		hostelRow(PlatHostelSentBack, PlatOwnerArchived, "Sent Back Hostel", "sent-back-hostel-balkhu", "Balkhu", 6000, 8000, fixedAt,
			e{Key: "status", Value: "PENDING_APPROVAL"}, e{Key: "verificationStatus", Value: "PENDING"}, e{Key: "parentHostelId", Value: nil}),
		hostelRow(PlatHostelTrial, PlatOwnerArchived, "Trial Hostel", "trial-hostel-chabahil", "Chabahil", 6000, 8000, fixedAt, approved...),
		hostelRow(PlatHostelExpiring, PlatOwnerArchived, "Expiring Hostel", "expiring-hostel-chabahil", "Chabahil", 6000, 8000, fixedAt, approved...),
		hostelRow(PlatHostelPastDue, PlatOwnerArchived, "Lakeside Past Due", "lakeside-past-due-pokhara", "Lakeside", 6000, 8000, fixedAt,
			e{Key: "parentHostelId", Value: nil}, e{Key: "location", Value: d{{Key: "address", Value: "Lakeside Road"}, {Key: "area", Value: "Lakeside"}, {Key: "city", Value: "Pokhara"},
				{Key: "province", Value: "Gandaki"}, {Key: "lat", Value: 28.2}, {Key: "lng", Value: 83.96}, {Key: "locationSource", Value: "MANUAL"}}}),
		hostelRow(PlatBranchLive, PlatOwnerArchived, "Expiring Hostel Two", "expiring-hostel-two-chabahil", "Chabahil", 6000, 8000, fixedAt,
			e{Key: "status", Value: "APPROVED"}, e{Key: "parentHostelId", Value: PlatHostelExpiring}),
	}
	apps = []any{d{{Key: "_id", Value: gid(13, 10)}, {Key: "hostelId", Value: PlatHostelSentBack}, {Key: "applicantId", Value: PlatOwnerArchived}, {Key: "submittedBy", Value: PlatOwnerArchived},
		{Key: "source", Value: "PUBLIC"}, {Key: "requestedDocuments", Value: bson.A{}}, {Key: "snapshot", Value: d{}}, {Key: "isDeleted", Value: false},
		{Key: "status", Value: "NEEDS_MORE_INFO"}, {Key: "submittedAt", Value: fixedAt}, {Key: "createdAt", Value: fixedAt}, {Key: "updatedAt", Value: fixedAt}, {Key: "__v", Value: 0}}}
	plan := func(n int, hostel bson.ObjectID, status string, end time.Time, extra ...e) any {
		return append(d{{Key: "_id", Value: gid(13, n)}, {Key: "hostelId", Value: hostel}, {Key: "planId", Value: "pro"}, {Key: "planName", Value: "Pro"},
			{Key: "status", Value: status}, {Key: "lifetime", Value: false}, {Key: "currentPeriodEnd", Value: end}, {Key: "createdAt", Value: fixedAt}, {Key: "updatedAt", Value: fixedAt}}, extra...)
	}
	plans = []any{
		plan(14, PlatHostelTrial, "ACTIVE", now.Add(5*day), e{Key: "trialEndsAt", Value: now.Add(5 * day)}),
		plan(15, PlatHostelExpiring, "ACTIVE", now.Add(5*day)),
		plan(16, PlatHostelPastDue, "PAST_DUE", now.Add(-2*day)),
	}
	return hostels, apps, plans
}

// ownBaseHostels fills the required and defaulted fields some base rows were
// written without (Hostel.ownerId, RatingReview.userId, …): the platform lists
// serialise every row, where a real row always has them.
func ownBaseHostels(ctx context.Context, db *mongo.Database) error {
	for hostel, owner := range map[bson.ObjectID]bson.ObjectID{HostelKyc: UserAdmin, HostelSuspended: UserWarden} {
		if _, err := db.Collection("hostels").UpdateOne(ctx, d{{Key: "_id", Value: hostel}}, d{{Key: "$set", Value: d{{Key: "ownerId", Value: owner}}}}); err != nil {
			return err
		}
	}
	// Schema defaults the base rows skipped, field by field where it is missing.
	for _, f := range []struct {
		coll, field string
		value       any
	}{
		{"hostels", "ownerId", UserAdmin}, {"hostels", "status", "DRAFT"}, {"hostels", "verificationStatus", "UNVERIFIED"},
		{"hostels", "createdAt", fixedAt}, {"hostels", "updatedAt", fixedAt},
		{"ratingreviews", "userId", UserResident}, {"sponsors", "kind", "COLLEGE"},
		{"hostelreferralcodes", "commissionType", "AMOUNT"}, {"hostelreferralcodes", "commissionValue", 0},
	} {
		if _, err := db.Collection(f.coll).UpdateMany(ctx, d{{Key: f.field, Value: d{{Key: "$exists", Value: false}}}}, d{{Key: "$set", Value: d{{Key: f.field, Value: f.value}}}}); err != nil {
			return err
		}
	}
	return nil
}

func init() {
	groupSeeds["platform-hostels"] = func(ctx context.Context, db *mongo.Database, now time.Time) error {
		if err := ownBaseHostels(ctx, db); err != nil {
			return err
		}
		day := 24 * time.Hour
		pending := hostelRow(PlatHostelPending, PlatOwnerPending, "Queue Hostel", "queue-hostel-kalanki", "Kalanki", 7000, 9000, fixedAt,
			e{Key: "status", Value: "PENDING_APPROVAL"}, e{Key: "verificationStatus", Value: "PENDING"}, e{Key: "parentHostelId", Value: nil},
			e{Key: "contact", Value: d{{Key: "email", Value: "queue-owner@contract.test"}, {Key: "phone", Value: "9800000131"}}})
		branch := hostelRow(PlatBranchPending, OwnerPublished, "Fixture Lakeside Third", "fixture-lakeside-third-balkhu", "Balkhu", 7000, 9000, fixedAt,
			e{Key: "status", Value: "PENDING_APPROVAL"}, e{Key: "verificationStatus", Value: "PENDING"}, e{Key: "parentHostelId", Value: HostelPublished})
		archived := hostelRow(PlatHostelArchived, PlatOwnerArchived, "Gone Hostel", "gone-hostel-chabahil", "Chabahil", 6000, 8000, fixedAt,
			e{Key: "isDeleted", Value: true}, e{Key: "deletedAt", Value: fixedAt}, e{Key: "archiveReason", Value: "Owner closed"},
			e{Key: "purgeScheduledAt", Value: now.Add(20 * day)})
		overdue := hostelRow(PlatHostelOverdue, PlatOwnerArchived, "Overdue Hostel", "overdue-hostel-chabahil", "Chabahil", 6000, 8000, fixedAt,
			e{Key: "isDeleted", Value: true}, e{Key: "deletedAt", Value: fixedAt}, e{Key: "archiveReason", Value: "Owner closed"},
			e{Key: "purgeScheduledAt", Value: now.Add(-day)})
		owner := ownerUser(PlatOwnerPending, "queue-owner@contract.test", "Queue Owner", PlatHostelPending, fixedAt)
		gone := ownerUser(PlatOwnerArchived, "gone-owner@contract.test", "Gone Owner", PlatHostelArchived, fixedAt)
		for i := range gone {
			if gone[i].Key == "hostelIds" {
				gone[i].Value = bson.A{}
			}
		}
		stageHostels, stageApps, stagePlans := listStageDocs(now)
		return insertAll(ctx, db, map[string][]any{
			"users":   append(platformStaff(fixedAt), owner, gone),
			"hostels": append([]any{pending, branch, archived, overdue}, stageHostels...),
			"hostelapplications": append([]any{d{{Key: "_id", Value: gid(13, 7)}, {Key: "hostelId", Value: PlatHostelPending}, {Key: "applicantId", Value: PlatOwnerPending}, {Key: "submittedBy", Value: PlatOwnerPending},
				{Key: "source", Value: "PUBLIC"}, {Key: "requestedDocuments", Value: bson.A{}}, {Key: "snapshot", Value: d{}}, {Key: "isDeleted", Value: false},
				{Key: "status", Value: "PENDING"}, {Key: "submittedAt", Value: fixedAt}, {Key: "createdAt", Value: fixedAt}, {Key: "updatedAt", Value: fixedAt}, {Key: "__v", Value: 0}}}, stageApps...),
			"hostelsubscriptions": stagePlans,
		})
	}
}
