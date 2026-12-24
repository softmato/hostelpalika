package billing

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/platformconfig"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/softmato"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

const (
	evidenceMaxAge    = 14 * 24 * time.Hour
	claimNoteMax      = 500
	claimReferenceMax = 64
	softmatoDownMsg   = softmato.DownMessage
)

func payErr(status int, code, message string) error {
	return httpx.NewError(status, code, message, nil)
}

// planInvoice is an InvoiceRecord: the whole row the pay paths read.
type planInvoice struct {
	ID bson.ObjectID `bson:"_id"`
	// Addons billed here; already inside Amount and named in PlanName.
	Addons   []plans.BilledAddon `bson:"addons"`
	Amount   int64               `bson:"amount"`
	BilledTo struct {
		Email      string `bson:"email"`
		HostelName string `bson:"hostelName"`
		Name       string `bson:"name"`
	} `bson:"billedTo"`
	BalanceDocs []struct {
		Amount int64  `bson:"amount"`
		ID     string `bson:"id"`
		No     string `bson:"no"`
	} `bson:"softmatoBalanceInvoices"`
	// Coupon: a creator coupon's percent came off ListAmount; Amount is what is owed.
	Coupon         *invoiceCoupon `bson:"coupon"`
	Currency       *string        `bson:"currency"`
	Cycle          string         `bson:"cycle"`
	CycleMonths    int            `bson:"cycleMonths"`
	DueAt          *time.Time     `bson:"dueAt"`
	HostelID       bson.ObjectID  `bson:"hostelId"`
	InvoiceNumber  string         `bson:"invoiceNumber"`
	IssuedAt       *time.Time     `bson:"issuedAt"`
	Kind           string         `bson:"kind"`
	Lifetime       bool           `bson:"lifetime"`
	LocalNo        *string        `bson:"localInvoiceNo"`
	LocalIssuedAt  *time.Time     `bson:"localIssuedAt"`
	PeriodEnd      *time.Time     `bson:"periodEnd"`
	PeriodStart    *time.Time     `bson:"periodStart"`
	PlanID         string         `bson:"planId"`
	PlanName       string         `bson:"planName"`
	Source         string         `bson:"source"`
	SoftmatoID     *string        `bson:"softmatoInvoiceId"`
	SoftmatoNo     *string        `bson:"softmatoInvoiceNo"`
	Status         string         `bson:"status"`
	SubscriptionID bson.ObjectID  `bson:"subscriptionId"`
}

func (s *Service) catalog(ctx context.Context) (plans.Catalog, error) {
	var c plans.Catalog
	raw, err := s.Config.Section(ctx, "plans")
	if err != nil {
		return c, err
	}
	return c, platformconfig.Decode(raw, &c)
}

func (s *Service) openPlanInvoice(ctx context.Context, subscriptionID bson.ObjectID) (*planInvoice, error) {
	var inv planInvoice
	err := s.DB.Collection("subscriptioninvoices").FindOne(ctx, bson.D{{Key: "kind", Value: bson.D{{Key: "$nin", Value: plans.NotPlanKinds}}},
		{Key: "status", Value: bson.D{{Key: "$in", Value: bson.A{"OPEN", "PARTIAL"}}}}, {Key: "subscriptionId", Value: subscriptionID}},
		options.FindOne().SetSort(bson.D{{Key: "createdAt", Value: -1}})).Decode(&inv)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, nil
	}
	return &inv, err
}

// payableInvoice is invoiceIdFor + loadInvoice: "nothing to pay" is what a payer needs told.
// native is a Native Branding bill's number; empty is the plan's own bill, as always.
func (s *Service) payableInvoice(ctx context.Context, hostelID bson.ObjectID, native string) (*planInvoice, error) {
	if native != "" {
		return s.payableNative(ctx, hostelID, native)
	}
	id, err := BillingHostelID(ctx, s.DB, hostelID)
	if err != nil {
		return nil, err
	}
	var sub subscription
	if err := s.DB.Collection("hostelsubscriptions").FindOne(ctx, bson.D{{Key: "hostelId", Value: id}}, options.FindOne().SetProjection(bson.D{{Key: "_id", Value: 1}})).Decode(&sub); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return nil, payErr(404, "NO_SUBSCRIPTION", "This hostel has no plan yet.")
		}
		return nil, err
	}
	inv, err := s.openPlanInvoice(ctx, sub.ID)
	if err != nil {
		return nil, err
	}
	if inv == nil {
		return nil, payErr(409, "NO_OPEN_INVOICE", "There is no outstanding invoice to pay.")
	}
	return inv, nil
}

func (s *Service) outstanding(ctx context.Context, inv *planInvoice) (int64, error) {
	paid, err := s.settledTotal(ctx, bson.D{{Key: "invoiceId", Value: inv.ID}})
	if err != nil {
		return 0, err
	}
	return max(0, inv.Amount-paid), nil
}

