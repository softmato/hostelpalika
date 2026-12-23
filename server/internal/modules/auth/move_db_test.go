package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/contract/fixture"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	platauth "github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/config"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// Google sign-in for a client's address: Google's answer is spent on ours and only a code goes
// on, which opens their own people's accounts, there, for the page that asked (G2). The rest
// of the code's rules are in the contract group native-brand/move.json.
func TestMoveGoogle(t *testing.T) {
	ctx := context.Background()
	client, _, err := appmongo.Connect(ctx, fixture.URI)
	if err != nil {
		t.Skip("contract Mongo not running:", err)
	}
	db := client.Database("hostelpalika_contract_move")
	t.Cleanup(func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) })
	if err := db.Drop(ctx); err != nil {
		t.Fatal(err)
	}
	if err := fixture.ResetGroup(ctx, db, "native-brand"); err != nil {
		t.Fatal(err)
	}

	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	b64 := base64.RawURLEncoding.EncodeToString
	google := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []any{map[string]string{"kid": "k", "kty": "RSA", "n": b64(key.N.Bytes()), "e": b64(big.NewInt(int64(key.E)).Bytes())}}})
	}))
	defer google.Close()
	s := NewService(db, &config.Config{Env: "development", Google: config.Google{ClientID: "ours"}},
		platauth.NewTokens(strings.Repeat("a", 40), strings.Repeat("r", 40), time.Minute, time.Hour), platauth.NewSessions(db, time.Hour), nil, audit.New(db))
	s.google.url = google.URL

	secret := strings.Repeat("s", 43)
	answer := func(mail, nonce string) string {
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{"aud": "ours", "iss": "https://accounts.google.com", "sub": "g-" + mail,
			"email": mail, "email_verified": true, "nonce": nonce, "exp": time.Now().Add(time.Minute).Unix()})
		tok.Header["kid"] = "k"
		signed, err := tok.SignedString(key)
		if err != nil {
			t.Fatal(err)
		}
		return signed
	}
	live, err := nativebrand.For(db).ByHost(ctx, "portal.live.test")
	if err != nil || live == nil {
		t.Fatal("no live client in the fixture", err)
	}
	there := nativebrand.With(ctx, live)
	refused := func(what string, err error, code string) {
		t.Helper()
		var e *httpx.Error
		if !errors.As(err, &e) || e.ErrorCode != code {
			t.Errorf("%s: %v, want %s", what, err, code)
		}
	}
	count := func(coll string) int64 {
		n, err := db.Collection(coll).CountDocuments(ctx, bson.D{})
		if err != nil {
			t.Fatal(err)
		}
		return n
	}

	users, codes := count("users"), count("movecodes")
	for _, to := range []string{"", "evil.test", "portal.off.test", "portal.gone.test", "portal.setup.test"} {
		_, _, err = s.MoveGoogle(ctx, answer("two.homes@contract.test", moveHash(secret)), to)
		refused("to "+to, err, "MOVE_NOT_ALLOWED")
	}
	_, _, err = s.MoveGoogle(there, answer("two.homes@contract.test", moveHash(secret)), "portal.live.test")
	refused("asked at the client's own address", err, "MOVE_NOT_ALLOWED")
	_, _, err = s.MoveGoogle(ctx, answer("two.homes@contract.test", "an ordinary sign-in"), "portal.live.test")
	refused("an answer to another page", err, "MOVE_CODE_INVALID")
	_, _, err = s.MoveGoogle(ctx, answer("two.homes@contract.test", moveHash(secret))+"x", "portal.live.test")
	refused("a changed answer", err, "GOOGLE_TOKEN_INVALID")
	if got := count("movecodes"); got != codes {
		t.Errorf("a refusal left %d codes behind", got-codes)
	}

	move := func(mail string) string {
		t.Helper()
		code, host, err := s.MoveGoogle(ctx, answer(mail, moveHash(secret)), "portal.live.test")
		if err != nil || host != "portal.live.test" {
			t.Fatalf("%s: %q %v", mail, host, err)
		}
		return code
	}
	_, err = s.Arrive(ctx, move("two.homes@contract.test"), secret, reqCtx{})
	refused("spent at ours", err, "MOVE_CODE_INVALID")
	_, err = s.Arrive(there, move("two.homes@contract.test"), strings.Repeat("x", 43), reqCtx{})
	refused("without the secret", err, "MOVE_CODE_INVALID")
	_, err = s.Arrive(there, move("nobody@contract.test"), secret, reqCtx{})
	refused("a Google account the hostel does not know", err, "ACCOUNT_NOT_HERE")
	_, err = s.Arrive(there, move("native.owner@contract.test"), secret, reqCtx{})
	refused("the owner of another hostel", err, "ACCOUNT_NOT_HERE")
	if got := count("users"); got != users {
		t.Errorf("%d accounts were made at a client's address", got-users)
	}

	code := move("two.homes@contract.test")
	in, err := s.Arrive(there, code, secret, reqCtx{})
	if err != nil || in.AccessToken == "" {
		t.Fatalf("their own person: %v", err)
	}
	_, err = s.Arrive(there, code, secret, reqCtx{})
	refused("a second time", err, "MOVE_CODE_INVALID")
}
