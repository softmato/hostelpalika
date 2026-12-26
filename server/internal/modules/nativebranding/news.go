package nativebranding

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/modules/billing"
	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// Everything the owner and superadmin are told on a client's way to live, in one place. Each
// is a mail and a bell. A bell never says where to pay: Google Play bars that in the app.

type news struct {
	what string
	text string  // what somebody wrote
	w    *wanted // the package that was sent

	offer *offer   // our price for a change
	parts []string // new ones, and what they cost
	list  plans.NativeList
}

// maxUpdates is how many of our messages about the work are kept.
const maxUpdates = 50

// News is billing's way in here: what a payment, or a day that passed, changed.
func (h *Handler) News(ctx context.Context, main bson.ObjectID, what string) {
	switch what {
	case billing.NativeChangePaid:
		h.changePaid(ctx, main)
	case billing.NativeNewParts:
		h.newParts(ctx, main)
	default:
		h.tell(ctx, main, news{what: what})
	}
}

// cost is what a change costs, as rows of a mail.
func (r *record) cost(o *offer) []email.DetailRow {
	cycle := plans.Cycle(o.Package.Cycle)
	if r.Period.Cycle != nil {
		cycle = plans.Cycle(*r.Period.Cycle)
	}
	rows := []email.DetailRow{{Label: "To pay once", Value: email.Rupees(o.Once)}}
	if was := r.Price.For(cycle); was != o.Price.For(cycle) {
		rows = append(rows, email.DetailRow{Label: "Then for " + plans.CycleNames[cycle], Value: email.Rupees(o.Price.For(cycle))})
	}
	return rows
}

// words reads a message somebody wrote.
func (h *Handler) words(c *gin.Context) (string, error) {
	body, err := valid.Body(c)
	if err != nil {
		return "", err
	}
	f := valid.NewForm(body)
	text, _ := f.Str("message", valid.S{Trim: true, Min: 3, MinMsg: "Write a few words.", Max: 1000})
	return text, f.Err()
}

// sendUpdate is POST /platform/native-brands/:hostelId/updates: how the work goes, to the owner.
func (h *Handler) sendUpdate(c *gin.Context) {
	row, ok := h.brandOf(c)
	if !ok {
		return
	}
	text, err := h.words(c)
	if err == nil {
		_, err = h.DB.Collection(nativebrand.Collection).UpdateOne(c, bson.D{{Key: "_id", Value: row.ID}},
			bson.D{{Key: "$push", Value: bson.D{{Key: "updates", Value: bson.D{{Key: "$each", Value: bson.A{said{h.now(), text}}}, {Key: "$slice", Value: -maxUpdates}}}}}})
	}
	if err == nil {
		err = h.changed(c, row.HostelID, "NATIVE_BRAND_UPDATE_SENT", nil)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	h.tell(c, row.HostelID, news{what: "UPDATE", text: text})
	h.answer(c, row.HostelID, "Sent to the owner")
}

// signed follows the owner's signature. With something to pay first, the payment starts the
// work and tells us; with nothing, the signature does.
func (h *Handler) signed(c *gin.Context) {
	if c.Writer.Status() != http.StatusOK {
		return
	}
	var r nativebrand.Row
	id, _ := bson.ObjectIDFromHex(c.Param("hostelId"))
	if err := h.DB.Collection(nativebrand.Collection).FindOne(c, bson.D{{Key: "hostelId", Value: id}}).Decode(&r); err != nil {
		slog.ErrorContext(c, "native_signed_not_told", "hostelId", id.Hex(), "err", err)
	} else if r.Stage == nativebrand.Setup && r.First() == 0 {
		h.tell(c, id, news{what: "SIGNED"})
	}
}

// tell sends one piece of news once the answer is out. Nothing it does can fail what happened.
func (h *Handler) tell(ctx context.Context, main bson.ObjectID, n news) {
	if n.what == "" || (h.Mail == nil && h.Notify == nil) {
		return
	}
	send := func(ctx context.Context) error {
		if err := h.sendNews(ctx, main, n); err != nil {
			slog.ErrorContext(ctx, "native_news_failed", "hostelId", main.Hex(), "what", n.what, "err", err)
		}
		return nil
	}
	if h.BG == nil {
		_ = send(ctx)
		return
	}
	h.BG.After(ctx, send)
}

// letter is what one side reads: the mail, and its short form in the bell.
type letter struct {
	bell string
	mail email.NativeStep
	bill *billing.NativeOpen // to attach
}

func (h *Handler) sendNews(ctx context.Context, main bson.ObjectID, n news) error {
	var hostel struct {
		Name    string         `bson:"name"`
		OwnerID *bson.ObjectID `bson:"ownerId"`
		Slug    string         `bson:"slug"`
	}
	if err := h.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: main}}).Decode(&hostel); err != nil {
		return err
	}
	var r record
	if err := h.DB.Collection(nativebrand.Collection).FindOne(ctx, bson.D{{Key: "hostelId", Value: main}}).Decode(&r); err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return err
	}
	money, err := h.Billing.NativeMoney(ctx, main)
	if err != nil {
		return err
	}
	owner, us := h.letters(hostel.Name, &r, money, n)
	if us != nil {
		if err := h.send(ctx, main, bson.D{{Key: "role", Value: "SUPERADMIN"}}, "/platform/native-branding"+ofBrand(&r), n.what, us); err != nil {
			return err
		}
	}
	if owner == nil || hostel.OwnerID == nil {
		return nil
	}
	return h.send(ctx, main, bson.D{{Key: "_id", Value: *hostel.OwnerID}}, "/"+url.PathEscape(hostel.Slug)+"/admin/settings?section=native-branding", n.what, owner)
}

