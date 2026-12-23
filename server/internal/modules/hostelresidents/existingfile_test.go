package hostelresidents

import (
	"bytes"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/platform/crypto"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// A date typed into the deposit box was stored as Rs 500,020,260,515 (ch 23).
func TestReadRupeesBound(t *testing.T) {
	if v, ok := readRupees("500020260515"); ok || v != nil {
		t.Fatalf("a date in a money column read as %v", v)
	}
	if v, ok := readRupees("Rs 1,00,00,000"); !ok || v == nil || *v != maxRowRupees {
		t.Fatalf("Rs 1 crore refused: %v %v", v, ok)
	}
}

// The template read back, with the admission form's columns filled: each choice
// however it is written, a Nepali birth date, and a phone with no name said so.
func TestReadFormColumns(t *testing.T) {
	rent := int64(12000)
	raw, err := buildTemplate("Mangsir 2083", "Test Hostel", []string{"101"}, []templateRoom{{MonthlyRent: &rent, RoomType: "Double"}})
	if err != nil {
		t.Fatal(err)
	}
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	put := func(header, value string) {
		rows, err := f.GetRows("Residents")
		if err != nil {
			t.Fatal(err)
		}
		i := slices.Index(rows[0], header)
		if i < 0 {
			t.Fatalf("no %q column in %v", header, rows[0])
		}
		cell, _ := excelize.CoordinatesToCellName(i+1, 2)
		if err := f.SetCellStr("Residents", cell, value); err != nil {
			t.Fatal(err)
		}
	}
	for header, value := range map[string]string{"Full name *": "Ram Thapa", "Phone *": "9841234567", "Room type *": "Double", "Months due *": "0", "Room no. *": "101",
		"Date of birth": "2061-04-15", "Gender": "m", "They are a": "student", "Father's name": "Hari Thapa", "Father's phone": "980-000 0001", "Mother's phone": "9800000002",
		"Blood group": "o +ve", "Food": "Chinese"} {
		put(header, value)
	}
	buf, err := f.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	rows, notes, err := readExistingFile(buf.Bytes(), "2083-08")
	if err != nil || len(rows) != 1 {
		t.Fatalf("%v rows, %v", len(rows), err)
	}
	got, _ := json.Marshal(rows[0].Details)
	want := `{"dateOfBirth":"2004-07-30","dateOfBirthCalendar":"BS","dateOfBirthAsEntered":"2061-04-15","gender":"MALE","bloodGroup":"O+","family":[{"name":"Hari Thapa","phone":"9800000001","relation":"Father"}]}`
	if string(got) != want {
		t.Errorf("details\n got %s\nwant %s", got, want)
	}
	if rows[0].ResidentType != "STUDENT" || rows[0].RoomNumber != "101" {
		t.Errorf("row %+v", rows[0])
	}
	if len(notes) != 2 {
		t.Errorf("notes %q", notes)
	}
	if g, e := detailsContacts(rows[0].Details); len(g) != 1 || g[0].First != "Hari" || !g[0].IsPrimary || e != nil {
		t.Errorf("contacts %+v %+v", g, e)
	}
}

// MV-16: the example was two columns off, so a hostel copying it wrote the months due
// under "Deposit due". It has to read back as what it says.
func TestTemplateExampleReadsBack(t *testing.T) {
	rent := int64(12000)
	raw, err := buildTemplate("Mangsir 2083", "Test Hostel", []string{"101", "102"}, []templateRoom{{MonthlyRent: &rent, RoomType: "Double"}, {MonthlyRent: &rent, RoomType: "Triple"}})
	if err != nil {
		t.Fatal(err)
	}
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	help, err := f.GetRows("How to fill")
	if err != nil {
		t.Fatal(err)
	}
	at := slices.IndexFunc(help, func(r []string) bool { return len(r) > 0 && r[0] == "Example" })
	filled := excelize.NewFile()
	for i, row := range help[at+1 : at+4] {
		if err := filled.SetSheetRow("Sheet1", "A"+strconv.Itoa(i+1), &row); err != nil {
			t.Fatal(err)
		}
	}
	buf, err := filled.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	rows, notes, err := readExistingFile(buf.Bytes(), "2083-08")
	if err != nil || len(rows) != 2 || len(notes) != 0 {
		t.Fatalf("%d rows, notes %q, %v", len(rows), notes, err)
	}
	if r := rows[0]; r.DepositPaid != 10000 || r.DepositDue != 0 || r.AdmissionDue != 0 || r.OldDues != 2500 || r.PaidTill != "2083-07" || r.JoinedDate == nil || r.RoomNumber != "101" {
		t.Errorf("Ram reads back as %+v", r)
	}
	if r := rows[1]; r.OldDues != 0 || r.PaidTill != "2083-08" || r.RoomNumber != "102" {
		t.Errorf("Sita reads back as %+v", r)
	}

	rules, err := f.GetDataValidations("Residents")
	if err != nil || len(rules) != 2 {
		t.Fatalf("%d typing rules, %v", len(rules), err)
	}
	var from, to int
	if _, err := fmt.Sscanf(rules[0].Formula1, "'How to fill'!$A$%d:$A$%d", &from, &to); err != nil || help[from-1][0] != "Double" || help[to-1][0] != "Triple" {
		t.Errorf("the room type list is %q", rules[0].Formula1)
	}
}

// What opens must be an ordered.Map: CardFromForm reads it as one, and a raw
// blob there made every card from a form "SKIPPED".
func TestOpenDetails(t *testing.T) {
	personal, err := crypto.NewPersonal(strings.Repeat("ab", 32))
	if err != nil {
		t.Fatal(err)
	}
	s := &Service{Personal: personal}
	sealed, err := s.seal(ordered.Map{{Key: "gender", Value: "MALE"}})
	if err != nil {
		t.Fatal(err)
	}
	blob, _ := sealed.(string)
	if m, ok := s.openDetails(&blob).(ordered.Map); !ok || len(m) != 1 || m[0].Value != "MALE" {
		t.Fatalf("opened %#v", s.openDetails(&blob))
	}
	if s.openDetails(nil) != nil {
		t.Fatal("nothing on file must be nil")
	}
}

// A save keeps what it was not sent, clears what was sent as null, takes the rest.
func TestMergeForm(t *testing.T) {
	out := mergeForm(bson.D{{Key: "detailsData", Value: "old"}, {Key: "photoAssetId", Value: "p"}, {Key: "residentType", Value: "STUDENT"}},
		bson.D{{Key: "detailsData", Value: "new"}, {Key: "photoAssetId", Value: nil}})
	if want := (bson.D{{Key: "detailsData", Value: "new"}, {Key: "residentType", Value: "STUDENT"}}); !reflect.DeepEqual(out, want) {
		t.Fatalf("got %v", out)
	}
}
