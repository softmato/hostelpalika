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
		settled, amount, total float64
		lines                  int
	}{{0, 0, 9000, 1}, {8418, 0, 9000, 1}, {10000, 0, 10000, 2}, {12000, 0, 12000, 2},
		{0, 800, 11200, 2}, {0, 3000, 9000, 1}, {10000, 2500, 10000, 2}} {
		lines, total := waivedLines(bill, c.settled, c.amount)
		if total != c.total || len(lines) != c.lines {
			t.Errorf("settled %v, waive %v: total %v, %d lines", c.settled, c.amount, total, len(lines))
		}
	}
}
