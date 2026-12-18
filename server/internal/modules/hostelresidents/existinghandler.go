package hostelresidents

import (
	"encoding/base64"
	"net/http"
	"regexp"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/modules/hostelrooms"
	"github.com/softmato/hostelpalika/server/internal/modules/residents"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

var monthKey = regexp.MustCompile(`^\d{4}-\d{2}(-\d{2})?$`)

func (h *Handler) registerExisting(a *gin.RouterGroup, reg gin.HandlerFunc) {
	a.GET("/existing", reg, h.existingGet)
	a.PUT("/existing", reg, h.existingPut)
	a.DELETE("/existing", reg, h.existingClear)
	a.POST("/existing/add", reg, h.existingAdd)
	a.POST("/existing/check", reg, h.existingCheck)
	a.POST("/existing/file", reg, h.existingFile)
	a.POST("/existing/one", reg, h.existingOne)
	a.GET("/existing/template", reg, h.existingTemplate)
	a.GET("/join-link", reg, h.joinLinkGet)
	a.PATCH("/join-link", reg, h.joinLinkPatch)
	a.GET("/join-requests", reg, h.joinRequests)
	a.POST("/join-requests/:requestId", reg, h.joinDecide)
}

// maxRowRupees bounds every amount on an existing-resident row, as the
// register form bounds its fees: a date typed into the deposit box was stored
// as Rs 500,020,260,515 (ch 23).
const maxRowRupees = 10_000_000

// tooMuchMsg is the row's answer above maxRowRupees.
const tooMuchMsg = "That is too much for one resident. Check the amount."

// rupees is `z.coerce.number().int("Write rupees without paisa.").min(0).max(…)`.
func rupees(f *valid.Form, key string, nullable bool) *int64 {
	if v, present := f.M[key]; !present || (nullable && v == nil) {
		if !nullable {
			zero := int64(0)
			return &zero
		}
		return nil
	}
	n, ok := f.Num(key, valid.N{Coerce: true, Int: true, IntMsg: "Write rupees without paisa.", Min: valid.P(0), Max: valid.P(maxRowRupees), MaxMsg: tooMuchMsg})
	if !ok {
		return nil
	}
	v := int64(n)
	return &v
}

// parseRow is existingResidentRowSchema (withID) or the same minus `id`.
func parseRow(f *valid.Form, withID bool) RowIn {
	var r RowIn
	if withID && f.Present("id") {
		v := f.M["id"]
		r.ID, _ = valid.ObjectID(v, "id", "Invalid string: must match pattern /^[a-f\\d]{24}$/i", &f.Is, false)
	}
	if n := rupees(f, "admissionDue", false); n != nil {
		r.AdmissionDue = *n
	}
	if n := rupees(f, "depositDue", false); n != nil {
		r.DepositDue = *n
	}
	if n := rupees(f, "depositPaid", false); n != nil {
		r.DepositPaid = *n
	}
	r.Email, _ = f.Str("email", valid.S{Opt: true, Trim: true, Max: 160})
	r.FullName, _ = f.Str("fullName", valid.S{Opt: true, Trim: true, Max: 120})
	if v, present := f.M["joinedDate"]; present && v != nil {
		if t, ok := valid.CoerceDate(v); ok {
			r.JoinedDate = &t
		} else {
			f.Is.Add("joinedDate", "Invalid input: expected date, received Date")
		}
	}
	r.MonthlyRent = rupees(f, "monthlyRent", true)
	if n := rupees(f, "oldDues", false); n != nil {
		r.OldDues = *n
	}
	if n := rupees(f, "partPaid", false); n != nil {
		r.PartPaid = *n
	}
	if v, present := f.M["paidTill"]; present && v != nil {
		if s, ok := f.Str("paidTill", valid.S{Re: monthKey, ReMsg: "Choose a month.", ReSrc: `/^\d{4}-\d{2}(-\d{2})?$/`}); ok {
			r.PaidTill = &s
		}
	}
	r.Phone, _ = f.Str("phone", valid.S{Opt: true, Trim: true, Max: 24})
	r.RoomNumber, _ = f.Str("roomNumber", valid.S{Opt: true, Trim: true, Max: 20})
	r.RoomType, _ = f.Str("roomType", valid.S{Opt: true, Trim: true, Max: 80})
	return r
}

// parseTerms reads the Check screen's money (FormTerms). Nil when none of it was
// sent: an older app adding through this route keeps its old behaviour.
func parseTerms(f *valid.Form) *FormTerms {
	if !f.Present("paidThrough") && !f.Present("rentOverride") && !f.Present("billDeposit") && !f.Present("admissionFee") {
		return nil
	}
	t := &FormTerms{}
	if v, present := f.M["paidThrough"]; present && v != nil {
		if d, ok := valid.CoerceDate(v); ok {
			t.PaidThrough = &d
		} else {
			f.Is.Add("paidThrough", "Pick the day their rent is paid up to.")
		}
	}
	t.RentOverride = rupees(f, "rentOverride", true)
	if n := rupees(f, "admissionFee", false); n != nil {
		t.AdmissionFee = *n
	}
	no := false
	t.BillDeposit, _ = f.Bool("billDeposit", true, &no)
	t.FeeReason, _ = f.Str("feeReason", valid.S{Opt: true, Trim: true, Max: 120})
	if t.RentOverride != nil && len(t.FeeReason) < 3 {
		f.Is.Add("feeReason", "Say why this resident pays a different fee.")
	}
	return t
}

// parseSheetRow is existingResidentSheetRowSchema: the row, and its share of the
// admission form.
func parseSheetRow(f *valid.Form) RowIn {
	r := parseRow(f, true)
	var v any
	if v, r.HasDetails = f.M["details"]; v != nil {
		r.Details, _ = residents.ParseDetails(f, "details")
	}
	if v, r.HasPhoto = f.M["photo"]; v != nil {
		f.Nest("photo", false, func(s *valid.Form) { u := upload(s, false); r.Photo = &u })
	}
	if v, r.HasIDDocument = f.M["idDocument"]; v != nil {
		f.Nest("idDocument", false, func(s *valid.Form) { u := upload(s, false); r.IDDocument = &u })
	}
	if f.Present("residentType") {
		r.ResidentType, _ = f.Enum("residentType", true, nil, "STUDENT", "WORKING_PROFESSIONAL", "OTHER")
	}
	return r
}

// sheetRows is existingResidentRowsSchema; it answers the request itself when the body is refused.
func sheetRows(c *gin.Context) ([]RowIn, bool) {
	body, err := valid.Body(c)
	if fail(c, err) {
		return nil, false
	}
	f := valid.NewForm(body)
	var rows []RowIn
	if items, ok := f.Array("rows", false, false); ok {
		for i, raw := range items {
			m, isObj := raw.(map[string]any)
			if !isObj {
				f.Is.Add("rows."+strconv.Itoa(i), valid.Type("object", valid.Received(raw, false)))
				continue
			}
			sub := &valid.Form{M: m}
			rows = append(rows, parseSheetRow(sub))
			f.Join("rows."+strconv.Itoa(i), sub)
		}
		if len(items) > 500 {
			f.Is.Add("rows", "A list can hold 500 residents.")
		}
	}
	return rows, !fail(c, f.Err())
}

func (h *Handler) existingCheck(c *gin.Context) {
	hostel, _, ok := existingScope(c)
	if !ok {
		return
	}
	rows, ok := sheetRows(c)
	if !ok {
		return
	}
	out, err := h.CheckRows(c, hostel, rows)
	if fail(c, err) {
		return
	}
	httpx.OK(c, out, "List checked")
}

func (h *Handler) existingGet(c *gin.Context) {
	hostel, _, ok := existingScope(c)
	if !ok {
		return
	}
	out, err := h.ExistingView(c, hostel)
	if fail(c, err) {
		return
	}
	httpx.OK(c, out, "List loaded")
}

func (h *Handler) existingClear(c *gin.Context) {
	hostel, _, ok := existingScope(c)
	if !ok {
		return
	}
	out, err := h.ClearList(c, hostel)
	if fail(c, err) {
		return
	}
	httpx.OK(c, out, "List cleared")
}

func (h *Handler) existingPut(c *gin.Context) {
	hostel, p, ok := existingScope(c)
	if !ok {
		return
	}
	rows, ok := sheetRows(c)
	if !ok {
		return
	}
	out, err := h.SaveRows(c, hostel, rows, p)
	if fail(c, err) {
		return
	}
	httpx.OK(c, out, "List saved")
}

func (h *Handler) existingAdd(c *gin.Context) {
	hostel, p, ok := existingScope(c)
	if !ok {
		return
	}
	res, view, err := h.AddAll(c, hostel, p, "", nil)
	if fail(c, err) {
		return
	}
	httpx.OK(c, ordered.Map{{Key: "result", Value: res.JSON()}, {Key: "view", Value: view}}, "Residents added")
}

func (h *Handler) existingFile(c *gin.Context) {
	hostel, p, ok := existingScope(c)
	if !ok {
		return
	}
	body, err := valid.Body(c)
	if fail(c, err) {
		return
	}
	f := valid.NewForm(body)
	content, _ := f.Str("contentBase64", valid.S{Min: 1, Max: 3_000_000})
	f.Str("fileName", valid.S{Opt: true, Trim: true, Max: 200})
	if fail(c, f.Err()) {
		return
	}
	raw, _ := base64.StdEncoding.DecodeString(content)
	if len(raw) == 0 {
		raw, _ = base64.RawStdEncoding.DecodeString(content)
	}
	out, err := h.AddFile(c, hostel, raw, p)
	if fail(c, err) {
		return
	}
	httpx.OK(c, out, "File read")
}

func (h *Handler) existingTemplate(c *gin.Context) {
	hostel, _, ok := existingScope(c)
	if !ok {
		return
	}
	body, name, err := h.Template(c, hostel)
	if fail(c, err) {
		return
	}
	c.Header("Cache-Control", "private, no-store")
	c.Header("Content-Disposition", `attachment; filename="`+name+`"`)
	c.Data(http.StatusOK, xlsxType, body)
}

func (h *Handler) existingOne(c *gin.Context) {
	hostel, p, ok := existingScope(c)
	if !ok {
		return
	}
	body, err := valid.Body(c)
	if fail(c, err) {
		return
	}
	f := valid.NewForm(body)
	row := parseRow(f, false)
	row.UserResidentID, _ = f.Str("userResidentId", valid.S{Opt: true, Trim: true, Min: 1, Max: 200})
	if f.Present("details") {
		if d, ok := residents.ParseDetails(f, "details"); ok {
			row.Details = d
		}
	}
	row.AdmissionFormID = hostelrooms.OptionalID(f, "admissionFormId", "Invalid string: must match pattern /^[a-f\\d]{24}$/i")
	if f.Present("photo") {
		f.Nest("photo", false, func(s *valid.Form) { u := upload(s, false); row.Photo = &u })
	}
	if items, ok := f.Array("documents", true, true); ok {
		aborted := false
		for i, raw := range items {
			m, isObj := raw.(map[string]any)
			if !isObj {
				aborted = true
				f.Is.Add("documents."+strconv.Itoa(i), valid.Type("object", valid.Received(raw, false)))
				continue
			}
			sub := &valid.Form{M: m}
			row.Documents = append(row.Documents, upload(sub, true))
			f.Join("documents."+strconv.Itoa(i), sub)
		}
		f.Size("documents", len(items), 0, 4, "", aborted)
	}
	terms := parseTerms(f)
	if fail(c, f.Err()) {
		return
	}
	out, err := h.AddOne(c, hostel, row, p, terms)
	if fail(c, err) {
		return
	}
	httpx.OK(c, out, "Resident added")
}

func (h *Handler) joinLinkGet(c *gin.Context) {
	hostel, p, ok := existingScope(c)
	if !ok {
		return
	}
	out, err := h.JoinLink(c, hostel, p)
	if fail(c, err) {
		return
	}
	httpx.OK(c, out, "Join link loaded")
}

func (h *Handler) joinLinkPatch(c *gin.Context) {
	hostel, p, ok := existingScope(c)
	if !ok {
		return
	}
	body, err := valid.Body(c)
	if fail(c, err) {
		return
	}
	f := valid.NewForm(body)
	var in JoinLinkIn
	if n, ok := f.Num("cap", valid.N{Opt: true, Coerce: true, Int: true, Min: valid.P(1), MinMsg: "Allow at least 1 request.", Max: valid.P(2000)}); ok {
		v := int(n)
		in.Cap = &v
	}
	if b, ok := f.Bool("enabled", true, nil); ok {
		in.Enabled = &b
	}
	if v, present := f.M["renew"]; present {
		if b, isBool := v.(bool); isBool && b {
			in.Renew = true
		} else {
			f.Is.Add("renew", "Invalid input: expected true")
		}
	}
	if fail(c, f.Err()) {
		return
	}
	out, err := h.UpdateJoinLink(c, hostel, in, p)
	if fail(c, err) {
		return
	}
	httpx.OK(c, out, "Join link saved")
}

func (h *Handler) joinRequests(c *gin.Context) {
	hostel, _, ok := existingScope(c)
	if !ok {
		return
	}
	out, err := h.JoinRequests(c, hostel)
	if fail(c, err) {
		return
	}
	httpx.OK(c, out, "Requests loaded")
}

func (h *Handler) joinDecide(c *gin.Context) {
	hostel, p, ok := existingScope(c)
	if !ok {
		return
	}
	body, err := valid.Body(c)
	if fail(c, err) {
		return
	}
	f := valid.NewForm(body)
	action, _ := f.M["action"].(string)
	if action != "add" && action != "reject" {
		f.Is.Add("action", "Invalid discriminator value. Expected 'add' | 'reject'")
		fail(c, f.Err())
		return
	}
	var out ordered.Map
	var msg string
	switch action {
	case "add":
		room, _ := f.Str("roomNumber", valid.S{Opt: true, Trim: true, Max: 20})
		// The Check screen: staff decide the room type, deposit and money, not the request.
		var staff *JoinStaffTerms
		if terms := parseTerms(f); terms != nil {
			staff = &JoinStaffTerms{Terms: terms, DepositPaid: rupees(f, "depositPaid", true)}
			staff.RoomType, _ = f.Str("roomType", valid.S{Opt: true, Trim: true, Max: 80})
		}
		if fail(c, f.Err()) {
			return
		}
		out, err = h.AddJoinRequest(c, hostel, c.Param("requestId"), p, room, staff)
		msg = "Resident added"
	case "reject":
		reason, _ := f.Str("reason", valid.S{Trim: true, Min: 3, MinMsg: "Say what they need to fix.", Max: 300})
		if fail(c, f.Err()) {
			return
		}
		out, err = h.ReturnJoinRequest(c, hostel, c.Param("requestId"), reason, p)
		msg = "Request sent back"
	}
	if fail(c, err) {
		return
	}
	httpx.OK(c, out, msg)
}

var _ = time.Now
var _ = authz.From

// filedHostelKey carries the hostel a field-team route resolved from its path.
const filedHostelKey = "hostelresidents.filedHostel"

// existingScope is the hostel staff's ?hostelId scope, or the hostel a
// field-team copy of the route already resolved.
func existingScope(c *gin.Context) (bson.ObjectID, *authz.Principal, bool) {
	if v, ok := c.Get(filedHostelKey); ok {
		return v.(bson.ObjectID), authz.From(c), true
	}
	return scope(c)
}

// RegisterFieldTeam mounts fieldTeamExistingResidents: the same list, for a
// hostel the agent filed. filed is requireTeamPrincipal + assertAgentFiledHostel.
func (h *Handler) RegisterFieldTeam(v1 *gin.RouterGroup, filed func(c *gin.Context) (*authz.Principal, bson.ObjectID, error)) {
	guard := authz.Use(func(c *gin.Context) (*authz.Principal, error) {
		p, hostel, err := filed(c)
		if err == nil {
			c.Set(filedHostelKey, hostel)
		}
		return p, err
	})
	g := v1.Group("/team/hostels/:id/existing-residents", guard)
	g.GET("", h.existingGet)
	g.PUT("", h.existingPut)
	g.DELETE("", h.existingClear)
	g.POST("/add", h.existingAdd)
	g.POST("/check", h.existingCheck)
	g.POST("/file", h.existingFile)
	g.GET("/template", h.existingTemplate)
}
