package gateway

// Fonepay Dynamic QR: the product some banks issue instead of Checkout by
// Fonepay (Muktinath Bikas Bank, 2026-12-23). There is no key pair and no login
// call: the bank makes one secret key, and every request carries the username,
// the password and an HMAC-SHA512 of its own fields. Built from Fonepay's
// "Dynamic QR API Documentation" v1.1; the tests hold its worked examples.
//
// Which product a hostel has is read off its key, never stored twice: a Checkout
// key is always an RSA private key (nothing else can be saved as one) and the
// bank's secret key never is.

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha512"
	"encoding/hex"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

const (
	fonepaySecretSandboxHost = "https://uat-new-merchant-api.fonepay.com/api/merchant/merchantDetailsForThirdParty"
	fonepaySecretLiveHost    = "https://merchantapi.fonepay.com/api/merchant/merchantDetailsForThirdParty"
	// FonepaySecretMax is far above any secret key and far below an RSA key.
	FonepaySecretMax = 512
)

var notAlnum = regexp.MustCompile(`[^A-Za-z0-9]+`)

func fonepayDynamicQR(c Credentials) bool {
	_, err := ParseFonepayKey(c.Secret)
	return err != nil
}

// FonepaySecretProblem says why raw cannot be the bank's secret key, "" when it
// can. The bank sends the key behind a link that opens once, so the link itself
// is what gets pasted. The same rules as secretKeyProblem in packages/shared.
func FonepaySecretProblem(raw string) string {
	switch {
	case strings.Contains(raw, "://"):
		return "That is the link, not the key. Open the link and paste the key it shows."
	case strings.Contains(raw, "-----BEGIN") || len(raw) > FonepaySecretMax:
		return "That is a key file, not the bank's secret key."
	case strings.ContainsAny(strings.TrimSpace(raw), " \t\r\n"):
		return "There is a space or a line break in it. Copy only the secret key."
	}
	return ""
}

func (f *Fonepay) secretBase(c Credentials) string {
	switch {
	case f.BaseURL != "":
		return f.BaseURL
	case c.Sandbox:
		return fonepaySecretSandboxHost
	}
	return fonepaySecretLiveHost
}

// fonepayHMAC is dataValidation: the values joined by commas, exactly as sent.
func fonepayHMAC(secret string, values ...string) string {
	mac := hmac.New(sha512.New, []byte(secret))
	mac.Write([]byte(strings.Join(values, ",")))
	return hex.EncodeToString(mac.Sum(nil))
}

func (f *Fonepay) postSecret(ctx context.Context, path string, fields ordered.Map, c Credentials) (fonepayReply, error) {
	if c.Username == "" || c.Password == "" || c.MerchantCode == "" || c.Secret == "" {
		return fonepayReply{}, finance.Err("GATEWAY_NOT_CONFIGURED", "This hostel's Fonepay setup is incomplete. Re-enter it in payment setup.")
	}
	body := append(fields, ordered.Map{{Key: "username", Value: c.Username}, {Key: "password", Value: c.Password}}...)
	return f.send(ctx, http.MethodPost, f.secretBase(c), path, body, nil, nil)
}

// secretQR asks for one QR. prn is Fonepay's unique product number (25
// characters at most) and remark is what the payer's bank prints, letters and
// digits only.
func (f *Fonepay) secretQR(ctx context.Context, rupees int64, prn, remark string, c Credentials) (string, fonepayReply, error) {
	amount, remark2 := strconv.FormatInt(rupees, 10), "HostelPalika"
	if remark = notAlnum.ReplaceAllString(remark, ""); remark == "" {
		remark = prn
	}
	if len(remark) > fonepayBillMax {
		remark = remark[:fonepayBillMax]
	}
	r, err := f.postSecret(ctx, "/thirdPartyDynamicQrDownload", ordered.Map{{Key: "amount", Value: amount}, {Key: "remarks1", Value: remark}, {Key: "remarks2", Value: remark2}, {Key: "prn", Value: prn},
		{Key: "merchantCode", Value: c.MerchantCode}, {Key: "dataValidation", Value: fonepayHMAC(c.Secret, amount, prn, c.MerchantCode, remark, remark2)}}, c)
	if err != nil {
		return "", r, err
	}
	if r.status < 200 || r.status > 299 || r.body == nil {
		return "", r, f.reject(ctx, "/thirdPartyDynamicQrDownload", r)
	}
	return text(r.body["qrMessage"]), r, nil
}

