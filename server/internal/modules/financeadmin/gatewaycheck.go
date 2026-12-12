package financeadmin

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/modules/gateway"
	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/modules/opsscope"
	"github.com/softmato/hostelpalika/server/internal/modules/residents"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/crypto"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// readSecret decrypts one stored gateway value; "" when there is none.
func (h *Handler) readSecret(ctx context.Context, hostel bson.ObjectID, provider, purpose string) (string, error) {
	var env crypto.Envelope
	err := h.DB.Collection("encryptedsecrets").FindOne(ctx, bson.D{{Key: "hostelId", Value: hostel}, {Key: "provider", Value: provider}, {Key: "purpose", Value: purpose}}).Decode(&env)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	keys, err := crypto.MasterKeys(h.FinanceKey, h.FinancePrev)
	if err != nil {
		return "", err
	}
	plain, err := crypto.DecryptSecret(env, crypto.Scope{HostelID: hostel.Hex(), Purpose: provider + ":" + purpose}, keys)
	if err != nil {
		return "", httpx.NewError(http.StatusInternalServerError, "SECRET_UNREADABLE", crypto.ErrSecretUnreadable.Error(), nil)
	}
	return plain, nil
}

// testGateway is POST /hostel-admin/finance/payment-gateways/test: does the
// stored Fonepay login, with this hostel's key, get past Fonepay's login? It
// pays nothing and creates nothing. Run it once the bank says it has registered
// the public key, before switching Fonepay on. Works before the gateway is
// enabled, which is the point: checkout refuses a gateway that is not.
func (h *Handler) testGateway(c *gin.Context) {
	p, err := h.Guards.RequireHostelCapability(c, "managePaymentProfile")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	provider, _ := f.Enum("provider", false, nil, gatewayProviders...)
	requested, _ := f.Str("hostelId", valid.S{Opt: true})
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	if provider != "FONEPAY" {
		httpx.Fail(c, finance.Err("GATEWAY_NOT_CONFIGURED", "A connection check is available for Fonepay only."))
		return
	}
	hostel, err := opsscope.HostelID(p, requested)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if h.Fonepay == nil {
		httpx.Fail(c, errors.New("payment gateways: no Fonepay adapter wired"))
		return
	}
	creds, err := h.fonepayCredentials(c, hostel)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.Fonepay.TestLogin(c, creds); err != nil {
		var he *httpx.Error
		if errors.As(err, &he) && he.ErrorCode == "GATEWAY_VERIFICATION_FAILED" {
			err = finance.Err("GATEWAY_VERIFICATION_FAILED", "Fonepay refused the login. Check the username and password, and ask your bank to confirm it has registered this hostel's public key.")
		}
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, ordered.Map{{Key: "ok", Value: true}, {Key: "provider", Value: provider}, {Key: "sandbox", Value: creds.Sandbox},
		{Key: "testedAt", Value: time.Now().UTC().Format("2006-01-02T15:04:05.000Z")}}, "Fonepay accepted the login")
}

// fonepayCredentials is the hostel's stored Fonepay login and key for its mode:
// LIVE reads the sealed values, SANDBOX the server's test merchant.
func (h *Handler) fonepayCredentials(ctx context.Context, hostel bson.ObjectID) (gateway.Credentials, error) {
	list, err := h.gatewayDocs(ctx, hostel)
	if err != nil {
		return gateway.Credentials{}, err
	}
	g := findGateway(list, "FONEPAY")
	if g == nil || g.MerchantCode == nil || *g.MerchantCode == "" {
		return gateway.Credentials{}, finance.Err("GATEWAY_NOT_CONFIGURED", "Save the terminal ID first.")
	}
	if g.Mode != "LIVE" {
		sb, ok := h.Sandbox["FONEPAY"]
		if !ok {
			return gateway.Credentials{}, finance.Err("GATEWAY_NOT_CONFIGURED", "Fonepay's test merchant is not set up on this server. Switch to live to check your own login.")
		}
		return gateway.Credentials{MerchantCode: sb.MerchantCode, Provider: "FONEPAY", Secret: sb.Secret, Username: sb.Username, Password: sb.Password, Sandbox: true}, nil
	}
	creds := gateway.Credentials{MerchantCode: *g.MerchantCode, Provider: "FONEPAY"}
	for _, v := range []struct {
		purpose string
		into    *string
	}{{"GATEWAY_SECRET", &creds.Secret}, {"GATEWAY_USERNAME", &creds.Username}, {"GATEWAY_PASSWORD", &creds.Password}} {
		plain, err := h.readSecret(ctx, hostel, "FONEPAY", v.purpose)
		if err != nil {
			return gateway.Credentials{}, err
		}
		if plain == "" {
			label, ok := credentialLabels[v.purpose]
			if !ok {
				label = "private key"
			}
			return gateway.Credentials{}, finance.Err("GATEWAY_NOT_CONFIGURED", "Save the "+label+" first.")
		}
		*v.into = plain
	}
	return creds, nil
}

// alertPayoutChange tells every admin of the hostel that where its online rent
// goes has just changed. A stolen session that swapped the merchant would be
// caught by the owner's phone, not by a later reconciliation. Failures are
// logged; the change itself already happened and was audited.
func (h *Handler) alertPayoutChange(ctx context.Context, hostel bson.ObjectID, provider string, p *authz.Principal) {
	if h.Notify == nil {
		return
	}
	var hs struct {
		Name string `bson:"name"`
	}
	_ = h.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: hostel}}, options.FindOne().SetProjection(bson.D{{Key: "name", Value: 1}})).Decode(&hs)
	admins, err := residents.HostelAdminContacts(ctx, h.DB, hostel)
	if err != nil {
		slog.WarnContext(ctx, "gateway_change_alert_failed", "category", "payments", "provider", provider, "error", err.Error())
		return
	}
	name := provider[:1] + lowerASCII(provider[1:])
	place := "your hostel"
	if hs.Name != "" {
		place = hs.Name
	}
	body := name + " payout details for " + place + " were changed. If you or your team did not do this, open payment setup now and change your password."
	for _, a := range admins {
		if a.UserID == "" {
			continue
		}
		if _, err := h.Notify.CreateInApp(ctx, notifications.Input{Body: body, Category: "PAYMENT", CreatedBy: p.UserID, Priority: "HIGH",
			Data: ordered.Map{{Key: "provider", Value: provider}, {Key: "type", Value: "GATEWAY_CHANGED"}}, HostelID: hostel.Hex(), Title: "Payout details changed", UserID: a.UserID}); err != nil {
			slog.WarnContext(ctx, "gateway_change_alert_failed", "category", "payments", "provider", provider, "error", err.Error())
		}
	}
}

func lowerASCII(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + 32
		}
	}
	return string(b)
}