// ---- presentation ----

var (
	presentTags   = regexp.MustCompile(`<[^>]*>`)
	presentMarks  = regexp.MustCompile("[*_`#]+")
	presentSpaces = regexp.MustCompile(`\s+`)
	presentDenied = []*regexp.Regexp{regexp.MustCompile(`(?i)\b(?:npr|nrs|inr|rs)\b\.?`), regexp.MustCompile(`[₹﷼]|रु|रू`), regexp.MustCompile(`\d\s*/-`), regexp.MustCompile(`\d{1,3}(?:,\d{3})+`),
		regexp.MustCompile(`(?i)\bper\s+(?:month|year|bed)\b`), regexp.MustCompile(`(?i)\brefund`), regexp.MustCompile(`(?i)\bmoney[-\s]?back\b`), regexp.MustCompile(`(?i)\bsoftmato\b`), regexp.MustCompile(`(?i)\bfree\s+trial\b`)}
)

// presentFit is fit: Softmato refuses a block quoting a price, and a dropped bullet beats a 422.
func presentFit(value string, limit int) string {
	text := strings.TrimSpace(presentSpaces.ReplaceAllString(presentMarks.ReplaceAllString(presentTags.ReplaceAllString(value, " "), ""), " "))
	if text == "" {
		return ""
	}
	for _, re := range presentDenied {
		if re.MatchString(text) {
			return ""
		}
	}
	units := []rune(text)
	if len(units) <= limit {
		return text
	}
	cut := string(units[:limit])
	if i := strings.LastIndex(cut, " "); float64(len([]rune(cut[:max(i, 0)]))) > float64(limit)*0.6 {
		cut = cut[:i]
	}
	return strings.TrimSpace(cut)
}

func planFeatures(p *plans.Plan) []string {
	count := func(n *int, noun string) string {
		if n == nil {
			return "Unlimited " + noun + " accounts"
		}
		if *n == 1 {
			return "1 " + noun + " account"
		}
		return strconv.Itoa(*n) + " " + noun + " accounts"
	}
	residents := "Unlimited residents"
	if p.MaxResidents != nil {
		residents = "Up to " + strconv.Itoa(*p.MaxResidents) + " residents"
	}
	lines := []string{residents, count(p.PortalAccess.Wardens, "warden"), count(p.PortalAccess.Cooks, "cook")}
	if p.ListingTier != nil {
		lines = append(lines, p.ListingTier.Label+" badge in the public directory")
	}
	return lines
}

// buildPresentation is nil when even the plan's name will not pass.
func buildPresentation(billingPeriod, cycleLabel string, months int, plan *plans.Plan, planName string) *softmato.Presentation {
	name := presentFit(planName+" — "+cycleLabel, 80)
	if name == "" {
		return nil
	}
	out := &softmato.Presentation{PlanName: name}
	if plan != nil {
		for _, line := range planFeatures(plan) {
			if f := presentFit(line, 120); f != "" && len(out.Features) < 8 {
				out.Features = append(out.Features, f)
			}
		}
		if plan.ListingTier != nil && plan.ListingTier.Note != "" {
			if h := presentFit(plan.ListingTier.Note, 60); h != "" {
				out.Highlights = []string{h}
			}
		}
		out.Tagline = presentFit(plan.Description, 140)
	}
	if billingPeriod == "" {
		unit := " months"
		if months == 1 {
			unit = " month"
		}
		billingPeriod = strconv.Itoa(months) + unit
	}
	out.BillingPeriod = presentFit(billingPeriod, 60)
	return out
}

