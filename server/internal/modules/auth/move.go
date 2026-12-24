package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// Moving a signed-in person between our address and their own hostel's without asking for a
// password (docs/NATIVE_BRANDING.md G1). The address they are going to keeps a secret and
// sends its hash; the one they are on answers with a code. The code is good once, for a
// minute, at that one address and only with that secret, so neither a copied link nor one
// made by somebody else signs anyone in. TS: `modules/auth/move.service.ts`.
const (
	moveCodes   = "movecodes" // a TTL index on expiresAt clears what nobody used
	moveCodeTTL = time.Minute
)

var (
	errMoveCode = fail(http.StatusUnauthorized, "MOVE_CODE_INVALID", "This sign-in link has expired. Please sign in.")
	errMoveTo   = fail(http.StatusForbidden, "MOVE_NOT_ALLOWED", "This account cannot be opened there.")
	// A SHA-256 in base64url, and a secret at least as long as one.
	moveChallenge = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
	moveSecret    = regexp.MustCompile(`^[A-Za-z0-9_-]{43,128}$`)
)

func moveHash(s string) string {
	sum := sha256.Sum256([]byte(s))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// A code is for somebody signed in (SessionID, UserID), or for whoever Google just named (Google).
type moveCode struct {
	Challenge             string         `bson:"challenge"`
	CodeHash              string         `bson:"codeHash"`
	CreatedAt             time.Time      `bson:"createdAt"`
	ExpiresAt             time.Time      `bson:"expiresAt"`
	Google                *googleAccount `bson:"google,omitempty"`
	SessionID             bson.ObjectID  `bson:"sessionId,omitempty"`
	TemporaryCredentialID *bson.ObjectID `bson:"temporaryCredentialId"`
	To                    string         `bson:"to"` // a client's address, "" for ours
	UserID                bson.ObjectID  `bson:"userId,omitempty"`
}

func (s *Service) keepMoveCode(ctx context.Context, row moveCode) (string, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	code := base64.RawURLEncoding.EncodeToString(secret)
	row.CodeHash, row.CreatedAt = moveHash(code), s.now()
	row.ExpiresAt = row.CreatedAt.Add(moveCodeTTL)
	_, err := s.db.Collection(moveCodes).InsertOne(ctx, row)
	return code, err
}

// MoveGoogle is Google sign-in for a client's address (G2). Google answers only addresses
// registered with it, so the answer comes to ours and stays here: a client owns their own
// name, and the answer would open any account. A code goes on instead, and all of the
// sign-in's rules are Arrive's, there. The nonce in the answer is the challenge, so it is
// the answer to the very page that holds the secret. Returns the address with the code.
func (s *Service) MoveGoogle(ctx context.Context, idToken, to string) (code, host string, err error) {
	row, err := nativebrand.For(s.db).ByHost(ctx, to)
	if err != nil {
		return "", "", err
	}
	if nativebrand.At(ctx) != nil || row == nil {
		return "", "", errMoveTo
	}
	// Its testers sign in with Google too; who they are is checked there.
	if state := row.Status(s.now()).State; !state.Shows() && state != nativebrand.Preview {
		return "", "", errMoveTo
	}
	g, err := s.verifyGoogleIDToken(ctx, idToken)
	if err != nil {
		return "", "", err
	}
	if !moveChallenge.MatchString(g.nonce) {
		return "", "", errMoveCode
	}
	code, err = s.keepMoveCode(ctx, moveCode{Challenge: g.nonce, Google: g, To: row.Web.Host})
	return code, row.Web.Host, err
}

// Move makes the code for the address `to`, "" for ours.
func (s *Service) Move(ctx context.Context, p *authz.Principal, to, challenge string) (string, error) {
	user, err := bson.ObjectIDFromHex(p.UserID)
	if err != nil {
		return "", errInvalidSession
	}
	session, err := bson.ObjectIDFromHex(p.SessionID)
	if err != nil {
		return "", errInvalidSession
	}
	// One of the two is always ours, and a superadmin helping a hostel is not that hostel's person.
	if (to == "") == (nativebrand.At(ctx) == nil) || p.Support != nil {
		return "", errMoveTo
	}
	u, err := s.findUser(ctx, bson.D{{Key: "_id", Value: user}})
	if err != nil {
		return "", err
	}
	if u == nil {
		return "", errInvalidSession
	}
	store := nativebrand.For(s.db)
	if to != "" {
		row, err := store.ByHost(ctx, to)
		if err != nil {
			return "", err
		}
		if row == nil || !row.ShowsTo(user, s.now()) {
			return "", errMoveTo
		}
		if _, err := store.Here(nativebrand.With(ctx, row), u.hostelIDs()); err != nil {
			return "", err
		}
		to = row.Web.Host
	} else {
		// A session is good at the client's address alone (Tokens.Place), and this is the only way
		// out of it: with the branding over, and for somebody who has no other hostel to open.
		// Anybody else signs in at ours.
		if state := nativebrand.At(ctx).Status(s.now()).State; state != nativebrand.Off && state != nativebrand.Ended {
			return "", errMoveTo
		}
		here, err := store.Here(ctx, u.hostelIDs())
		if err != nil {
			return "", err
		}
		if len(here) != len(u.hostelIDs()) {
			return "", errMoveTo
		}
	}
	row := moveCode{Challenge: challenge, SessionID: session, To: to, UserID: user}
	if p.TemporaryCredentialID != "" {
		id, err := bson.ObjectIDFromHex(p.TemporaryCredentialID)
		if err != nil {
			return "", errInvalidSession
		}
		row.TemporaryCredentialID = &id
	}
	return s.keepMoveCode(ctx, row)
}

// Arrive spends the code and signs the person in here. Every other rule of a sign-in is
// issueSession's: a blocked account, or one with no hostel here, gets nothing.
func (s *Service) Arrive(ctx context.Context, code, secret string, rc reqCtx) (*Issued, error) {
	var row moveCode
	// Taken out before it is looked at: a second try, or a wrong one, finds nothing.
	err := s.db.Collection(moveCodes).FindOneAndDelete(ctx, bson.D{{Key: "codeHash", Value: moveHash(code)}}).Decode(&row)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, errMoveCode
	}
	if err != nil {
		return nil, err
	}
	here := ""
	if at := nativebrand.At(ctx); at != nil {
		here = at.Web.Host
	}
	if row.To != here || row.Challenge != moveHash(secret) || !s.now().Before(row.ExpiresAt) {
		return nil, errMoveCode
	}
	if row.Google != nil {
		return s.googleSignIn(ctx, row.Google, rc)
	}
	// Signed out over there in the meantime, or a borrowed login taken back.
	live, err := s.exists(ctx, "sessions", bson.D{{Key: "_id", Value: row.SessionID}, {Key: "revokedAt", Value: nil}, {Key: "userId", Value: row.UserID}})
	if err != nil {
		return nil, err
	}
	temp := ""
	if live && row.TemporaryCredentialID != nil {
		temp = row.TemporaryCredentialID.Hex()
		if live, err = s.temporaryCredentialActive(ctx, temp); err != nil {
			return nil, err
		}
	}
	if !live {
		return nil, errMoveCode
	}
	u, err := s.findUser(ctx, bson.D{{Key: "_id", Value: row.UserID}, notDeleted()})
	if err != nil {
		return nil, err
	}
	if u == nil {
		return nil, errMoveCode
	}
	return s.issueSession(ctx, u, rc, temp)
}

