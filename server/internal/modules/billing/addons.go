package billing

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// Add-ons (plan-addons.service.ts): services a hostel switches on on top of its
// plan. The rules are in platform/plans/addons.go; this is where a switch meets
// the bills.

// paidUntil is paidUntil: the end of the paid period running now; nil on a
// trial, a lapsed plan or a lifetime one.
func (sub *subRow) paidUntil(now time.Time) *time.Time {
	end := sub.CurrentPeriodEnd
	if sub.PlanID == nil || *sub.PlanID == "" || end == nil || !end.After(now) || sub.LifetimeSince != nil ||
		(sub.TrialEndsAt != nil && sub.TrialEndsAt.Equal(*end)) {
		return nil
	}
	return end
}

// planBill is what a plan bill charges: the plan's price (a coupon cuts only
// this) plus the add-ons the hostel has switched on. The lifetime deal carries
// neither.
type planBill struct {
	Addons   []plans.BilledAddon
	Amount   int64
	PlanName string
}

// billPlan is planBill, amount being the plan's price with any coupon off it.
func (s *Service) billPlan(ctx context.Context, sub *subRow, p Priced, amount int64) (planBill, error) {
	b := planBill{Addons: []plans.BilledAddon{}, Amount: amount, PlanName: p.PlanName}
	if p.Lifetime {
		return b, nil
	}
	catalog, err := s.catalog(ctx)
	if err != nil {
		return b, err
	}
	now := nowMS()
	b.Addons = plans.AddonLines(catalog, p.PlanID, sub.Addons, plans.AddonBill{Months: p.CycleMonths, Now: now, RunningEnd: sub.paidUntil(now)})
	b.Amount += plans.AddonsTotal(b.Addons)
	b.PlanName = plans.NameWithAddons(p.PlanName, b.Addons)
	return b, nil
}

// openForPlan is openInvoiceForPlan: an add-on bill nobody has paid on is
// withdrawn before a plan bill, which carries its add-ons instead.
func (s *Service) openForPlan(ctx context.Context, sub *subRow, actor *bson.ObjectID) (*planInvoice, error) {
	open, err := s.openPlanInvoice(ctx, sub.ID)
	if err != nil || open == nil || open.Kind != "ADDON" {
		return open, err
	}
	if locked, err := s.InvoiceMonthsLocked(ctx, open); err != nil || locked {
		return open, err
	}
	return nil, s.voidInvoice(ctx, open.ID, actor)
}

func (s *Service) voidInvoice(ctx context.Context, id bson.ObjectID, actor *bson.ObjectID) error {
	var by any
	if actor != nil {
		by = *actor
	}
	now := nowMS()
	_, err := s.DB.Collection("subscriptioninvoices").UpdateOne(ctx, bson.D{{Key: "_id", Value: id}, {Key: "status", Value: "OPEN"}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "status", Value: "VOID"}, {Key: "voidedAt", Value: now}, {Key: "voidedBy", Value: by}, {Key: "updatedAt", Value: now}}}})
	return err
}

// addonTerm is what a bill for add-ons alone covers: the rest of the running
// period, or a year on a lifetime plan.
type addonTerm struct {
	bill       plans.AddonBill
	planID     string
	start, end time.Time
}

// addonTerm is addonBill: nil when no paid plan runs.
func (sub *subRow) addonTerm(now time.Time) (*addonTerm, error) {
	if sub.PlanID == nil || *sub.PlanID == "" {
		return nil, nil
	}
	if end := sub.paidUntil(now); end != nil {
		return &addonTerm{plans.AddonBill{Between: true, Now: now, RunningEnd: end}, *sub.PlanID, now, *end}, nil
	}
	if sub.LifetimeSince == nil {
		return nil, nil
	}
	start, end, err := servicePeriod(12, nil, now)
	return &addonTerm{plans.AddonBill{Between: true, Months: 12, Now: now}, *sub.PlanID, start, end}, err
}

