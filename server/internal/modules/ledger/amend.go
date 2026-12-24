package ledger

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/money"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// AmendedInvoice is amendInvoice's answer: the bill that replaced it, if any is left.
type AmendedInvoice struct {
	InvoiceID    string  `json:"invoiceId"`
	ReplacedByID *string `json:"replacedById"`
	Total        int64   `json:"totalAmount"`
}

// lockedBasis lines are changed elsewhere: a fine is waived, khata and credits are
// their own records. Only the charges staff priced can be changed here.
var lockedBasis = map[string]bool{"CREDIT": true, "FINE": true, "KHATA": true}

// DepositLine is the joining bill's deposit line, as both intakes write it.
const DepositLine = "Security deposit"

// AmendInvoice changes the amounts on a bill.
//
// A bill with money on it (joining charges paid in part) is changed where it stands: its
// payments, receipts and reference code all name it. It cannot go below what is paid, a
// bill already paid in full is not changed, and the finance log says which amounts moved
// (owner, 2026-12-24).
//
// A bill nobody has paid towards is replaced, keeping both bills on record:
// the old one is voided with the reason ("Changed: …") and a copy with the new
// amounts takes its place, pointing back at it. A line set to 0 leaves the bill;
// every line at 0 just voids it. amounts is one figure per line, in line order.
//
// A month's rent is edited too (owner, 2026-12-17): somebody who joined on Poush 10 is
// billed Poush 10 to 30. The resident's deposit follows its line; depositCollected takes
// the deposit off the bill and keeps that amount on the resident as collected
// before HostelPalika, so the record still says what the hostel holds.
func (e *Engine) AmendInvoice(ctx context.Context, rawID string, p *authz.Principal, reason string, amounts []int64, depositCollected *int64) (*AmendedInvoice, error) {
	missing := finance.Err("INVOICE_NOT_FOUND", "Invoice was not found.")
	reason = strings.TrimSpace(reason)
	if len(reason) < 3 {
		return nil, finance.Err("AMOUNT_OUT_OF_BOUNDS", "Changing a bill needs a reason.")
	}
	id, err := bson.ObjectIDFromHex(rawID)
	if err != nil {
		return nil, missing
	}
	scope := bson.A{}
	for _, h := range p.HostelIDs {
		if oid, err := bson.ObjectIDFromHex(h); err == nil {
			scope = append(scope, oid)
		}
	}
	var doc bson.D
	err = e.DB.Collection("invoices").FindOne(ctx, bson.D{{Key: "_id", Value: id}, {Key: "hostelId", Value: bson.D{{Key: "$in", Value: scope}}}}).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, missing
	}
	if err != nil {
		return nil, err
	}
	var inv struct {
		HostelID   bson.ObjectID `bson:"hostelId"`
		ResidentID bson.ObjectID `bson:"residentId"`
		Period     *string       `bson:"period"`
		Status     string        `bson:"status"`
		Total      int64         `bson:"totalAmount"`
		Lines      []struct {
			Amount      int64  `bson:"amount"`
			Basis       string `bson:"basis"`
			Description string `bson:"description"`
		} `bson:"lines"`
	}
	raw, _ := bson.Marshal(doc)
	if err := bson.Unmarshal(raw, &inv); err != nil {
		return nil, err
	}
	if inv.Status == "VOID" {
		return nil, finance.Err("INVOICE_NOT_OPEN", "This bill is already cancelled.")
	}
	if len(amounts) != len(inv.Lines) {
		return nil, finance.Err("AMOUNT_OUT_OF_BOUNDS", "Send one amount for every line on the bill.")
	}
	deposit := -1 // the deposit line's index; -1 when the bill has none
	for i, l := range inv.Lines {
		if l.Description == DepositLine {
			deposit = i
		}
	}
	if depositCollected != nil {
		if deposit < 0 {
			return nil, finance.Err("AMOUNT_OUT_OF_BOUNDS", "This bill has no deposit.")
		}
		if *depositCollected < 0 || *depositCollected > 10_000_000 {
			return nil, finance.Err("AMOUNT_OUT_OF_BOUNDS", "Write the deposit in whole rupees, 0 or more.")
		}
		amounts[deposit] = 0
	}
	var lineDocs bson.A
	for _, kv := range doc {
		if kv.Key == "lines" {
			lineDocs, _ = kv.Value.(bson.A)
		}
	}
	newLines, total, changed := bson.A{}, int64(0), false
	for i, l := range inv.Lines {
		next := amounts[i]
		if next != l.Amount {
			if lockedBasis[l.Basis] {
				return nil, finance.Err("AMOUNT_OUT_OF_BOUNDS", "A fine, khata or credit line cannot be changed here.")
			}
			if next < 0 || next > 10_000_000 {
				return nil, finance.Err("AMOUNT_OUT_OF_BOUNDS", "Write each amount in whole rupees, 0 or more.")
			}
			changed = true
		}
		if next == 0 {
			continue
		}
		line, _ := lineDocs[i].(bson.D)
		copyLine := bson.D{}
		for _, kv := range line {
			switch kv.Key {
			case "amount":
				copyLine = append(copyLine, bson.E{Key: "amount", Value: JSInt(next)})
			case "basis":
				if next != l.Amount {
					copyLine = append(copyLine, bson.E{Key: "basis", Value: "MANUAL"})
				} else {
					copyLine = append(copyLine, kv)
				}
			case "feeScheduleId":
				if next == l.Amount {
					copyLine = append(copyLine, kv)
				}
			default:
				copyLine = append(copyLine, kv)
			}
		}
		newLines = append(newLines, copyLine)
		total += next
	}
	if !changed {
		return nil, finance.Err("AMOUNT_OUT_OF_BOUNDS", "Nothing on the bill was changed.")
	}
	if total < 0 {
		return nil, finance.Err("AMOUNT_OUT_OF_BOUNDS", "The bill cannot come to less than 0.")
	}
	me, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		return nil, err
	}
	var newID *bson.ObjectID
	logged := reason
	err = appmongo.InTx(ctx, e.DB, func(ctx context.Context) error {
		newID, logged = nil, reason
		settled, last, err := e.settledOn(ctx, id)
		if err != nil {
			return err
		}
		at := now()
		if last != nil {
			if settled >= inv.Total {
				return finance.Err("INVOICE_ALREADY_PAID", "This bill is fully paid. Reverse a payment before changing it.")
			}
			if total < settled {
				return finance.Err("AMOUNT_OUT_OF_BOUNDS", "Rs "+money.GroupUS(settled)+" is already paid on this bill. It cannot be less than that.")
			}
			moved := []string{}
			for i, l := range inv.Lines {
				if amounts[i] != l.Amount {
					moved = append(moved, l.Description+": Rs "+money.GroupUS(l.Amount)+" to Rs "+money.GroupUS(amounts[i]))
				}
			}
			logged = reason + " (" + strings.Join(moved, ", ") + ")"
			res, err := e.DB.Collection("invoices").UpdateOne(ctx, bson.D{{Key: "_id", Value: id}, {Key: "status", Value: bson.D{{Key: "$ne", Value: "VOID"}}}, {Key: "totalAmount", Value: JSInt(inv.Total)}},
				bson.D{{Key: "$set", Value: bson.D{{Key: "lines", Value: newLines}, {Key: "totalAmount", Value: JSInt(total)}, {Key: "updatedBy", Value: me}, {Key: "updatedAt", Value: at}}}})
			if err != nil {
				return err
			}
			if res.ModifiedCount == 0 {
				return finance.Err("INVOICE_NOT_OPEN", "This bill was changed by someone else. Open it again.")
			}
			_, err = e.RecomputeInvoiceBalance(ctx, id)
			return err
		}
		set := bson.D{{Key: "status", Value: "VOID"}, {Key: "updatedBy", Value: me}, {Key: "voidReason", Value: "Changed: " + reason}, {Key: "voidedAt", Value: at}, {Key: "voidedBy", Value: me},
			{Key: "voidedKhataIds", Value: bson.A{}}, {Key: "updatedAt", Value: at}}
		if total > 0 {
			nid := bson.NewObjectID()
			newID = &nid
			set = append(set, bson.E{Key: "amendedToId", Value: nid})
		}
		res, err := e.DB.Collection("invoices").UpdateOne(ctx, bson.D{{Key: "_id", Value: id}, {Key: "status", Value: bson.D{{Key: "$ne", Value: "VOID"}}}}, bson.D{{Key: "$set", Value: set}})
		if err != nil {
			return err
		}
		if res.ModifiedCount == 0 {
			return finance.Err("INVOICE_NOT_OPEN", "This bill was changed by someone else. Open it again.")
		}
		if newID == nil {
			// Nothing left to bill: its khata lines go back to the khata, as a void does.
			_, err = e.DB.Collection("khataentries").UpdateMany(ctx, bson.D{{Key: "invoiceId", Value: id}}, bson.D{{Key: "$set", Value: bson.D{{Key: "invoiceId", Value: nil}, {Key: "updatedAt", Value: at}}}})
			return err
		}
		ref, err := e.AllocateReferenceCode(ctx, inv.HostelID, "")
		if err != nil {
			return err
		}
		skip := map[string]bool{"_id": true, "lines": true, "totalAmount": true, "status": true, "referenceCode": true, "voidReason": true, "voidedAt": true, "voidedBy": true,
			"voidedKhataIds": true, "amendedToId": true, "amendedFromId": true, "createdAt": true, "updatedAt": true, "updatedBy": true, "dunning": true, "__v": true}
		next := bson.D{{Key: "_id", Value: *newID}}
		for _, kv := range doc {
			if !skip[kv.Key] {
				next = append(next, kv)
			}
		}
		next = append(next, bson.E{Key: "lines", Value: newLines}, bson.E{Key: "totalAmount", Value: JSInt(total)}, bson.E{Key: "status", Value: "OPEN"},
			bson.E{Key: "referenceCode", Value: strings.ToUpper(ref)}, bson.E{Key: "amendedFromId", Value: id},
			bson.E{Key: "dunning", Value: bson.D{{Key: "lastNotifiedAt", Value: nil}, {Key: "chaseCount", Value: 0}, {Key: "stage", Value: "NONE"}}},
			bson.E{Key: "updatedBy", Value: me}, bson.E{Key: "createdAt", Value: at}, bson.E{Key: "updatedAt", Value: at}, bson.E{Key: "__v", Value: 0})
		if _, err := e.DB.Collection("invoices").InsertOne(ctx, next); err != nil {
			return err
		}
		_, err = e.DB.Collection("khataentries").UpdateMany(ctx, bson.D{{Key: "invoiceId", Value: id}}, bson.D{{Key: "$set", Value: bson.D{{Key: "invoiceId", Value: *newID}, {Key: "updatedAt", Value: at}}}})
		return err
	})
	if err != nil {
		return nil, err
	}
	out := &AmendedInvoice{InvoiceID: id.Hex(), Total: total}
	if newID != nil {
		s := newID.Hex()
		out.ReplacedByID = &s
	}
	// The resident's deposit follows the bill: collected before, or what is billed now.
	if deposit >= 0 && (depositCollected != nil || amounts[deposit] != inv.Lines[deposit].Amount) {
		held := amounts[deposit]
		if depositCollected != nil {
			held = *depositCollected
		}
		if _, err := e.DB.Collection("residents").UpdateOne(ctx, bson.D{{Key: "_id", Value: inv.ResidentID}, {Key: "hostelId", Value: inv.HostelID}},
			bson.D{{Key: "$set", Value: bson.D{{Key: "depositAmount", Value: held}, {Key: "updatedAt", Value: time.Now().UTC()}}}}); err != nil {
			slog.ErrorContext(ctx, "resident deposit not updated after changing a bill", "invoiceId", id.Hex(), "error", err)
		}
		if depositCollected != nil && e.Audit != nil {
			if err := e.Audit.WriteFinance(ctx, me, string(p.Role), audit.Finance{Action: "RESIDENT_DEPOSIT_RECORDED", AmountAfter: held, EntityID: inv.ResidentID.Hex(), EntityType: "Resident", HostelID: inv.HostelID, InvoiceID: id.Hex(), Reason: "Collected before HostelPalika — taken off the bill. " + reason, Source: "INVOICE_AMEND"}); err != nil {
				slog.ErrorContext(ctx, "finance audit failed after recording a deposit", "invoiceId", id.Hex(), "error", err)
			}
		}
	}
	if e.Audit != nil {
		if err := e.Audit.WriteFinance(ctx, me, string(p.Role), audit.Finance{Action: "INVOICE_AMENDED", AmountAfter: total, AmountBefore: inv.Total, EntityID: id.Hex(), EntityType: "Invoice", HostelID: inv.HostelID, InvoiceID: id.Hex(), Reason: logged, Source: "INVOICE_AMEND"}); err != nil {
			slog.ErrorContext(ctx, "finance audit failed after changing an invoice", "invoiceId", id.Hex(), "error", err)
		}
	}
	body := "Your bill of Rs " + money.GroupUS(inv.Total) + " is now Rs " + money.GroupUS(total) + ". " + reason
	if total == 0 {
		body = "Your bill of Rs " + money.GroupUS(inv.Total) + " was cancelled. " + reason
	}
	e.NotifyResident(ctx, inv.HostelID, inv.ResidentID, "Bill changed", body, ordered.Map{{Key: "invoiceId", Value: out.InvoiceID}, {Key: "type", Value: "INVOICE_VOIDED"}})
	return out, nil
}
