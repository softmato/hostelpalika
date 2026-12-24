package gateway

// Checkout by Fonepay: a signed dynamic QR the resident pays from any banking
// app or wallet, then a status lookup over our own authenticated connection.
// Ported from Softmato's adapter (D:/company, packages/payment-core/providers/
// fonepay), which was built from the bank's Checkout Intent Flow v1.10 and paid
// for real on production (NPR 1, trace 1296830344, 2026-09-21). What it learned
// on the wire, kept here:
//
//   - every body is signed: base64 RSA-SHA256 (PKCS#1 v1.5) over the exact bytes
//     sent, so the body is serialised once and that one string is signed and sent;
//   - the login's accessToken already carries "Bearer " and is sent as-is;
//   - ask for DYNAMIC_QR, not the documented INTENT_QR, which bank apps refuse;
//   - the QR call answers 202; a fresh, unscanned QR's status is "timeout",
//     which means nobody has paid yet, never that it can no longer be paid;
//   - Fonepay's WebSocket is unsigned, late and single-delivery, so it settles
//     nothing: the status API is the only authority, and the page polls it.
//
// Some banks issue Fonepay's other product, Dynamic QR, instead: see fonepaysecret.go.

import (
	"bytes"
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

const (
	fonepaySandboxHost = "https://dev-external-gateway-new.fonepay.com/merchantThirdparty/api/merchant/third-party/v2"
	fonepayLiveHost    = "https://thirdparty-merchantapi.fonepay.com/api/merchant/third-party/v2"
	// Log in again this long before Fonepay says the token expires.
	fonepayTokenMargin = time.Minute
	// Fonepay's bill field inside the QR holds 25 characters.
	fonepayBillMax = 25
	// FonepayMinKeyBits refuses a key the bank should never have accepted.
	FonepayMinKeyBits = 2048
)

type fonepayToken struct {
	value     string
	expiresAt time.Time
}

type Fonepay struct {
	HTTP    *http.Client
	BaseURL string // overrides live/sandbox (tests)
	Now     func() time.Time

	mu sync.Mutex
	// tokens is keyed by a digest of the credentials, never the credentials,
	// so a heap dump of this map holds no password.
	tokens map[string]fonepayToken
}

func (f *Fonepay) Name() string { return "FONEPAY" }

func (f *Fonepay) base(c Credentials) string {
	switch {
	case f.BaseURL != "":
		return f.BaseURL
	case c.Sandbox:
		return fonepaySandboxHost
	}
	return fonepayLiveHost
}

// FonepayLabel is the attempt's referenceLabel: unique per transaction,
// alphanumeric, at most 30 characters (Fonepay's rules). Derived from our
// per-attempt reference so the status lookup can rebuild it from the intent
// alone; the reference itself has hyphens Fonepay does not allow.
func FonepayLabel(reference string) string {
	sum := sha256.Sum256([]byte("hostelpalika:fonepay:" + reference))
	return "HP" + hex.EncodeToString(sum[:11])
}

var pemArmour = regexp.MustCompile(`-----[^-]+-----|\\n|\s`)

// ParseFonepayKey reads a private key pasted as PEM (PKCS#8 or PKCS#1) or as
// Fonepay's own shape (base64 PKCS#8 DER, no armour). Literal "\n" pairs are
// how a multi-line value survives a form or a hosting dashboard.
func ParseFonepayKey(raw string) (*rsa.PrivateKey, error) {
	der, err := base64.StdEncoding.DecodeString(pemArmour.ReplaceAllString(raw, ""))
	if err != nil || len(der) == 0 {
		return nil, errors.New("the private key is not base64 or PEM")
	}
	var key *rsa.PrivateKey
	if parsed, err := x509.ParsePKCS8PrivateKey(der); err == nil {
		rk, ok := parsed.(*rsa.PrivateKey)
		if !ok {
			return nil, errors.New("the private key is not an RSA key")
		}
		key = rk
	} else if rk, err := x509.ParsePKCS1PrivateKey(der); err == nil {
		key = rk
	} else {
		return nil, errors.New("the private key could not be read as PKCS#8 or PKCS#1 RSA")
	}
	if key.N.BitLen() < FonepayMinKeyBits {
		return nil, fmt.Errorf("the private key is %d bits; Fonepay needs at least %d", key.N.BitLen(), FonepayMinKeyBits)
	}
	return key, nil
}

// FonepayKeyStrings is what we store (base64 PKCS#8, Fonepay's shape) and what
// the bank needs (base64 SPKI DER, no armour, as the bank's form asks for it).
func FonepayKeyStrings(key *rsa.PrivateKey) (private, public string, err error) {
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return "", "", err
	}
	pub, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return "", "", err
	}
	return base64.StdEncoding.EncodeToString(der), base64.StdEncoding.EncodeToString(pub), nil
}