// AddonRow is PlanAddonRow: a service sold on top of the plan, and where this
// hostel stands with it.
type AddonRow struct {
	Amount  *int64  `json:"amount"`
	Blurb   string  `json:"blurb"`
	Monthly int64   `json:"monthly"`
	Name    string  `json:"name"`
	On      bool    `json:"on"`
	Slug    string  `json:"slug"`
	Until   *string `json:"until"`
	Yearly  int64   `json:"yearly"`
	State   string  `json:"state"` // included | active | due | next | off
}

// hasNativeBranding: while it shows, it includes Inside Custom Branding, and nobody buys that beside it.
func (s *Service) hasNativeBranding(ctx context.Context, main bson.ObjectID, now time.Time) (bool, error) {
	row, err := nativebrand.For(s.DB).ByHostel(ctx, main)
	return row.Status(now).State.Shows(), err
}

// Addons is getPlanAddons.
func (s *Service) Addons(ctx context.Context, hostelID bson.ObjectID) ([]AddonRow, error) {
	now := nowMS()
	out := []AddonRow{}
	catalog, err := s.catalog(ctx)
	if err != nil {
		return nil, err
	}
	id, err := BillingHostelID(ctx, s.DB, hostelID)
	if err != nil {
		return nil, err
	}
	var sub subRow
	var open *planInvoice
	var term *addonTerm
	planID := ""
	if len(catalog.Plans) > 0 {
		planID = catalog.Plans[0].ID
	}
	err = s.DB.Collection("hostelsubscriptions").FindOne(ctx, bson.D{{Key: "hostelId", Value: id}}).Decode(&sub)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return nil, err
	}
	if err == nil {
		if open, err = s.openPlanInvoice(ctx, sub.ID); err != nil {
			return nil, err
		}
		if term, err = sub.addonTerm(now); err != nil {
			return nil, err
		}
		if sub.PlanID != nil && *sub.PlanID != "" {
			planID = *sub.PlanID
		}
	}
	var billed []plans.BilledAddon
	if open != nil {
		planID, billed = open.PlanID, open.Addons
	}
	native, err := s.hasNativeBranding(ctx, id, now)
	if err != nil {
		return nil, err
	}
	for _, service := range catalog.Services {
		if service.AddonYearly <= 0 {
			continue
		}
		row := AddonRow{Blurb: service.Blurb, Monthly: plans.AddonPrice(service.AddonYearly, 1, 0), Name: service.Name, On: true, Slug: service.Slug, Yearly: service.AddonYearly}
		held, line := plans.HeldBySlug(sub.Addons, service.Slug), plans.BilledBySlug(billed, service.Slug)
		switch {
		case plans.PlanIncludes(catalog, planID, service):
			row.State = "included"
		case term != nil && plans.AddonCovered(held, now):
			until := held.Until
			if until == nil {
				until = term.bill.RunningEnd
			}
			if until != nil {
				at := httpx.ISO(*until)
				row.Until = &at
			}
			row.State, row.On = "active", held.On
		case line != nil:
			row.State, row.Amount = "due", &line.Amount
		case held != nil && held.On:
			row.State = "next" // chosen but on no bill: the next plan bill carries it
		case native && service.Slug == BrandingService:
			continue
		default:
			row.State, row.On = "off", false
			if term != nil {
				only := catalog
				only.Services = []plans.Service{service}
				if price := plans.AddonLines(only, term.planID, []plans.HeldAddon{{On: true, Slug: service.Slug}}, term.bill); len(price) > 0 {
					row.Amount = &price[0].Amount
				}
			}
		}
		out = append(out, row)
	}
	return out, nil
}

