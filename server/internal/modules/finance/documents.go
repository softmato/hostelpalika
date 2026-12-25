package finance

import (
	"cmp"
	"context"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/money"
	"github.com/softmato/hostelpalika/server/internal/platform/pdf"
	"github.com/softmato/hostelpalika/server/internal/platform/qr"
)

// The hostel's own documents (owner, 2026-12-18, approved design in
// docs/design/documents/mockup.html): the money receipt and the bill, laid out
// like the paper receipt book a hostel already uses, under the hostel's
// letterhead. HostelPalika is named only in the footer.

// A5 in points.
const (
	a5Long  = 595.28
	a5Short = 419.53
)

// shortNumber is the receipt book's number: the sequence of RCP-…-00042, as 0042.
func shortNumber(number string) string {
	parts := strings.Split(number, "-")
	last := parts[len(parts)-1]
	if n, err := strconv.Atoi(last); err == nil {
		s := strconv.Itoa(n)
		for len(s) < 4 {
			s = "0" + s
		}
		return s
	}
	return number
}

func docDate(t time.Time) (string, string) {
	b := bs.FormatDate(t)
	return strings.TrimSuffix(b, " BS"), bs.DocumentAdDate(t)
}

// ruled is one "label ______ value" line of the paper form.
func ruled(d *pdf.Doc, left, right, y float64, label, value, note string) {
	d.Text(left, y, label, pdf.Sans, 8.6, pdf.Muted)
	x := left + d.Width(label, pdf.Sans, 8.6) + 8
	noteW := 0.0
	if note != "" {
		noteW = d.Width(note, pdf.Sans, 8.2) + 10
		d.Text(right-noteW+10, y, note, pdf.Sans, 8.2, pdf.Muted)
	}
	d.Text(x, y, d.Fit(value, right-x-noteW, pdf.SansBold, 10.6), pdf.SansBold, 10.6, pdf.Body)
	d.DashedLine(left, y-6, right, y-6, 0.7, pdf.Dash, 2.5, 2)
}

func box(d *pdf.Doc, h *pdf.Letterhead, x, y, w float64, label, value string, hl bool) {
	d.Text(x, y+6, label, pdf.Sans, 8.6, pdf.Muted)
	bx := x + 66
	border, fill, ink, size := pdf.Dash, (*pdf.RGB)(nil), pdf.Body, 10.4
	if hl {
		border, fill, ink, size = h.Accent, &h.Soft, h.Deep, 12
	}
	d.RoundRect(bx, y, w, 20, 5, &border, 1.1, fill)
	d.Text(bx+w-8-d.Width(value, pdf.SansBold, size), y+6, value, pdf.SansBold, size, ink)
}

func stamp(d *pdf.Doc, word string, color pdf.RGB, cx, cy, size float64) {
	w := d.Width(word, pdf.SansHeavy, size) + 26
	hgt := size + 12
	d.Rotated(4, cx, cy, func() {
		d.RoundRect(cx-w/2, cy-hgt/2, w, hgt, 7, &color, 2, nil)
		d.Text(cx-w/2+13, cy-size*0.36, word, pdf.SansHeavy, size, color)
	})
}

func check(d *pdf.Doc, h *pdf.Letterhead, x, y float64, label string, on bool) float64 {
	if on {
		d.RoundRect(x, y-2, 10, 10, 2, &h.Accent, 1, &h.Accent)
		d.Line(x+2.4, y+3, x+4.4, y+1, 1.2, pdf.White)
		d.Line(x+4.4, y+1, x+7.8, y+5.6, 1.2, pdf.White)
	} else {
		d.RoundRect(x, y-2, 10, 10, 2, &pdf.Faint, 1, nil)
	}
	d.Text(x+14, y, label, pdf.Sans, 8.6, pdf.Muted)
	return x + 14 + d.Width(label, pdf.Sans, 8.6) + 12
}

