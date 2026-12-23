package financeadmin

// The account statement and the all-branches document: reports/statement-pdf.ts and
// reports/overall-pdf.ts, over the same ledger the money screen reads.

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/opsscope"
	"github.com/softmato/hostelpalika/server/internal/modules/reports"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/export"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/money"
	"github.com/softmato/hostelpalika/server/internal/platform/pdf"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

func (h *Handler) registerReportPDFs(v1 *gin.RouterGroup) {
	v1.GET("/hostel-admin/reports/statement/pdf", h.statementPDF)
	v1.GET("/hostel-admin/reports/overall/pdf", h.overallPDF)
}

// ---- the statement ----

type stLine struct {
	amount      int64
	at          time.Time
	kind        string // credit | debit | transfer
	particulars string
}

type stMonth struct {
	credit, debit int64
	month         string
}

type stStaff struct {
	given, left, pending, spent int64
	name                        string
}

type hostelStatement struct {
	closing, opening int64
	from, to         string
	lines            []stLine
	months           []stMonth
	staff            []stStaff
	credit, debit    int64
}

type ledgerDoc struct {
	Entries []struct {
		CreatedAt    *string `json:"createdAt"`
		Month        *string `json:"month"`
		PaidAmount   float64 `json:"paidAmount"`
		PaidDate     *string `json:"paidDate"`
		ResidentName string  `json:"residentName"`
	} `json:"entries"`
	Expenses []struct {
		Amount        float64                         `json:"amount"`
		CashStatus    *string                         `json:"cashStatus"`
		CashTo        *struct{ Name, UserID string }  `json:"cashTo"`
		CategoryLabel string                          `json:"categoryLabel"`
		Payer         string                          `json:"payer"`
		RecordedBy    struct{ ID, Name, Role string } `json:"recordedBy"`
		SalaryFor     *struct{ Name string }          `json:"salaryFor"`
		SpentOn       string                          `json:"spentOn"`
		Status        string                          `json:"status"`
		What          string                          `json:"what"`
	} `json:"expenses"`
	OpeningBalance *struct {
		Amount float64 `json:"amount"`
		AsOf   string  `json:"asOf"`
	} `json:"openingBalance"`
	Adjustments []struct {
		Amount float64 `json:"amount"`
		At     string  `json:"at"`
		Reason string  `json:"reason"`
	} `json:"adjustments"`
	Truncated bool `json:"truncated"`
}

func parseInstant(s *string) *time.Time {
	if s == nil || *s == "" {
		return nil
	}
	for _, layout := range []string{time.RFC3339Nano, "2006-01-02T15:04:05-07:00"} {
		if t, err := time.Parse(layout, *s); err == nil {
			return &t
		}
	}
	return nil
}

// nepalNoon is the spending day at noon in Nepal.
func nepalNoon(day string) *time.Time {
	d := day + "T12:00:00+05:45"
	return parseInstant(&d)
}

func jsRound(v float64) int64 { return int64(math.Floor(v + 0.5)) }

func rupees(v int64) string {
	a := v
	if a < 0 {
		a = -a
	}
	if v < 0 {
		return "-Rs " + money.GroupIN(a)
	}
	return "Rs " + money.GroupIN(a)
}

func signedAmount(l stLine) int64 {
	switch l.kind {
	case "credit":
		return l.amount
	case "debit":
		return -l.amount
	}
	return 0
}

