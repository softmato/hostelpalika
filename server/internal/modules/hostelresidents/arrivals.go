package hostelresidents

import (
	"context"
	"log/slog"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

// A resident registered for a later day is PENDING ("To check in") until that
// day: their joining bill is owed and collectable now, but they are not counted
// as living here and no rent is billed. They used to go on the roll as ACTIVE the
// moment the form was saved (2026-12-13).

// arrivesLater says whether a check-in date is after today in Nepal.
func arrivesLater(moveIn, now time.Time) bool { return moveIn.After(bs.Today(now)) }

// rebook takes back what was billed for a check-in day that is no longer it: the
// unpaid rent goes (checking in bills the right days) and the joining bill is due
// on the new day. Money already settled stays as it is.
func (s *Service) rebook(ctx context.Context, r *Resident, to time.Time, p *authz.Principal) {
	invoices := s.DB.Collection("invoices")
	cur, err := invoices.Find(ctx, bson.D{{Key: "hostelId", Value: r.HostelID}, {Key: "kind", Value: "MONTHLY_RENT"}, {Key: "residentId", Value: r.ID}, {Key: "status", Value: "OPEN"}})
	if err != nil {
		nonFatal(ctx, err)
		return
	}
	var rent []struct {
		ID bson.ObjectID `bson:"_id"`
	}
	nonFatal(ctx, cur.All(ctx, &rent))
	for _, inv := range rent {
		_, err := s.Ledger.VoidInvoice(ctx, inv.ID.Hex(), p, "Check-in date changed")
		nonFatal(ctx, err)
	}
	_, err = invoices.UpdateMany(ctx, bson.D{{Key: "hostelId", Value: r.HostelID}, {Key: "kind", Value: "ADMISSION_FEE"}, {Key: "residentId", Value: r.ID}, {Key: "status", Value: "OPEN"}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "dueDate", Value: to}, {Key: "updatedAt", Value: now()}}}})
	nonFatal(ctx, err)
}

// CheckInArrivals is checkInArrivals, the first step of the billing-cycle job:
// everyone whose check-in day has come is checked in, which bills their first
// month. Only rows untouched since before that day: staff who set somebody back to
// "To check in" on the day itself are not overruled the next night.
func (s *Service) CheckInArrivals(ctx context.Context, now time.Time, only *bson.ObjectID) (int, error) {
	filter := bson.D{{Key: "isDeleted", Value: false}, {Key: "moveInDate", Value: bson.D{{Key: "$lte", Value: bs.Today(now)}}}, {Key: "status", Value: "PENDING"},
		{Key: "$expr", Value: bson.D{{Key: "$lt", Value: bson.A{"$updatedAt", "$moveInDate"}}}}}
	if only != nil {
		filter = append(filter, bson.E{Key: "hostelId", Value: *only})
	}
	cur, err := s.DB.Collection("residents").Find(ctx, filter)
	if err != nil {
		return 0, err
	}
	var rows []struct {
		ID        bson.ObjectID `bson:"_id"`
		HostelID  bson.ObjectID `bson:"hostelId"`
		UpdatedBy bson.ObjectID `bson:"updatedBy"`
	}
	if err := cur.All(ctx, &rows); err != nil {
		return 0, err
	}
	in := 0
	for _, r := range rows {
		// On behalf of whoever set the date.
		p := &authz.Principal{UserID: r.UpdatedBy.Hex(), Role: authz.HostelAdmin, HostelIDs: []string{r.HostelID.Hex()}}
		if _, err := s.UpdateStatus(ctx, r.ID.Hex(), r.HostelID.Hex(), "ACTIVE", p); err != nil {
			slog.ErrorContext(ctx, "resident_arrival_failed", "residentId", r.ID.Hex(), "error", err.Error())
			continue
		}
		in++
	}
	return in, nil
}
