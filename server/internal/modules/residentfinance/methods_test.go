package residentfinance

import (
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
)

// A hostel that switched Fonepay on must have it offered to its residents.
func TestMethodsOffersLiveFonepay(t *testing.T) {
	on := bson.NewDateTimeFromTime(time.Now())
	cases := []struct {
		name string
		g    gatewayEntry
		want bool
	}{
		{"live", gatewayEntry{EnabledAt: &on, Merchant: "T1", Mode: "LIVE"}, true},
		{"switched off", gatewayEntry{Merchant: "T1", Mode: "LIVE"}, false},
		{"personal", gatewayEntry{AccountKind: "PERSONAL", EnabledAt: &on, Merchant: "T1", Mode: "LIVE"}, false},
		{"sandbox in production", gatewayEntry{EnabledAt: &on, Merchant: "T1", Mode: "SANDBOX"}, false},
	}
	for _, c := range cases {
		c.g.Provider = "FONEPAY"
		got := (&Handler{Production: true}).methods(&profile{Gateways: []gatewayEntry{c.g}}, 201)
		if (len(got) == 1) != c.want {
			t.Errorf("%s: got %v, want offered=%v", c.name, got, c.want)
		}
	}
}