// RenderReceiptDoc is the money receipt under the hostel's letterhead.
func RenderReceiptDoc(in ReceiptInput, h *pdf.Letterhead) ([]byte, error) {
	d := pdf.NewSized(a5Long, a5Short)
	d.SetHead(h)
	const left, right = 30.0, a5Long - 30
	y := d.DrawHead(h, left, right, a5Short-24, 42, 19, "MONEY RECEIPT")

	// Number and date.
	y -= 22
	d.Text(left, y, "RECEIPT NO.", pdf.SansSemi, 7, pdf.Faint)
	d.Text(left, y-23, shortNumber(in.ReceiptNumber), pdf.SansHeavy, 22, h.Accent)
	d.Text(left, y-35, in.ReceiptNumber, pdf.Sans, 7.4, pdf.Faint)
	bsDay, adDay := docDate(in.IssuedAt)
	d.Text(right-d.Width("DATE", pdf.SansSemi, 7), y, "DATE", pdf.SansSemi, 7, pdf.Faint)
	d.Text(right-d.Width(bsDay, pdf.SansBold, 11.5), y-17, bsDay, pdf.SansBold, 11.5, pdf.Body)
	d.Text(right-d.Width(adDay, pdf.Sans, 8), y-29, adDay, pdf.Sans, 8, pdf.Muted)

	// The three ruled lines of the book.
	y -= 62
	ruled(d, left, right, y, "Received with thanks from", in.ResidentName, in.Room)
	y -= 22
	ruled(d, left, right, y, "The sum of", money.AmountInWords(in.Amount), "")
	y -= 22
	purpose := in.Purpose
	if purpose == "" {
		purpose = in.InvoicePeriod
	}
	if purpose == "" {
		purpose = "Hostel fees"
	}
	ruled(d, left, right, y, "For the purpose of", purpose, "")

	// Amounts on the left; method, stamp and signature on the right.
	y -= 36
	rows := [][3]string{}
	if in.HasBill {
		rows = append(rows, [3]string{"Bill total", money.FormatNPR(in.BillTotal), ""})
	}
	rows = append(rows, [3]string{"Paid now", money.FormatNPR(in.Amount), "hl"})
	if in.HasBill {
		rows = append(rows, [3]string{"Still due", money.FormatNPR(in.StillDue), ""})
	}
	by := y
	for _, r := range rows {
		box(d, h, left, by-14, 120, r[0], r[1], r[2] == "hl")
		by -= 26
	}

	x := right - 250
	x = check(d, h, x, y, "Cash", in.Way == "CASH")
	x = check(d, h, x, y, "Online", in.Way == "ONLINE")
	check(d, h, x, y, "Cheque", in.Way == "CHEQUE")
	if in.WayNote != "" {
		d.Text(right-d.Width(in.WayNote, pdf.Sans, 7.6), y-12, in.WayNote, pdf.Sans, 7.6, pdf.Faint)
	}

	word, color := "PAID", h.Accent
	switch {
	case in.VoidedAt != nil:
		word, color = "VOID", pdf.Red
	case in.CertificationCode != "":
		word = "CERTIFIED"
	case in.HasBill && in.StillDue > 0:
		word = "PART PAID"
	}
	stamp(d, word, color, right-66, y-40, 15)
	if in.CertificationCode != "" && in.VoidedAt == nil {
		target := cmp.Or(h.Site, email.PlatformSiteURL) + "/verify-receipt?code=" + strings.ReplaceAll(url.QueryEscape(in.CertificationCode), "+", "%20")
		if png, err := qr.PNG(target, qr.Options{Width: 200, SetMargin: true}); err == nil {
			_ = d.PNG(png, right-190, y-70, 52, 52)
		}
	}

	sy := y - 84
	d.Line(right-170, sy+12, right, sy+12, 0.7, pdf.Faint)
	if in.ReceivedBy != "" {
		d.Text(right-d.Width(in.ReceivedBy, pdf.SansSemi, 9), sy, in.ReceivedBy, pdf.SansSemi, 9, pdf.Body)
	}
	role := "Received by"
	switch {
	case in.SignerTitle != "":
		role = in.SignerTitle
	case in.ReceivedBy == "":
		role = "Recorded automatically"
	}
	d.Text(right-d.Width(role, pdf.Sans, 7.6), sy-11, role, pdf.Sans, 7.6, pdf.Muted)
	if in.SignerPAN != "" {
		pan := "PAN " + in.SignerPAN
		d.Text(right-d.Width(pan, pdf.SansSemi, 7.6), sy-22, pan, pdf.SansSemi, 7.6, pdf.Body)
	}

	if in.VoidedAt != nil {
		text := "Voided " + bs.FormatDate(*in.VoidedAt)
		if in.VoidReason != "" {
			text += " — " + in.VoidReason
		}
		d.Text(left, 62, d.Fit(text, right-left, pdf.SansSemi, 8.6), pdf.SansSemi, 8.6, pdf.Red)
	}

	note := []string{
		"Computer-generated receipt, valid without a signature. Not a proof-of-payment upload.",
		"Issued by " + email.PlatformName + " on behalf of " + h.Name + ".",
	}
	if in.CertificationCode != "" {
		note = append(note, "Verify code "+in.CertificationCode+" at "+strings.TrimPrefix(cmp.Or(h.Site, email.PlatformSiteURL), "https://")+"/verify-receipt.")
	}
	d.DrawFoot(left, right, 22, note, "")
	d.StampSystem(systemDocumentMarker + "-RECEIPT")
	return d.Bytes()
}

