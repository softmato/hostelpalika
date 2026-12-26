package nativebrand

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

// nepal reads "2083-10-15 23:59:59.999": a BS date and a Nepal time.
func nepal(t *testing.T, s *string) *time.Time {
	t.Helper()
	if s == nil {
		return nil
	}
	date, clock, _ := strings.Cut(*s, " ")
	d, err := time.Parse("2006-01-02", date) // only to split it; every case is a valid AD date too
	if err != nil {
		t.Fatal(err)
	}
	day, err := bs.FromBs(bs.Date{Year: d.Year(), Month: int(d.Month()), Day: d.Day()})
	if err != nil {
		t.Fatal(err)
	}
	layout := "15:04"
	if strings.Count(clock, ":") == 2 {
		layout = "15:04:05.000"
	}
	c, err := time.Parse(layout, clock)
	if err != nil {
		t.Fatal(err)
	}
	at := day.Add(-(5*time.Hour + 45*time.Minute)).Add(c.Sub(c.Truncate(24 * time.Hour)))
	return &at
}

func same(a, b *time.Time) bool { return a == nil && b == nil || a != nil && b != nil && a.Equal(*b) }

func TestStateVectors(t *testing.T) {
	raw, err := os.ReadFile("../../../testdata/vectors/native-brand.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Status []struct {
			Name, Now                                        string
			Stage, State                                     State
			Open                                             bool
			End, OffAt, PayBy, GraceUntil, OffSince, EndedAt *string
		}
		Periods []struct {
			Name, PaidAt, Start, NewEnd string
			End                         *string
			Months                      int
		}
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Status) < 16 || len(v.Periods) < 9 {
		t.Fatalf("read %d and %d cases", len(v.Status), len(v.Periods))
	}
	for _, c := range v.Status {
		t.Run(c.Name, func(t *testing.T) {
			got := StatusOf(Term{Stage: c.Stage, End: nepal(t, c.End), OffAt: nepal(t, c.OffAt), PayBy: nepal(t, c.PayBy), Open: c.Open}, *nepal(t, &c.Now))
			if got.State != c.State || !same(got.GraceUntil, nepal(t, c.GraceUntil)) || !same(got.OffSince, nepal(t, c.OffSince)) || !same(got.EndedAt, nepal(t, c.EndedAt)) {
				t.Errorf("got %s grace %v off %v ended %v", got.State, got.GraceUntil, got.OffSince, got.EndedAt)
			}
		})
	}
	for _, c := range v.Periods {
		t.Run(c.Name, func(t *testing.T) {
			start, end, err := NextPeriod(nepal(t, c.End), *nepal(t, &c.PaidAt), c.Months)
			if err != nil || !start.Equal(*nepal(t, &c.Start)) || !end.Equal(*nepal(t, &c.NewEnd)) {
				t.Errorf("got %v to %v (%v)", start, end, err)
			}
		})
	}
}