// documentInput is invoiceDocumentInput, ready for Softmato.
func (s *Service) documentInput(ctx context.Context, inv *planInvoice, amount int64, invoiceNumber, descPrefix string) (softmato.CreateInvoice, error) {
	name := inv.BilledTo.HostelName
	if name == "" {
		name = inv.BilledTo.Name
	}
	if name == "" {
		name = "Hostel"
	}
	in := softmato.CreateInvoice{Customer: softmato.Customer{ExternalRef: "hh-hostel:" + inv.HostelID.Hex(), Name: name, Email: inv.BilledTo.Email}, ExternalRef: "hh-sub:" + invoiceNumber}
	description, period := "", ""
	if inv.DueAt != nil && inv.DueAt.After(time.Now()) && inv.Kind != "SETUP_FEE" {
		in.DueAt = httpx.ISO(*inv.DueAt)
	}
	switch {
	case inv.Kind == "SETUP_FEE":
		hostel := inv.BilledTo.HostelName
		if hostel == "" {
			hostel = "hostel registration"
		}
		description = "Setup fee — " + hostel
	case inv.Kind == "ADDON":
		// Services for the period already running: its days, and no plan block.
		description = inv.PlanName + " — plan add-on"
		if inv.PeriodStart != nil && inv.PeriodEnd != nil {
			in.ServiceStartsAt, in.ServiceEndsAt = httpx.ISO(*inv.PeriodStart), httpx.ISO(*inv.PeriodEnd)
		}
	case inv.Kind == plans.KindNativeSetup:
		description = inv.PlanName + " — " + name
	case inv.Kind == plans.KindNative:
		catalog, err := s.catalog(ctx)
		if err != nil {
			return in, err
		}
		description = inv.PlanName + " — " + plans.MonthsLabel(catalog, max(1, inv.CycleMonths))
		if inv.PeriodStart != nil && inv.PeriodEnd != nil {
			in.ServiceStartsAt, in.ServiceEndsAt = httpx.ISO(*inv.PeriodStart), httpx.ISO(*inv.PeriodEnd)
		}
	default:
		catalog, err := s.catalog(ctx)
		if err != nil {
			return in, err
		}
		plan := plans.GetPlan(catalog, inv.PlanID)
		if inv.Lifetime {
			description = inv.PlanName + " — Lifetime"
			in.Presentation = buildPresentation("Lifetime", "Lifetime", inv.CycleMonths, plan, inv.PlanName)
			break
		}
		months := inv.CycleMonths
		if months == 0 {
			months = plans.CycleMonths(plans.Cycle(inv.Cycle))
		}
		label := plans.MonthsLabel(catalog, months)
		period = label
		description = inv.PlanName + " — " + label
		in.Presentation = buildPresentation("", label, inv.CycleMonths, plan, inv.PlanName)
		start, end := inv.PeriodStart, inv.PeriodEnd
		if start == nil || end == nil {
			var sub subscription
			if err := s.DB.Collection("hostelsubscriptions").FindOne(ctx, bson.D{{Key: "_id", Value: inv.SubscriptionID}}).Decode(&sub); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
				return in, err
			}
			from := time.Now()
			if inv.IssuedAt != nil {
				from = *inv.IssuedAt
			}
			a, b, err := servicePeriod(inv.CycleMonths, sub.CurrentPeriodEnd, from)
			if err != nil {
				return in, err
			}
			start, end = &a, &b
		}
		in.ServiceStartsAt, in.ServiceEndsAt = httpx.ISO(*start), httpx.ISO(*end)
	}
	in.Lines = []softmato.InvoiceLine{{Description: descPrefix + description, Quantity: 1, UnitPriceMinor: amount * 100}}
	// The invoice itself prints its add-ons line by line; a balance is one line.
	if lines := plans.InvoiceLines(inv.Addons, amount, inv.PlanName, period); descPrefix == "" && lines != nil {
		in.Lines = nil
		for _, l := range lines {
			in.Lines = append(in.Lines, softmato.InvoiceLine{Description: l.Description, Quantity: 1, UnitPriceMinor: l.Amount * 100})
		}
	}
	return in, nil
}

// servicePeriod: from the end of what is running, else from now, counted in BS months.
func servicePeriod(months int, currentEnd *time.Time, now time.Time) (start, end time.Time, err error) {
	start = now
	if currentEnd != nil && currentEnd.After(now) {
		start = currentEnd.Add(time.Millisecond)
	}
	end, err = bs.MonthsEnd(start, months)
	return start, end, err
}

func (s *Service) documentURL(kind, number string) string {
	return s.SiteURL + "/api/v1/hostel-admin/billing/documents/" + kind + "/" + url.PathEscape(number)
}

// rememberTask is the row softmato/retry works through once Softmato is back.
func (s *Service) rememberTask(ctx context.Context, email, name, ref string) error {
	now := time.Now().UTC().Truncate(time.Millisecond)
	nullable := func(v string) any {
		if v == "" {
			return nil
		}
		return v
	}
	_, err := s.DB.Collection("softmatotasks").UpdateOne(ctx, bson.D{{Key: "doneAt", Value: nil}, {Key: "kind", Value: "PLAN_PAYMENT"}, {Key: "ref", Value: ref}},
		bson.D{{Key: "$setOnInsert", Value: bson.D{{Key: "email", Value: nullable(email)}, {Key: "link", Value: s.SiteURL + "/hostel-admin/billing"}, {Key: "name", Value: nullable(name)},
			{Key: "attempts", Value: 0}, {Key: "lastError", Value: nil}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}, {Key: "__v", Value: 0}}}}, options.UpdateOne().SetUpsert(true))
	if mongo.IsDuplicateKeyError(err) {
		return nil
	}
	return err
}