func ledgerLines(l *ledgerDoc) []stLine {
	var lines []stLine
	for _, e := range l.Entries {
		at := parseInstant(e.PaidDate)
		if at == nil {
			at = parseInstant(e.CreatedAt)
		}
		if e.PaidAmount > 0 && at != nil {
			what := "One-off charge"
			if e.Month != nil && *e.Month != "" {
				what = bs.FormatPeriod(*e.Month) + " rent"
			}
			who := strings.TrimSpace(e.ResidentName)
			if who == "" {
				who = "a resident"
			}
			lines = append(lines, stLine{jsRound(e.PaidAmount), *at, "credit", what + " - " + who})
		}
	}
	if b := l.OpeningBalance; b != nil && b.Amount != 0 {
		d := b.AsOf + "T00:00:00+05:45"
		if at := parseInstant(&d); at != nil {
			kind := "credit"
			if b.Amount < 0 {
				kind = "debit"
			}
			lines = append(lines, stLine{jsRound(math.Abs(b.Amount)), *at, kind, "Opening bank balance"})
		}
	}
	// The owner's corrections to the balance, at the minute they were made.
	for _, a := range l.Adjustments {
		if at := parseInstant(&a.At); at != nil && a.Amount != 0 {
			kind := "credit"
			if a.Amount < 0 {
				kind = "debit"
			}
			lines = append(lines, stLine{jsRound(math.Abs(a.Amount)), *at, kind, "Balance adjustment - " + a.Reason})
		}
	}
	for _, x := range l.Expenses {
		at := nepalNoon(x.SpentOn)
		if x.Status != "RECORDED" || x.Amount <= 0 || at == nil || x.CashStatus != nil && *x.CashStatus == "DECLINED" {
			continue
		}
		amount := jsRound(x.Amount)
		if x.CashTo != nil {
			waiting := ""
			if x.CashStatus != nil && *x.CashStatus == "PENDING" {
				waiting = ", not confirmed yet"
			}
			lines = append(lines, stLine{amount, *at, "transfer", "Cash to " + x.CashTo.Name + " - " + rupees(amount) + " (staff cash" + waiting + ")"})
			continue
		}
		what := strings.TrimSpace(x.What)
		label := x.CategoryLabel
		if what != "" {
			label += " - " + what
		}
		salary := ""
		if x.SalaryFor != nil {
			salary = " (" + x.SalaryFor.Name + ")"
		}
		by := ""
		if x.Payer == "STAFF" {
			n := x.RecordedBy.Name
			if n == "" {
				n = "staff"
			}
			by = " - by " + n
		}
		lines = append(lines, stLine{amount, *at, "debit", label + salary + by})
	}
	sort.SliceStable(lines, func(i, j int) bool { return lines[i].at.Before(lines[j].at) })
	return lines
}

func staffCashLines(l *ledgerDoc, start, end time.Time) []stStaff {
	type box struct {
		stStaff
		total int64
	}
	boxes := map[string]*box{}
	var order []string
	get := func(id, name string) *box {
		if b, ok := boxes[id]; ok {
			return b
		}
		b := &box{stStaff: stStaff{name: name}}
		boxes[id] = b
		order = append(order, id)
		return b
	}
	for _, x := range l.Expenses {
		at := nepalNoon(x.SpentOn)
		if x.Status != "RECORDED" || at == nil || !at.Before(end) {
			continue
		}
		in := !at.Before(start)
		amount := jsRound(x.Amount)
		declined := x.CashStatus != nil && *x.CashStatus == "DECLINED"
		if x.CashTo != nil && !declined {
			b := get(x.CashTo.UserID, x.CashTo.Name)
			if x.CashStatus != nil && *x.CashStatus == "ACCEPTED" {
				b.total += amount
				if in {
					b.given += amount
				}
			} else if in {
				b.pending += amount
			}
		} else if x.Payer == "STAFF" && x.RecordedBy.Role == "WARDEN" {
			n := x.RecordedBy.Name
			if n == "" {
				n = "Warden"
			}
			b := get(x.RecordedBy.ID, n)
			b.total -= amount
			if in {
				b.spent += amount
			}
		}
	}
	out := make([]stStaff, 0, len(order))
	for _, id := range order {
		b := boxes[id]
		b.left = b.total
		out = append(out, b.stStaff)
	}
	sort.SliceStable(out, func(i, j int) bool { return strings.ToLower(out[i].name) < strings.ToLower(out[j].name) })
	return out
}

