package auth

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/hostelreferrals"
	platauth "github.com/softmato/hostelpalika/server/internal/platform/auth"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
)

// Creator logins: modules/creators/creator-login.ts. Role CREATOR, a username
// (and optionally an email), a password. The referral package issues and
// edits them through these, so it never touches password hashes itself.

var errCreatorUsernameTaken = fail(http.StatusConflict, "USERNAME_TAKEN", "That username is taken. Try another.")

// AssertUsernameFree: no other account holds it and no temporary login ever
// used it, so a username names one login only.
func (s *Service) AssertUsernameFree(ctx context.Context, username string, except *bson.ObjectID) error {
	f := bson.D{notDeleted(), {Key: "username", Value: username}}
	if except != nil {
		f = append(f, bson.E{Key: "_id", Value: bson.D{{Key: "$ne", Value: *except}}})
	}
	n, err := s.db.Collection("users").CountDocuments(ctx, f, options.Count().SetLimit(1))
	if err != nil {
		return err
	}
	m, err := s.db.Collection("temporarycredentials").CountDocuments(ctx, bson.D{{Key: "username", Value: username}}, options.Count().SetLimit(1))
	if err != nil {
		return err
	}
	if n+m > 0 {
		return errCreatorUsernameTaken
	}
	return nil
}

func (s *Service) creatorEmailFree(ctx context.Context, addr string, except *bson.ObjectID) error {
	f := bson.D{{Key: "email", Value: addr}, notDeleted()}
	if except != nil {
		f = append(f, bson.E{Key: "_id", Value: bson.D{{Key: "$ne", Value: *except}}})
	}
	n, err := s.db.Collection("users").CountDocuments(ctx, f, options.Count().SetLimit(1))
	if err != nil {
		return err
	}
	if n > 0 {
		return fail(http.StatusConflict, "ACCOUNT_ALREADY_EXISTS", "An account already uses this email.")
	}
	return nil
}

// CreateCreator is createCreatorUser. verified when a superadmin made it; a
// creator's own sign-up verifies its email by link (SendVerification).
func (s *Service) CreateCreator(ctx context.Context, addr, name, password, username string, verified bool) (bson.ObjectID, error) {
	if err := s.AssertUsernameFree(ctx, username, nil); err != nil {
		return bson.ObjectID{}, err
	}
	addr = normalizeEmail(addr)
	if addr != "" {
		if err := s.creatorEmailFree(ctx, addr, nil); err != nil {
			return bson.ObjectID{}, err
		}
	}
	hash, err := platauth.HashPassword(password)
	if err != nil {
		return bson.ObjectID{}, err
	}
	n := newUser{Name: name, Email: addr, PasswordHash: hash, Role: "CREATOR", Username: username, EmailVerified: verified}
	if verified {
		now := s.now()
		n.EmailVerifiedAt = &now
	}
	u, err := s.createUser(ctx, n)
	if err != nil {
		return bson.ObjectID{}, err
	}
	return u.ID, nil
}

// SendVerification mails the verify-email link to a new creator.
func (s *Service) SendVerification(ctx context.Context, id bson.ObjectID) error {
	u, err := s.findUser(ctx, bson.D{{Key: "_id", Value: id}})
	if err != nil || u == nil {
		return err
	}
	return s.dispatchVerificationEmail(ctx, u)
}

// UpdateCreator is updateCreatorUser: a superadmin's change to a creator's
// login. Empty strings change nothing.
func (s *Service) UpdateCreator(ctx context.Context, id bson.ObjectID, addr, password, username string) error {
	set := bson.D{}
	if username != "" {
		if err := s.AssertUsernameFree(ctx, username, &id); err != nil {
			return err
		}
		set = append(set, bson.E{Key: "username", Value: username})
	}
	if addr = normalizeEmail(addr); addr != "" {
		if err := s.creatorEmailFree(ctx, addr, &id); err != nil {
			return err
		}
		set = append(set, bson.E{Key: "email", Value: addr})
	}
	if password != "" {
		hash, err := platauth.HashPassword(password)
		if err != nil {
			return err
		}
		set = append(set, bson.E{Key: "passwordHash", Value: hash})
	}
	if len(set) == 0 {
		return nil
	}
	set = append(set, bson.E{Key: "updatedAt", Value: s.now()})
	_, err := s.db.Collection("users").UpdateOne(ctx, bson.D{{Key: "_id", Value: id}, {Key: "role", Value: "CREATOR"}}, bson.D{{Key: "$set", Value: set}})
	return err
}

