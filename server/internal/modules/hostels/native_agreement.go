package hostels

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/email"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// Native Branding's own agreement (docs/NATIVE_BRANDING.md §12), beside the hostel's: the
// same signature, letterhead and trail. We make the offer by starting the brand with its
// prices, so the owner's signature completes it, and the PDF made then is the one kept.

const nativeAgreementTitle = "Native Branding Agreement"

var (
	errNativeOwnerSigns = httpx.NewError(403, "AGREEMENT_OWNER_ONLY", "Only the hostel owner can sign the agreement.", nil)
	errNativeSigned     = httpx.NewError(409, "AGREEMENT_FINAL", "This agreement is already signed.", nil)
	errNativeChanged    = httpx.NewError(409, "AGREEMENT_CHANGED", "The agreement has changed since you opened it. Reload the page and read it again.", nil)
	errNativeUnsigned   = httpx.NewError(404, "AGREEMENT_NOT_SIGNED", "This agreement is not signed yet.", nil)
)

func nativeIntro(p agreementParties) string {
	who := "the owner of " + p.Hostel.Name
	if p.Owner.Name != "" {
		who = p.Owner.Name + ", " + who
	}
	return "This agreement is between " + p.Company.LegalName + `, the company that runs HostelPalika ("Softmato", "we", "us"), and ` + who +
		` ("you"). It is about Native Branding: HostelPalika under your hostel's own name. We wrote it in simple words so it is easy to read.`
}