// billingContact is resolveBillingContact: the hostel's owner.
func (s *Service) billingContact(ctx context.Context, hostelID bson.ObjectID) (email, name, hostelName string, err error) {
	var h struct {
		Contact struct {
			Email string `bson:"email"`
		} `bson:"contact"`
		Name    string         `bson:"name"`
		OwnerID *bson.ObjectID `bson:"ownerId"`
	}
	if err = s.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: hostelID}}, options.FindOne().SetProjection(bson.D{{Key: "ownerId", Value: 1}, {Key: "contact", Value: 1}, {Key: "name", Value: 1}})).Decode(&h); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return "", "", "", nil
		}
		return "", "", "", err
	}
	email = h.Contact.Email
	if h.OwnerID != nil {
		var o struct {
			Email string `bson:"email"`
			Name  string `bson:"name"`
		}
		if err = s.DB.Collection("users").FindOne(ctx, bson.D{{Key: "_id", Value: *h.OwnerID}}, options.FindOne().SetProjection(bson.D{{Key: "email", Value: 1}, {Key: "name", Value: 1}})).Decode(&o); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
			return "", "", "", err
		}
		if o.Email != "" {
			email = o.Email
		}
		name = o.Name
	}
	return email, name, h.Name, nil
}

var errSoftmatoOff = errors.New("softmato is not configured")

// ensureRaised is ensureInvoiceRaised: idempotent, since external_ref comes from the
// number. When not required a failure leaves the invoice waiting; there is no stand-in.
func (s *Service) ensureRaised(ctx context.Context, inv *planInvoice, required bool) (*planInvoice, error) {
	if inv.SoftmatoID != nil && inv.SoftmatoNo != nil {
		return inv, nil
	}
	raise := func() error {
		if s.Softmato == nil {
			return errSoftmatoOff
		}
		in, err := s.documentInput(ctx, inv, inv.Amount, inv.InvoiceNumber, "")
		if err != nil {
			return err
		}
		out, err := s.Softmato.CreateInvoice(ctx, in)
		if err != nil {
			return err
		}
		number := out.InvoiceID
		if out.InvoiceNo != nil {
			number = *out.InvoiceNo
		}
		if _, err := s.DB.Collection("subscriptioninvoices").UpdateOne(ctx, bson.D{{Key: "_id", Value: inv.ID}},
			bson.D{{Key: "$set", Value: bson.D{{Key: "documentUrl", Value: s.documentURL("invoice", inv.InvoiceNumber)}, {Key: "softmatoInvoiceId", Value: out.InvoiceID}, {Key: "softmatoInvoiceNo", Value: number}}}}); err != nil {
			return err
		}
		inv.SoftmatoID, inv.SoftmatoNo = &out.InvoiceID, &number
		return nil
	}
	err := raise()
	if err == nil {
		return inv, nil
	}
	if required {
		return nil, err
	}
	slog.ErrorContext(ctx, "subscription_invoice_document_deferred", "invoiceNumber", inv.InvoiceNumber, "error", err.Error())
	if softmato.IsDown(err) {
		mail, name, _, cerr := s.billingContact(ctx, inv.HostelID)
		if cerr == nil {
			cerr = s.rememberTask(ctx, mail, name, inv.ID.Hex())
		}
		if cerr != nil {
			return nil, cerr
		}
	}
	return inv, nil
}

// checkoutDocument: Softmato charges a document's own due, so a part-paid invoice
// finishes on a balance document unless their due is already ours.
func (s *Service) checkoutDocument(ctx context.Context, inv *planInvoice, outstanding int64) (string, error) {
	detail, err := s.Softmato.GetInvoice(ctx, *inv.SoftmatoNo)
	if err != nil {
		return "", err
	}
	if detail != nil && detail.DueMinor == outstanding*100 {
		return *inv.SoftmatoID, nil
	}
	for _, doc := range inv.BalanceDocs {
		if doc.Amount == outstanding {
			return doc.ID, nil
		}
	}
	in, err := s.documentInput(ctx, inv, outstanding, inv.InvoiceNumber+"-B"+strconv.FormatInt(outstanding, 10), "Balance of "+inv.InvoiceNumber+" — ")
	if err != nil {
		return "", err
	}
	out, err := s.Softmato.CreateInvoice(ctx, in)
	if err != nil {
		return "", err
	}
	number := out.InvoiceID
	if out.InvoiceNo != nil {
		number = *out.InvoiceNo
	}
	_, err = s.DB.Collection("subscriptioninvoices").UpdateOne(ctx, bson.D{{Key: "_id", Value: inv.ID}},
		bson.D{{Key: "$addToSet", Value: bson.D{{Key: "softmatoBalanceInvoices", Value: bson.D{{Key: "amount", Value: outstanding}, {Key: "id", Value: out.InvoiceID}, {Key: "no", Value: number}}}}}})
	return out.InvoiceID, err
}

// ---- routes ----

type checkoutPaymentOut struct {
	Amount int64  `json:"amount"`
	ID     string `json:"id"`
}

type checkoutOut struct {
	AllowedProviders []string           `json:"allowedProviders"`
	CheckoutURL      string             `json:"checkoutUrl"`
	ExpiresAt        string             `json:"expiresAt"`
	Payment          checkoutPaymentOut `json:"payment"`
}

