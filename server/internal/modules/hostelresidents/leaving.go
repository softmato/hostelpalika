package hostelresidents

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/modules/hostelrooms"
	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// setLeaving is PATCH /:id/leaving: staff set, move or clear the day a resident
// leaves, without the hostel's notice rule (that rule binds the resident, not the
// office). The case it exists for: notice for the 10th, an emergency, gone on the 7th.
// A past or today's day is a check-out, which is Check out's job, not this.
func (h *Handler) setLeaving(c *gin.Context) {
	body, err := valid.Body(c)
	if fail(c, err) {
		return
	}
	f := valid.NewForm(body)
	var date *string
	if v, present := f.M["date"]; !present || v != nil {
		s, _ := f.Str("date", valid.S{Re: dayRe, ReSrc: `/^\d{4}-\d{2}-\d{2}$/`})
		date = &s
	}
	hid := hostelrooms.OptionalID(f, "hostelId", "Invalid object id.")
	if fail(c, f.Err()) {
		return
	}
	out, err := h.SetLeaving(c, c.Param("id"), hid, date, authz.From(c))
	if fail(c, err) {
		return
	}
	message := "Leaving day saved"
	if date == nil {
		message = "Leaving day cleared"
	}
	httpx.OK(c, out, message)
}

// SetLeaving is setResidentLeavingDay.
func (s *Service) SetLeaving(ctx context.Context, id, hostelID string, date *string, p *authz.Principal) (ordered.Map, error) {
	r, err := s.find(ctx, id, p, hostelID)
	if err != nil {
		return nil, err
	}
	if r.Status != "ACTIVE" {
		return nil, rerr("Only someone living here has a leaving day.", "RESIDENT_NOT_ACTIVE", http.StatusConflict)
	}
	by := bsonUser(p)
	at := now()
	// A per-day stay is billed to its check-out day (Phase F): it can move, never vanish.
	perDay := r.DailyRate != nil
	if date == nil && perDay {
		return nil, rerr("A per-day stay needs a check-out day. Move it instead.", "STAY_NEEDS_CHECKOUT", http.StatusBadRequest)
	}
	if date == nil {
		if _, err := s.DB.Collection("residents").UpdateOne(ctx, bson.D{{Key: "_id", Value: r.ID}}, bson.D{{Key: "$set", Value: bson.D{{Key: "lastMonthCharge", Value: nil},
			{Key: "leavingOn", Value: nil}, {Key: "leavingReason", Value: nil}, {Key: "moveOutDate", Value: nil}, {Key: "updatedBy", Value: by}, {Key: "updatedAt", Value: at}}}}); err != nil {
			return nil, err
		}
		s.tellLeaver(ctx, r, "Your leaving day was cleared. You are staying.")
		return ordered.Map{{Key: "leavingOn", Value: nil}}, nil
	}
	day, err := time.Parse("2006-01-02", *date)
	if err != nil {
		return nil, rerr("Pick a day.", "VALIDATION_ERROR", http.StatusBadRequest)
	}
	if !day.After(bs.Today(time.Now())) {
		return nil, rerr("That day is today or past. Check them out instead.", "LEAVING_DAY_PAST", http.StatusBadRequest)
	}
	if day.Before(bs.CalendarDay(r.MoveInDate)) {
		return nil, rerr("They can't leave before the day they checked in.", "MOVE_OUT_BEFORE_MOVE_IN", http.StatusBadRequest)
	}
	set := bson.D{{Key: "lastMonthCharge", Value: "TILL_DAY"}, {Key: "leavingOn", Value: day}, {Key: "moveOutDate", Value: day}, {Key: "updatedBy", Value: by}, {Key: "updatedAt", Value: at}}
	if r.LeavingOn == nil {
		set = append(set, bson.E{Key: "leavingNoticeAt", Value: at})
	}
	if _, err := s.DB.Collection("residents").UpdateOne(ctx, bson.D{{Key: "_id", Value: r.ID}}, bson.D{{Key: "$set", Value: set}}); err != nil {
		return nil, err
	}
	if perDay {
		b := r.billable()
		b.MoveOutDate = &day
		if err := s.Ledger.RestateStay(ctx, *b, r.HostelID, p); err != nil {
			return nil, err
		}
		s.tellLeaver(ctx, r, "Your check-out day is now "+bs.FormatDate(day)+". Your bill follows the nights.")
	} else {
		s.tellLeaver(ctx, r, "Your leaving day is now "+bs.FormatDate(day)+". Rent stops that day.")
	}
	return ordered.Map{{Key: "leavingOn", Value: day.Format("2006-01-02T15:04:05.000Z")}}, nil
}

// tellLeaver is best effort: the day is saved either way.
func (s *Service) tellLeaver(ctx context.Context, r *Resident, body string) {
	if r.UserID == nil || s.Notify == nil {
		return
	}
	if _, err := s.Notify.CreateInApp(ctx, notifications.Input{ActionURL: "/resident/leaving", Body: body, Category: "ACCOUNT",
		Data: ordered.Map{{Key: "residentId", Value: r.ID.Hex()}, {Key: "type", Value: "LEAVING_DAY_SET"}}, HostelID: r.HostelID.Hex(), Title: "Leaving day", UserID: r.UserID.Hex()}); err != nil {
		slog.WarnContext(ctx, "leaving_day_notification_failed", "error", err)
	}
}