// nativeTerms is plain ASCII, hashed into every signature. packages/shared/src/constants/
// native-agreement-ne.ts is its Nepali, matched line by line: change both. A line follows one
// part of the package, but for the browser's, which follows two: a package with all of them,
// one with none and one with the Android app alone say every line.
func nativeTerms(d *nativeDeal, company string) []agreementSection {
	p := d.Price
	// The first line when the package has the part, else the second.
	either := func(part, with, without string) string {
		if plans.HasNativePart(d.Parts, part) {
			return with
		}
		return without
	}
	give := []string{"A name, a logo and pictures that you have the right to use."}
	stores := []string{"An app on Google Play is not part of this agreement."}
	if plans.HasNativePart(d.Parts, plans.NativeAndroid) {
		give = append(give, "A Google Play developer account in your own name, with us as an admin in it. You pay Google's fee for that account.")
		stores = []string{
			"Google decides whether an app is accepted. We cannot promise that it will be.",
			"If your app is refused, we fix it free of charge wherever a fix exists.",
			"We build your app with the name, logo, icon and colour you chose. To change one of them after that, we build it again for a fee, which we agree with you first.",
		}
	}
	setup := "There is no setup fee."
	trial := "When it is ready, you have " + strconv.Itoa(nativebrand.TestDays) + " days to try it with people you choose. If something is wrong, tell us in your portal: the days stop, we fix it free of charge, and they start again."
	start := []string{trial}
	if p.Setup > 0 {
		first, due := p.First(d.SetupFirst), "the rest of the setup fee"
		if d.Stage == nativebrand.Live { // signs again for a change: the setup has grown by it
			first = -1
		}
		setup = "The setup fee is " + email.Rupees(p.Setup) + ", paid once"
		switch first {
		case p.First(nil):
			setup += ": half before the work starts and the rest before your branding goes live."
		case -1:
			setup += ". What is not paid of it yet is due before we start on your change."
		case 0:
			setup, due = setup+", before your branding goes live.", "the setup fee"
		case p.Setup:
			setup, due = setup+", before the work starts.", ""
		default:
			setup += ": " + email.Rupees(first) + " before the work starts and the rest before your branding goes live."
		}
		if due != "" {
			start = append(start, "When you approve it, or when those days are over, "+due+" is due. Your branding waits until it is paid, and then it goes live.")
		}
	}
	return []agreementSection{
		{Heading: "1. What you rent", Points: []string{
			"Native Branding is HostelPalika's hostel portal under your own name, logo and colour, at your own web address.",
			either(plans.NativeWebApp, "Your package has the iPhone app: people put it on their iPhone from your web address, with Add to Home Screen. It is not in the App Store.", "Your package does not have the iPhone app: on an iPhone, people open your portal in the browser."),
			either(plans.NativeAndroid, "Your package has your own Android app on Google Play.", "Your package does not have an Android app: on an Android phone, people open your portal in the browser."),
			either(plans.NativeMail, "Your package has mail from your own domain.", "Mail goes out from HostelPalika's address, with your name and logo on it."),
			"You can add a part later. We agree its price first, and you sign again.",
			"It is rented. The software, its design and its source code stay the property of " + company + ". This agreement sells you none of them.",
			"It sits on top of your HostelPalika plan. The plan keeps its own price, dates and agreement.",
			"One Native Branding covers all the branches of your hostel.",
			"Every improvement we make to HostelPalika reaches you too.",
		}},
		{Heading: "2. What it costs", Points: []string{
			setup,
			"Then you choose how long to pay for each time: " + email.Rupees(p.Monthly) + " for one month, " + email.Rupees(p.HalfYearly) + " for six months, or " + email.Rupees(p.Annual) + " for one year.",
			"These prices are agreed with you. A later change to our list price does not change them.",
			"Fees already paid are not returned, except a payment made twice or by mistake.",
		}},
		{Heading: "3. Start, end and 3 days of grace", Points: append(start,
			"The first period starts on the day we put your branding live, when everything in your package works. If we open your portal to everybody before that day, that time is free. Periods are counted in Bikram Sambat months.",
			"You have "+strconv.Itoa(nativebrand.PayDays)+" days from that day to pay for the first period, and these days are part of it. If you do not pay in time, your branding is turned off until you pay.",
			"If you pay before the end, the next period starts when the old one ends, so you lose no days.",
			"If you do not pay by the last day, your branding stays on for 3 more days. A payment in those 3 days still counts from the old end.",
			"After that your branding is Off. HostelPalika's own name and look come back everywhere. Nothing is lost: your residents, rooms, bills and logins stay as they are, and everybody keeps working at hostelpalika.com.",
			"Your branding returns when you pay. The new period then starts on the day you pay.",
			either(plans.NativeAndroid, "30 days after Off, your branding has Ended. Your app then only says that you have moved, and we take it out of the store. To start again after that, the app goes through the store's review again.", "30 days after Off, your branding has Ended."),
		)},
		{Heading: "4. What you give us", Points: append(give,
			"The DNS records we ask for, added where your domain is managed, and kept there.",
			either(plans.NativeAndroid, "If you take away our access to the store account, or remove those records, the service ends from that moment, and fees already paid are not returned.", "If you remove those records, the service ends from that moment, and fees already paid are not returned."),
		)},
		{Heading: "5. The app stores", Points: append(stores,
			"An app in Apple's App Store is not part of this agreement.",
			"A name and icon already on a person's phone cannot be changed from our side.",
		)},
		{Heading: "6. Our name stays in small places", Points: []string{
			"\"Powered by Softmato\" stays on an app's opening screen. HostelPalika is named under the login form, in About and Help, and in the last line of documents.",
		}},
		{Heading: "7. Your data", Points: []string{
			"Your hostel's data belongs to your hostel. " + company + " processes it for you, only to run the service, as your HostelPalika Service Agreement says.",
			"Your own privacy page says the same.",
		}},
		{Heading: "8. Ending it", Points: []string{
			"You can stop at any time by not renewing. We do not ask for a reason.",
			"We may turn your branding off after telling you, if it breaks the law, another person's rights or a store's rules.",
			"Leaving HostelPalika also ends Native Branding. An unpaid setup bill is still owed. An unpaid renewal is not.",
		}},
		{Heading: "9. Other terms", Points: []string{
			"Your HostelPalika Service Agreement also applies. Where the two differ about Native Branding, this one wins.",
			"This agreement follows the laws of Nepal. We will first try to solve any disagreement by talking. If that does not work, the courts of Kathmandu decide.",
		}},
		{Heading: "10. Signing", Points: []string{
			"We made this offer in your portal, with the prices above. You accept it by drawing your signature and typing your name. We both agree this is as good as signing on paper.",
		}},
	}
}

type nativeSigned struct {
	AssetID    *bson.ObjectID `bson:"assetId"`
	RefCode    string         `bson:"refCode"`
	SignedAt   *time.Time     `bson:"signedAt"`
	SignerName string         `bson:"signerName"`
}

type nativeDeal struct {
	Agreement nativeSigned      `bson:"agreement"` // SignedAt is empty again once the package or a price changed
	CreatedAt time.Time         `bson:"createdAt"`
	HostelID  bson.ObjectID     `bson:"hostelId"`
	Parts     []string          `bson:"parts"` // nil: every part, sold before packages
	Price     plans.NativePrice `bson:"price"`
	// SetupFirst is how much of the setup is paid before the work starts. Nil: half.
	SetupFirst *int64            `bson:"setupFirst"`
	Stage      nativebrand.State `bson:"stage"`
}

// nativeDealOf is the brand the path names (`hostelId`), or the answer that there is none.
func (a *Admin) nativeDealOf(c *gin.Context) (*nativeDeal, bool) {
	var d nativeDeal
	id, err := httpx.OID(c.Param("hostelId"), "hostel id")
	if err == nil {
		err = a.DB.Collection(nativebrand.Collection).FindOne(c, bson.D{{Key: "hostelId", Value: id}}).Decode(&d)
	}
	if errors.Is(err, mongo.ErrNoDocuments) {
		err = httpx.NewError(404, "NATIVE_BRAND_NOT_FOUND", "This hostel has no Native Branding.", nil)
	}
	if err != nil {
		httpx.Fail(c, err)
	}
	return &d, err == nil
}