// BillInput is one invoice as the resident's bill.
type BillInput struct {
	Number       string // the invoice's reference code
	IssuedAt     time.Time
	DueDate      *time.Time
	ResidentName string
	Room         string
	Lines        []LedgerLine
	CoversFrom   *time.Time
	CoversTo     *time.Time
	Total        int64 // this bill
	Paid         int64 // on this bill
	Older        int64 // left on earlier bills
	OlderLabel   string
	Status       string
	// Signer is Bills & receipts' signer (the hostel's name and "Account Department" by default).
	Signer Signer
}

// RenderBillDoc is the bill: what is owed, by when, and what it is for.
func RenderBillDoc(in BillInput, h *pdf.Letterhead) ([]byte, error) {
	d := pdf.NewSized(a5Short, a5Long)
	d.SetHead(h)
	const left, right = 26.0, a5Short - 26
	y := d.DrawHead(h, left, right, a5Long-24, 36, 16, "BILL")

	y -= 22
	number := in.Number
	if number == "" {
		number = "—"
	}
	d.Text(left, y, "BILL NO.", pdf.SansSemi, 7, pdf.Faint)
	d.Text(left, y-20, d.Fit(number, 200, pdf.SansHeavy, 17), pdf.SansHeavy, 17, h.Accent)
	bsDay, adDay := docDate(in.IssuedAt)
	d.Text(right-d.Width("BILLED ON", pdf.SansSemi, 7), y, "BILLED ON", pdf.SansSemi, 7, pdf.Faint)
	d.Text(right-d.Width(bsDay, pdf.SansBold, 11), y-16, bsDay, pdf.SansBold, 11, pdf.Body)
	d.Text(right-d.Width(adDay, pdf.Sans, 7.8), y-27, adDay, pdf.Sans, 7.8, pdf.Muted)

	// Billed to / pay by.
	y -= 44
	d.RoundRect(left, y-46, right-left, 52, 8, nil, 0, &h.Soft)
	d.Text(left+11, y-8, "BILLED TO", pdf.SansSemi, 7, pdf.Muted)
	d.Text(left+11, y-23, d.Fit(in.ResidentName, 200, pdf.SansBold, 11.5), pdf.SansBold, 11.5, pdf.Body)
	d.Text(left+11, y-35, d.Fit(in.Room, 200, pdf.Sans, 8.4), pdf.Sans, 8.4, pdf.Muted)
	if in.DueDate != nil {
		pb, pa := docDate(*in.DueDate)
		d.Text(right-11-d.Width("PAY BY", pdf.SansSemi, 7), y-8, "PAY BY", pdf.SansSemi, 7, pdf.Muted)
		d.Text(right-11-d.Width(pb, pdf.SansBold, 11.5), y-23, pb, pdf.SansBold, 11.5, pdf.Body)
		d.Text(right-11-d.Width(pa, pdf.Sans, 8.4), y-35, pa, pdf.Sans, 8.4, pdf.Muted)
	}

	// Lines.
	y -= 72
	d.Text(left+4, y, "ITEM", pdf.SansSemi, 7.4, pdf.Faint)
	d.Text(right-4-d.Width("AMOUNT", pdf.SansSemi, 7.4), y, "AMOUNT", pdf.SansSemi, 7.4, pdf.Faint)
	d.Line(left, y-6, right, y-6, 1.1, pdf.Body)
	y -= 21
	row := func(label, sub string, amount int64) {
		d.Text(left+4, y, d.Fit(label, right-left-110, pdf.Sans, 9.6), pdf.Sans, 9.6, pdf.Body)
		v := money.FormatNPR(amount)
		d.Text(right-4-d.Width(v, pdf.Sans, 9.6), y, v, pdf.Sans, 9.6, pdf.Body)
		if sub != "" {
			d.Text(left+4, y-11, sub, pdf.Sans, 7.6, pdf.Faint)
			y -= 9
		}
		d.Line(left, y-8, right, y-8, 0.6, pdf.Line)
		y -= 22
	}
	cover := ""
	if in.CoversFrom != nil && in.CoversTo != nil {
		a, _ := docDate(*in.CoversFrom)
		b, _ := docDate(*in.CoversTo)
		cover = a + " – " + b
	}
	for i, l := range in.Lines {
		sub := ""
		if i == 0 {
			sub = cover
		}
		row(l.Description, sub, l.Amount)
	}
	if in.Older > 0 {
		row("Left from older months", in.OlderLabel, in.Older)
	}
	due := max(in.Total-in.Paid, 0) + in.Older
	y += 6
	d.Line(left, y, right, y, 1.1, pdf.Body)
	y -= 16
	d.Text(left+4, y, "Total due", pdf.SansHeavy, 12, h.Deep)
	v := money.FormatNPR(due)
	d.Text(right-4-d.Width(v, pdf.SansHeavy, 12), y, v, pdf.SansHeavy, 12, h.Deep)
	y -= 15
	d.Text(left+4, y, d.Fit(money.AmountInWords(due), right-left-8, pdf.Sans, 8), pdf.Sans, 8, pdf.Muted)

	// Paid so far and the stamp.
	y -= 26
	paid := "Paid so far  " + money.FormatNPR(in.Paid)
	d.Text(left+4, y, paid, pdf.SansSemi, 9, pdf.Muted)
	word, color := "UNPAID", pdf.Red
	switch {
	case due == 0:
		word, color = "PAID", h.Accent
	case in.Paid > 0:
		word, color = "PART PAID", pdf.RGB{R: 0.54, G: 0.33, B: 0}
	}
	if in.Status == "WRITTEN_OFF" {
		word, color = "WRITTEN OFF", pdf.Muted
	}
	ww := d.Width(word, pdf.SansHeavy, 11) + 20
	d.RoundRect(right-ww, y-6, ww, 20, 6, &color, 1.6, nil)
	d.Text(right-ww+10, y, word, pdf.SansHeavy, 11, color)

	// The hostel's signature line, as on its receipts — clear of the How to pay box.
	if sy := y - 58; in.Signer.Name != "" && sy > 140 {
		d.Line(right-170, sy+12, right, sy+12, 0.7, pdf.Faint)
		d.Text(right-d.Width(in.Signer.Name, pdf.SansSemi, 9), sy, in.Signer.Name, pdf.SansSemi, 9, pdf.Body)
		if in.Signer.Title != "" {
			d.Text(right-d.Width(in.Signer.Title, pdf.Sans, 7.6), sy-11, in.Signer.Title, pdf.Sans, 7.6, pdf.Muted)
		}
		if in.Signer.PAN != "" {
			pan := "PAN " + in.Signer.PAN
			d.Text(right-d.Width(pan, pdf.SansSemi, 7.6), sy-22, pan, pdf.SansSemi, 7.6, pdf.Body)
		}
	}

	// How to pay.
	if due > 0 {
		py := 60.0
		d.RoundRect(left, py, right-left, 56, 9, &pdf.Line, 1.1, nil)
		d.Text(left+12, py+36, "How to pay", pdf.SansBold, 10, pdf.Body)
		msg := "Pay in the " + email.PlatformName + " app, or at the office in cash."
		if in.Number != "" {
			msg = "Pay in the " + email.PlatformName + " app with code " + in.Number + ", or at the office in cash."
		}
		d.Text(left+12, py+22, d.Fit(msg, right-left-24, pdf.Sans, 8.4), pdf.Sans, 8.4, pdf.Muted)
		d.Text(left+12, py+10, "A receipt is issued for every payment.", pdf.Sans, 8.4, pdf.Muted)
	}

	d.DrawFoot(left, right, 22, []string{"Computer-generated bill. Not a proof-of-payment upload.", "Issued by " + email.PlatformName + " on behalf of " + h.Name + "."}, "")
	// Refused as evidence the way a statement is: it shows what is owed, not a payment.
	d.StampSystem(systemDocumentMarker + "-STATEMENT")
	return d.Bytes()
}