// GenerateFonepayKey makes a fresh RSA-2048 pair on the server, so the private
// half never leaves it: the owner only ever sees and sends the public half.
func GenerateFonepayKey() (private, public string, err error) {
	key, err := rsa.GenerateKey(rand.Reader, FonepayMinKeyBits)
	if err != nil {
		return "", "", err
	}
	return FonepayKeyStrings(key)
}

func (f *Fonepay) tokenKey(c Credentials) string {
	sum := sha256.Sum256([]byte(f.base(c) + "\x00" + c.Username + "\x00" + c.Password + "\x00" + c.Secret))
	return hex.EncodeToString(sum[:])
}

func (f *Fonepay) cachedToken(key string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	if t, ok := f.tokens[key]; ok && f.Now().Before(t.expiresAt) {
		return t.value
	}
	return ""
}

func (f *Fonepay) storeToken(key, value string, expiresIn float64) {
	if expiresIn <= 0 || math.IsInf(expiresIn, 0) || math.IsNaN(expiresIn) {
		return // no expiry given: no caching, the next call logs in again
	}
	now := f.Now()
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.tokens == nil {
		f.tokens = map[string]fonepayToken{}
	}
	for k, t := range f.tokens { // a hostel's key rotation leaves its old entry behind
		if !now.Before(t.expiresAt) {
			delete(f.tokens, k)
		}
	}
	f.tokens[key] = fonepayToken{value, now.Add(time.Duration(expiresIn*float64(time.Second)) - fonepayTokenMargin)}
}

func (f *Fonepay) dropToken(key string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.tokens, key)
}

type fonepayReply struct {
	status int
	body   map[string]any
	raw    []byte
}

// send posts body, signed when there is a key (Dynamic QR signs inside the body). The error is a resident-safe
// GATEWAY_UNREACHABLE; what Fonepay actually said goes to the log, never the
// client, and never for the login, whose reply is about our credentials.
func (f *Fonepay) send(ctx context.Context, method, base, path string, body any, key *rsa.PrivateKey, headers map[string]string) (fonepayReply, error) {
	var payload []byte
	if body != nil {
		var err error
		if payload, err = json.Marshal(body); err != nil {
			return fonepayReply{}, err
		}
	}
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, base+path, bytes.NewReader(payload))
	if err != nil {
		return fonepayReply{}, err
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if body != nil && key != nil {
		digest := sha256.Sum256(payload)
		sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, digest[:])
		if err != nil {
			return fonepayReply{}, err
		}
		req.Header.Set("signature", base64.StdEncoding.EncodeToString(sig))
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := f.HTTP.Do(req)
	if err != nil {
		slog.WarnContext(ctx, "fonepay unreachable", "path", path, "error", err.Error())
		return fonepayReply{}, unreachable("Fonepay")
	}
	defer res.Body.Close()
	out, raw, _ := readJSON(res)
	return fonepayReply{status: res.StatusCode, body: out, raw: raw}, nil
}

func (f *Fonepay) reject(ctx context.Context, path string, r fonepayReply) error {
	attrs := []any{"path", path, "status", r.status}
	if path != "/login" {
		snippet := string(r.raw)
		if len(snippet) > 300 {
			snippet = snippet[:300]
		}
		attrs = append(attrs, "body", snippet)
	}
	slog.WarnContext(ctx, "fonepay rejected a request", attrs...)
	if r.status >= 500 || r.status == 0 {
		return finance.Err("GATEWAY_UNREACHABLE", "Fonepay is unavailable right now.")
	}
	err := finance.Err("GATEWAY_VERIFICATION_FAILED", "Fonepay refused the request. The hostel's Fonepay setup needs checking.")
	if path == "/generate-intent-qr" && r.status == http.StatusConflict {
		return numberTaken{err}
	}
	return err
}

func (f *Fonepay) login(ctx context.Context, key *rsa.PrivateKey, c Credentials) (string, error) {
	tk := f.tokenKey(c)
	if t := f.cachedToken(tk); t != "" {
		return t, nil
	}
	basic := base64.StdEncoding.EncodeToString([]byte(c.Username + ":" + c.Password))
	r, err := f.send(ctx, http.MethodPost, f.base(c), "/login", ordered.Map{{Key: "username", Value: c.Username}, {Key: "password", Value: c.Password}}, key,
		map[string]string{"Authorization": "Basic " + basic})
	if err != nil {
		return "", err
	}
	if r.status < 200 || r.status > 299 || r.body == nil {
		return "", f.reject(ctx, "/login", r)
	}
	token := text(r.body["accessToken"])
	if token == "" {
		return "", f.reject(ctx, "/login", fonepayReply{status: http.StatusBadGateway})
	}
	expires, _ := r.body["expiresIn"].(float64)
	if expires == 0 {
		if s, ok := r.body["expiresIn"].(string); ok {
			expires, _ = strconv.ParseFloat(s, 64)
		}
	}
	f.storeToken(tk, token, expires)
	return token, nil
}