// SetAddons is setPlanAddons: switches add-ons to exactly wanted and brings the
// open bill in line. between is the Plan billing switch, which bills a running
// plan's new add-ons at once; a checkout goes on to raise the plan bill itself.
func (s *Service) SetAddons(ctx context.Context, hostelID bson.ObjectID, wanted []string, actor bson.ObjectID, between bool) error {
	sub, err := s.subscription(ctx, hostelID, "PUBLIC", nil)
	if err != nil {
		return err
	}
	catalog, err := s.catalog(ctx)
	if err != nil {
		return err
	}
	if held := plans.HeldBySlug(sub.Addons, BrandingService); slices.Contains(wanted, BrandingService) && (held == nil || !held.On) {
		native, err := s.hasNativeBranding(ctx, sub.HostelID, nowMS())
		if err != nil {
			return err
		}
		if native {
			wanted = slices.DeleteFunc(slices.Clone(wanted), func(slug string) bool { return slug == BrandingService })
		}
	}
	changed := false
	addons, on := []plans.HeldAddon{}, bson.A{}
	for _, row := range sub.Addons {
		want := slices.Contains(wanted, row.Slug)
		changed = changed || want != row.On
		row.On = want
		addons = append(addons, row)
	}
	for _, service := range catalog.Services {
		if service.AddonYearly > 0 && slices.Contains(wanted, service.Slug) && plans.HeldBySlug(addons, service.Slug) == nil {
			addons, changed = append(addons, plans.HeldAddon{On: true, Slug: service.Slug}), true
		}
	}
	if !changed {
		return nil
	}
	for _, row := range addons {
		if row.On {
			on = append(on, row.Slug)
		}
	}
	open, err := s.openPlanInvoice(ctx, sub.ID)
	if err != nil {
		return err
	}
	if open != nil {
		locked, err := s.InvoiceMonthsLocked(ctx, open)
		if err != nil {
			return err
		}
		if locked && !between {
			return nil // the checkout goes on to pay that bill as it stands
		}
		if locked {
			return payErr(409, "INVOICE_LOCKED", "Pay invoice "+open.InvoiceNumber+" first. Then you can change your add-ons.")
		}
	}
	if err := s.saveAddons(ctx, sub.ID, addons); err != nil {
		return err
	}
	sub.Addons = addons
	if err := s.Audit.Write(ctx, entry(audit.Entry{Action: "SUBSCRIPTION_ADDONS_CHANGED", EntityID: sub.ID.Hex(), EntityType: "HostelSubscription", HostelID: sub.HostelID,
		Metadata: bson.D{{Key: "addons", Value: on}}}, &actor)); err != nil {
		return err
	}
	if open != nil && open.Kind != "ADDON" {
		// The plan part stays as it was billed; only the add-ons are priced again.
		bill, err := s.billPlan(ctx, sub, Priced{CycleMonths: open.CycleMonths, Lifetime: open.Lifetime, PlanID: open.PlanID, PlanName: plans.NameWithoutAddons(open.PlanName, open.Addons)},
			open.Amount-plans.AddonsTotal(open.Addons))
		if err != nil {
			return err
		}
		_, err = s.DB.Collection("subscriptioninvoices").UpdateOne(ctx, bson.D{{Key: "_id", Value: open.ID}, {Key: "status", Value: "OPEN"}}, bson.D{{Key: "$set", Value: bson.D{
			{Key: "addons", Value: bill.Addons}, {Key: "amount", Value: bill.Amount}, {Key: "planName", Value: bill.PlanName}, {Key: "updatedAt", Value: nowMS()}}}})
		return err
	}
	if !between {
		return nil
	}
	if open != nil {
		if err := s.voidInvoice(ctx, open.ID, &actor); err != nil {
			return err
		}
	}
	return s.raiseAddonInvoice(ctx, sub, catalog, actor)
}

func (s *Service) saveAddons(ctx context.Context, subscriptionID bson.ObjectID, addons []plans.HeldAddon) error {
	_, err := s.DB.Collection("hostelsubscriptions").UpdateOne(ctx, bson.D{{Key: "_id", Value: subscriptionID}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "addons", Value: addons}, {Key: "updatedAt", Value: nowMS()}}}})
	return err
}