func (h *Handler) move(c *gin.Context) {
	// Not Require: a person who still owes the app-lock PIN may move, and is asked for it there.
	p, err := h.guards.Load(c)
	if err == nil && p == nil {
		err = fail(http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	b, ok := body(c)
	if !ok {
		return
	}
	f := parse(b)
	challenge, ok := f.str("challenge", false)
	if ok {
		f.match("challenge", challenge, moveChallenge, "Invalid challenge.")
	}
	to, _ := f.str("to", true)
	if err := f.err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	code, err := h.svc.Move(c, p, strings.ToLower(strings.TrimSpace(to)), challenge)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.Write(c, http.StatusOK, gin.H{"code": code}, "Ready to move")
}

func (h *Handler) moveGoogle(c *gin.Context) {
	if err := h.limiter.Check(c, "auth-google", 60, fifteenMin); err != nil {
		httpx.Fail(c, err)
		return
	}
	b, ok := body(c)
	if !ok {
		return
	}
	f := parse(b)
	token, ok := f.str("idToken", false)
	if ok {
		token = strings.TrimSpace(token)
		f.min("idToken", token, 20, "Google ID token is required.")
	}
	to, _ := f.str("to", false)
	if err := f.err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	code, host, err := h.svc.MoveGoogle(c, token, strings.ToLower(strings.TrimSpace(to)))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.Write(c, http.StatusOK, gin.H{"code": code, "to": host}, "Ready to move")
}

func (h *Handler) arrive(c *gin.Context) {
	if err := h.limiter.Check(c, "auth-arrive", 60, fifteenMin); err != nil {
		httpx.Fail(c, err)
		return
	}
	b, ok := body(c)
	if !ok {
		return
	}
	f := parse(b)
	code, _ := f.str("code", false)
	secret, ok := f.str("secret", false)
	if ok {
		f.match("secret", secret, moveSecret, "Invalid secret.")
	}
	if err := f.err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	r, err := h.svc.Arrive(c, code, secret, rc(c))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	h.session(c, http.StatusOK, "Signed in", r)
}
