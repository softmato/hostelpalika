package gateway

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

type fakeFonepay struct {
	t          *testing.T
	pub        *rsa.PublicKey
	logins     atomic.Int32
	statusBody string
	expireNext atomic.Bool // the next authorised call answers 401 once
	lastQR     map[string]any
}

func (f *fakeFonepay) handler(w http.ResponseWriter, r *http.Request) {
	raw, _ := io.ReadAll(r.Body)
	if len(raw) > 0 {
		sig, err := base64.StdEncoding.DecodeString(r.Header.Get("signature"))
		digest := sha256.Sum256(raw)
		if err != nil || rsa.VerifyPKCS1v15(f.pub, crypto.SHA256, digest[:], sig) != nil {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"Invalid signature"}`))
			return
		}
	}
	if r.URL.Path == "/login" {
		f.logins.Add(1)
		if r.Header.Get("Authorization") != "Basic "+base64.StdEncoding.EncodeToString([]byte("merchant:pa55")) {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"bad login"}`))
			return
		}
		_, _ = w.Write([]byte(`{"accessToken":"Bearer tok","expiresIn":3600}`))
		return
	}
	if r.Header.Get("Authorization") != "Bearer tok" || f.expireNext.CompareAndSwap(true, false) {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	switch r.URL.Path {
	case "/generate-intent-qr":
		_ = json.Unmarshal(raw, &f.lastQR)
		w.WriteHeader(http.StatusAccepted) // Fonepay answers the QR with 202
		_, _ = w.Write([]byte(`{"qrMessage":"000201010212QR","websocketId":"ws://x"}`))
	case "/banks/list":
		if r.Header.Get("paymentMode") != "INTENT" {
			f.t.Errorf("bank list without paymentMode INTENT")
		}
		_, _ = w.Write([]byte(`{"bankDetails":[{"bankName":"Everest Bank","intentScheme":"EVBLNPKA://payment/","packageName":"com.everestbank.mobile","bankIcon":"https://x/i.png"},{"bankName":"Odd","intentScheme":"bad scheme"},{"bankName":"Rel","intentScheme":"REL://p","bankIcon":"/rel.png"}]}`))
	case "/thirdPartyDynamicQrGetStatus":
		_, _ = w.Write([]byte(f.statusBody))
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func newFonepayFixture(t *testing.T) (*Fonepay, *fakeFonepay, Credentials) {
	t.Helper()
	priv, pub, err := GenerateFonepayKey()
	if err != nil {
		t.Fatal(err)
	}
	der, _ := base64.StdEncoding.DecodeString(pub)
	parsed, err := x509.ParsePKIXPublicKey(der)
	if err != nil {
		t.Fatal(err)
	}
	fake := &fakeFonepay{t: t, pub: parsed.(*rsa.PublicKey)}
	srv := httptest.NewServer(http.HandlerFunc(fake.handler))
	t.Cleanup(srv.Close)
	f := &Fonepay{HTTP: srv.Client(), BaseURL: srv.URL, Now: time.Now}
	return f, fake, Credentials{MerchantCode: "2222040021755313", Provider: "FONEPAY", Secret: priv, Username: "merchant", Password: "pa55"}
}

func TestFonepayCreateIntentSignsAndCachesLogin(t *testing.T) {
	f, fake, c := newFonepayFixture(t)
	in, err := f.CreateIntent(context.Background(), IntentRequest{Amount: 12000, Credentials: c, Reference: "ELH-0Q2K-7-3"})
	if err != nil {
		t.Fatal(err)
	}
	if kind, _ := in.Handoff.Get("kind"); kind != "QR" {
		t.Fatalf("handoff kind = %v", kind)
	}
	if payload, _ := in.Handoff.Get("payload"); payload != "000201010212QR" {
		t.Fatalf("payload = %v", payload)
	}
	if fake.lastQR["qrType"] != "DYNAMIC_QR" || fake.lastQR["terminalId"] != c.MerchantCode || fake.lastQR["amount"] != float64(12000) || fake.lastQR["billId"] != "ELH-0Q2K-7-3" {
		t.Fatalf("QR request = %v", fake.lastQR)
	}
	if label := fake.lastQR["referenceLabel"]; label != FonepayLabel("ELH-0Q2K-7-3") || in.ProviderRef == nil || *in.ProviderRef != label {
		t.Fatalf("label = %v / %v", label, in.ProviderRef)
	}
	banks, _ := in.QR.Get("banks")
	if list, ok := banks.([]ordered.Map); !ok || len(list) != 2 {
		t.Fatalf("banks = %v", banks)
	}
	if fake.logins.Load() != 1 {
		t.Fatalf("logins = %d, want 1 (QR and bank list share one token)", fake.logins.Load())
	}
	fake.statusBody = `{"paymentStatus":"success","totalTransactionAmount":"12000.00","fonepayTraceId":1296830344}`
	v, err := f.Verify(context.Background(), 12000, nil, "ELH-0Q2K-7-3", c)
	if err != nil {
		t.Fatal(err)
	}
	if v.Status != "SUCCESS" || v.Amount != 12000 || v.ProviderTxnID != "1296830344" {
		t.Fatalf("verify = %+v", v)
	}
	if fake.logins.Load() != 1 {
		t.Fatalf("logins = %d after verify, want the cached token", fake.logins.Load())
	}
}

func TestFonepayRetriesOnceAfter401(t *testing.T) {
	f, fake, c := newFonepayFixture(t)
	fake.statusBody = `{"paymentStatus":"pending","totalTransactionAmount":"1"}`
	if _, err := f.Verify(context.Background(), 1, nil, "R-1", c); err != nil {
		t.Fatal(err)
	}
	fake.expireNext.Store(true)
	v, err := f.Verify(context.Background(), 1, nil, "R-1", c)
	if err != nil {
		t.Fatal(err)
	}
	if v.Status != "PENDING" || fake.logins.Load() != 2 {
		t.Fatalf("status %s, logins %d", v.Status, fake.logins.Load())
	}
}

func TestFonepayStatusMapping(t *testing.T) {
	f, fake, c := newFonepayFixture(t)
	for body, want := range map[string]Verification{
		`{"paymentStatus":"timeout","paymentMessage":"Data not found.","totalTransactionAmount":"100"}`: {Status: "PENDING", Amount: 100},
		`{"paymentStatus":"failed","totalTransactionAmount":100}`:                                       {Status: "FAILED", Amount: 100},
		`{"paymentStatus":"weird"}`:                                    {Status: "PENDING", Amount: -1},
		`{"paymentStatus":"success","totalTransactionAmount":"99.50"}`: {Status: "SUCCESS", Amount: 99},
	} {
		fake.statusBody = body
		v, err := f.Verify(context.Background(), 100, nil, "R-2", c)
		if err != nil {
			t.Fatal(err)
		}
		if v.Status != want.Status || v.Amount != want.Amount {
			t.Errorf("%s => %+v, want %+v", body, v, want)
		}
		if v.ProviderTxnID != FonepayLabel("R-2") {
			t.Errorf("no trace id should fall back to the label, got %q", v.ProviderTxnID)
		}
	}
}

func TestFonepayWrongLoginIsVerificationFailed(t *testing.T) {
	f, _, c := newFonepayFixture(t)
	c.Password = "wrong"
	err := f.TestLogin(context.Background(), c)
	if err == nil || !strings.Contains(err.Error(), "Fonepay refused") {
		t.Fatalf("err = %v", err)
	}
	if strings.Contains(err.Error(), "wrong") {
		t.Fatal("the error must not echo the password")
	}
}

func TestFonepayIncompleteCredentials(t *testing.T) {
	f, _, c := newFonepayFixture(t)
	c.Username = ""
	if _, err := f.Verify(context.Background(), 1, nil, "R", c); err == nil || !strings.Contains(err.Error(), "incomplete") {
		t.Fatalf("err = %v", err)
	}
}

func TestFonepayBankApps(t *testing.T) {
	apps := FonepayBankApps(map[string]any{"bankDetails": []any{
		map[string]any{"bankName": "Everest Bank", "intentScheme": "EVBLNPKA://payment/", "packageName": "com.everestbank.mobile", "bankIcon": "https://x/i.png"},
		map[string]any{"bankName": "Rel", "intentScheme": "REL://p", "bankIcon": "/rel.png", "packageName": "bad pkg!"},
		map[string]any{"bankName": "", "intentScheme": "X://p"},
		map[string]any{"bankName": "Evil", "intentScheme": "javascript://payment"},
		map[string]any{"bankName": "Spaces", "intentScheme": "bad scheme"},
	}}, "00 0&=")
	if len(apps) != 2 {
		t.Fatalf("apps = %v", apps)
	}
	if link, _ := apps[0].Get("deeplink"); link != "EVBLNPKA://payment/?qrPayload=00%200%26%3D" {
		t.Fatalf("deeplink = %v", link)
	}
	if intent, _ := apps[0].Get("intent"); intent != "intent://payment/?qrPayload=00%200%26%3D#Intent;scheme=EVBLNPKA;package=com.everestbank.mobile;end" {
		t.Fatalf("intent = %v", intent)
	}
	if icon, _ := apps[1].Get("icon"); icon != nil {
		t.Fatalf("a relative icon must be dropped, got %v", icon)
	}
	if intent, _ := apps[1].Get("intent"); intent != nil {
		t.Fatalf("an unsafe package gets no intent URL, got %v", intent)
	}
}

func TestParseFonepayKey(t *testing.T) {
	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	pkcs1 := string(pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)}))
	der, _ := x509.MarshalPKCS8PrivateKey(key)
	pkcs8 := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	for name, raw := range map[string]string{
		"pkcs1 pem":        pkcs1,
		"pkcs8 pem":        pkcs8,
		"fonepay shape":    base64.StdEncoding.EncodeToString(der),
		"escaped newlines": strings.ReplaceAll(pkcs8, "\n", `\n`),
	} {
		got, err := ParseFonepayKey(raw)
		if err != nil || got.N.Cmp(key.N) != 0 {
			t.Errorf("%s: %v", name, err)
		}
	}
	small, _ := rsa.GenerateKey(rand.Reader, 1024)
	sder, _ := x509.MarshalPKCS8PrivateKey(small)
	if _, err := ParseFonepayKey(base64.StdEncoding.EncodeToString(sder)); err == nil {
		t.Error("a 1024-bit key must be refused")
	}
	if _, err := ParseFonepayKey("not a key"); err == nil {
		t.Error("garbage must be refused")
	}
}

func TestFonepayLabel(t *testing.T) {
	a := FonepayLabel("ELH-0Q2K-7-1")
	if a != FonepayLabel("ELH-0Q2K-7-1") || a == FonepayLabel("ELH-0Q2K-7-2") {
		t.Fatal("label must be deterministic and differ per attempt")
	}
	if len(a) > 30 || strings.Trim(a, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") != "" {
		t.Fatalf("label %q breaks Fonepay's rules", a)
	}
}
