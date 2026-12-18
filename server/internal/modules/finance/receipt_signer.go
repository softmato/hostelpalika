package finance

import (
	"context"
	"errors"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

// Signer is what a receipt prints under its signature line (Bills & receipts):
// "WOW GROUP" over "Account Department". Empty fields keep the staff member
// who took the money and "Received by".
type Signer struct{ Name, Title string }

func (s Signer) set() bool { return s.Name != "" || s.Title != "" }

func storedSigner(ctx context.Context, db *mongo.Database, hostel bson.ObjectID) (Signer, error) {
	var s struct {
		Receipt struct {
			SignerName  string `bson:"signerName"`
			SignerTitle string `bson:"signerTitle"`
		} `bson:"receipt"`
	}
	err := db.Collection("hostelsettings").FindOne(ctx, bson.D{{Key: "hostelId", Value: hostel}},
		options.FindOne().SetProjection(bson.D{{Key: "receipt", Value: 1}})).Decode(&s)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return Signer{}, err
	}
	return Signer{Name: s.Receipt.SignerName, Title: s.Receipt.SignerTitle}, nil
}

// SignerView is receiptSignerFor: the hostel's own signer, else (a branch that
// set none) its main hostel's — the main hostel's style is every branch's default.
type SignerView struct {
	Effective Signer
	Own       Signer
	Branch    bool // the hostel is a branch
	Inherited bool // a branch showing its main hostel's signer
}

func ReceiptSignerFor(ctx context.Context, db *mongo.Database, hostel bson.ObjectID) (SignerView, error) {
	own, err := storedSigner(ctx, db, hostel)
	if err != nil {
		return SignerView{}, err
	}
	var h struct {
		Parent *bson.ObjectID `bson:"parentHostelId"`
	}
	if err := db.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: hostel}},
		options.FindOne().SetProjection(bson.D{{Key: "parentHostelId", Value: 1}})).Decode(&h); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return SignerView{}, err
	}
	v := SignerView{Effective: own, Own: own, Branch: h.Parent != nil}
	if v.Branch && !own.set() {
		main, err := storedSigner(ctx, db, *h.Parent)
		if err != nil {
			return SignerView{}, err
		}
		v.Effective, v.Inherited = main, main.set()
	}
	return v, nil
}

// ApplySigner puts a signer on a receipt: its name replaces the staff member's.
func (in *ReceiptInput) ApplySigner(s Signer) {
	if s.Name != "" {
		in.ReceivedBy = s.Name
	}
	in.SignerTitle = s.Title
}