// openCheckout is openSubscriptionCheckout: no amount from the caller, a session per attempt.
func (s *Service) openCheckout(ctx context.Context, hostelID bson.ObjectID, userID, native string, step func(string)) (*checkoutOut, error) {
	inv, err := s.payableInvoice(ctx, hostelID, native)
	if err != nil {
		return nil, err
	}
	if s.Softmato == nil {
		return nil, payErr(503, "ONLINE_PAYMENT_UNAVAILABLE", "Online payment is not set up on this deployment yet.")
	}
	step("invoice")
	outstanding, err := s.outstanding(ctx, inv)
	if err != nil {
		return nil, err
	}
	if outstanding <= 0 {
		return nil, payErr(409, "ALREADY_SETTLED", "This invoice is already settled in full.")
	}
	var session *softmato.CheckoutSession
	err = func() error {
		raised, err := s.ensureRaised(ctx, inv, true)
		if err != nil {
			return err
		}
		step("session")
		doc, err := s.checkoutDocument(ctx, raised, outstanding)
		if err != nil {
			return err
		}
		session, err = s.Softmato.CreateCheckout(ctx, doc, nativebrand.Origin(ctx, s.Outbound)+"/checkout/return?invoice="+url.QueryEscape(raised.InvoiceNumber))
		return err
	}()
	if err != nil {
		return nil, s.softmatoFailure(ctx, inv, err)
	}
	actor, err := httpx.OID(userID, "user id")
	if err != nil {
		return nil, err
	}
	id := bson.NewObjectID()
	now := time.Now().UTC().Truncate(time.Millisecond)
	if _, err := s.DB.Collection("subscriptionpayments").InsertOne(ctx, bson.D{{Key: "_id", Value: id}, {Key: "amount", Value: outstanding}, {Key: "currency", Value: "NPR"}, {Key: "hostelId", Value: inv.HostelID}, {Key: "invoiceId", Value: inv.ID},
		{Key: "isMocked", Value: false}, {Key: "method", Value: "SOFTMATO"}, {Key: "recordedBy", Value: actor}, {Key: "softmatoSessionId", Value: session.SessionID}, {Key: "status", Value: "PENDING"}, {Key: "subscriptionId", Value: inv.SubscriptionID},
		{Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}, {Key: "__v", Value: 0}}); err != nil {
		return nil, err
	}
	return &checkoutOut{session.AllowedProviders, session.CheckoutURL, session.ExpiresAt, checkoutPaymentOut{outstanding, id.Hex()}}, nil
}

// softmatoFailure is unlessSoftmatoDown: down is remembered and said plainly; a refusal is said as one.
func (s *Service) softmatoFailure(ctx context.Context, inv *planInvoice, err error) error {
	return softmato.Unless(ctx, err, func(ctx context.Context) error {
		mail, _, hostelName, err := s.billingContact(ctx, inv.HostelID)
		if err != nil {
			return err
		}
		return s.rememberTask(ctx, mail, hostelName, inv.ID.Hex())
	})
}

func noHostel() error { return payErr(400, "NO_HOSTEL", "No hostel in scope.") }

func (a *Admin) checkout(c *gin.Context) {
	p := authz.From(c)
	id, ok, err := firstHostel(p)
	if err == nil && !ok {
		err = noHostel()
	}
	native := ""
	if err == nil {
		native, err = a.nativeNumber(c, id)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.Progress(c, "Checkout opened", func(step func(string)) (any, error) { return a.Service.openCheckout(c, id, p.UserID, native, step) })
}

type claimOut struct {
	Amount    int64  `json:"amount"`
	ClaimedAt string `json:"claimedAt"`
	ID        string `json:"id"`
	Number    string `json:"invoiceNumber"`
}

func stringField(body any, key string) string {
	if m, ok := body.(map[string]any); ok {
		if v, ok := m[key].(string); ok {
			return v
		}
	}
	return ""
}

func clipRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

func optionalText(s string, n int) any {
	if s = clipRunes(strings.TrimSpace(s), n); s != "" {
		return s
	}
	return nil
}

// loadProof: ownership, tenancy, a finished recent upload, and not one of our own documents.
// A missing asset and somebody else's answer identically.
func (s *Service) loadProof(ctx context.Context, assetID, hostelID, actorID string) (bson.ObjectID, error) {
	notOwned := payErr(403, "PROOF_NOT_OWNED", "That file is not yours to submit. Please attach the screenshot again.")
	id, err := bson.ObjectIDFromHex(assetID)
	if err != nil {
		return id, notOwned
	}
	var asset struct {
		HostelID  *bson.ObjectID `bson:"hostelId"`
		OwnerID   *bson.ObjectID `bson:"ownerId"`
		SystemDoc *string        `bson:"systemDocumentKind"`
		Completed *time.Time     `bson:"uploadCompletedAt"`
	}
	err = s.DB.Collection("fileassets").FindOne(ctx, bson.D{{Key: "_id", Value: id}, {Key: "isDeleted", Value: false}, {Key: "status", Value: "ACTIVE"}}).Decode(&asset)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return id, notOwned
	}
	if err != nil {
		return id, err
	}
	if asset.OwnerID == nil || asset.OwnerID.Hex() != actorID || (asset.HostelID != nil && asset.HostelID.Hex() != hostelID) {
		return id, notOwned
	}
	if asset.Completed == nil {
		return id, payErr(422, "PROOF_UPLOAD_INCOMPLETE", "That file did not finish uploading. Please attach the screenshot again.")
	}
	if asset.Completed.Before(time.Now().Add(-evidenceMaxAge)) {
		return id, payErr(422, "PROOF_UPLOAD_INCOMPLETE", "That upload has expired. Please attach the screenshot again.")
	}
	if asset.SystemDoc != nil && *asset.SystemDoc != "" {
		return id, payErr(422, "PROOF_IS_OUR_DOCUMENT", "That is a document we issued, not proof of a payment you made. Attach the screenshot from your banking app.")
	}
	return id, nil
}