func buildStatement(l *ledgerDoc, from, to string) (*hostelStatement, error) {
	first, last := from, to
	if from > to {
		first, last = to, from
	}
	fb, err := bs.PeriodBounds(first)
	if err != nil {
		return nil, err
	}
	lb, err := bs.PeriodBounds(last)
	if err != nil {
		return nil, err
	}
	start, end := fb.Start, lb.End
	all := ledgerLines(l)
	st := &hostelStatement{from: first, to: last, lines: []stLine{}}
	byMonth := map[string]*stMonth{}
	for _, ln := range all {
		if ln.at.Before(start) {
			st.opening += signedAmount(ln)
			continue
		}
		if ln.at.Before(end) {
			st.lines = append(st.lines, ln)
		}
	}
	for _, ln := range st.lines {
		if ln.kind == "transfer" {
			continue
		}
		m, _ := bs.PeriodOf(ln.at)
		row := byMonth[m]
		if row == nil {
			row = &stMonth{month: m}
			byMonth[m] = row
		}
		if ln.kind == "credit" {
			st.credit += ln.amount
			row.credit += ln.amount
		} else {
			st.debit += ln.amount
			row.debit += ln.amount
		}
	}
	for _, r := range byMonth {
		st.months = append(st.months, *r)
	}
	sort.Slice(st.months, func(i, j int) bool { return st.months[i].month < st.months[j].month })
	st.closing = st.opening + st.credit - st.debit
	st.staff = staffCashLines(l, start, end)
	return st, nil
}

var stMargin = 52.0

func rangeTitle(s *hostelStatement) string {
	from := bs.FormatPeriod(s.from)
	if s.from == s.to {
		return from
	}
	return from + " to " + bs.FormatPeriod(s.to)
}

