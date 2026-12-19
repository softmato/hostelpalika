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
// PAN is the hostel's 9-digit PAN/VAT number, printed beside the signature on bills and receipts.
type Signer struct{ Name, Title, PAN string }

func (s Signer) set() bool { return s.Name != "" || s.Title != "" || s.PAN != "" }

func storedSigner(ctx context.Context, db *mongo.Database, hostel bson.ObjectID) (Signer, error) {
	var s struct {
		Receipt struct {
			SignerName  string `bson:"signerName"`
			SignerTitle string `bson:"signerTitle"`
			PANNumber   string `bson:"panNumber"`
		} `bson:"receipt"`
	}
	err := db.Collection("hostelsettings").FindOne(ctx, bson.D{{Key: "hostelId", Value: hostel}},
		options.FindOne().SetProjection(bson.D{{Key: "receipt", Value: 1}})).Decode(&s)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return Signer{}, err
	}
	return Signer{Name: s.Receipt.SignerName, Title: s.Receipt.SignerTitle, PAN: s.Receipt.PANNumber}, nil
}

// DefaultSignerTitle sits under the hostel's name until the hostel writes its own.
const DefaultSignerTitle = "Account Department"

// SignerView is receiptSignerFor: the hostel's own signer, else (a branch that
// set none) its main hostel's, else the main hostel's name over "Account
// Department" — so every receipt carries the hostel, and the form opens filled.
type SignerView struct {
	Effective Signer
	Own       Signer
	Main      bson.ObjectID // the main hostel (itself when not a branch)
	Branch    bool          // the hostel is a branch
	Inherited bool          // a branch showing its main hostel's saved signer
	Default   bool          // nothing saved: the hostel's own data
}

func ReceiptSignerFor(ctx context.Context, db *mongo.Database, hostel bson.ObjectID) (SignerView, error) {
	own, err := storedSigner(ctx, db, hostel)
	if err != nil {
		return SignerView{}, err
	}
	var h struct {
		Name   string         `bson:"name"`
		Parent *bson.ObjectID `bson:"parentHostelId"`
	}
	if err := db.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: hostel}},
		options.FindOne().SetProjection(bson.D{{Key: "name", Value: 1}, {Key: "parentHostelId", Value: 1}})).Decode(&h); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return SignerView{}, err
	}
	v := SignerView{Effective: own, Own: own, Main: hostel, Branch: h.Parent != nil}
	mainName := h.Name
	if v.Branch {
		v.Main = *h.Parent
		if !own.set() {
			main, err := storedSigner(ctx, db, *h.Parent)
			if err != nil {
				return SignerView{}, err
			}
			v.Effective, v.Inherited = main, main.set()
		}
		var m struct {
			Name string `bson:"name"`
		}
		if db.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: *h.Parent}}, options.FindOne().SetProjection(bson.D{{Key: "name", Value: 1}})).Decode(&m) == nil && m.Name != "" {
			mainName = m.Name
		}
	}
	if !v.Effective.set() {
		v.Effective, v.Default = Signer{Name: mainName, Title: DefaultSignerTitle}, true
	}
	return v, nil
}

// ApplySigner puts a signer on a receipt: its name replaces the staff member's.
func (in *ReceiptInput) ApplySigner(s Signer) {
	if s.Name != "" {
		in.ReceivedBy = s.Name
	}
	in.SignerTitle = s.Title
	in.SignerPAN = s.PAN
}