// claim is submitPlanPaymentClaim: a statement by the payer, written IN_REVIEW, which
// moves no balance. The amount is the server's.
func (a *Admin) claim(c *gin.Context) {
	p := authz.From(c)
	hostelID, ok, err := firstHostel(p)
	if err == nil && !ok {
		err = payErr(403, "HOSTEL_SCOPE_REQUIRED", "No hostel in scope")
	}
	native := ""
	if err == nil {
		native, err = a.nativeNumber(c, hostelID)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := a.Service.SubmitClaim(c, hostelID, p.UserID, native, stringField(body, "proofAssetId"), stringField(body, "reference"), stringField(body, "note"))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, struct {
		Claim claimOut `json:"claim"`
	}{out}, "Payment proof submitted")
}

// SubmitClaim is submitPlanPaymentClaim: the portal's and the public checkout's.
func (s *Service) SubmitClaim(ctx context.Context, hostelID bson.ObjectID, userID, native, proofID, reference, note string) (claimOut, error) {
	if proofID == "" {
		return claimOut{}, payErr(422, "PROOF_REQUIRED", "Attach a screenshot of your payment before submitting.")
	}
	inv, err := s.payableInvoice(ctx, hostelID, native)
	if err != nil {
		return claimOut{}, err
	}
	outstanding, err := s.outstanding(ctx, inv)
	if err == nil && outstanding <= 0 {
		err = payErr(409, "ALREADY_SETTLED", "This invoice is already settled in full.")
	}
	if err != nil {
		return claimOut{}, err
	}
	inReview := payErr(409, "CLAIM_ALREADY_IN_REVIEW", "You have already sent us proof for this invoice and our team is checking it. We will email you as soon as it is verified.")
	err = s.DB.Collection("subscriptionpayments").FindOne(ctx, bson.D{{Key: "invoiceId", Value: inv.ID}, {Key: "status", Value: "IN_REVIEW"}}, options.FindOne().SetProjection(bson.D{{Key: "_id", Value: 1}})).Err()
	if err == nil {
		return claimOut{}, inReview
	}
	if !errors.Is(err, mongo.ErrNoDocuments) {
		return claimOut{}, err
	}
	proof, err := s.loadProof(ctx, proofID, hostelID.Hex(), userID)
	if err != nil {
		return claimOut{}, err
	}
	actor, err := httpx.OID(userID, "user id")
	if err != nil {
		return claimOut{}, err
	}
	id := bson.NewObjectID()
	now := time.Now().UTC().Truncate(time.Millisecond)
	if _, err := s.DB.Collection("subscriptionpayments").InsertOne(ctx, bson.D{{Key: "_id", Value: id}, {Key: "amount", Value: outstanding}, {Key: "currency", Value: "NPR"}, {Key: "claimNote", Value: optionalText(note, claimNoteMax)}, {Key: "claimedAt", Value: now},
		{Key: "gatewayReference", Value: optionalText(reference, claimReferenceMax)}, {Key: "hostelId", Value: inv.HostelID}, {Key: "invoiceId", Value: inv.ID}, {Key: "isMocked", Value: false}, {Key: "method", Value: "MANUAL"}, {Key: "proofAssetId", Value: proof},
		{Key: "recordedBy", Value: actor}, {Key: "status", Value: "IN_REVIEW"}, {Key: "subscriptionId", Value: inv.SubscriptionID}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}, {Key: "__v", Value: 0}}); err != nil {
		// PLAN-1: the partial unique index on {invoiceId} while IN_REVIEW refuses the
		// second of two claims sent at once; it reads as the check above would have.
		if mongo.IsDuplicateKeyError(err) {
			return claimOut{}, inReview
		}
		return claimOut{}, err
	}
	if err := s.Audit.Write(ctx, audit.Entry{Action: "SUBSCRIPTION_PAYMENT_CLAIM_SUBMITTED", ActorID: actor, ActorType: "USER", EntityID: id.Hex(), EntityType: "SubscriptionPayment", HostelID: inv.HostelID,
		Metadata: bson.D{{Key: "amount", Value: outstanding}, {Key: "invoiceNumber", Value: inv.InvoiceNumber}, {Key: "proofAssetId", Value: proof.Hex()}}}); err != nil {
		return claimOut{}, err
	}
	var sub struct {
		CurrentPeriodEnd *time.Time `bson:"currentPeriodEnd"`
		DueBy            *time.Time `bson:"dueBy"`
	}
	if err := s.DB.Collection("hostelsubscriptions").FindOne(ctx, bson.D{{Key: "_id", Value: inv.SubscriptionID}}).Decode(&sub); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return claimOut{}, err
	}
	// A claim that was accepted was accepted, mail or no mail.
	if inv.BilledTo.Email != "" {
		until := ""
		if native != "" {
			// Nothing about the plan depends on this bill.
		} else if sub.DueBy != nil {
			until = email.EmailDate(*sub.DueBy)
		} else if sub.CurrentPeriodEnd != nil {
			until = email.EmailDate(*sub.CurrentPeriodEnd)
		}
		hostel := inv.BilledTo.HostelName
		if hostel == "" {
			hostel = "your hostel"
		}
		m := email.SubscriptionClaimReceived(outstanding, hostel, inv.InvoiceNumber, inv.BilledTo.Name, inv.PlanName, strings.TrimSpace(reference), until)
		if r := s.Mail.Send(ctx, email.Message{HostelID: hostelID.Hex(), Ours: true, Category: m.Category, To: []string{inv.BilledTo.Email}, Subject: m.Subject, HTML: m.HTML}); !r.Sent {
			slog.WarnContext(ctx, "subscription_claim_received_email_failed", "reason", r.Reason)
		}
	}
	return claimOut{outstanding, httpx.ISO(now), id.Hex(), inv.InvoiceNumber}, nil
}