// drawStatement paints the statement onto d in the receipt's layout, its first
// page being the page d is on: the totals first, then every line, then the
// month-by-month and staff cash tables.
func drawStatement(d *pdf.Doc, s *hostelStatement, hostelName string, generated time.Time) {
	clean := export.Sanitize
	var f *pdf.Form
	if d.Head() != nil {
		// The letterhead names the hostel already; the heading says what is covered.
		clean = func(s string) string { return s }
		f = pdf.NewForm(d, stMargin, "Statement", strings.ReplaceAll(rangeTitle(s), " BS", ""))
		f.Gap(-6)
		f.Tiles(pdf.Field{Label: "Opening balance", Value: rupees(s.opening)}, pdf.Field{Label: "Money in", Value: rupees(s.credit)},
			pdf.Field{Label: "Money out", Value: rupees(s.debit)}, pdf.Field{Label: "Closing balance", Value: rupees(s.closing), Big: true})
	} else {
		name := strings.TrimSpace(clean(hostelName))
		if name == "" {
			name = "Your hostel"
		}
		f = pdf.NewForm(d, stMargin, "Statement", name)
		f.Section("Summary")
		f.Fields(true, pdf.Field{Label: "Period", Value: rangeTitle(s)})
		f.Fields(false, pdf.Field{Label: "Opening balance", Value: rupees(s.opening)}, pdf.Field{Label: "Closing balance", Value: rupees(s.closing), Big: true})
		f.Fields(false, pdf.Field{Label: "Money in", Value: rupees(s.credit)}, pdf.Field{Label: "Money out", Value: rupees(s.debit)})
	}
	f.Section("Transactions")
	t := f.Table(pdf.Column{Label: "S.N.", Weight: 26}, pdf.Column{Label: "Date (BS)", Weight: 104}, pdf.Column{Label: "Particulars", Weight: 169},
		pdf.Column{Label: "Money out", Weight: 70, Right: true}, pdf.Column{Label: "Money in", Weight: 70, Right: true}, pdf.Column{Label: "Balance", Weight: 75, Right: true})
	t.Row("", "", "Balance brought forward", "", "", rupees(s.opening))
	balance := s.opening
	for i, ln := range s.lines {
		balance += signedAmount(ln)
		debit, credit := "", ""
		switch ln.kind {
		case "credit":
			credit = rupees(ln.amount)
		case "debit":
			debit = rupees(ln.amount)
		}
		t.Row(fmt.Sprint(i+1), strings.TrimSuffix(bs.FormatDate(ln.at), " BS"), clean(ln.particulars), debit, credit, rupees(balance))
	}
	if len(s.lines) == 0 {
		f.Note("No money moved in this period.")
	}
	t.Total("", "", "Total", rupees(s.debit), rupees(s.credit), rupees(s.closing))
	if len(s.months) > 1 {
		f.Section("Month by month")
		mt := f.Table(pdf.Column{Label: "Month", Weight: 3}, pdf.Column{Label: "Money out", Weight: 2, Right: true}, pdf.Column{Label: "Money in", Weight: 2, Right: true}, pdf.Column{Label: "Left", Weight: 2, Right: true})
		for _, m := range s.months {
			mt.Row(strings.TrimSuffix(bs.FormatPeriod(m.month), " BS"), rupees(m.debit), rupees(m.credit), rupees(m.credit-m.debit))
		}
	}
	if len(s.staff) > 0 {
		f.Section("Staff cash")
		st := f.Table(pdf.Column{Label: "Warden", Weight: 3.4}, pdf.Column{Label: "Given", Weight: 1.6, Right: true}, pdf.Column{Label: "Spent", Weight: 1.6, Right: true}, pdf.Column{Label: "Left with them", Weight: 2, Right: true})
		for _, l := range s.staff {
			waiting := ""
			if l.pending > 0 {
				waiting = " (" + rupees(l.pending) + " not confirmed)"
			}
			left := rupees(l.left)
			if l.left < 0 {
				left = "Hostel owes " + rupees(-l.left)
			}
			st.Row(clean(l.name+waiting), rupees(l.given), rupees(l.spent), left)
		}
	}
	f.Finish(clean("Made " + bs.FormatHostelDateTime(generated, "") + " from live records."))
}

func statementFilename(from, to string) string {
	if from == to {
		return "statement-" + from + ".pdf"
	}
	return "statement-" + from + "-to-" + to + ".pdf"
}

func (h *Handler) loadLedger(ctx context.Context, hostel bson.ObjectID, asker string, mineOnly bool) (*ledgerDoc, error) {
	m, err := h.ledger(ctx, hostel, asker, mineOnly)
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(m)
	if err != nil {
		return nil, err
	}
	var l ledgerDoc
	return &l, json.Unmarshal(raw, &l)
}

func sendPDF(c *gin.Context, body []byte, name string) {
	c.Header("cache-control", "no-store")
	c.Header("content-disposition", `attachment; filename="`+name+`"`)
	c.Data(200, "application/pdf", body)
}

func (h *Handler) statementPDF(c *gin.Context) {
	p, err := h.Guards.RequireHostelCapability(c, "viewPayments")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	q := valid.Query(c)
	var is valid.Issues
	for _, k := range []string{"from", "to"} {
		if v, ok := q[k]; ok {
			if _, _, good := bs.PeriodParts(v); !good {
				is.Add(k, "Use a BS month, YYYY-MM.")
			}
		}
	}
	if err := is.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	hostel, err := opsscope.HostelID(p, q["hostelId"])
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	now := time.Now()
	thisMonth, _ := bs.PeriodOf(now)
	from, to := q["from"], q["to"]
	if from == "" {
		from = thisMonth
	}
	if to == "" {
		to = from
	}
	ledger, err := h.loadLedger(c, hostel, p.UserID, p.Role != authz.HostelAdmin)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var row struct {
		Name string `bson:"name"`
	}
	_ = h.DB.Collection("hostels").FindOne(c, bson.D{{Key: "_id", Value: hostel}}, options.FindOne().SetProjection(bson.D{{Key: "name", Value: 1}})).Decode(&row)
	st, err := buildStatement(ledger, from, to)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	d := pdf.New()
	d.SetHead(pdf.HeadFor(c, hostel))
	name := strings.TrimSpace(export.Sanitize(row.Name))
	if name == "" {
		name = "Your hostel"
	}
	d.SetMeta(name+" - statement "+rangeTitle(st), "HostelPalika", "HostelPalika")
	drawStatement(d, st, row.Name, now)
	body, err := d.Bytes()
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	sendPDF(c, body, statementFilename(st.from, st.to))
}

