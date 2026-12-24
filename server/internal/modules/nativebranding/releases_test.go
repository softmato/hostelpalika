package nativebranding

import (
	"testing"
	"time"
)

func TestStandings(t *testing.T) {
	job := func(app, kind string, run int64, ok bool, runtime string) appRelease {
		return appRelease{App: app, Kind: kind, Channel: "REAL", Run: run, OK: ok, Runtime: runtime, CreatedAt: time.Unix(run, 0)}
	}
	byHand := job("byhand", "BUILD", 2, false, "h1")
	byHand.Built = true
	unsent := job("byhand", "BUILD", 4, false, "h2")
	unsent.Built = true
	got := standings([]appRelease{
		job("byhand", "UPDATE", 5, true, "h2"), unsent, byHand,
		job(ourApp, "UPDATE", 5, true, "o1"), job("wow", "UPDATE", 5, false, "w1"), job("demo", "UPDATE", 5, true, "d2"),
		job(ourApp, "UPDATE", 4, true, "o1"), job("wow", "UPDATE", 4, true, "w1"), job("demo", "BUILD", 4, true, "d1"),
		job(ourApp, "UPDATE", 3, false, "o1"), job("new", "BUILD", 2, false, "n1"), job("wow", "BUILD", 1, true, "w1"), job(ourApp, "UPDATE", 1, true, "o1"),
	})
	if s := got[ourApp]; *s.Number != 5 || s.Behind != 0 || s.Failed || s.NeedsBuild {
		t.Errorf("ours %+v", *s)
	}
	if s := got["wow"]; *s.Number != 4 || s.Behind != 1 || !s.Failed || s.NeedsBuild {
		t.Errorf("a failed job has to show as one behind: %+v", *s)
	}
	if s := got["demo"]; *s.Number != 5 || s.Behind != 0 || s.Failed || !s.NeedsBuild {
		t.Errorf("an update no phone can take: %+v", *s)
	}
	if s := got["byhand"]; *s.Number != 5 || s.Failed || !s.NeedsBuild {
		t.Errorf("the first store build is sent by hand, a later one that was not sent is on no phone: %+v", *s)
	}
	if s := got["new"]; s.Number != nil || s.Behind != 3 || !s.Failed {
		t.Errorf("never released: %+v", *s)
	}
}