func ofBrand(r *record) string {
	if r.HostelID.IsZero() {
		return ""
	}
	return "/" + r.HostelID.Hex()
}

func (h *Handler) letters(hostel string, r *record, money billing.NativeMoney, n news) (owner, us *letter) {
	open := func(kind string) *billing.NativeOpen {
		if i := slices.IndexFunc(money.Open, func(b billing.NativeOpen) bool { return b.Kind == kind }); i >= 0 {
			return &money.Open[i]
		}
		return nil
	}
	pay := func(b *billing.NativeOpen, rows ...email.DetailRow) []email.DetailRow {
		if b == nil {
			return rows
		}
		return append([]email.DetailRow{{Label: "To pay", Value: email.Rupees(b.AmountDue), Emphasis: true}, {Label: "Bill no.", Value: b.InvoiceNumber}}, rows...)
	}
	switch n.what {
	case "REQUESTED":
		rows := []email.DetailRow{{Label: "Name", Value: n.w.Name}, {Label: "Package", Value: strings.Join(plans.NativePackageNames(n.w.Parts), ", ")}, {Label: "Address", Value: orElse(n.w.Host, yourAddressWords[n.w.Address])}}
		owner = &letter{bell: "We got your package. We look at it and contact you soon.", mail: email.NativeStep{Heading: "We got your Native Branding package", Button: "See your package", Rows: rows,
			Lines: []string{"Thank you for choosing Native Branding for " + hostel + ". Our team is looking at your package and will contact you soon.", "You pay nothing yet. When we accept it, you get a mail to sign the agreement."}}}
		us = &letter{bell: "They sent the package they want. Look at it and approve it.", mail: email.NativeStep{Heading: hostel + " wants Native Branding", Button: "Open the request",
			Lines: append([]string{"They chose everything in their portal. Open it, look at their design and press Look and approve."}, lines(n.w.Message)...), Rows: rows}}
		if !r.HostelID.IsZero() { // they have it already, and want something else
			owner.bell, owner.mail.Heading = "We got your change. We look at it and contact you soon.", "We got your Native Branding change"
			owner.mail.Lines = []string{"Thank you. Our team is looking at the change you sent for " + hostel + " and will contact you soon.", "Until then everything stays as it is."}
			owner.mail.Rows = []email.DetailRow{{Label: "Change", Value: r.changes(n.w)}}
			us.mail.Rows = owner.mail.Rows
			us.mail.Lines = append([]string{"Open it to see the change and send them its price."}, lines(n.w.Message)...)
			us.bell, us.mail.Heading = "They sent a change. Look at it and send them its price.", hostel+" wants to change its Native Branding"
		}
		return owner, us
	case "CHANGE_PRICED":
		return &letter{bell: "We looked at your change. Read what it costs, and say yes or no.", mail: email.NativeStep{Heading: "The price of your Native Branding change", Button: "Say yes or no", Rows: append([]email.DetailRow{{Label: "Change", Value: r.changes(&n.offer.Package)}}, r.cost(n.offer)...),
			Lines: []string{"We looked at the change you asked for. Nothing changes until you say yes in your portal."}}}, nil
	case "CHANGE_REFUSED":
		return nil, &letter{bell: "They said no to the price of their change.", mail: email.NativeStep{Heading: hostel + " said no to the change", Button: "Open " + hostel, Lines: []string{"Nothing changed. Call them if you want to offer another price."}, Rows: r.cost(n.offer)}}
	case "CHANGE_AGREED":
		next := "Start the work."
		if n.offer.Once > 0 && r.Stage == nativebrand.Live {
			next = "Start the work when they have paid. You get a mail then."
		}
		return nil, &letter{bell: "They said yes to their change. " + next, mail: email.NativeStep{Heading: hostel + " said yes to the change", Button: "Open the steps", Lines: []string{next}, Rows: r.cost(n.offer)}}
	case billing.NativeChangePaid:
		return &letter{bell: "Your payment came in. We started on your change.", mail: email.NativeStep{Heading: "We started on your change", Button: "Open Native Branding",
				Lines: []string{"Your payment came in, and the work started today.", "A new name, logo or colour is in your portal now. In your Android app it comes with its next version."}}},
			&letter{bell: "Their change is paid. Start the work.", mail: email.NativeStep{Heading: hostel + " paid for the change", Button: "Open the steps", Lines: []string{"Start the work. Their new look is in the portal already. An Android app needs a new build."}, Rows: r.cost(n.offer)}}
	case billing.NativeNewParts:
		names, rows := []string{}, []email.DetailRow{}
		for _, x := range n.parts {
			names = append(names, plans.NativePartNames[x])
			price := email.Rupees(n.list.Parts[x].Monthly) + " a month"
			if once := n.list.Parts[x].Setup; once > 0 {
				price += ", and " + email.Rupees(once) + " once"
			}
			rows = append(rows, email.DetailRow{Label: plans.NativePartNames[x], Value: price})
		}
		what := strings.Join(names, ", ")
		return &letter{bell: "New for Native Branding: " + what + ".", mail: email.NativeStep{Heading: "New for Native Branding: " + what, Button: "See it in your portal", Rows: rows,
			Lines: []string{"You can add it to your package now. If you do not need it, there is nothing to do: everything stays as it is."}}}, nil
	case "SIGNED":
		return nil, &letter{bell: "They signed, and nothing is to be paid first. Start the work.", mail: email.NativeStep{Heading: hostel + " signed the agreement", Button: "Open the steps", Lines: []string{"Nothing is to be paid first. Start the work."}}}
	case "ACCEPTED":
		b, first := open(plans.KindNativeSetup), r.First()
		o := &letter{bell: "Your request is accepted. The agreement is ready to sign.", bill: b, mail: email.NativeStep{Heading: "Your Native Branding is accepted", Button: "Sign and pay", Rows: pay(b)}}
		switch {
		case first == 0:
			o.mail.Button, o.mail.Lines = "Sign the agreement", []string{"Sign the agreement. Our work starts then."}
			if r.Price.Setup > 0 {
				o.mail.Lines = append(o.mail.Lines, "You pay the setup after you have tried it yourself.")
			}
		case first == r.Price.Setup:
			o.mail.Lines = []string{"Sign the agreement and pay the setup. Our work starts the day you pay."}
		default:
			o.mail.Lines = []string{"Sign the agreement and pay " + email.Rupees(first) + " of the setup. Our work starts the day you pay.", "The rest, " + email.Rupees(r.Price.Setup-first) + ", waits until you have tried it yourself."}
		}
		return o, nil
	case billing.NativeHalfPaid:
		try := "When it is ready, you try it for " + days(nativebrand.TestDays)
		if money.SetupPaid < r.Price.Setup {
			try += " before you pay the rest"
		}
		return &letter{bell: "Your payment came in. We started the work.", mail: email.NativeStep{Heading: "We started your Native Branding", Button: "See the progress",
				Lines: []string{"Your payment came in, and the work started today. You see every step in your portal.", try + "."}}},
			&letter{bell: "Their first payment is in. Start the work.", mail: email.NativeStep{Heading: hostel + " paid. Start the work", Button: "Open the steps", Lines: []string{"They paid " + email.Rupees(money.SetupPaid) + " of the setup, and were told that the work begins today."}}}
	case "UPDATE":
		return &letter{bell: n.text, mail: email.NativeStep{Heading: "News about your Native Branding", Button: "See the progress", Lines: lines(n.text)}}, nil
	case "READY":
		o := &letter{bell: "It is ready. Try it, then approve it.", mail: email.NativeStep{Heading: "Your Native Branding is ready to test", Button: "Open Native Branding",
			Lines: []string{"Open your new address, sign in, and look at the name, logo and colour. Only your testers see it.", "Approve it when it is right, or tell us what is wrong. We fix that free of charge."}}}
		if r.Web.Host != "" {
			o.mail.Rows = append(o.mail.Rows, email.DetailRow{Label: "Address", Value: r.Web.Host})
		}
		if r.Testing.End != nil {
			o.mail.Rows = append(o.mail.Rows, email.DetailRow{Label: "Try it until", Value: email.EmailDate(*r.Testing.End), Emphasis: true})
			o.bell = "It is ready. Try it until " + bs.FormatDate(*r.Testing.End) + ", then approve it."
		}
		return o, nil
	case "PROBLEM":
		return nil, &letter{bell: n.text, mail: email.NativeStep{Heading: hostel + " found a problem", Button: "Open the steps", Lines: append(lines(n.text), "Their days to test are stopped. Press Ready to test when it is fixed: they start again.")}}
	case "APPROVED":
		return nil, &letter{bell: "They tried it, and it is right.", mail: email.NativeStep{Heading: hostel + " approved it", Button: "Open the steps", Lines: []string{"They tried it, and it is right. It goes live by itself once the setup is paid and everything works."}}}
	case billing.NativeRestDue:
		b := open(plans.KindNativeSetup)
		if r.ApprovedAt != nil {
			return &letter{bell: "You approved it. The rest of the setup is due.", bill: b, mail: email.NativeStep{Heading: "Pay the rest of the setup", Button: "Pay now", Rows: pay(b), Lines: []string{"Thank you for approving it. This is the last part of the setup.", r.waits()}}}, nil
		}
		return &letter{bell: "Your days to test are over. It is paused until the rest of the setup is paid.", bill: b, mail: email.NativeStep{Heading: "Your Native Branding is paused", Button: "Open Native Branding", Rows: pay(b),
			Lines: []string{"Your " + days(nativebrand.TestDays) + " to test are over, so your testers no longer see it.", "Pay the rest of the setup to go on. If something is wrong, tell us there.", r.waits()}}}, nil
	case billing.NativeSetupPaid:
		if money.SetupPaid > 0 { // a client without a setup fee paid nothing
			owner = &letter{bell: "The setup is paid. You get a mail the day it goes live.", mail: email.NativeStep{Heading: "Your setup is paid", Button: "See the progress", Lines: []string{"Thank you. The setup is paid in full.", r.waits(), "You get a mail the day it goes live."}}}
		}
		if r.Works() {
			return owner, &letter{bell: "The setup is paid in full and everything works. Press Go live.", mail: email.NativeStep{Heading: hostel + " is ready to go live", Button: "Open the steps", Lines: []string{"The setup is paid in full and everything works. Press Go live.", "Their first period is billed on the day you press it."}}}
		}
		return owner, &letter{bell: "The setup is paid in full. Finish what is left, then press Go live.", mail: email.NativeStep{Heading: hostel + " can go live soon", Button: "Open the steps", Lines: []string{"Finish the open steps, then press Go live. Their first period is billed on the day you press it.", "If only the app is missing, you can open the portal to everybody until then, free of charge."}}}
	case "OPENED":
		return &letter{bell: "Everybody in your hostel can use your own portal now, free of charge.", mail: email.NativeStep{Heading: "Your portal is open", Button: "Open Native Branding",
			Lines: []string{"Everybody in your hostel can use your own portal now, at " + r.Web.Host + ".", r.waits()}}}, nil
	case billing.NativeWentLive:
		b := open(plans.KindNative)
		o := &letter{bell: "It is live. Everybody in your hostel sees your own name now.", bill: b, mail: email.NativeStep{Heading: "Your Native Branding is live", Button: "Pay for the first period", Rows: pay(b),
			Lines: []string{"Everybody in your hostel sees your own name, logo and colour from now on."}}}
		if r.Period.PayBy == nil {
			o.mail.Button = "Open Native Branding"
			return o, nil
		}
		o.mail.Lines = append(o.mail.Lines, "Pay for the first period within "+days(nativebrand.PayDays)+". These days are part of the period, so paying early costs you nothing.", "If it is not paid by then, HostelPalika's name comes back. Nothing is lost.")
		o.mail.Rows = append(o.mail.Rows, email.DetailRow{Label: "Pay by", Value: email.EmailDate(*r.Period.PayBy)})
		o.bell += " The first period is due by " + bs.FormatDate(*r.Period.PayBy) + "."
		return o, &letter{bell: "It is live.", mail: email.NativeStep{Heading: hostel + " is live", Button: "Open it", Lines: []string{"Everybody there sees their own name now. The first period is due by " + email.EmailDate(*r.Period.PayBy) + "."}}}
	}
	return nil, nil
}