type creatorSignupIn struct {
	signupIn
	Contact, Username string
}

// parseCreatorSignup is creatorSignupSchema: the sign-up, where they post, a username.
func parseCreatorSignup(body any) (creatorSignupIn, error) {
	f := parse(body)
	in := creatorSignupIn{signupIn: signupIn{Email: f.emailField("email"), Name: f.nameField(), Password: f.passwordField("password")}}
	if s, ok := f.str("contact", true); ok {
		in.Contact = strings.TrimSpace(s)
		f.max("contact", in.Contact, 160, "")
	}
	if s, ok := f.str("username", false); ok {
		in.Username = strings.ToLower(strings.TrimSpace(s))
		f.min("username", in.Username, 4, "Username must be at least 4 characters.")
		f.max("username", in.Username, 32, "Username must be 32 characters or fewer.")
		f.match("username", in.Username, tempUsernameRe, "Use letters, digits, dots, dashes or underscores — no spaces and no @.")
	}
	return in, f.err()
}

// creatorSignup is POST /public/creators: the account waits on its email
// link, the coupon on a superadmin.
func (h *Handler) creatorSignup(c *gin.Context) {
	if err := h.limiter.Check(c, "creator-signup", 10, fifteenMin); err != nil {
		httpx.Fail(c, err)
		return
	}
	b, ok := body(c)
	if !ok {
		return
	}
	in, err := parseCreatorSignup(b)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := h.svc.SignupCreator(c, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.Write(c, http.StatusCreated, out, "Account created. Check your inbox for the verification link.")
}

// SignupCreator is signupCreator: the account (email verified by link, like
// any sign-up) and a PENDING coupon named after the username, which a
// superadmin gives an offer and a commission and turns on.
func (s *Service) SignupCreator(ctx context.Context, in creatorSignupIn) (ordered.Map, error) {
	id, err := s.CreateCreator(ctx, in.Email, in.Name, in.Password, in.Username, false)
	if err != nil {
		return nil, err
	}
	codes := s.db.Collection("hostelreferralcodes")
	code := hostelreferrals.Normalize(in.Username)
	taken := int64(1)
	if len(code) >= 4 {
		if taken, err = codes.CountDocuments(ctx, bson.D{{Key: "code", Value: code}}, options.Count().SetLimit(1)); err != nil {
			return nil, err
		}
	}
	if taken > 0 {
		if code, err = hostelreferrals.NewService(s.db).UniqueCode(ctx, in.Name); err != nil {
			return nil, err
		}
	}
	now := s.now().UTC().Truncate(1e6)
	if _, err := codes.InsertOne(ctx, bson.D{{Key: "_id", Value: bson.NewObjectID()}, {Key: "code", Value: code}, {Key: "kind", Value: "PARTNER"}, {Key: "hostelId", Value: nil},
		{Key: "name", Value: in.Name}, {Key: "contact", Value: in.Contact}, {Key: "note", Value: ""}, {Key: "offerMonths", Value: 0}, {Key: "offerDays", Value: 0},
		{Key: "discountPercent", Value: 0}, {Key: "commissionType", Value: "AMOUNT"}, {Key: "commissionValue", Value: 0}, {Key: "creatorUserId", Value: id}, {Key: "payout", Value: nil},
		{Key: "status", Value: "PENDING"}, {Key: "createdBy", Value: nil}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}, {Key: "__v", Value: 0}}); err != nil {
		return nil, err
	}
	if err := s.SendVerification(ctx, id); err != nil {
		return nil, err
	}
	return ordered.Map{{Key: "email", Value: normalizeEmail(in.Email)}, {Key: "username", Value: in.Username}}, nil
}