// NativeAgreement is the text to read before signing, or with ?format=pdf the signed copy.
func (a *Admin) NativeAgreement(c *gin.Context) {
	d, ok := a.nativeDealOf(c)
	if !ok {
		return
	}
	if c.Query("format") != "pdf" {
		_, p, err := a.agreementParties(c, d.HostelID)
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		terms := nativeTerms(d, p.Company.LegalName)
		hash, err := fingerprintOf(nativeIntro(p), p, terms)
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		httpx.OK(c, gin.H{"agreement": gin.H{"hash": hash, "intro": nativeIntro(p), "terms": terms, "title": nativeAgreementTitle}}, "Agreement")
		return
	}
	file, err := a.nativeCopy(c, d)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Header("Cache-Control", "private, no-store")
	c.Header("Content-Disposition", `attachment; filename="`+nativeFileName(d.Agreement.RefCode)+`"`)
	c.Data(200, "application/pdf", file)
}

func nativeFileName(ref string) string {
	return "Native-Branding-Agreement-" + strings.ReplaceAll(ref, "/", "-") + ".pdf"
}

// nativeCopy is the file kept on the day of signing, never drawn again.
func (a *Admin) nativeCopy(ctx context.Context, d *nativeDeal) ([]byte, error) {
	if d.Agreement.AssetID == nil {
		return nil, errNativeUnsigned
	}
	var row struct {
		Bucket string `bson:"bucket"`
		Key    string `bson:"key"`
	}
	if err := a.DB.Collection("fileassets").FindOne(ctx, bson.D{{Key: "_id", Value: *d.Agreement.AssetID}}).Decode(&row); err != nil {
		return nil, err
	}
	body, err := a.R2.Get(ctx, row.Bucket, row.Key)
	if err != nil {
		return nil, err
	}
	defer func() { _ = body.Close() }()
	return io.ReadAll(body)
}

