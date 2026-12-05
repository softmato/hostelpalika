package usage

import (
	"reflect"
	"testing"

	"go.mongodb.org/mongo-driver/v2/bson"
)

func TestSidebarIncrements(t *testing.T) {
	screen := func(style string, ms int64) kept {
		return kept{event: event{Kind: "screen", Sidebar: style}, durationMs: ms}
	}
	got := sidebarIncrements([]kept{screen("open", 1000), screen("open", 500), screen("", 900), {event: event{Kind: "open", Sidebar: "compact"}}})
	want := bson.D{{Key: "sidebarUsage.open.durationMs", Value: int64(1500)}, {Key: "sidebarUsage.open.views", Value: int64(2)}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v", got)
	}
	if sidebarIncrements(nil) != nil {
		t.Fatal("an empty batch must write nothing")
	}
}

func TestParseUIPref(t *testing.T) {
	style, seen, err := parseUIPref(map[string]any{"sidebarStyle": "open", "sidebarIntroSeen": true})
	if err != nil || style != "open" || !seen {
		t.Fatalf("got %q %v %v", style, seen, err)
	}
	for _, bad := range []map[string]any{{"sidebarStyle": "wide"}, {"sidebarIntroSeen": false}} {
		if _, _, err := parseUIPref(bad); err == nil {
			t.Fatalf("%v accepted", bad)
		}
	}
}
