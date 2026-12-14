package financeadmin

import (
	"testing"

	"go.mongodb.org/mongo-driver/v2/bson"
)

func TestWaivedLinesKeepsOnlyPaidFine(t *testing.T) {
	line := func(amount int32, basis string) bson.Raw {
		raw, err := bson.Marshal(bson.D{{Key: "amount", Value: amount}, {Key: "basis", Value: basis}, {Key: "description", Value: "x"}})
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	bill := []bson.Raw{line(9000, "SCHEDULE"), line(3000, "FINE")}
	for _, c := range []struct {
		settled, total float64
		lines          int
	}{{0, 9000, 1}, {8418, 9000, 1}, {10000, 10000, 2}, {12000, 12000, 2}} {
		lines, total := waivedLines(bill, c.settled)
		if total != c.total || len(lines) != c.lines {
			t.Errorf("settled %v: total %v, %d lines", c.settled, total, len(lines))
		}
	}
}
