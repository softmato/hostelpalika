package auth

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	platauth "github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/config"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// At a client's address nobody sets the password of an account that also opens a hostel
// elsewhere: not by the first password, and the reset link they ask for opens on ours.
func TestPasswordAtAClient(t *testing.T) {
	ctx := context.Background()
	client, _, err := appmongo.Connect(ctx, fixture.URI)
	if err != nil {
		t.Skip("contract Mongo not running:", err)
	}
	db := client.Database("hostelpalika_contract_password")
	t.Cleanup(func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) })
	if err := db.Drop(ctx); err != nil {
		t.Fatal(err)
	}
	if err := fixture.ResetGroup(ctx, db, "native-brand"); err != nil {
		t.Fatal(err)
	}
	mail := ""
	resend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mail = string(b)
		_, _ = w.Write([]byte(`{"id":"one"}`))
	}))
	defer resend.Close()
	const ours, theirs = "https://hostelpalika.com", "https://portal.live.test"
	sender := email.NewSender("key", "hostelpalika.com", "", db)
	sender.URL, sender.Outbound = resend.URL, ours
	s := NewService(db, &config.Config{Env: "development", AppURL: ours},
		platauth.NewTokens(strings.Repeat("a", 40), strings.Repeat("r", 40), time.Minute, time.Hour), platauth.NewSessions(db, time.Hour), sender, audit.New(db))
	live, err := nativebrand.For(db).ByHost(ctx, "portal.live.test")
	if err != nil || live == nil {
		t.Fatal("no live client in the fixture", err)
	}
	there := nativebrand.With(ctx, live)

	const who = "two.homes@contract.test"
	var u struct {
		ID bson.ObjectID `bson:"_id"`
	}
	if err := db.Collection("users").FindOne(ctx, bson.D{{Key: "email", Value: who}}).Decode(&u); err != nil {
		t.Fatal(err)
	}
	set := func(fields bson.D) {
		t.Helper()
		if _, err := db.Collection("users").UpdateOne(ctx, bson.D{{Key: "_id", Value: u.ID}}, bson.D{{Key: "$set", Value: fields}}); err != nil {
			t.Fatal(err)
		}
	}
	link := func(site string) {
		t.Helper()
		if _, err := s.ForgotPassword(there, who); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(mail, site+"/reset-password") {
			t.Errorf("the link is not at %s: %s", site, mail)
		}
	}
	first := bson.D{{Key: "mustChangePassword", Value: true}}

	link(ours)
	set(first)
	_, err = s.ChangePassword(there, u.ID.Hex(), nil, "a-new-password", reqCtx{})
	var e *httpx.Error
	if !errors.As(err, &e) || e.ErrorCode != "OUR_ADDRESS_ONLY" {
		t.Errorf("first password at the client's: %v", err)
	}
	if _, err := s.ChangePassword(ctx, u.ID.Hex(), nil, "a-new-password", reqCtx{}); err != nil {
		t.Errorf("first password at ours: %v", err)
	}

	// Somebody of this client alone does both there.
	set(append(first, bson.E{Key: "hostelIds", Value: bson.A{fixture.NativeBranch}}))
	link(theirs)
	if _, err := s.ChangePassword(there, u.ID.Hex(), nil, "a-new-password", reqCtx{}); err != nil {
		t.Errorf("their own person's first password: %v", err)
	}
}