// waits is what the owner pays until the day it goes live, and why it may still take a while.
func (r *record) waits() string {
	if r.Has(plans.NativeAndroid) && r.Android.StoreURL == "" {
		return "Next, Google checks your app. You pay nothing more until it is on Google Play and we put everything live."
	}
	return "Next, we put it live. Your first period starts on that day, not before."
}

func (h *Handler) send(ctx context.Context, main bson.ObjectID, who bson.D, path, what string, l *letter) error {
	cur, err := h.DB.Collection("users").Find(ctx, append(who, bson.E{Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}}, bson.E{Key: "status", Value: "ACTIVE"}))
	if err != nil {
		return err
	}
	var people []struct {
		ID    bson.ObjectID `bson:"_id"`
		Email string        `bson:"email"`
	}
	if err := cur.All(ctx, &people); err != nil {
		return err
	}
	var files []email.Attachment
	if l.bill != nil {
		files = h.Billing.InvoiceAttachment(ctx, l.bill.InvoiceNumber, main)
	}
	l.mail.URL, l.mail.Attached = h.SiteURL+path, len(files) > 0
	m := email.NativeStepMail(l.mail)
	for _, p := range people {
		if p.Email != "" && h.Mail != nil {
			h.Mail.Notify(ctx, email.Notification{HostelID: main.Hex(), Ours: true, Action: "native_" + strings.ToLower(what), To: p.Email, Subject: m.Subject, HTML: m.HTML, Category: m.Category, Attachments: files})
		}
		if h.Notify == nil {
			continue
		}
		if _, err := h.Notify.CreateInApp(ctx, notifications.Input{ActionURL: path, Body: l.bell, Category: "GENERAL", Data: ordered.Map{{Key: "type", Value: "NATIVE_BRANDING"}},
			Kind: "ACTION", Priority: "HIGH", Title: l.mail.Heading, UserID: p.ID.Hex()}); err != nil {
			return err
		}
	}
	return nil
}

func lines(text string) []string {
	if text == "" {
		return nil
	}
	return []string{text}
}

func days(n int) string { return strconv.Itoa(n) + " days" }

func orElse(a, b string) string {
	if a == "" {
		return b
	}
	return a
}