// ---- all branches ----

type overallFigures struct {
	closing, collected, due, moneyIn, moneyOut, residents, staffCash int64
	isBranch                                                         bool
	name                                                             string
}

type overallColumn struct {
	head  string
	money bool
	value func(overallFigures) int64
}

var overallColumns = map[string][]overallColumn{
	"report": {
		{"Residents", false, func(r overallFigures) int64 { return r.residents }},
		{"Collected", true, func(r overallFigures) int64 { return r.collected }},
		{"Due", true, func(r overallFigures) int64 { return r.due }},
		{"Spent", true, func(r overallFigures) int64 { return r.moneyOut }},
		{"Staff cash", true, func(r overallFigures) int64 { return r.staffCash }},
	},
	"statement": {
		{"Money in", true, func(r overallFigures) int64 { return r.moneyIn }},
		{"Money out", true, func(r overallFigures) int64 { return r.moneyOut }},
		{"Net", true, func(r overallFigures) int64 { return r.moneyIn - r.moneyOut }},
		{"Staff cash", true, func(r overallFigures) int64 { return r.staffCash }},
		{"Balance", true, func(r overallFigures) int64 { return r.closing }},
	},
}

func overallTable(kind string, rows []overallFigures) (headers []string, body [][]string, total []string) {
	cols := overallColumns[kind]
	show := func(m bool, v int64) string {
		if m {
			return rupees(v)
		}
		return money.GroupIN(v)
	}
	headers = []string{"Branch"}
	total = []string{fmt.Sprintf("All %d branches", len(rows))}
	for _, c := range cols {
		headers = append(headers, c.head)
		var sum int64
		for _, r := range rows {
			sum += c.value(r)
		}
		total = append(total, show(c.money, sum))
	}
	for _, r := range rows {
		name := r.name
		if !r.isBranch {
			name += " (main)"
		}
		line := []string{name}
		for _, c := range cols {
			line = append(line, show(c.money, c.value(r)))
		}
		body = append(body, line)
	}
	return
}

