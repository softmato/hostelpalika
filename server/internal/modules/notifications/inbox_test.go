package notifications

import (
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

func TestFeedScope(t *testing.T) {
	const main, branch = "64b000000000000000000001", "64b000000000000000000002"
	one := authz.Principal{HostelIDs: []string{main}, AllHostelIDs: []string{main}}
	resident := authz.Principal{HostelIDs: []string{main}}
	owner := authz.Principal{HostelIDs: []string{main}, AllHostelIDs: []string{main, branch}}
	cases := []struct {
		name, header string
		p            authz.Principal
		client       bool     // on a client's own address
		want         []string // nil: every row of theirs
	}{
		{"one hostel", "", one, false, nil},
		{"resident", "", resident, false, nil},
		{"branch picked", branch, authz.Principal{HostelIDs: []string{branch}, AllHostelIDs: []string{main, branch}}, false, []string{branch}},
		{"main by default", "", owner, false, []string{main}},
		{"overall", " Overall ", owner, false, nil},
		// The guard has already left out the hostels that are not this client's.
		{"one hostel, at the client's", "", one, true, []string{main}},
		{"resident, at the client's", "", resident, true, []string{main}},
		{"resident saying overall, at the client's", "overall", resident, true, []string{main}},
		{"main by default, at the client's", "", owner, true, []string{main}},
		{"overall, at the client's", "overall", owner, true, []string{main, branch}},
	}
	for _, tc := range cases {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("GET", "/api/v1/notifications", nil)
		c.Request.Header.Set(authz.ActiveHostelHeader, tc.header)
		if tc.client {
			c.Request = c.Request.WithContext(nativebrand.With(c.Request.Context(), &nativebrand.Row{}))
		}
		var want bson.D
		if tc.want != nil {
			ids := make([]bson.ObjectID, len(tc.want))
			for i, id := range tc.want {
				ids[i], _ = bson.ObjectIDFromHex(id)
			}
			want = bson.D{{Key: "$or", Value: bson.A{bson.D{{Key: "hostelId", Value: bson.D{{Key: "$in", Value: ids}}}}, bson.D{{Key: "hostelId", Value: nil}}}}}
		}
		if got := feedScope(c, &tc.p, overall(c)); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: %v, want %v", tc.name, got, want)
		}
	}
}
