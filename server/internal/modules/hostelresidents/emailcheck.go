package hostelresidents

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"github.com/softmato/hostelpalika/server/internal/modules/hostelrooms"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// intakeEmailCheck answers the register form while the email is typed: the refusals
// Create would give for it (registered here, or living elsewhere), before submit.
func (h *Handler) intakeEmailCheck(c *gin.Context) {
	q := valid.Query(c)
	hostel, ok := hostelrooms.HostelOf(c, q["hostelId"])
	if !ok {
		return
	}
	message, err := h.EmailInUse(c, hostel, q["email"])
	if fail(c, err) {
		return
	}
	var m any
	if message != "" {
		m = message
	}
	httpx.OK(c, ordered.Map{{Key: "message", Value: m}, {Key: "taken", Value: message != ""}}, "Email checked")
}

// EmailInUse is the reason this address can't register a resident here, or "".
func (s *Service) EmailInUse(ctx context.Context, hostel bson.ObjectID, raw string) (string, error) {
	email := strings.ToLower(strings.TrimSpace(raw))
	if !strings.Contains(email, "@") || len(email) > 254 {
		return "", nil
	}
	var dup struct {
		FirstName string `bson:"firstName"`
		LastName  string `bson:"lastName"`
	}
	err := s.DB.Collection("residents").FindOne(ctx, bson.D{
		{Key: "hostelId", Value: hostel},
		{Key: "isDeleted", Value: bson.D{{Key: "$ne", Value: true}}},
		{Key: "status", Value: bson.D{{Key: "$ne", Value: "MOVED_OUT"}}},
		{Key: "email", Value: email},
	}).Decode(&dup)
	switch {
	case err == nil:
		return fmt.Sprintf("This email is already used by %s in your hostel.", strings.TrimSpace(dup.FirstName+" "+dup.LastName)), nil
	case !errors.Is(err, mongo.ErrNoDocuments):
		return "", err
	}
	live, err := s.FindLiveResidency(ctx, []string{email}, nil, hostel)
	if err != nil || live == nil {
		return "", err
	}
	if live.SameHostel {
		return "This email is already used by a resident of your hostel.", nil
	}
	return "This email is already used by someone living at " + live.HostelName + ".", nil
}
