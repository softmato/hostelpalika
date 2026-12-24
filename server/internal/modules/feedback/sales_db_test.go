package feedback

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/ratelimit"
)

// Contact sales: a stranger's question lands in the inbox with who to call, a bad one does
// not, and one sender cannot fill it.
func TestSalesLead(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_salesleadtest?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	NewHandler(db, nil, ratelimit.New(nil, 5, time.Minute)).Register(r.Group("/v1"))

	ask := func(body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/v1/public/sales-leads", strings.NewReader(body)))
		return w
	}
	if w := ask(`{"hostelName":"Wow","name":"Sita","phone":"call me"}`); w.Code != http.StatusBadRequest && w.Code != http.StatusUnprocessableEntity {
		t.Fatal("a phone that is no number:", w.Code, w.Body)
	}
	good := `{"hostelName":" Wow Residency ","message":"We are 90 beds","name":"Sita","phone":"+977 9800000001"}`
	if w := ask(good); w.Code != http.StatusCreated {
		t.Fatal(w.Code, w.Body)
	}
	var row struct {
		Contact             contact
		Kind, Message, Role string
		Status              string
	}
	if err := db.Collection("feedbacks").FindOne(ctx, bson.M{}).Decode(&row); err != nil {
		t.Fatal(err)
	}
	if row.Kind != "SALES" || row.Status != "NEW" || row.Message != "Native Branding for Wow Residency\n\nWe are 90 beds" || row.Contact != (contact{"Sita", "+977 9800000001"}) {
		t.Fatalf("%+v", row)
	}
	last := 0
	for range 6 {
		last = ask(good).Code
	}
	if last != http.StatusTooManyRequests {
		t.Fatal("no limit:", last)
	}
	if n, _ := db.Collection("feedbacks").CountDocuments(ctx, bson.M{}); n > 5 {
		t.Fatal("rows:", n)
	}
}