// call is an authorised call. A 401 is retried once after a fresh login: a token
// can die before its expiresIn (another instance logging in, a gateway restart),
// and a resident's payment should not fail because our token did.
func (f *Fonepay) call(ctx context.Context, method, path string, body any, headers map[string]string, c Credentials) (map[string]any, error) {
	if c.Username == "" || c.Password == "" || c.MerchantCode == "" {
		return nil, finance.Err("GATEWAY_NOT_CONFIGURED", "This hostel's Fonepay setup is incomplete. Re-enter it in payment setup.")
	}
	key, err := ParseFonepayKey(c.Secret)
	if err != nil {
		return nil, finance.Err("GATEWAY_NOT_CONFIGURED", "This hostel's Fonepay private key is unreadable. Re-enter it in payment setup.")
	}
	var r fonepayReply
	for try := 0; try < 2; try++ {
		token, err := f.login(ctx, key, c)
		if err != nil {
			return nil, err
		}
		h := map[string]string{"Authorization": token}
		for k, v := range headers {
			h[k] = v
		}
		if r, err = f.send(ctx, method, f.base(c), path, body, key, h); err != nil {
			return nil, err
		}
		if r.status != http.StatusUnauthorized {
			break
		}
		f.dropToken(f.tokenKey(c))
	}
	if r.status < 200 || r.status > 299 || r.body == nil {
		return nil, f.reject(ctx, path, r)
	}
	return r.body, nil
}

// TestLogin is what payment setup's "Check connection" asks: do these
// credentials and this key get in? Nothing is paid.
func (f *Fonepay) TestLogin(ctx context.Context, c Credentials) error {
	if fonepayDynamicQR(c) {
		return f.testSecret(ctx, c)
	}
	key, err := ParseFonepayKey(c.Secret)
	if err != nil {
		return finance.Err("GATEWAY_NOT_CONFIGURED", "The Fonepay private key is unreadable.")
	}
	f.dropToken(f.tokenKey(c))
	_, err = f.login(ctx, key, c)
	var he *httpx.Error
	if errors.As(err, &he) && he.ErrorCode == "GATEWAY_VERIFICATION_FAILED" {
		return finance.Err("GATEWAY_VERIFICATION_FAILED", "Fonepay refused the login. Check the username and password, and ask your bank to confirm it has registered this hostel's public key.")
	}
	return err
}

func (f *Fonepay) CreateIntent(ctx context.Context, r IntentRequest) (Intent, error) {
	if fonepayDynamicQR(r.Credentials) {
		return f.createSecretIntent(ctx, r)
	}
	label := FonepayLabel(r.Reference)
	bill := r.Reference
	if len(bill) > fonepayBillMax {
		bill = bill[:fonepayBillMax]
	}
	body, err := f.call(ctx, http.MethodPost, "/generate-intent-qr", ordered.Map{{Key: "amount", Value: r.Amount}, {Key: "billId", Value: bill},
		{Key: "terminalId", Value: r.Credentials.MerchantCode}, {Key: "paymentMode", Value: "QR"}, {Key: "referenceLabel", Value: label}, {Key: "qrType", Value: "DYNAMIC_QR"}}, nil, r.Credentials)
	if err != nil {
		return Intent{}, err
	}
	payload := text(body["qrMessage"])
	if payload == "" {
		return Intent{}, finance.Err("GATEWAY_UNREACHABLE", "Fonepay did not return a QR code.")
	}
	// Display only: without the list a phone still has the QR, which any banking
	// app reads from a screenshot. Not worth failing a payment over.
	var banks []ordered.Map
	if list, err := f.call(ctx, http.MethodGet, "/banks/list", nil, map[string]string{"paymentMode": "INTENT"}, r.Credentials); err == nil {
		banks = FonepayBankApps(list, payload)
	}
	if banks == nil {
		banks = []ordered.Map{}
	}
	return Intent{Handoff: ordered.Map{{Key: "kind", Value: "QR"}, {Key: "payload", Value: payload}}, ProviderRef: &label,
		QR: ordered.Map{{Key: "banks", Value: banks}, {Key: "payload", Value: payload}}}, nil
}

func (f *Fonepay) Reference(string) string { return "" }

