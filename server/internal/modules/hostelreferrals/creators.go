package hostelreferrals

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/audit"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// Creators: modules/creators/creator.service.ts. A creator shares a coupon (a
// PARTNER code) and earns when a hostel that used it buys its first plan.
// Their portal is /creator, their public page /c/username.

// CreatorAuth is the auth service's creator logins. Package auth imports this
// one, so they come in as this, and password hashes never live here.
type CreatorAuth interface {
	AssertUsernameFree(ctx context.Context, username string, except *bson.ObjectID) error
	CreateCreator(ctx context.Context, addr, name, password, username string, verified bool) (bson.ObjectID, error)
	UpdateCreator(ctx context.Context, id bson.ObjectID, addr, password, username string) error
}

var usernameRe = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$`)

// usernameRule is creatorUsernameSchema (the temporary-access username's shape).
func usernameRule(opt bool) valid.S {
	return valid.S{Opt: opt, Trim: true, Lower: true, Min: 4, MinMsg: "Username must be at least 4 characters.", Max: 32,
		MaxMsg: "Username must be 32 characters or fewer.", Re: usernameRe, ReMsg: "Use letters, digits, dots, dashes or underscores — no spaces and no @."}
}

func validUsername(s string) bool {
	n := valid.JSLen(s)
	return n >= 4 && n <= 32 && usernameRe.MatchString(s)
}

func creatorErr(status int, code, msg string) error { return httpx.NewError(status, code, msg, nil) }

var (
	errNoCoupon = creatorErr(http.StatusConflict, "NO_COUPON", "No coupon is linked to this account yet.")
	// CreatorLink is creatorLink's path half: the username, or the code for a login-less coupon.
	creatorPath = func(slug string) string { return "/c/" + httpx.EncodeURIComponent(slug) }
)

type payout struct {
	AccountName   string `bson:"accountName"`
	AccountNumber string `bson:"accountNumber"`
	BankName      string `bson:"bankName"`
	Method        string `bson:"method"`
}

func (p *payout) out() any {
	if p == nil {
		return nil
	}
	return ordered.Map{{Key: "accountName", Value: p.AccountName}, {Key: "accountNumber", Value: p.AccountNumber}, {Key: "bankName", Value: p.BankName}, {Key: "method", Value: p.Method}}
}

func (p *payout) doc() bson.D {
	return bson.D{{Key: "method", Value: p.Method}, {Key: "accountName", Value: p.AccountName}, {Key: "accountNumber", Value: p.AccountNumber}, {Key: "bankName", Value: p.BankName}}
}

type creatorCode struct {
	ID              bson.ObjectID `bson:"_id"`
	Code            string        `bson:"code"`
	CommissionType  string        `bson:"commissionType"`
	CommissionValue float64       `bson:"commissionValue"`
	DiscountPercent int           `bson:"discountPercent"`
	OfferDays       int           `bson:"offerDays"`
	OfferMonths     int           `bson:"offerMonths"`
	Payout          *payout       `bson:"payout"`
	Status          string        `bson:"status"`
}

type withdrawalRow struct {
	ID            bson.ObjectID `bson:"_id"`
	Amount        float64       `bson:"amount"`
	CodeID        bson.ObjectID `bson:"codeId"`
	CreatedAt     time.Time     `bson:"createdAt"`
	CreatorUserID bson.ObjectID `bson:"creatorUserId"`
	DecidedAt     *time.Time    `bson:"decidedAt"`
	Note          string        `bson:"note"`
	Payout        payout        `bson:"payout"`
	Status        string        `bson:"status"`
}

func (w *withdrawalRow) out() ordered.Map {
	return ordered.Map{{Key: "amount", Value: w.Amount}, {Key: "decidedAt", Value: isoOrNil(w.DecidedAt)}, {Key: "id", Value: w.ID.Hex()}, {Key: "note", Value: w.Note},
		{Key: "payout", Value: w.Payout.out()}, {Key: "requestedAt", Value: httpx.ISO(w.CreatedAt)}, {Key: "status", Value: w.Status}}
}

// Creators is the creator's own API: sign-up lives in package auth.
type Creators struct {
	Service *Service
	Guards  *authz.Guards
	Auth    CreatorAuth
	Audit   *audit.Log
	AppURL  func(path string) string
	// PublicURL is R2_PUBLIC_URL without a trailing slash: where our public uploads live.
	PublicURL string
}

func (h *Creators) Register(v1 *gin.RouterGroup) {
	g := v1.Group("/creator", authz.Use(h.Guards.RequireCreator))
	g.GET("", h.dashboard)
	g.PUT("/payout", h.savePayout)
	g.PUT("/profile", h.saveProfile)
	g.POST("/withdrawals", h.requestWithdrawal)
}

func (h *Creators) col(name string) *mongo.Collection { return h.Service.db.Collection(name) }

func userOf(c *gin.Context) bson.ObjectID {
	id, _ := bson.ObjectIDFromHex(authz.From(c).UserID)
	return id
}

func (h *Creators) codeOf(ctx context.Context, uid bson.ObjectID) (*creatorCode, error) {
	var code creatorCode
	err := h.col("hostelreferralcodes").FindOne(ctx, bson.D{{Key: "creatorUserId", Value: uid}, {Key: "kind", Value: "PARTNER"}}).Decode(&code)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &code, nil
}

// board is getCreatorDashboard: their coupon, who used it, what it earned, their payouts.
func (h *Creators) board(ctx context.Context, uid bson.ObjectID) (ordered.Map, error) {
	var user struct {
		Email    string  `bson:"email"`
		Image    *string `bson:"image"`
		Name     string  `bson:"name"`
		Username string  `bson:"username"`
	}
	err := h.col("users").FindOne(ctx, bson.D{{Key: "_id", Value: uid}}, options.FindOne().SetProjection(bson.D{{Key: "email", Value: 1}, {Key: "image", Value: 1}, {Key: "name", Value: 1}, {Key: "username", Value: 1}})).Decode(&user)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, creatorErr(http.StatusNotFound, "NOT_FOUND", "Account not found.")
	}
	if err != nil {
		return nil, err
	}
	code, err := h.codeOf(ctx, uid)
	if err != nil {
		return nil, err
	}
	account := ordered.Map{{Key: "email", Value: user.Email}, {Key: "image", Value: user.Image}, {Key: "name", Value: user.Name}, {Key: "username", Value: user.Username}}
	if code == nil {
		return ordered.Map{{Key: "account", Value: account}, {Key: "code", Value: nil}, {Key: "payout", Value: nil}, {Key: "referrals", Value: []any{}}, {Key: "stats", Value: nil}, {Key: "withdrawals", Value: []any{}}}, nil
	}
	// ponytail: newest 500; page them when one creator brings more hostels than that.
	cur, err := h.col("hostelreferrals").Find(ctx, bson.D{{Key: "codeId", Value: code.ID}}, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(500))
	if err != nil {
		return nil, err
	}
	var refs []struct {
		ID         bson.ObjectID `bson:"_id"`
		Commission struct {
			Amount       float64        `bson:"amount"`
			Status       string         `bson:"status"`
			WithdrawalID *bson.ObjectID `bson:"withdrawalId"`
		} `bson:"commission"`
		CreatedAt       time.Time     `bson:"createdAt"`
		PurchasedAt     *time.Time    `bson:"purchasedAt"`
		RefereeHostelID bson.ObjectID `bson:"refereeHostelId"`
		Status          string        `bson:"status"`
	}
	if err := cur.All(ctx, &refs); err != nil {
		return nil, err
	}
	cur, err = h.col("creatorwithdrawals").Find(ctx, bson.D{{Key: "codeId", Value: code.ID}}, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(50))
	if err != nil {
		return nil, err
	}
	var rows []withdrawalRow
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	ids := bson.A{}
	for _, r := range refs {
		ids = append(ids, r.RefereeHostelID)
	}
	names := map[bson.ObjectID]string{}
	if len(ids) > 0 {
		cur, err = h.col("hostels").Find(ctx, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}}, options.Find().SetProjection(bson.D{{Key: "name", Value: 1}}))
		if err != nil {
			return nil, err
		}
		var hostels []struct {
			ID   bson.ObjectID `bson:"_id"`
			Name string        `bson:"name"`
		}
		if err := cur.All(ctx, &hostels); err != nil {
			return nil, err
		}
		for _, x := range hostels {
			names[x.ID] = x.Name
		}
	}
	var available, earned, paid, requested float64
	live, purchased := 0, 0
	list := make([]ordered.Map, len(refs))
	for i, r := range refs {
		name := names[r.RefereeHostelID]
		if name == "" {
			name = "A hostel"
		}
		var bought any
		if r.PurchasedAt != nil {
			bought = httpx.ISO(*r.PurchasedAt)
			purchased++
		}
		if r.Status == "LIVE" {
			live++
		}
		switch r.Commission.Status {
		case "EARNED":
			earned += r.Commission.Amount
			if r.Commission.WithdrawalID == nil {
				available += r.Commission.Amount
			} else {
				requested += r.Commission.Amount
			}
		case "PAID":
			earned += r.Commission.Amount
			paid += r.Commission.Amount
		}
		list[i] = ordered.Map{{Key: "boughtAt", Value: bought},
			{Key: "commission", Value: ordered.Map{{Key: "amount", Value: r.Commission.Amount}, {Key: "status", Value: r.Commission.Status}}},
			{Key: "hostelName", Value: name}, {Key: "id", Value: r.ID.Hex()}, {Key: "joinedAt", Value: httpx.ISO(r.CreatedAt)}, {Key: "status", Value: r.Status}}
	}
	withdrawals := make([]ordered.Map, len(rows))
	for i := range rows {
		withdrawals[i] = rows[i].out()
	}
	slug := user.Username
	if slug == "" {
		slug = code.Code
	}
	return ordered.Map{
		{Key: "account", Value: account},
		{Key: "code", Value: ordered.Map{{Key: "code", Value: code.Code}, {Key: "commissionType", Value: code.CommissionType}, {Key: "commissionValue", Value: code.CommissionValue},
			{Key: "discountPercent", Value: code.DiscountPercent}, {Key: "link", Value: h.AppURL(creatorPath(slug))},
			{Key: "offerText", Value: DescribeCoupon(PlanBonus{code.OfferDays, code.OfferMonths}, code.DiscountPercent)}, {Key: "status", Value: code.Status}}},
		{Key: "payout", Value: code.Payout.out()},
		{Key: "referrals", Value: list},
		{Key: "stats", Value: ordered.Map{{Key: "available", Value: available}, {Key: "earned", Value: earned}, {Key: "live", Value: live}, {Key: "paid", Value: paid},
			{Key: "purchased", Value: purchased}, {Key: "registered", Value: len(refs)}, {Key: "requested", Value: requested}}},
		{Key: "withdrawals", Value: withdrawals},
	}, nil
}

func (h *Creators) reply(c *gin.Context, status int, message string) {
	out, err := h.board(c, userOf(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.Write(c, status, out, message)
}

func (h *Creators) dashboard(c *gin.Context) { h.reply(c, http.StatusOK, "Creator") }

// savePayout is saveCreatorPayout: where their withdrawals are sent.
func (h *Creators) savePayout(c *gin.Context) {
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	var p payout
	p.AccountName, _ = f.Str("accountName", valid.S{Trim: true, Min: 2, MinMsg: "Enter the account holder's name.", Max: 120})
	p.AccountNumber, _ = f.Str("accountNumber", valid.S{Trim: true, Min: 5, MinMsg: "Enter the eSewa ID, Khalti ID or account number.", Max: 40})
	bank, _ := f.Str("bankName", valid.S{Opt: true, Trim: true, Max: 120})
	p.Method, _ = f.Enum("method", false, nil, "ESEWA", "KHALTI", "BANK")
	if !f.Hard && p.Method == "BANK" && bank == "" {
		f.Is.Add("bankName", "Enter the bank's name.")
	}
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	if p.Method == "BANK" {
		p.BankName = bank
	}
	code, err := h.codeOf(c, userOf(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if code == nil {
		httpx.Fail(c, errNoCoupon)
		return
	}
	if _, err := h.col("hostelreferralcodes").UpdateOne(c, bson.D{{Key: "_id", Value: code.ID}}, bson.D{{Key: "$set", Value: bson.D{{Key: "payout", Value: p.doc()}, {Key: "updatedAt", Value: time.Now().UTC()}}}}); err != nil {
		httpx.Fail(c, err)
		return
	}
	h.reply(c, http.StatusOK, "Payout details saved")
}

// requestWithdrawal is requestCreatorWithdrawal: the commissions are claimed
// first (withdrawalId), atomically, and the request is for what was claimed,
// so two taps can never ask for the same money twice.
func (h *Creators) requestWithdrawal(c *gin.Context) {
	uid := userOf(c)
	code, err := h.codeOf(c, uid)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	switch {
	case code == nil:
		httpx.Fail(c, errNoCoupon)
		return
	case code.Payout == nil:
		httpx.Fail(c, creatorErr(http.StatusConflict, "PAYOUT_MISSING", "Add where to send your money first."))
		return
	}
	if n, err := h.col("creatorwithdrawals").CountDocuments(c, bson.D{{Key: "codeId", Value: code.ID}, {Key: "status", Value: "REQUESTED"}}, options.Count().SetLimit(1)); err != nil {
		httpx.Fail(c, err)
		return
	} else if n > 0 {
		httpx.Fail(c, creatorErr(http.StatusConflict, "WITHDRAWAL_OPEN", "You already have a request waiting. It is paid before the next one."))
		return
	}
	id := bson.NewObjectID()
	refs := h.col("hostelreferrals")
	if _, err := refs.UpdateMany(c, bson.D{{Key: "codeId", Value: code.ID}, {Key: "commission.status", Value: "EARNED"}, {Key: "commission.withdrawalId", Value: nil}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "commission.withdrawalId", Value: id}}}}); err != nil {
		httpx.Fail(c, err)
		return
	}
	cur, err := refs.Find(c, bson.D{{Key: "commission.withdrawalId", Value: id}}, options.Find().SetProjection(bson.D{{Key: "commission.amount", Value: 1}}))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var claimed []struct {
		Commission struct {
			Amount float64 `bson:"amount"`
		} `bson:"commission"`
	}
	if err := cur.All(c, &claimed); err != nil {
		httpx.Fail(c, err)
		return
	}
	amount := 0.0
	for _, r := range claimed {
		amount += r.Commission.Amount
	}
	if amount <= 0 {
		if _, err := refs.UpdateMany(c, bson.D{{Key: "commission.withdrawalId", Value: id}}, bson.D{{Key: "$set", Value: bson.D{{Key: "commission.withdrawalId", Value: nil}}}}); err != nil {
			httpx.Fail(c, err)
			return
		}
		httpx.Fail(c, creatorErr(http.StatusConflict, "NOTHING_EARNED", "Nothing to withdraw yet."))
		return
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	if _, err := h.col("creatorwithdrawals").InsertOne(c, bson.D{{Key: "_id", Value: id}, {Key: "codeId", Value: code.ID}, {Key: "creatorUserId", Value: uid}, {Key: "amount", Value: amount},
		{Key: "payout", Value: code.Payout.doc()}, {Key: "status", Value: "REQUESTED"}, {Key: "note", Value: ""}, {Key: "decidedAt", Value: nil}, {Key: "decidedBy", Value: nil},
		{Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}, {Key: "__v", Value: 0}}); err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.Audit.Write(c, audit.Entry{ActorID: uid, Action: "CREATOR_WITHDRAWAL_REQUESTED", EntityType: "CreatorWithdrawal", EntityID: id.Hex(),
		Metadata: bson.D{{Key: "amount", Value: amount}, {Key: "code", Value: code.Code}}}); err != nil {
		httpx.Fail(c, err)
		return
	}
	h.reply(c, http.StatusCreated, "Withdrawal requested")
}

// isOwnPublicImage: a picture our own public upload made (public/files/upload, visibility public).
func (h *Creators) isOwnPublicImage(url string) bool {
	// The key may carry a write root or key prefix before public-uploads/.
	base := strings.TrimRight(h.PublicURL, "/") + "/"
	return (h.PublicURL != "" && strings.HasPrefix(url, base) && strings.Contains(url[len(base):], "public-uploads/")) ||
		strings.HasPrefix(url, "/uploads/hostel-photos/")
}

// saveProfile is updateCreatorProfile: username (the login and the /c/ link
// move with it), full name (the coupon shows it), photo.
func (h *Creators) saveProfile(c *gin.Context) {
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	name, _ := f.Str("name", valid.S{Opt: true, Trim: true, Min: 2, MinMsg: "Name is required.", Max: 120})
	photo, photoSet := "", false
	if v, present := f.M["photoUrl"]; present && v != nil {
		photo, photoSet = f.Str("photoUrl", valid.S{Trim: true, Max: 500})
	} else if present {
		photoSet = true // null clears it
	}
	username, _ := f.Str("username", usernameRule(true))
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	uid := userOf(c)
	set := bson.D{}
	if username != "" {
		if err := h.Auth.AssertUsernameFree(c, username, &uid); err != nil {
			httpx.Fail(c, err)
			return
		}
		set = append(set, bson.E{Key: "username", Value: username})
	}
	if name != "" {
		set = append(set, bson.E{Key: "name", Value: name})
	}
	if photoSet {
		if photo != "" && !h.isOwnPublicImage(photo) {
			httpx.Fail(c, creatorErr(http.StatusUnprocessableEntity, "PHOTO_INVALID", "Upload the photo here first."))
			return
		}
		var image any
		if photo != "" {
			image = photo
		}
		set = append(set, bson.E{Key: "image", Value: image})
	}
	now := time.Now().UTC()
	if len(set) > 0 {
		set = append(set, bson.E{Key: "updatedAt", Value: now})
		if _, err := h.col("users").UpdateOne(c, bson.D{{Key: "_id", Value: uid}, {Key: "role", Value: "CREATOR"}}, bson.D{{Key: "$set", Value: set}}); err != nil {
			httpx.Fail(c, err)
			return
		}
	}
	// The coupon carries the creator's name to the registration form.
	if name != "" {
		if _, err := h.col("hostelreferralcodes").UpdateOne(c, bson.D{{Key: "creatorUserId", Value: uid}, {Key: "kind", Value: "PARTNER"}},
			bson.D{{Key: "$set", Value: bson.D{{Key: "name", Value: name}, {Key: "updatedAt", Value: now}}}}); err != nil {
			httpx.Fail(c, err)
			return
		}
	}
	h.reply(c, http.StatusOK, "Profile saved")
}

// withdrawals is listCreatorWithdrawals: open requests first, then the newest decided.
func (p *Platform) withdrawals(c *gin.Context) {
	// ponytail: newest 100; page when payouts outgrow it.
	cur, err := p.col("creatorwithdrawals").Find(c, bson.D{}, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(100))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var rows []withdrawalRow
	if err := cur.All(c, &rows); err != nil {
		httpx.Fail(c, err)
		return
	}
	ids := bson.A{}
	for _, r := range rows {
		ids = append(ids, r.CodeID)
	}
	type codeName struct {
		ID   bson.ObjectID `bson:"_id"`
		Code string        `bson:"code"`
		Name string        `bson:"name"`
	}
	byID := map[bson.ObjectID]codeName{}
	if len(ids) > 0 {
		cur, err = p.col("hostelreferralcodes").Find(c, bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}}, options.Find().SetProjection(bson.D{{Key: "code", Value: 1}, {Key: "name", Value: 1}}))
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		var codes []codeName
		if err := cur.All(c, &codes); err != nil {
			httpx.Fail(c, err)
			return
		}
		for _, x := range codes {
			byID[x.ID] = x
		}
	}
	out := make([]ordered.Map, 0, len(rows))
	for _, open := range []bool{true, false} {
		for i := range rows {
			if (rows[i].Status == "REQUESTED") != open {
				continue
			}
			code := byID[rows[i].CodeID]
			out = append(out, append(rows[i].out(), ordered.Pair{Key: "code", Value: code.Code}, ordered.Pair{Key: "creatorName", Value: code.Name}))
		}
	}
	httpx.OK(c, ordered.Map{{Key: "withdrawals", Value: out}}, "Withdrawals")
}

var payoutPlace = map[string]string{"BANK": "bank account", "ESEWA": "eSewa", "KHALTI": "Khalti"}

// decideWithdrawal is decideCreatorWithdrawal: paid (its commissions become
// PAID) or turned down (they are freed for the next request).
func (p *Platform) decideWithdrawal(c *gin.Context) {
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	f := valid.NewForm(body)
	note, _ := f.Str("note", valid.S{Opt: true, Trim: true, Max: 300})
	status, _ := f.Enum("status", false, nil, "PAID", "REJECTED")
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	id, err := bson.ObjectIDFromHex(c.Param("withdrawalId"))
	if err != nil {
		httpx.Fail(c, creatorErr(http.StatusNotFound, "NOT_FOUND", "That request was not found."))
		return
	}
	actor, _ := bson.ObjectIDFromHex(authz.From(c).UserID)
	now := time.Now().UTC().Truncate(time.Millisecond)
	var row withdrawalRow
	err = p.col("creatorwithdrawals").FindOneAndUpdate(c, bson.D{{Key: "_id", Value: id}, {Key: "status", Value: "REQUESTED"}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "decidedAt", Value: now}, {Key: "decidedBy", Value: actor}, {Key: "note", Value: note}, {Key: "status", Value: status}, {Key: "updatedAt", Value: now}}}},
		options.FindOneAndUpdate().SetReturnDocument(options.After)).Decode(&row)
	if errors.Is(err, mongo.ErrNoDocuments) {
		httpx.Fail(c, creatorErr(http.StatusConflict, "WITHDRAWAL_DECIDED", "That request was already handled."))
		return
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	set := bson.D{{Key: "commission.withdrawalId", Value: nil}}
	if status == "PAID" {
		set = bson.D{{Key: "commission.paidAt", Value: now}, {Key: "commission.status", Value: "PAID"}}
	}
	if _, err := p.col("hostelreferrals").UpdateMany(c, bson.D{{Key: "commission.status", Value: "EARNED"}, {Key: "commission.withdrawalId", Value: id}}, bson.D{{Key: "$set", Value: set}}); err != nil {
		httpx.Fail(c, err)
		return
	}
	action := "CREATOR_WITHDRAWAL_REJECTED"
	if status == "PAID" {
		action = "CREATOR_WITHDRAWAL_PAID"
	}
	if err := p.Audit.Write(c, audit.Entry{ActorID: actor, Action: action, EntityType: "CreatorWithdrawal", EntityID: id.Hex(),
		Metadata: bson.D{{Key: "amount", Value: row.Amount}, {Key: "note", Value: note}}}); err != nil {
		httpx.Fail(c, err)
		return
	}
	amount := fmt.Sprint(row.Amount)
	title, text := "Payout not sent", "Your request for Rs "+amount+" was not paid."
	if note != "" {
		text += " " + note
	}
	text += " You can ask again."
	if status == "PAID" {
		title, text = "Payout sent", "Rs "+amount+" was sent to your "+payoutPlace[row.Payout.Method]+"."
	}
	if p.Notify != nil {
		_, _ = p.Notify.CreateInApp(c, notifications.Input{Body: text, Category: "billing", Data: ordered.Map{{Key: "type", Value: "CREATOR_WITHDRAWAL"}}, Title: title, UserID: row.CreatorUserID.Hex()})
	}
	httpx.OK(c, row.out(), "Withdrawal updated")
}