type instructionsClaim struct {
	Amount    int64   `json:"amount"`
	ClaimedAt any     `json:"claimedAt"`
	Reference *string `json:"reference"`
}

type instructionsInvoice struct {
	ID       string `json:"id"`
	Number   string `json:"invoiceNumber"`
	PlanName string `json:"planName"`
}

type instructionsQR struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

type instructions struct {
	AmountDue int64                `json:"amountDue"`
	Claim     *instructionsClaim   `json:"claim"`
	DueBy     any                  `json:"dueBy"`
	Invoice   *instructionsInvoice `json:"invoice"`
	Overdue   bool                 `json:"overdue"`
	QR        *instructionsQR      `json:"qr"`
	Reference *string              `json:"reference"`
}

type instructionsWrap struct {
	Instructions instructions `json:"instructions"`
}

func (a *Admin) payInstructions(c *gin.Context) {
	id, ok, err := firstHostel(authz.From(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if !ok {
		httpx.OK(c, instructionsWrap{}, "No hostel in scope")
		return
	}
	native, err := a.nativeNumber(c, id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := a.Service.Instructions(c, id, native)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, instructionsWrap{out}, "Payment instructions loaded")
}

// Instructions is getPlanPaymentInstructions: the QR, the amount and the
// reference to quote, and any claim already waiting.
func (s *Service) Instructions(ctx context.Context, id bson.ObjectID, native string) (instructions, error) {
	var out instructions
	ops := s.Config.OperationsTyped(ctx)
	if ops.CollectionQrURL != "" {
		label := ops.CollectionQrLabel
		if label == "" {
			label = "Scan to pay"
		}
		out.QR = &instructionsQR{label, ops.CollectionQrURL}
	}
	if native != "" {
		inv, err := s.payableInvoice(ctx, id, native)
		if err != nil {
			return out, err
		}
		out.DueBy, out.Invoice = iso(inv.DueAt), &instructionsInvoice{inv.ID.Hex(), inv.InvoiceNumber, inv.PlanName}
		if out.AmountDue, err = s.outstanding(ctx, inv); err != nil {
			return out, err
		}
	} else {
		state, err := s.State(ctx, id)
		if err != nil {
			return instructions{}, err
		}
		if state != nil {
			out.DueBy = state.Subscription.DueBy
		}
		if state == nil || state.Invoice == nil {
			return out, nil
		}
		out.AmountDue, out.Invoice = state.Outstanding, &instructionsInvoice{state.Invoice.ID, state.Invoice.Number, state.Invoice.PlanName}
	}
	invoiceID, err := bson.ObjectIDFromHex(out.Invoice.ID)
	if err != nil {
		return out, err
	}
	var pending struct {
		Amount    int64      `bson:"amount"`
		ClaimedAt *time.Time `bson:"claimedAt"`
		Reference *string    `bson:"gatewayReference"`
	}
	err = s.DB.Collection("subscriptionpayments").FindOne(ctx, bson.D{{Key: "invoiceId", Value: invoiceID}, {Key: "status", Value: "IN_REVIEW"}}, options.FindOne().SetSort(bson.D{{Key: "claimedAt", Value: -1}})).Decode(&pending)
	if err == nil {
		out.Claim = &instructionsClaim{pending.Amount, iso(pending.ClaimedAt), pending.Reference}
	} else if !errors.Is(err, mongo.ErrNoDocuments) {
		return out, err
	}
	out.Reference = &out.Invoice.Number
	if due, isStr := out.DueBy.(string); isStr {
		if t, err := time.Parse(time.RFC3339Nano, due); err == nil {
			out.Overdue = t.Before(time.Now())
		}
	}
	return out, nil
}

func (a *Admin) renew(c *gin.Context) {
	p := authz.From(c)
	id, ok, err := firstHostel(p)
	if err == nil && !ok {
		err = noHostel()
	}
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
	cycle, _ := f.Enum("cycle", false, nil, "monthly", "halfYearly", "annual")
	planID, _ := f.Str("planId", valid.S{Trim: true, Min: 1})
	slugs, chosen := addonSlugs(f)
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	if chosen {
		actor, err := httpx.OID(p.UserID, "user id")
		if err == nil {
			err = a.Service.SetAddons(c, id, slugs, actor, false)
		}
		if err != nil {
			httpx.Fail(c, err)
			return
		}
	}
	reused, err := a.Service.raiseRenewal(c, id, plans.Cycle(cycle), planID, p.UserID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	message := "Invoice raised"
	if reused {
		message = "Invoice already open"
	}
	httpx.Write(c, 201, struct {
		Reused bool `json:"reused"`
	}{reused}, message)
}

// raiseRenewal is raiseRenewalInvoice for the portal's own button: extends the running
// plan, on the same plan or a bigger one.
func (s *Service) raiseRenewal(ctx context.Context, hostelID bson.ObjectID, cycle plans.Cycle, planID, userID string) (bool, error) {
	actor, err := httpx.OID(userID, "user id")
	if err != nil {
		return false, err
	}
	_, reused, err := s.RaiseRenewalInvoice(ctx, hostelID, RenewalIn{Cycle: cycle, PlanID: planID}, &actor, RenewalOptions{})
	return reused, err
}

// allocateInvoiceNumber is allocateNumber: per hostel for life, with a hostel suffix, so
// no global counter leaks the platform's volume.
func (s *Service) allocateInvoiceNumber(ctx context.Context, hostelID bson.ObjectID) (string, error) {
	var counter struct {
		Sequence int `bson:"sequence"`
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	if err := s.DB.Collection("receiptcounters").FindOneAndUpdate(ctx, bson.D{{Key: "hostelId", Value: hostelID}, {Key: "kind", Value: "SUBSCRIPTION_INVOICE"}, {Key: "period", Value: "LIFETIME"}},
		bson.D{{Key: "$inc", Value: bson.D{{Key: "sequence", Value: 1}}}, {Key: "$set", Value: bson.D{{Key: "updatedAt", Value: now}}}, {Key: "$setOnInsert", Value: bson.D{{Key: "createdAt", Value: now}, {Key: "__v", Value: 0}}}},
		options.FindOneAndUpdate().SetUpsert(true).SetReturnDocument(options.After)).Decode(&counter); err != nil {
		return "", err
	}
	hex := hostelID.Hex()
	return fmt.Sprintf("SUB-%04d-%s", counter.Sequence, strings.ToUpper(hex[len(hex)-4:])), nil
}

// assertBranchesFit: a plan may not leave the hostel with more branches than it allows.
func (s *Service) assertBranchesFit(ctx context.Context, hostelID bson.ObjectID, catalog plans.Catalog, planID string) error {
	n, err := s.DB.Collection("hostels").CountDocuments(ctx, bson.D{{Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}, {Key: "parentHostelId", Value: hostelID}, {Key: "status", Value: bson.D{{Key: "$ne", Value: "REJECTED"}}}})
	if err != nil || n == 0 {
		return err
	}
	plan := plans.GetPlan(catalog, planID)
	limit, name := 0, "that plan"
	if plan != nil {
		limit, name = plan.MaxBranches, plan.Name
	}
	if int(n) <= limit {
		return nil
	}
	noun := "branches"
	if n == 1 {
		noun = "branch"
	}
	return payErr(409, "PLAN_HAS_TOO_FEW_BRANCHES", fmt.Sprintf("This hostel has %d %s, and %s allows %d. Keep a plan with branches, or remove branches first.", n, noun, name, limit))
}
