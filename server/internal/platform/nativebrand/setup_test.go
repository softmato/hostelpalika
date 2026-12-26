package nativebrand

import (
	"testing"

	"github.com/softmato/hostelpalika/server/internal/platform/plans"
)

// What the next setup bill asks, by how much is paid first and how far the client is.
func TestNextSetup(t *testing.T) {
	n := func(v int64) *int64 { return &v }
	for _, x := range []struct {
		stage        State
		first        *int64
		billed, want int64
	}{
		{Setup, nil, 0, 17_501}, {Setup, nil, 17_501, 17_500}, {Preview, nil, 17_501, 17_500}, // half, the odd rupee first
		{Setup, n(5_000), 0, 5_000}, {Setup, n(5_000), 5_000, 30_001},
		{Setup, n(0), 0, 0}, {Preview, n(0), 0, 35_001}, // nothing before they have tried it
		{Setup, n(90_000), 0, 35_001},                      // never more than the fee
		{Live, nil, 30_000, 5_001}, {Live, nil, 35_001, 0}, // a change after it went live
		{Live, nil, 0, 17_501}, // live on a free month: their first bill stays what it was
	} {
		r := Row{Stage: x.stage, SetupFirst: x.first, Price: plans.NativePrice{Setup: 35_001}}
		if got := r.NextSetup(x.billed); got != x.want {
			t.Errorf("%s, first %v, billed %d: %d, want %d", x.stage, x.first, x.billed, got, x.want)
		}
	}
	// A discount stays when the package changes, and a period never costs nothing.
	had := plans.NativePrice{Annual: 50, HalfYearly: 30, Monthly: 9_000, Setup: 7}
	if got := had.Moved(plans.NativePrice{Annual: 100, HalfYearly: 40, Monthly: 10_000}, plans.NativePrice{Annual: 20, HalfYearly: 40, Monthly: 11_000, Setup: 99}); got != (plans.NativePrice{Annual: 1, HalfYearly: 30, Monthly: 10_000, Setup: 7}) {
		t.Errorf("moved: %+v", got)
	}
}