func (h *Handler) overallPDF(c *gin.Context) {
	p, err := h.Guards.RequireHostelAdmin(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	q := valid.Query(c)
	raw := map[string]any{}
	for k, v := range q {
		raw[k] = v
	}
	f := valid.NewForm(raw)
	def := "report"
	kind, _ := f.Enum("kind", true, &def, "report", "statement")
	f.Str("month", valid.S{Opt: true, Trim: true})
	f.Str("hostels", valid.S{Opt: true, Trim: true})
	if err := f.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	now := time.Now()
	current, _ := bs.PeriodOf(now)
	month := valid.Trim(q["month"])
	if !(bs.IsBsPeriod(month) && month <= current) {
		month = current
	}
	branches, err := h.Branches.BranchFigures(c, p)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	// `hostels=a,b`: only the branches the owner picked, and only ones they run.
	if pick := valid.Trim(q["hostels"]); pick != "" {
		want := strings.Split(pick, ",")
		kept := branches[:0]
		for _, b := range branches {
			if slices.Contains(want, b.ID) {
				kept = append(kept, b)
			}
		}
		if len(kept) == 0 {
			httpx.Fail(c, httpx.NewError(400, "VALIDATION_ERROR", "Pick at least one of your hostels.", nil)) // same as the TS route
			return
		}
		branches = kept
	}
	var figures []overallFigures
	var parts [][]byte
	for _, b := range branches {
		id, err := bson.ObjectIDFromHex(b.ID)
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		ledger, err := h.loadLedger(c, id, p.UserID, false)
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		st, err := buildStatement(ledger, month, month)
		if err != nil {
			httpx.Fail(c, err)
			return
		}
		var staffCash int64
		for _, l := range st.staff {
			staffCash += l.left
		}
		collected, due := b.Collected, b.Due
		if kind == "report" {
			scoped := *p
			scoped.HostelIDs = []string{b.ID}
			report, err := h.Reports.PerformanceFor(c, &scoped, month)
			if err != nil {
				httpx.Fail(c, err)
				return
			}
			fin, _ := report.Get("finance")
			if fm, ok := fin.(interface{ Get(string) (any, bool) }); ok {
				if v, ok := fm.Get("collected"); ok {
					collected = jsRound(toFloat(v))
				}
				if v, ok := fm.Get("outstanding"); ok {
					due = jsRound(toFloat(v))
				}
			}
			body, _, err := reports.RenderPerformancePDF(report, export.HeadFor(c, b.ID))
			if err != nil {
				httpx.Fail(c, err)
				return
			}
			parts = append(parts, body)
		} else {
			d := pdf.New()
			d.SetHead(export.HeadFor(c, b.ID))
			drawStatement(d, st, b.Name, now)
			body, err := d.Bytes()
			if err != nil {
				httpx.Fail(c, err)
				return
			}
			parts = append(parts, body)
		}
		figures = append(figures, overallFigures{closing: st.closing, collected: collected, due: due, isBranch: b.IsBranch, moneyIn: st.credit, moneyOut: st.debit, name: b.Name, residents: b.Residents, staffCash: staffCash})
	}
	headers, rows, total := overallTable(kind, figures)
	d := pdf.New()
	d.SetHead(export.HeadFor(c, p.HostelIDs...))
	drawOverallCover(d, kind, month, headers, rows, total, now)
	for _, part := range parts {
		d.AppendPDF(part)
	}
	body, err := d.Bytes()
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	sendPDF(c, body, "all-branches-"+kind+"-"+month+".pdf")
}

func toFloat(v any) float64 {
	switch n := v.(type) {
	case int:
		return float64(n)
	case int32:
		return float64(n)
	case int64:
		return float64(n)
	case float64:
		return n
	}
	return 0
}

func drawOverallCover(d *pdf.Doc, kind, month string, headers []string, rows [][]string, total []string, generated time.Time) {
	title := "All branches report"
	if kind != "report" {
		title = "All branches statement"
	}
	period := bs.FormatPeriod(month)
	d.SetMeta("HostelPalika - all branches "+kind+" "+period, "HostelPalika", "HostelPalika")
	clean := export.Sanitize
	if d.Head() != nil {
		clean = func(s string) string { return s }
	}
	f := pdf.NewForm(d, stMargin, title, fmt.Sprintf("%s - %d branches", strings.TrimSuffix(period, " BS"), len(rows)))
	f.Section("Branches")
	cols := []pdf.Column{{Label: headers[0], Weight: 2.4}}
	for _, h := range headers[1:] {
		cols = append(cols, pdf.Column{Label: h, Weight: 1, Right: true})
	}
	t := f.Table(cols...)
	for _, cells := range rows {
		cells[0] = clean(cells[0])
		t.Row(cells...)
	}
	t.Total(total...)
	f.Gap(8)
	f.Note("Each branch's own pages follow, in this order.")
	f.Finish(clean("Made " + bs.FormatHostelDateTime(generated, "") + " from live records."))
}
