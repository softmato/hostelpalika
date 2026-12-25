package finance

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/export"
	"github.com/softmato/hostelpalika/server/internal/platform/pdf"
)

// TestDocumentSamples writes the hostel documents to $DOC_SAMPLES for a look;
// without it, it only checks that every one renders.
func TestDocumentSamples(t *testing.T) {
	logo := image.NewRGBA(image.Rect(0, 0, 120, 120))
	for y := 0; y < 120; y++ {
		for x := 0; x < 120; x++ {
			dx, dy := x-60, y-60
			if dx < 0 {
				dx = -dx
			}
			if dy < 0 {
				dy = -dy
			}
			switch {
			case dx+dy < 22:
				logo.Set(x, y, color.RGBA{198, 40, 40, 255})
			case dx+dy < 58 && dx+dy > 42:
				logo.Set(x, y, color.RGBA{29, 95, 214, 255})
			}
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, logo)
	branded := pdf.NewLetterhead("Wow Residency", "himal", []string{"Thapathali Branch · Thapathali, Kathmandu", "9851414556 · 01-5445920"}, buf.Bytes(), true)
	plain := pdf.NewLetterhead("Education Light Hostel", "", []string{"Bagbazar, Kathmandu", "9800000000"}, nil, false)
	at := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)
	due := time.Date(2027, 1, 14, 0, 0, 0, 0, time.UTC)
	from, to := time.Date(2026, 12, 16, 0, 0, 0, 0, time.UTC), time.Date(2027, 1, 14, 0, 0, 0, 0, time.UTC)
	out := map[string]func() ([]byte, error){
		"receipt-branded.pdf": func() ([]byte, error) {
			return RenderReceiptDoc(ReceiptInput{Amount: 23345, ReceiptNumber: "RCP-WOW-2083-09-00042", IssuedAt: at, ResidentName: "Umang Khadka", Room: "Room 105, Triple Sharing",
				Purpose: "Rent Poush 2083, Mess, older balance", HasBill: true, BillTotal: 23345, StillDue: 0, Way: "ONLINE", WayNote: "Fonepay · FP8823411", ReceivedBy: "Manish Jung Shahi"}, branded)
		},
		"receipt-plain.pdf": func() ([]byte, error) {
			return RenderReceiptDoc(ReceiptInput{Amount: 8000, ReceiptNumber: "RCP-EDL-2083-09-00007", IssuedAt: at, ResidentName: "राम बहादुर थापा", Room: "Room 204, Double Sharing",
				Purpose: "Rent Poush 2083 (part)", HasBill: true, BillTotal: 13500, StillDue: 5500, Way: "CASH", ReceivedBy: "Sita Karki"}, plain)
		},
		"bill.pdf": func() ([]byte, error) {
			return RenderBillDoc(BillInput{Number: "RUP-482K-9", IssuedAt: at, DueDate: &due, ResidentName: "Umang Khadka", Room: "Room 105, Triple Sharing", CoversFrom: &from, CoversTo: &to,
				Lines: []LedgerLine{{Amount: 16000, Description: "Rent — Poush 2083"}, {Amount: 3000, Description: "Mess"}}, Total: 19000, Older: 4345, OlderLabel: "Mangsir 2083", Signer: Signer{Name: "WOW GROUP", Title: "Account Department"}}, branded)
		},
		"statement.pdf": func() ([]byte, error) {
			p1, p2, p3 := "2083-09", "2083-08", "2083-07"
			moveIn := time.Date(2026, 8, 19, 0, 0, 0, 0, time.UTC)
			return RenderStatementDoc(StatementDoc{ResidentName: "Umang Khadka", Room: "Room 105, Triple Sharing", CheckIn: &moveIn, Generated: at, Bills: []LedgerInvoice{
				{Period: &p1, DueAmount: 19000, Status: "OPEN"},
				{Period: &p2, DueAmount: 19000, PaidAmount: 14655, Status: "PARTIAL", Payments: []LedgerPayment{{Amount: 14655, Method: "CASH", PaidAt: &at}}},
				{Period: &p3, DueAmount: 19000, PaidAmount: 19000, Status: "PAID", Payments: []LedgerPayment{{Amount: 19000, Method: "BANK_TRANSFER", PaidAt: &moveIn}}},
			}}, branded)
		},
		"report.pdf": func() ([]byte, error) {
			cols := []export.Column{{Key: "name", Label: "Resident"}, {Key: "room", Label: "Room"}, {Key: "billed", Label: "Billed"}, {Key: "left", Label: "Total left"}, {Key: "status", Label: "Status"}}
			rows := []map[string]any{{"name": "Abhishek Rawal", "room": "Four Sharing — Attached Bathroom", "billed": 15500, "left": 15500, "status": "Unpaid"}, {"name": "राम थापा", "room": "Double", "billed": 16000, "left": 0, "status": "Paid"}}
			return export.RenderPDF(export.Report{Columns: cols, Rows: rows, FilenamePrefix: "payments", Period: "Poush 2083", Head: branded}, "", at)
		},
	}
	for _, code := range legacyMethod { // every method a payment can have is a word on paper
		if got := methodWord(code); got == code {
			t.Errorf("%s is printed as a code", code)
		}
	}
	dir := os.Getenv("DOC_SAMPLES")
	for name, render := range out {
		b, err := render()
		if err != nil || len(b) < 1000 {
			t.Fatalf("%s: %v (%d bytes)", name, err, len(b))
		}
		if dir != "" {
			if err := os.WriteFile(filepath.Join(dir, name), b, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
}