func (s *Service) raiseAddonInvoice(ctx context.Context, sub *subRow, catalog plans.Catalog, actor bson.ObjectID) error {
	term, err := sub.addonTerm(nowMS())
	if err != nil || term == nil {
		return err
	}
	addons := plans.AddonLines(catalog, term.planID, sub.Addons, term.bill)
	if len(addons) == 0 {
		return nil
	}
	var hostel struct {
		Name string `bson:"name"`
	}
	if err := s.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: sub.HostelID}}, options.FindOne().SetProjection(bson.D{{Key: "name", Value: 1}})).Decode(&hostel); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return err
	}
	// Required by the schema; an add-on bill buys the days in its period, not a cycle.
	cycle := "monthly"
	if term.bill.Months > 0 {
		cycle = "annual"
	}
	// No document yet: Pay raises it, so switching back off leaves no paper behind.
	inv, err := s.insertInvoice(ctx, sub, invoiceFields{Addons: addons, Agent: sub.AgentID, Amount: plans.AddonsTotal(addons), Cycle: cycle, CycleMonths: max(1, term.bill.Months), DeferDocument: true,
		IssuedAt: term.bill.Now, Kind: "ADDON", PeriodStart: &term.start, PeriodEnd: &term.end, PlanID: term.planID, PlanName: plans.NameWithAddons(addons[0].Name, addons[1:]), Source: "PUBLIC"}, hostel.Name)
	if err != nil {
		return err
	}
	slugs := bson.A{}
	for _, a := range addons {
		slugs = append(slugs, a.Slug)
	}
	return s.Audit.Write(ctx, entry(audit.Entry{Action: "SUBSCRIPTION_ADDON_INVOICE_ISSUED", EntityID: inv.ID.Hex(), EntityType: "SubscriptionInvoice", HostelID: sub.HostelID,
		Metadata: bson.D{{Key: "addons", Value: slugs}, {Key: "amount", Value: inv.Amount}, {Key: "invoiceNumber", Value: inv.InvoiceNumber}}}, &actor))
}

// addonSlugs reads the optional `addons` list: the add-ons switched on, all of
// them. ok is false when it is absent and the saved choice stands.
func addonSlugs(f *valid.Form) (slugs []string, ok bool) {
	list, ok := f.Array("addons", true, false)
	if !ok {
		return nil, false
	}
	slugs = []string{}
	for i, v := range list {
		path := "addons." + itoa(int64(i))
		text, isStr := v.(string)
		text = valid.Trim(text)
		switch {
		case !isStr:
			f.Is.Add(path, valid.Type("string", valid.Received(v, false)))
		case text == "":
			f.Is.Add(path, valid.TooSmall("string", 1, true))
		case valid.JSLen(text) > 80:
			f.Is.Add(path, valid.TooBig("string", 80, true))
		}
		slugs = append(slugs, text)
	}
	f.Size("addons", len(list), 0, 20, "", false)
	return slugs, true
}

// addons is POST /billing/addons: the add-on switch on Plan billing. On a running
// plan, switching one on raises a bill for the days left; it opens once paid.
func (a *Admin) addons(c *gin.Context) {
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
	on, _ := f.Bool("on", false, nil)
	slug, _ := f.Str("slug", valid.S{Trim: true, Min: 1, Max: 80})
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	actor, err := httpx.OID(p.UserID, "user id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	rows, err := a.Service.switchAddon(c, id, slug, on, actor)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	message := "Add-on switched off"
	if on {
		message = "Add-on switched on"
	}
	httpx.OK(c, struct {
		Addons []AddonRow `json:"addons"`
	}{rows}, message)
}

func (s *Service) switchAddon(ctx context.Context, hostelID bson.ObjectID, slug string, on bool, actor bson.ObjectID) ([]AddonRow, error) {
	rows, err := s.Addons(ctx, hostelID)
	if err != nil {
		return nil, err
	}
	wanted, offered := []string{}, false
	for _, row := range rows {
		if row.Slug == slug {
			offered = row.State != "included"
			if on {
				wanted = append(wanted, slug)
			}
		} else if row.On && row.State != "included" {
			wanted = append(wanted, row.Slug)
		}
	}
	if !offered {
		return nil, payErr(409, "ADDON_NOT_OFFERED", "This add-on is not sold on your plan.")
	}
	if err := s.SetAddons(ctx, hostelID, wanted, actor, true); err != nil {
		return nil, err
	}
	return s.Addons(ctx, hostelID)
}
