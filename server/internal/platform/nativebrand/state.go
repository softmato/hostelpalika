package nativebrand

import (
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/bs"
)

// When a Native Brand shows (docs/NATIVE_BRANDING.md §4), worked out from the dates each
// time it is asked for. The TS copy is packages/shared/src/plans/native-brand.ts; both
// pass testdata/vectors/native-brand.json.

const (
	// GraceDays after the end the brand still shows. They count inside the next period.
	GraceDays = 3
	// EndedAfterDays after Off the client's own app only says "We have moved".
	EndedAfterDays = 30
	// TestDays is how long its testers try a brand before it goes live.
	TestDays = 3
	// PayDays after going live the first period may still be paid. They count inside it.
	PayDays = 7
)

// State is what a brand is right now. The stored stage is one of the first three.
type State string

const (
	Setup   State = "SETUP"
	Preview State = "PREVIEW"
	// Open is Preview for everybody in the hostel: free, until we put it live.
	Open  State = "OPEN"
	Live  State = "LIVE"
	Grace State = "GRACE"
	Off   State = "OFF"
	Ended State = "ENDED"
)

// Shows is nativeShows: whether people see the client's name, logo and colour.
// Preview is for its testers only.
func (s State) Shows() bool { return s == Live || s == Grace || s == Open }

// Term is the part of a nativebrands row the state is worked out from.
type Term struct {
	Stage State
	// End is the last instant of the period paid for; nil before the go-live day.
	End *time.Time
	// PayBy is the last instant to pay for the first period; nil once it is paid.
	PayBy *time.Time
	// OffAt is our manual switch: off since then, whatever the dates say.
	OffAt *time.Time
	// Open: we let everybody in before the go-live day.
	Open bool
}

// Status is nativeStatus's answer. The times are nil while nothing has a date yet.
type Status struct {
	State      State
	GraceUntil *time.Time // the last instant it shows without another payment
	OffSince   *time.Time // the first instant it is, or will be, off
	EndedAt    *time.Time // the first instant it is ended
}

// StatusOf is nativeStatus.
func StatusOf(t Term, now time.Time) Status {
	live := t.Stage == Live
	if t.Stage == Preview && t.Open {
		t.Stage = Open
	}
	var out Status
	if live && t.End != nil {
		grace := bs.DayEnd(*t.End, GraceDays)
		if t.PayBy != nil {
			grace = *t.PayBy
		}
		lapses := grace.Add(time.Millisecond)
		out.GraceUntil, out.OffSince = &grace, &lapses
	}
	if t.OffAt != nil && (out.OffSince == nil || t.OffAt.Before(*out.OffSince)) {
		out.OffSince = t.OffAt
	}
	switch {
	case live && t.End == nil:
		// A broken row: show nothing rather than show it for ever.
		out.State = Setup
		return out
	case out.OffSince == nil:
		out.State = t.Stage
		return out
	}
	ended := bs.DayEnd(*out.OffSince, EndedAfterDays-1).Add(time.Millisecond)
	out.EndedAt = &ended
	switch {
	case !now.Before(ended):
		out.State = Ended
	case !now.Before(*out.OffSince):
		out.State = Off
	case live && now.After(*t.End):
		out.State = Grace
	default:
		out.State = t.Stage
	}
	return out
}

// NextPeriod is the period a payment buys. Paid early or in grace, it follows the
// old one, so no day is lost and grace is never free; paid after that, or for the first
// time, it starts that day.
func NextPeriod(end *time.Time, paidAt time.Time, months int) (start, newEnd time.Time, err error) {
	start = paidAt
	if end != nil && !paidAt.After(bs.DayEnd(*end, GraceDays)) {
		start = end.Add(time.Millisecond)
	}
	newEnd, err = bs.MonthsEnd(start, months)
	return start, newEnd, err
}
