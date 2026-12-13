package hostelresidents

import (
	"bytes"
	"encoding/json"
	"reflect"
	"slices"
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