// RenderBillForHostels is the bill for staff: outside their hostels reads as missing.
func RenderBillForHostels(ctx context.Context, db *mongo.Database, id bson.ObjectID, hostels bson.A) ([]byte, string, error) {
	return renderBill(ctx, db, bson.D{{Key: "_id", Value: id}, {Key: "hostelId", Value: bson.D{{Key: "$in", Value: hostels}}}})
}

// RenderBillForResident is the bill for its own resident; anyone else's reads as missing.
func RenderBillForResident(ctx context.Context, db *mongo.Database, id string, resident bson.ObjectID) ([]byte, string, error) {
	oid, err := bson.ObjectIDFromHex(id)
	if err != nil {
		return nil, "", Err("INVOICE_NOT_FOUND", "Bill was not found.")
	}
	return renderBill(ctx, db, bson.D{{Key: "_id", Value: oid}, {Key: "residentId", Value: resident}})
}

func renderBill(ctx context.Context, db *mongo.Database, filter bson.D) ([]byte, string, error) {
	missing := Err("INVOICE_NOT_FOUND", "Bill was not found.")
	var inv struct {
		ID         bson.ObjectID  `bson:"_id"`
		HostelID   bson.ObjectID  `bson:"hostelId"`
		ResidentID *bson.ObjectID `bson:"residentId"`
		Period     *string        `bson:"period"`
		From       *time.Time     `bson:"coversFrom"`
		To         *time.Time     `bson:"coversTo"`
		DueDate    *time.Time     `bson:"dueDate"`
		IssuedAt   *time.Time     `bson:"issuedAt"`
		CreatedAt  *time.Time     `bson:"createdAt"`
		Reference  *string        `bson:"referenceCode"`
		Status     string         `bson:"status"`
	}
	err := db.Collection("invoices").FindOne(ctx, append(filter, bson.E{Key: "status", Value: bson.D{{Key: "$ne", Value: "VOID"}}})).Decode(&inv)
	if errors.Is(err, mongo.ErrNoDocuments) || (err == nil && inv.ResidentID == nil) {
		return nil, "", missing
	}
	if err != nil {
		return nil, "", err
	}
	led, err := ListLedger(ctx, db, bson.D{{Key: "_id", Value: inv.ID}}, bson.D{{Key: "_id", Value: 1}}, 1)
	if err != nil {
		return nil, "", err
	}
	if len(led) != 1 {
		return nil, "", missing
	}
	this := led[0]
	in := BillInput{Number: deref(inv.Reference), DueDate: inv.DueDate, Lines: this.Lines, CoversFrom: inv.From, CoversTo: inv.To,
		Total: this.DueAmount, Paid: this.PaidAmount, Status: inv.Status}
	switch {
	case inv.IssuedAt != nil:
		in.IssuedAt = *inv.IssuedAt
	case inv.CreatedAt != nil:
		in.IssuedAt = *inv.CreatedAt
	default:
		in.IssuedAt = time.Now()
	}
	// What is still open on their earlier bills, as the Payments row shows it.
	if p := deref(inv.Period); p != "" {
		older, err := ListLedger(ctx, db, UnvoidedMatch(bson.D{{Key: "hostelId", Value: inv.HostelID}, {Key: "residentId", Value: *inv.ResidentID},
			{Key: "_id", Value: bson.D{{Key: "$ne", Value: inv.ID}}}, {Key: "period", Value: bson.D{{Key: "$lt", Value: p}}},
			{Key: "status", Value: bson.D{{Key: "$nin", Value: bson.A{"PAID", "WRITTEN_OFF"}}}}}), bson.D{{Key: "period", Value: 1}}, 60)
		if err != nil {
			return nil, "", err
		}
		months := []string{}
		for _, o := range older {
			if left := o.DueAmount - o.PaidAmount; left > 0 {
				in.Older += left
				if o.Period != nil {
					months = append(months, strings.TrimSuffix(bs.FormatPeriod(*o.Period), " BS"))
				}
			}
		}
		in.OlderLabel = strings.Join(months, ", ")
	}
	var person struct {
		First    string  `bson:"firstName"`
		Last     string  `bson:"lastName"`
		RoomNo   *string `bson:"roomNumber"`
		RoomType string  `bson:"roomType"`
	}
	if err := db.Collection("residents").FindOne(ctx, bson.D{{Key: "_id", Value: *inv.ResidentID}}).Decode(&person); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return nil, "", err
	}
	in.ResidentName = strings.TrimSpace(person.First + " " + person.Last)
	in.Room = RoomLabel(deref(person.RoomNo), person.RoomType)
	h := pdf.HeadFor(ctx, inv.HostelID)
	if h == nil {
		var hostel struct {
			Name string `bson:"name"`
		}
		_ = db.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: inv.HostelID}}).Decode(&hostel)
		h = pdf.NewLetterhead(hostel.Name, "", nil, nil, false)
	}
	name := "bill-" + inv.ID.Hex()
	if in.Number != "" {
		name = "bill-" + in.Number
	}
	if v, err := ReceiptSignerFor(ctx, db, inv.HostelID); err == nil {
		in.Signer = v.Effective
	}
	out, err := RenderBillDoc(in, h)
	return out, name, err
}