// SignNativeAgreement: the owner's own hand only, once. A new package or price asks for a new one.
func (a *Admin) SignNativeAgreement(c *gin.Context) {
	d, ok := a.nativeDealOf(c)
	if !ok {
		return
	}
	who := authz.From(c)
	ownerID, parties, err := a.agreementParties(c, d.HostelID)
	switch {
	case err != nil:
	case ownerID != who.UserID:
		err = errNativeOwnerSigns
	case authz.AssertOwnAccount(who) != nil: // a borrowed login is not their hand
		err = authz.AssertOwnAccount(who)
	case d.Agreement.SignedAt != nil:
		err = errNativeSigned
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
	if f.M["agree"] != true {
		f.Is.Add("agree", "Tick that you have read and agree to the agreement.")
	}
	signature := parseSignature(f)
	name, _ := f.Str("signerName", valid.S{Trim: true, Min: 2, MinMsg: "Type your full name.", Max: 80})
	read, _ := f.Str("hash", valid.S{Max: 200})
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	// The words and prices they read, not the ones of this moment.
	if now, err := fingerprintOf(nativeIntro(parties), parties, nativeTerms(d, parties.Company.LegalName)); err != nil || now != read {
		if err == nil {
			err = errNativeChanged
		}
		httpx.Fail(c, err)
		return
	}
	file, ref, err := a.keepNativeSignature(c, d, parties, signature, name)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if to := parties.Owner.Email; to != "" && a.Mail != nil {
		m := email.HostelAgreement(parties.Hostel.Name, name, ref)
		if r := a.Mail.Send(c, email.Message{HostelID: d.HostelID.Hex(), Ours: true, Category: m.Category, To: []string{to}, Subject: m.Subject, HTML: m.HTML,
			Attachments: []email.Attachment{{Content: file, Filename: nativeFileName(ref)}}}); !r.Sent {
			slog.WarnContext(c, "native_agreement_email_failed", "hostelId", d.HostelID.Hex(), "reason", r.Reason)
		}
	}
	httpx.OK(c, gin.H{"refCode": ref}, "Agreement signed")
}

// keepNativeSignature draws the signed PDF, puts it in the private bucket and writes it on
// the brand. Two presses at once: the second finds it signed, and only burns a number.
func (a *Admin) keepNativeSignature(c *gin.Context, d *nativeDeal, parties agreementParties, signature, name string) ([]byte, string, error) {
	actor, err := httpx.OID(authz.From(c).UserID, "user id")
	if err != nil {
		return nil, "", err
	}
	issuer, err := a.loadAgreementIssuer(c)
	if err != nil {
		return nil, "", err
	}
	bucket, err := a.R2.PrivateBucket()
	if err != nil {
		return nil, "", err
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	var run struct {
		Sequence int `bson:"sequence"`
	}
	if err := a.DB.Collection("platformdocumentsequences").FindOneAndUpdate(c, bson.D{{Key: "fiscalYear", Value: "LIFETIME"}, {Key: "kind", Value: "NATIVE_AGREEMENT"}},
		bson.D{{Key: "$inc", Value: bson.D{{Key: "sequence", Value: 1}}}, {Key: "$set", Value: bson.D{{Key: "updatedAt", Value: now}}}, {Key: "$setOnInsert", Value: bson.D{{Key: "createdAt", Value: now}, {Key: "__v", Value: 0}}}},
		options.FindOneAndUpdate().SetUpsert(true).SetReturnDocument(options.After)).Decode(&run); err != nil {
		return nil, "", err
	}
	ref := fmt.Sprintf("SMT/NB/%d/%03d", bs.CalendarDay(now).Year(), run.Sequence)
	terms := nativeTerms(d, parties.Company.LegalName)
	hash, err := fingerprintOf(nativeIntro(parties), parties, terms)
	if err != nil {
		return nil, "", err
	}
	ip := strings.TrimSpace(strings.Split(c.GetHeader("x-forwarded-for"), ",")[0])
	r := &signatureRecord{IP: clip(ip, 64), IssuedAt: &d.CreatedAt, Parties: parties, RefCode: &ref, Signature: signature, SignedAt: now, SignerName: name, Terms: terms, TextHash: hash, UserAgent: clip(c.GetHeader("user-agent"), 300)}
	in := a.sealed(c, agreementPrint{about: "HostelPalika under your hostel's own name", approval: "Offered in the owner's portal", intro: nativeIntro(parties), issuer: issuer, record: r, title: nativeAgreementTitle})
	file, err := in.render()
	if err != nil {
		return nil, "", err
	}
	key := a.R2.GenerateFileKey("native-agreements", nativeFileName(ref))
	if err := a.R2.Put(c, bucket, key, file, "application/pdf", ""); err != nil {
		return nil, "", err
	}
	asset := bson.NewObjectID()
	if _, err := a.DB.Collection("fileassets").InsertOne(c, bson.D{{Key: "_id", Value: asset}, {Key: "accessLevel", Value: "PRIVATE"}, {Key: "ownerId", Value: actor}, {Key: "hostelId", Value: d.HostelID}, {Key: "bucket", Value: bucket}, {Key: "fileName", Value: nativeFileName(ref)}, {Key: "key", Value: key},
		{Key: "mimeType", Value: "application/pdf"}, {Key: "sizeBytes", Value: len(file)}, {Key: "status", Value: "ACTIVE"}, {Key: "storageProvider", Value: "CLOUDFLARE_R2"}, {Key: "uploadCompletedAt", Value: now},
		{Key: "variants", Value: bson.A{}}, {Key: "isDeleted", Value: false}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}, {Key: "__v", Value: 0}}); err != nil {
		return nil, "", err
	}
	set := bson.D{{Key: "$set", Value: bson.D{{Key: "agreement", Value: bson.D{{Key: "assetId", Value: asset}, {Key: "refCode", Value: ref}, {Key: "signedAt", Value: now}, {Key: "signerName", Value: name}}}, {Key: "updatedAt", Value: now}}}}
	if d.Agreement.AssetID != nil {
		set = append(set, bson.E{Key: "$push", Value: bson.D{{Key: "pastAgreements", Value: bson.D{{Key: "assetId", Value: d.Agreement.AssetID}, {Key: "refCode", Value: d.Agreement.RefCode}}}}})
	}
	// Against the package and prices the text named: one changed in between is a new offer.
	var parts any // nil matches a row that has none
	if d.Parts != nil {
		parts = d.Parts
	}
	res, err := a.DB.Collection(nativebrand.Collection).UpdateOne(c, bson.D{{Key: "hostelId", Value: d.HostelID}, {Key: "agreement.signedAt", Value: nil}, {Key: "parts", Value: parts}, {Key: "price.annual", Value: d.Price.Annual},
		{Key: "price.halfYearly", Value: d.Price.HalfYearly}, {Key: "price.monthly", Value: d.Price.Monthly}, {Key: "price.setup", Value: d.Price.Setup}},
		set)
	if err == nil && res.ModifiedCount == 0 {
		err = errNativeSigned
	}
	if err == nil {
		nativebrand.For(a.DB).Forget()
		err = a.Audit.Write(c, audit.Entry{Action: "NATIVE_AGREEMENT_SIGNED", ActorID: actor, EntityID: d.HostelID.Hex(), EntityType: "NativeBrand", HostelID: d.HostelID, Metadata: bson.D{{Key: "refCode", Value: ref}, {Key: "textHash", Value: hash}}})
	}
	return file, ref, err
}