func (f *Fonepay) createSecretIntent(ctx context.Context, r IntentRequest) (Intent, error) {
	label := FonepayLabel(r.Reference)
	payload, reply, err := f.secretQR(ctx, r.Amount, label, r.Reference, r.Credentials)
	var he *httpx.Error
	if errors.As(err, &he) && he.ErrorCode == "GATEWAY_VERIFICATION_FAILED" && fonepaySecretRefusal(text(reply.body["message"])) == "" {
		// The document does not say how a used number is refused, so any refusal it
		// does not name counts as one. A wrong key or login is never tried again.
		return Intent{}, numberTaken{err}
	}
	if err != nil {
		return Intent{}, err
	}
	if payload == "" {
		return Intent{}, finance.Err("GATEWAY_UNREACHABLE", "Fonepay did not return a QR code.")
	}
	// This product has no bank list: a phone saves the QR and opens it in its bank app.
	return Intent{Handoff: ordered.Map{{Key: "kind", Value: "QR"}, {Key: "payload", Value: payload}}, ProviderRef: &label,
		QR: ordered.Map{{Key: "banks", Value: []ordered.Map{}}, {Key: "payload", Value: payload}}}, nil
}

func (f *Fonepay) verifySecret(ctx context.Context, asked int64, reference string, c Credentials) (Verification, error) {
	const path = "/thirdPartyDynamicQrGetStatus"
	label := FonepayLabel(reference)
	r, err := f.postSecret(ctx, path, ordered.Map{{Key: "prn", Value: label}, {Key: "merchantCode", Value: c.MerchantCode}, {Key: "dataValidation", Value: fonepayHMAC(c.Secret, label, c.MerchantCode)}}, c)
	if err != nil {
		return Verification{}, err
	}
	if r.status < 200 || r.status > 299 || r.body == nil {
		return Verification{}, f.reject(ctx, path, r)
	}
	// Only "success" is acted on. Fonepay's own example of a payment still pending
	// says "failed", and closing an attempt somebody is about to pay would lose
	// it; an unpaid one expires by itself.
	st := "PENDING"
	if strings.EqualFold(strings.TrimSpace(text(r.body["paymentStatus"])), "success") {
		st = "SUCCESS"
		// An answer about some other payment never settles this one.
		if prn := text(r.body["prn"]); prn != "" && !strings.EqualFold(prn, label) {
			st = "PENDING"
		}
	}
	// The documented answer has no amount. The QR carries the amount we signed and
	// is paid whole or not at all, so success on this number is that amount; when
	// Fonepay does send one, it is compared.
	amount := asked
	if r.body["totalTransactionAmount"] != nil {
		amount = fonepayAmount(r.body)
	}
	return Verification{Amount: amount, ProviderTxnID: fonepayTxn(r.body, label), Status: st}, nil
}

// testSecret is "Check connection" here. There is no login to try, so it asks for
// a NPR 1 QR that is shown to nobody: Fonepay makes one only when the merchant
// code, the key and the login are all right, and says which is wrong when not.
func (f *Fonepay) testSecret(ctx context.Context, c Credentials) error {
	once := make([]byte, 16)
	if _, err := rand.Read(once); err != nil {
		return err
	}
	payload, r, err := f.secretQR(ctx, 1, FonepayLabel("check:"+hex.EncodeToString(once)), "Connection check", c)
	var he *httpx.Error
	if err != nil && (!errors.As(err, &he) || he.ErrorCode != "GATEWAY_VERIFICATION_FAILED") {
		return err
	}
	if err == nil && payload != "" {
		return nil
	}
	why := fonepaySecretRefusal(text(r.body["message"]))
	if why == "" {
		why = "Fonepay refused these details. Check the merchant code, secret key, username and password with your bank."
	}
	return finance.Err("GATEWAY_VERIFICATION_FAILED", why)
}

// fonepaySecretRefusal is which detail Fonepay refused, in the owner's words; ""
// when its message names none.
func fonepaySecretRefusal(message string) string {
	m := strings.ToLower(message)
	switch {
	case strings.Contains(m, "merchant"):
		return "Fonepay does not know this merchant code. If your bank sent a merchant ID and a terminal ID, try the other one."
	case strings.Contains(m, "user"), strings.Contains(m, "password"):
		return "Fonepay refused the username or password. Check them with your bank."
	case strings.Contains(m, "validation"):
		return "Fonepay says the secret key does not match this merchant code. Check both with your bank."
	}
	return ""
}