// StatementDoc is a resident's whole account under the hostel's letterhead.
type StatementDoc struct {
	ResidentName, Room string
	CheckIn            *time.Time
	Generated          time.Time
	Bills              []LedgerInvoice
}

func tile(d *pdf.Doc, h *pdf.Letterhead, x, y, w float64, label, value string, hl bool) {
	border, fill, ink := pdf.Line, (*pdf.RGB)(nil), pdf.Body
	if hl {
		border, fill, ink = h.Accent, &h.Soft, h.Deep
	}
	d.RoundRect(x, y-44, w, 48, 9, &border, 1.1, fill)
	d.Text(x+11, y-12, strings.ToUpper(label), pdf.SansSemi, 7, pdf.Muted)
	d.Text(x+11, y-32, value, pdf.SansHeavy, 15, ink)
}

// RenderStatementDoc is the statement: who, the balance in three tiles, every
// bill, then every payment. Pages itself through pdf.Form.
func RenderStatementDoc(in StatementDoc, h *pdf.Letterhead) ([]byte, error) {
	d := pdf.New()
	d.SetHead(h)
	f := pdf.NewForm(d, 40, "Statement", "")
	var billed, paid int64
	for _, b := range in.Bills {
		billed += b.DueAmount
		paid += b.PaidAmount
	}
	// Who and when.
	y := f.Y + 12
	d.RoundRect(f.Left, y-44, f.Width(), 48, 9, nil, 0, &h.Soft)
	d.Text(f.Left+12, y-12, "RESIDENT", pdf.SansSemi, 7, pdf.Muted)
	d.Text(f.Left+12, y-27, d.Fit(in.ResidentName, f.Width()/2, pdf.SansBold, 12), pdf.SansBold, 12, pdf.Body)
	d.Text(f.Left+12, y-39, d.Fit(in.Room, f.Width()/2, pdf.Sans, 8.4), pdf.Sans, 8.4, pdf.Muted)
	col := func(x float64, label string, t *time.Time) {
		if t == nil {
			return
		}
		b, a := docDate(*t)
		d.Text(x-d.Width(label, pdf.SansSemi, 7), y-12, label, pdf.SansSemi, 7, pdf.Muted)
		d.Text(x-d.Width(b, pdf.SansBold, 11), y-27, b, pdf.SansBold, 11, pdf.Body)
		d.Text(x-d.Width(a, pdf.Sans, 8.4), y-39, a, pdf.Sans, 8.4, pdf.Muted)
	}
	col(f.Right-140, "CHECKED IN", in.CheckIn)
	col(f.Right-12, "MADE ON", &in.Generated)
	y -= 62
	w := (f.Width() - 20) / 3
	tile(d, h, f.Left, y, w, "Billed", money.FormatNPR(billed), false)
	tile(d, h, f.Left+w+10, y, w, "Paid", money.FormatNPR(paid), false)
	tile(d, h, f.Left+2*(w+10), y, w, "Still due", money.FormatNPR(max(billed-paid, 0)), true)
	f.Y = y - 72

	f.Section("Bills")
	t := f.Table(pdf.Column{Label: "Month", Weight: 3}, pdf.Column{Label: "Billed", Weight: 2, Right: true}, pdf.Column{Label: "Paid", Weight: 2, Right: true},
		pdf.Column{Label: "Left", Weight: 2, Right: true}, pdf.Column{Label: "Status", Weight: 1.6, Right: true})
	for _, b := range in.Bills {
		month := "One-off"
		if b.Period != nil && *b.Period != "" {
			month = strings.TrimSuffix(bs.FormatPeriod(*b.Period), " BS")
		}
		t.Row(month, money.FormatNPR(b.DueAmount), money.FormatNPR(b.PaidAmount), money.FormatNPR(max(b.DueAmount-b.PaidAmount, 0)), statusWord(b.Status))
	}
	t.Total("Total", money.FormatNPR(billed), money.FormatNPR(paid), money.FormatNPR(max(billed-paid, 0)), "")

	type pay struct {
		at     *time.Time
		method string
		amount int64
	}
	var pays []pay
	for _, b := range in.Bills {
		for _, p := range b.Payments {
			pays = append(pays, pay{p.PaidAt, p.Method, p.Amount})
		}
	}
	if len(pays) > 0 {
		f.Section("Payments")
		pt := f.Table(pdf.Column{Label: "Date", Weight: 3}, pdf.Column{Label: "Method", Weight: 3}, pdf.Column{Label: "Amount", Weight: 2, Right: true})
		for _, p := range pays {
			day := ""
			if p.at != nil {
				day, _ = docDate(*p.at)
			}
			pt.Row(day, methodWord(p.method), money.FormatNPR(p.amount))
		}
	}
	f.Finish("Computer-generated statement. Not a proof-of-payment upload.", "Issued by "+email.PlatformName+" on behalf of "+h.Name+".")
	d.StampSystem(systemDocumentMarker + "-STATEMENT")
	return d.Bytes()
}

// methodWord is how a payment method is written for a person, as WALLET_LABEL is on screen.
func methodWord(method string) string {
	switch method {
	case "":
		return "—"
	case "BANK_TRANSFER":
		return "Bank transfer"
	case "CASH":
		return "Cash"
	case "ESEWA":
		return "eSewa"
	case "FONEPAY":
		return "Fonepay"
	case "KHALTI":
		return "Khalti"
	case "OTHER":
		return "Other"
	}
	return method
}

func statusWord(s string) string {
	switch s {
	case "PAID":
		return "Paid"
	case "PARTIAL":
		return "Part paid"
	case "WRITTEN_OFF":
		return "Written off"
	case "OVERDUE":
		return "Overdue"
	}
	return "Due"
}
