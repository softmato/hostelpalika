package nativebrand

import (
	"encoding/json"
	"os"
	"testing"
)

func TestColorVectors(t *testing.T) {
	raw, err := os.ReadFile("../../../testdata/vectors/brand-colors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v []struct {
		Color    string
		Readable bool
		Nearest  string
		Theme    struct {
			Light struct{ Accent, Deep, Soft string }
		}
	}
	if err := json.Unmarshal(raw, &v); err != nil || len(v) < 8 {
		t.Fatalf("%d colours, %v", len(v), err)
	}
	for _, c := range v {
		if ok, nearest := Readable(c.Color); ok != c.Readable || nearest != c.Nearest {
			t.Errorf("%s: readable %v, nearest %s; want %v, %s", c.Color, ok, nearest, c.Readable, c.Nearest)
		}
		if a, d, s := Shades(c.Color); a != c.Theme.Light.Accent || d != c.Theme.Light.Deep || s != c.Theme.Light.Soft {
			t.Errorf("%s: shades %s %s %s; want %+v", c.Color, a, d, s, c.Theme.Light)
		}
	}
}
