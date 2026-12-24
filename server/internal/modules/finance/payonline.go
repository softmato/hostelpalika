package finance

import (
	"context"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
)

// The two refusals of a hostel that takes online payment. TS: pay-online.service.ts.
const (
	payOnlineOnly  = "Your hostel takes online payment. Pay with Pay now, or give cash to the hostel."
	deskCashOnly   = "This hostel takes online payment. Record cash here; anything else is paid online by the resident."
	fonepayGateway = "FONEPAY"
)

// OnlineOnly says a hostel is paid online or in cash and no other way: its Fonepay is
// on. Fonepay's QR takes every bank app and wallet, so its own QR, wallet IDs and bank
// account are not offered beside it (owner, 2026-12-24). eSewa's or Khalti's own
// checkout takes only that wallet, so either one alone does not count.
func OnlineOnly(ctx context.Context, db *mongo.Database, hostel bson.ObjectID, production bool) (bool, error) {
	live := bson.D{{Key: "provider", Value: fonepayGateway}, {Key: "enabledAt", Value: bson.D{{Key: "$ne", Value: nil}}}, {Key: "accountKind", Value: bson.D{{Key: "$ne", Value: "PERSONAL"}}},
		{Key: "merchantCode", Value: bson.D{{Key: "$nin", Value: bson.A{nil, ""}}}}}
	if production {
		live = append(live, bson.E{Key: "mode", Value: "LIVE"})
	}
	n, err := db.Collection("hostelpaymentprofiles").CountDocuments(ctx, bson.D{{Key: "hostelId", Value: hostel}, {Key: "gateways", Value: bson.D{{Key: "$elemMatch", Value: live}}}})
	return n > 0, err
}

// RefuseManualClaim refuses a resident's payment proof while their hostel is paid online.
func RefuseManualClaim(ctx context.Context, db *mongo.Database, hostel bson.ObjectID, production bool) error {
	return refuseIfOnline(ctx, db, hostel, production, payOnlineOnly)
}

// RefuseManualDesk refuses a desk payment that is not cash while the hostel is paid online.
func RefuseManualDesk(ctx context.Context, db *mongo.Database, hostel bson.ObjectID, production bool) error {
	return refuseIfOnline(ctx, db, hostel, production, deskCashOnly)
}

func refuseIfOnline(ctx context.Context, db *mongo.Database, hostel bson.ObjectID, production bool, message string) error {
	on, err := OnlineOnly(ctx, db, hostel, production)
	if err != nil {
		return err
	}
	if on {
		return Err("PAY_ONLINE_ONLY", message)
	}
	return nil
}