// Fonepay sends no server callback: its only push is the browser's unsigned
// WebSocket. The resident's page polls Verify instead.
func (f *Fonepay) ParseWebhook(string, map[string]string, Credentials) *Claim { return nil }

func (f *Fonepay) Verify(ctx context.Context, amount int64, _ *string, reference string, c Credentials) (Verification, error) {
	if fonepayDynamicQR(c) {
		return f.verifySecret(ctx, amount, reference, c)
	}
	label := FonepayLabel(reference)
	body, err := f.call(ctx, http.MethodPost, "/thirdPartyDynamicQrGetStatus", ordered.Map{{Key: "terminalId", Value: c.MerchantCode}, {Key: "referenceLabel", Value: label}}, nil, c)
	if err != nil {
		return Verification{}, err
	}
	st := "PENDING" // an answer we do not recognise neither settles nor closes
	switch strings.ToLower(strings.TrimSpace(text(body["paymentStatus"]))) {
	case "success":
		st = "SUCCESS"
	case "failed":
		st = "FAILED"
	}
	// What was paid, not what we asked: a disagreement is what Verify's exact-amount
	// rule exists to catch. An unpaid QR already reports the asked amount, which is
	// harmless because only SUCCESS settles.
	return Verification{Amount: fonepayAmount(body), ProviderTxnID: fonepayTxn(body, label), Status: st}, nil
}

// fonepayAmount is the paid amount in rupees, floored; -1 when unreadable.
func fonepayAmount(body map[string]any) int64 {
	switch v := body["totalTransactionAmount"].(type) {
	case float64:
		if !math.IsInf(v, 0) && !math.IsNaN(v) {
			return int64(math.Floor(v))
		}
	case string:
		if n, err := strconv.ParseFloat(strings.TrimSpace(v), 64); err == nil && !math.IsInf(n, 0) && !math.IsNaN(n) {
			return int64(math.Floor(n))
		}
	}
	return -1
}

func fonepayTxn(body map[string]any, label string) string {
	if txn := strings.TrimSpace(text(body["fonepayTraceId"])); txn != "" && txn != "null" {
		return txn
	}
	return label
}

var blockedSchemes = map[string]bool{"javascript": true, "data": true, "vbscript": true, "file": true, "blob": true, "about": true, "intent": true, "http": true, "https": true}

var (
	intentScheme   = regexp.MustCompile(`^([A-Za-z][A-Za-z0-9+.-]*)://([\w./-]*)$`)
	androidPackage = regexp.MustCompile(`^[A-Za-z]\w*(\.[A-Za-z]\w*)+$`)
)

// FonepayBankApps is the bank list as buttons. The deep link is the doc's
// `<scheme>://payment/?qrPayload=<qr>`. On Android a plain link opens nothing
// (the scheme is lowercased on the way and Android matches it case-sensitively),
// so a bank with a plain scheme and package also gets an `intent:` URL pinned to
// its package, which no other app can answer. Icons are kept only when https.
func FonepayBankApps(reply map[string]any, payload string) []ordered.Map {
	list, _ := reply["bankDetails"].([]any)
	out := make([]ordered.Map, 0, len(list))
	query := "/?qrPayload=" + encodeURIComponent(payload)
	for _, item := range list {
		bank, _ := item.(map[string]any)
		name, _ := bank["bankName"].(string)
		scheme, _ := bank["intentScheme"].(string)
		if strings.TrimSpace(name) == "" || scheme == "" {
			continue
		}
		base := strings.TrimRight(scheme, "/")
		// Only a plain `scheme://path` becomes a button. These links reach an href on
		// the web, so a scheme a browser would run (javascript:, data:) or anything
		// with characters outside the path set is dropped, not escaped.
		parts := intentScheme.FindStringSubmatch(base)
		if parts == nil || blockedSchemes[lower(parts[1])] {
			continue
		}
		var intent, icon any
		if pkg, _ := bank["packageName"].(string); androidPackage.MatchString(pkg) {
			intent = "intent://" + parts[2] + query + "#Intent;scheme=" + parts[1] + ";package=" + pkg + ";end"
		}
		if s, _ := bank["bankIcon"].(string); strings.HasPrefix(s, "https://") {
			icon = s
		}
		out = append(out, ordered.Map{{Key: "deeplink", Value: base + query}, {Key: "icon", Value: icon}, {Key: "intent", Value: intent}, {Key: "name", Value: strings.TrimSpace(name)}})
	}
	return out
}

// encodeURIComponent is JavaScript's, which the bank apps' parsers expect.
func encodeURIComponent(s string) string {
	const keep = "-_.!~*'()"
	var b strings.Builder
	for _, c := range []byte(s) {
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.IndexByte(keep, c) >= 0 {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}
