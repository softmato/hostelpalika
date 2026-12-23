package reports

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/softmato/hostelpalika/server/internal/modules/finance"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/export"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/money"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/pdf"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
)

const (
	pdfGutter = 14.0
	pdfRow    = 18.0
	pageRight = pdf.PageWidth - 52.0
	pageLeft  = 52.0
)

// perfReport reads the same payload the screen gets, so the two cannot disagree.
type perfReport struct {
	GeneratedAt time.Time `json:"generatedAt"`
	HostelName  string    `json:"hostelName"`
	Period      struct {
		End           time.Time `json:"end"`
		IsCurrent     bool      `json:"isCurrent"`
		Month         string    `json:"month"`
		PreviousMonth string    `json:"previousMonth"`
		Start         time.Time `json:"start"`
	} `json:"period"`
	Finance struct {
		Billed             float64  `json:"billed"`
		Collected          float64  `json:"collected"`
		CollectionRate     *float64 `json:"collectionRate"`
		Outstanding        float64  `json:"outstanding"`
		OutstandingAllTime float64  `json:"outstandingAllTime"`
		PendingProofs      float64  `json:"pendingProofs"`
		Previous           struct {
			Collected      float64  `json:"collected"`
			CollectionRate *float64 `json:"collectionRate"`
		} `json:"previous"`
		Methods []struct {
			Count  float64 `json:"count"`
			Method string  `json:"method"`
		} `json:"methods"`
		Trend []perfPoint `json:"trend"`
	} `json:"finance"`
	Residents struct {
		MovedIn  int64 `json:"movedIn"`
		MovedOut int64 `json:"movedOut"`
		Now      struct {
			Active    int64 `json:"active"`
			Pending   int64 `json:"pending"`
			Suspended int64 `json:"suspended"`
			Total     int64 `json:"total"`
		} `json:"now"`
		Tonight struct {
			Inside      float64 `json:"inside"`
			NotAnswered float64 `json:"notAnswered"`
			Outside     float64 `json:"outside"`
		} `json:"tonight"`
	} `json:"residents"`
	Beds struct {
		OccupancyRate *float64 `json:"occupancyRate"`
		Occupied      float64  `json:"occupied"`
		Total         float64  `json:"total"`
		Vacant        float64  `json:"vacant"`
	} `json:"beds"`
	Listing struct {
		Appearances        perfCompare `json:"appearances"`
		Inquiries          perfCompare `json:"inquiries"`
		InquiriesConverted float64     `json:"inquiriesConverted"`
		Rating             struct {
			Average      *float64 `json:"average"`
			NewThisMonth int64    `json:"newThisMonth"`
			Total        float64  `json:"total"`
		} `json:"rating"`
		Views    perfCompare `json:"views"`
		Visitors perfCompare `json:"visitors"`
	} `json:"listing"`
	Operations struct {
		Complaints struct {
			Open, PastSla, Raised, Resolved float64
		} `json:"complaints"`
		Repairs struct {
			Completed, Open, Raised float64
		} `json:"repairs"`
	} `json:"operations"`
	MoneyOut *perfMoneyOut `json:"moneyOut"`
	Details  *perfDetails  `json:"details"`
}

type perfPoint struct {
	Billed         float64  `json:"billed"`
	Collected      float64  `json:"collected"`
	CollectionRate *float64 `json:"collectionRate"`
	Month          string   `json:"month"`
}

type perfCompare struct {
	Current  float64 `json:"current"`
	Previous float64 `json:"previous"`
}

type perfMoneyOut struct {
	ByCategory []struct {
		Amount float64 `json:"amount"`
		Label  string  `json:"label"`
	} `json:"byCategory"`
	Out  float64 `json:"out"`
	Rows []struct {
		Amount float64 `json:"amount"`
		CashTo *struct {
			Name string `json:"name"`
		} `json:"cashTo"`
		CashStatus    string  `json:"cashStatus"`
		CategoryLabel string  `json:"categoryLabel"`
		PaidBy        string  `json:"paidBy"`
		SpentOn       string  `json:"spentOn"`
		What          *string `json:"what"`
		RecordedBy    struct {
			Name string `json:"name"`
		} `json:"recordedBy"`
	} `json:"rows"`
	Staff []struct {
		Given   float64 `json:"given"`
		Left    float64 `json:"left"`
		Name    string  `json:"name"`
		Pending float64 `json:"pending"`
		Spent   float64 `json:"spent"`
	} `json:"staff"`
}

func pdfRupees(v float64) string { return "Rs " + pdfCount(v) }
func pdfCount(v float64) string  { return money.GroupIN(int64(plans.JSRound(v))) }
func pdfSigned(v float64) string {
	if plans.JSRound(v) < 0 {
		return "-" + pdfRupees(-v)
	}
	return pdfRupees(v)
}

func pdfPlural(v float64, noun string) string {
	if v == 1 {
		return pdfCount(v) + " " + noun
	}
	return pdfCount(v) + " " + noun + "s"
}

func pdfPercent(v *float64) string {
	if v == nil {
		return "-"
	}
	return fmt.Sprintf("%d%%", int64(plans.JSRound(*v)))
}

// changeLabel is `+12%`, `-8%`, `New`, or a dash with nothing either side.
func changeLabel(current, previous float64) string {
	if previous == 0 {
		if current == 0 {
			return "-"
		}
		return "New"
	}
	delta := int64(plans.JSRound((current - previous) / previous * 100))
	switch {
	case delta == 0:
		return "No change"
	case delta > 0:
		return fmt.Sprintf("+%d%%", delta)
	}
	return fmt.Sprintf("%d%%", delta)
}

func periodName(month string) string {
	if name := strings.TrimSuffix(bs.FormatPeriod(month), " BS"); name != "" {
		return name
	}
	return month
}

func monthOnly(month string) string {
	if _, m, ok := bs.PeriodParts(month); ok {
		return bs.MonthName(m)
	}
	return month
}

func rangeLabel(start, end time.Time) string {
	from, ferr := bs.ToBs(start)
	to, terr := bs.ToBs(end)
	if ferr != nil || terr != nil {
		return ""
	}
	toName := fmt.Sprintf("%s %d BS", bs.MonthName(to.Month), to.Year)
	if from.Month == to.Month && from.Year == to.Year {
		return fmt.Sprintf("%d - %d %s", from.Day, to.Day, toName)
	}
	return fmt.Sprintf("%d %s - %d %s", from.Day, bs.MonthName(from.Month), to.Day, toName)
}

func methodLabel(method string) string {
	switch method {
	case "BANK_TRANSFER":
		return "Bank"
	case "CASH":
		return "Cash"
	case "ESEWA":
		return "eSewa"
	case "FONEPAY":
		return "Fonepay"
	case "KHALTI":
		return "Khalti"
	}
	return human(method)
}

// human is a stored code as words: IN_PROGRESS reads "In progress".
func human(code string) string {
	if code == "" {
		return "-"
	}
	words := strings.Split(strings.ToLower(code), "_")
	if words[0] != "" {
		words[0] = strings.ToUpper(words[0][:1]) + words[0][1:]
	}
	return strings.Join(words, " ")
}

// owedCell leaves a settled bill quiet, so the ones still owed stand out.
func owedCell(v float64) string {
	if v <= 0 {
		return "-"
	}
	return pdfRupees(v)
}

type perfPen struct{ *pdf.Cursor }

// accent is the hostel's theme colour under its letterhead, else the platform green.
func (p perfPen) accent() pdf.RGB {
	if h := p.Doc.Head(); h != nil {
		return h.Accent
	}
	return inkAccent
}

// cleaner keeps Unicode under a letterhead (Inter, Mukta); the standard fonts cannot draw it.
func cleaner(d *pdf.Doc) func(string) string {
	if d.Head() != nil {
		return func(s string) string { return s }
	}
	return export.Sanitize
}

var (
	inkMuted, inkLabel, inkAccent, inkRule = pdf.ColorMuted, pdf.ColorLabel, pdf.ColorAccent, pdf.ColorRule
	inkRuleStrong, inkText                 = pdf.ColorRuleStrong, pdf.ColorText
	// The track's rule colour at 35% over white paper; the helper draws no opacity.
	inkTrack = pdf.RGB{R: 0.948, G: 0.944, B: 0.936}
)

func (p perfPen) fitted(font pdf.Font, text string, size, width float64) float64 {
	for size > 7 && p.Doc.Width(text, font, size) > width {
		size -= 0.5
	}
	return size
}

func (p perfPen) at(x float64, value string, s pdf.Style) float64 {
	return p.Text(pdf.AtX, x, value, s)
}

func (p perfPen) rightAt(edge float64, value string, s pdf.Style) {
	p.Text(pdf.AtX, edge-p.Width(value, s), value, s)
}

func (p perfPen) hair(y, from, to float64) { p.Doc.Line(from, y, to, y, 0.6, inkRule) }

// label names a chart or bar above it.
func (p perfPen) label(v string) {
	p.at(pageLeft, v, pdf.Style{Font: pdf.Bold, Size: 9})
	p.Down(pdf.SpaceTight)
}

// section is the receipt's shaded band; the eyebrow names the part of the report.
func (p perfPen) section(eyebrow, title, note string) {
	pdf.Band(p.Doc, pageLeft, pageRight, p.Top(), title, note)
	p.Down(30)
}

type perfFigure struct {
	label, sub, value string
	alert             bool // red: money still to come in
}

func (p perfPen) figures(figures []perfFigure) {
	n := float64(len(figures))
	width := (pdf.ContentWidth - pdfGutter*(n-1)) / n
	top := p.Top()
	for i, f := range figures {
		x := pageLeft + float64(i)*(width+pdfGutter)
		p.To(top)
		p.at(x, f.label, pdf.Style{Size: 9})
		p.Down(19)
		ink := inkText
		if f.alert {
			ink = pdf.Red
		}
		p.at(x, f.value, pdf.Style{Color: &ink, Font: pdf.Bold, Size: p.fitted(pdf.Bold, f.value, 16, width-4)})
		p.Down(15)
		p.at(x, f.sub, pdf.Style{Color: &inkMuted, Size: p.fitted(pdf.Regular, f.sub, pdf.SizeFootnote, width-4)})
		if i > 0 {
			lineX := x - pdfGutter/2
			p.Doc.Line(lineX, top+8, lineX, top-44, 0.6, inkRule)
		}
	}
	p.To(top - 44 - pdf.SpaceTight)
}

type perfColumn struct {
	label string
	width float64
	right bool
}

type perfRow struct {
	cells  []string
	strong bool
}

func (p perfPen) table(columns []perfColumn, rows []perfRow) {
	total := 0.0
	for _, c := range columns {
		total += c.width
	}
	scale := pdf.ContentWidth / total
	lefts, rights := make([]float64, len(columns)), make([]float64, len(columns))
	x := pageLeft
	for i, c := range columns {
		lefts[i] = x
		x += c.width * scale
		rights[i] = x
	}
	head := pdf.Style{Font: pdf.Bold, Size: 9}
	for i, c := range columns {
		label := c.label
		if c.right {
			p.rightAt(rights[i], label, head)
		} else {
			p.at(lefts[i], label, head)
		}
	}
	p.Doc.Line(pageLeft, p.Top()-6, pageRight, p.Top()-6, 0.8, pdf.Ink)
	p.Down(pdfRow)
	for _, r := range rows {
		for i, cell := range r.cells {
			c := columns[i]
			font := pdf.Regular
			switch {
			case r.strong:
				font = pdf.Bold
			}
			if c.right {
				p.rightAt(rights[i], cell, pdf.Style{Font: font})
			} else {
				p.at(lefts[i], cell, pdf.Style{Font: font})
			}
		}
		p.Doc.Line(pageLeft, p.Top()-6, pageRight, p.Top()-6, 0.5, pdf.RowRule)
		p.Down(pdfRow)
	}
}

func (p perfPen) pair(left, right float64, label, value string) {
	p.at(left, label, pdf.Style{Size: 9})
	p.rightAt(right, value, pdf.Style{Font: pdf.Bold})
}

type perfPart struct {
	color pdf.RGB
	label string
	value float64
}

func (p perfPen) splitBar(parts []perfPart, total float64) {
	const height = 9.0
	y := p.Top() - height
	p.Doc.Rect(pageLeft, y, pdf.ContentWidth, height, nil, 0, &inkTrack)
	if total > 0 {
		x := pageLeft
		for i := range parts {
			if width := math.Max(parts[i].value, 0) / total * pdf.ContentWidth; width > 0 {
				p.Doc.Rect(x, y, width, height, nil, 0, &parts[i].color)
				x += width
			}
		}
	}
	p.Down(height + 14)
	x := pageLeft
	for i := range parts {
		p.Doc.Rect(x, p.Top()-0.5, 7, 7, nil, 0, &parts[i].color)
		x += 11
		x += p.at(x, parts[i].label, pdf.Style{Color: &inkMuted, Size: pdf.SizeLabel}) + 6
		x += p.at(x, pdfCount(parts[i].value), pdf.Style{Font: pdf.Bold, Size: pdf.SizeLabel}) + 18
	}
	p.Down(pdf.SpaceLine)
}

func (p perfPen) trendChart(trend []perfPoint) {
	const height = 150.0
	top := p.Top()
	base := top - height
	peak := 0.0
	for _, t := range trend {
		peak = math.Max(peak, math.Max(t.Billed, t.Collected))
	}
	if peak <= 0 {
		p.at(pageLeft, "Nothing was billed in these six months.", pdf.Style{Color: &inkMuted})
		p.Down(pdf.SpaceBlock)
		return
	}
	p.hair(top, pageLeft, pageRight)
	p.To(top + 4)
	p.rightAt(pageRight, pdfRupees(peak), pdf.Style{Color: &inkMuted, Size: pdf.SizeFootnote})
	accent := p.accent()
	group := pdf.ContentWidth / float64(len(trend))
	bar := math.Min(22, group*0.26)
	for i, t := range trend {
		centre := pageLeft + group*float64(i) + group/2
		if h := t.Billed / peak * (height - 8); h > 0 {
			p.Doc.Rect(centre-bar-1.5, base, bar, h, nil, 0, &inkRule)
		}
		if h := math.Min(t.Collected, peak) / peak * (height - 8); h > 0 {
			p.Doc.Rect(centre+1.5, base, bar, h, nil, 0, &accent)
		}
		p.To(base - 13)
		label := monthOnly(t.Month)
		font, color := pdf.Regular, &inkMuted
		if i == len(trend)-1 {
			font, color = pdf.Bold, &inkText
		}
		p.at(centre-p.Doc.Width(label, font, pdf.SizeLabel)/2, label, pdf.Style{Color: color, Font: font, Size: pdf.SizeLabel})
	}
	p.Doc.Line(pageLeft, base, pageRight, base, 0.8, inkRuleStrong)
	p.To(base - 13 - pdf.SpaceLine)
	x := pageLeft
	for _, key := range []perfPart{{color: inkRule, label: "Billed"}, {color: accent, label: "Collected"}} {
		p.Doc.Rect(x, p.Top()-0.5, 7, 7, nil, 0, &key.color)
		x += 11 + p.at(x+11, key.label, pdf.Style{Color: &inkMuted, Size: pdf.SizeLabel}) + 18
	}
	p.Down(pdf.SpaceLine + 6)
}

func (p perfPen) masthead(r *perfReport, hostel string) {
	span := rangeLabel(r.Period.Start, r.Period.End)
	if r.Period.IsCurrent {
		span += " (so far)"
	}
	if p.Doc.Head() != nil {
		f := pdf.NewForm(p.Doc, pageLeft, "Monthly report", periodName(r.Period.Month))
		f.Gap(-10)
		f.Note(span)
		p.To(f.Y - 8)
		return
	}
	f := pdf.NewForm(p.Doc, pageLeft, "Monthly report", hostel)
	f.Fields(false, pdf.Field{Label: "Month", Value: periodName(r.Period.Month)}, pdf.Field{Label: "Covers", Value: span})
	p.To(f.Y - 6)
}

func (p perfPen) runningHeader(r *perfReport, hostel string) {
	p.To(pdf.RunningHead(p.Doc, pageLeft, pageRight, runningTitle(p.Doc, r, hostel)))
}

// runningTitle names the later pages; under a letterhead the hostel is already there.
func runningTitle(d *pdf.Doc, r *perfReport, hostel string) string {
	if d.Head() != nil {
		return "Monthly report · " + periodName(r.Period.Month)
	}
	return export.Sanitize(hostel + " - " + periodName(r.Period.Month))
}

func (p perfPen) moneyPage(r *perfReport) {
	f := &r.Finance
	month, previous := monthOnly(r.Period.Month), monthOnly(r.Period.PreviousMonth)
	collectedSub := "Nothing billed yet"
	if f.Billed > 0 {
		collectedSub = pdfPercent(f.CollectionRate) + " of " + pdfRupees(f.Billed)
	}
	p.figures([]perfFigure{
		{label: "Collected", sub: collectedSub, value: pdfRupees(f.Collected)},
		{label: "Still owed", sub: "For " + month, value: pdfRupees(f.Outstanding), alert: f.Outstanding > 0},
		{label: "Residents", sub: fmt.Sprintf("%d in, %d out in %s", r.Residents.MovedIn, r.Residents.MovedOut, month), value: pdfCount(float64(r.Residents.Now.Total))},
		{label: "Beds full", sub: pdfCount(r.Beds.Occupied) + " of " + pdfCount(r.Beds.Total) + " beds", value: pdfPercent(r.Beds.OccupancyRate)},
	})
	p.Down(8)
	p.section("Money", "Rent for "+month, "")
	half := (pdf.ContentWidth - pdfGutter*2) / 2
	leftEnd := pageLeft + half
	rightStart := leftEnd + pdfGutter*2
	for _, row := range [][4]string{
		{"Billed", pdfRupees(f.Billed), "Owed across all months", pdfRupees(f.OutstandingAllTime)},
		{"Collected for " + previous, pdfRupees(f.Previous.Collected), "Payments to check", pdfCount(f.PendingProofs)},
	} {
		p.pair(pageLeft, leftEnd, row[0], row[1])
		p.pair(rightStart, pageRight, row[2], row[3])
		p.Down(pdfRow)
	}
	p.Down(pdf.SpaceTight + 6)
	p.label("Last six months")
	p.Down(10)
	p.trendChart(f.Trend)
	rows := make([]perfRow, len(f.Trend))
	for i, t := range f.Trend {
		rows[i] = perfRow{[]string{periodName(t.Month), pdfRupees(t.Billed), pdfRupees(t.Collected), owedCell(t.Billed - t.Collected), pdfPercent(t.CollectionRate)}, i == len(f.Trend)-1}
	}
	p.table([]perfColumn{{"Month", 3, false}, {"Billed", 2.5, true}, {"Collected", 2.5, true}, {"Still owed", 2.5, true}, {"Collected %", 1.7, true}}, rows)
	if len(f.Methods) > 0 {
		p.Down(6)
		p.at(pageLeft, "Paid in "+month+" by", pdf.Style{Color: &inkLabel, Size: pdf.SizeLabel})
		used := make([]string, len(f.Methods))
		for i, m := range f.Methods {
			used[i] = methodLabel(m.Method) + " (" + pdfPlural(m.Count, "bill") + ")"
		}
		p.at(pageLeft+120, strings.Join(used, ",   "), pdf.Style{Size: pdf.SizeLabel})
	}
}

func (p perfPen) peoplePage(r *perfReport) {
	res, listing, ops := &r.Residents, &r.Listing, &r.Operations
	month, previous := monthOnly(r.Period.Month), monthOnly(r.Period.PreviousMonth)
	p.section("People", "Residents", "Living here, tonight and beds: when this was made")
	net := res.MovedIn - res.MovedOut
	sign := ""
	if net >= 0 {
		sign = "+"
	}
	p.figures([]perfFigure{
		{label: "Living here", sub: fmt.Sprintf("%d active, %d pending, %d suspended", res.Now.Active, res.Now.Pending, res.Now.Suspended), value: pdfCount(float64(res.Now.Total))},
		{label: "Checked in (" + month + ")", sub: "New residents this month", value: pdfCount(float64(res.MovedIn))},
		{label: "Checked out (" + month + ")", sub: fmt.Sprintf("Net %s%d", sign, net), value: pdfCount(float64(res.MovedOut))},
	})
	p.Down(pdf.SpaceTight)
	p.label("Tonight")
	p.Down(2)
	p.splitBar([]perfPart{{p.accent(), "Inside", res.Tonight.Inside}, {inkLabel, "Outside", res.Tonight.Outside}, {inkRule, "Not answered", res.Tonight.NotAnswered}}, float64(res.Now.Total))
	p.Down(10)
	p.label("Beds")
	p.Down(2)
	p.splitBar([]perfPart{{p.accent(), "Full", r.Beds.Occupied}, {inkRule, "Empty", r.Beds.Vacant}}, r.Beds.Total)
	p.Down(4)
	p.Rule(pdf.RuleOptions{})
	p.section("Reach", "Public listing", "")
	reach := []struct {
		label string
		c     perfCompare
	}{{"Seen in search", listing.Appearances}, {"Page views", listing.Views}, {"Visitors", listing.Visitors}, {"Inquiries", listing.Inquiries}}
	rows := make([]perfRow, len(reach))
	for i, x := range reach {
		rows[i] = perfRow{cells: []string{x.label, pdfCount(x.c.Current), pdfCount(x.c.Previous), changeLabel(x.c.Current, x.c.Previous)}}
	}
	p.table([]perfColumn{{"", 4, false}, {month, 2, true}, {previous, 2, true}, {"Change", 2, true}}, rows)
	p.Down(4)
	p.pair(pageLeft, pageRight, "Inquiries from "+month+" that became residents", pdfCount(listing.InquiriesConverted))
	p.Down(pdfRow)
	label, value := "Rating", "No reviews yet"
	if listing.Rating.Total > 0 {
		label = fmt.Sprintf("Rating, from %s (%d new in %s)", pdfPlural(listing.Rating.Total, "review"), listing.Rating.NewThisMonth, month)
	}
	if listing.Rating.Average != nil {
		value = toFixedText(*listing.Rating.Average, 1) + " / 5"
	}
	p.pair(pageLeft, pageRight, label, value)
	p.Down(pdfRow + pdf.SpaceTight)
	p.Rule(pdf.RuleOptions{})
	p.section("Operations", "Complaints and repairs", "")
	p.table([]perfColumn{{"", 3, false}, {"Raised in " + month, 2.4, true}, {"Closed", 1.8, true}, {"Open now", 1.8, true}, {"Past due", 1.8, true}}, []perfRow{
		{cells: []string{"Complaints", pdfCount(ops.Complaints.Raised), pdfCount(ops.Complaints.Resolved), pdfCount(ops.Complaints.Open), pdfCount(ops.Complaints.PastSla)}},
		{cells: []string{"Repairs", pdfCount(ops.Repairs.Raised), pdfCount(ops.Repairs.Completed), pdfCount(ops.Repairs.Open), "-"}},
	})
}

func clipText(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// moneyOutPages is the owner's copy only: spending by category, each warden's cash
// box, then every line. Returns the pages it drew.
func moneyOutPages(d *pdf.Doc, r *perfReport, hostel string) []perfPen {
	out := r.MoneyOut
	if out == nil {
		return nil
	}
	pages := []perfPen{}
	page := func() perfPen {
		d.AddPage()
		p := perfPen{pdf.NewCursor(d)}
		p.runningHeader(r, hostel)
		p.Down(pdf.SpaceLine)
		pages = append(pages, p)
		return p
	}
	p := page()
	clean := cleaner(d)
	var withStaff, owed float64
	for _, box := range out.Staff {
		withStaff += math.Max(0, box.Left)
		owed += math.Max(0, -box.Left)
	}
	spent := 0
	for _, row := range out.Rows {
		if row.CashTo == nil {
			spent++
		}
	}
	p.section("MONEY OUT", "Where the money went", monthOnly(r.Period.Month))
	spentFigure := perfFigure{label: "Spent", sub: pdfPlural(float64(spent), "expense"), value: pdfRupees(out.Out)}
	if r.Details != nil {
		var received float64
		for _, x := range r.Details.Received {
			received += x.Amount
		}
		left := received - out.Out
		p.figures([]perfFigure{
			{label: "Received", sub: pdfPlural(float64(len(r.Details.Received)), "payment"), value: pdfRupees(received)},
			spentFigure,
			{label: "Left", sub: "Received less spent", value: pdfSigned(left), alert: left < 0},
		})
	} else {
		p.figures([]perfFigure{spentFigure})
	}
	p.Down(pdf.SpaceLine)
	if len(out.ByCategory) > 0 {
		rows := make([]perfRow, len(out.ByCategory))
		for i, c := range out.ByCategory {
			share := "-"
			if out.Out > 0 {
				share = fmt.Sprintf("%d%%", int64(plans.JSRound(c.Amount/out.Out*100)))
			}
			rows[i] = perfRow{cells: []string{clean(c.Label), pdfRupees(c.Amount), share}}
		}
		p.table([]perfColumn{{"Spent on", 3, false}, {"Amount", 1.2, true}, {"Share", 0.8, true}}, rows)
		p.Down(pdf.SpaceLine)
	}
	if len(out.Staff) > 0 {
		if p.Top()-float64(len(out.Staff)+7)*pdfRow < d.Floor() {
			p = page()
		}
		p.section("STAFF CASH", "Each warden's cash box", "")
		rows := make([]perfRow, len(out.Staff))
		for i, box := range out.Staff {
			name := box.Name
			if box.Pending > 0 {
				name += " (" + pdfRupees(box.Pending) + " waiting)"
			}
			left := pdfRupees(box.Left)
			if box.Left < 0 {
				left = "owes " + pdfRupees(-box.Left)
			}
			rows[i] = perfRow{cells: []string{clean(name), pdfRupees(box.Given), pdfRupees(box.Spent), left}}
		}
		p.figures([]perfFigure{
			{label: "With wardens", sub: "Cash they still hold", value: pdfRupees(withStaff)},
			{label: "Owed to wardens", sub: "Paid from their pocket", value: pdfRupees(owed)},
		})
		p.Down(pdf.SpaceTight)
		p.table([]perfColumn{{"Warden", 2.4, false}, {"Given", 1.2, true}, {"Spent", 1.2, true}, {"Left", 1.4, true}}, rows)
		p.Down(pdf.SpaceLine)
	}
	lines := make([]perfRow, len(out.Rows))
	for i, row := range out.Rows {
		var what string
		switch {
		case row.CashTo != nil:
			what = "Cash to " + row.CashTo.Name
			if row.CashStatus == "PENDING" {
				what += " (waiting)"
			}
		case row.What != nil && *row.What != "":
			what = row.CategoryLabel + " - " + *row.What
		default:
			what = row.CategoryLabel
		}
		by := row.RecordedBy.Name
		if by == "" {
			by = "Staff"
		}
		paid := "Cash"
		switch row.PaidBy {
		case "ESEWA":
			paid = "eSewa"
		case "KHALTI":
			paid = "Khalti"
		case "BANK":
			paid = "Bank"
		}
		date := ""
		if day, err := time.ParseInLocation("2006-01-02T15:04", row.SpentOn+"T12:00", time.FixedZone("NPT", 345*60)); err == nil {
			date = shortDay(day, strings.SplitN(r.Period.Month, "-", 2)[0])
		}
		lines[i] = perfRow{cells: []string{date, clipText(clean(what), 48), clipText(clean(by), 22), paid, pdfRupees(row.Amount)}}
	}
	columns := []perfColumn{{"Date (BS)", 1.1, false}, {"What", 2.6, false}, {"By", 1.3, false}, {"Paid by", 0.9, false}, {"Amount", 1.1, true}}
	title := true
	for start := 0; start < len(lines); {
		if p.Top()-5*pdfRow < d.Floor() {
			p = page()
		}
		if title {
			p.section("EVERY EXPENSE", "Every expense", "Cash to a warden is not counted as spent")
			title = false
		}
		fits := max(1, int(math.Floor((p.Top()-d.Floor())/pdfRow))-1)
		end := min(start+fits, len(lines))
		// Never one or two lines alone on the last page.
		if rest := len(lines) - end; rest > 0 && rest < 3 && end-start > 3 {
			end -= 3 - rest
		}
		p.table(columns, lines[start:end])
		start = end
	}
	return pages
}

// RenderPerformancePDF is renderPerformanceReportPdf, under the hostel's letterhead
// when it has one: the money and who still owes first, then where it went, then
// the people, rooms, listing and what is still open.
func RenderPerformancePDF(payload ordered.Map, head *pdf.Letterhead) ([]byte, string, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, "", err
	}
	var r perfReport
	if err := json.Unmarshal(raw, &r); err != nil {
		return nil, "", err
	}
	d := pdf.New()
	d.SetHead(head)
	hostel := strings.TrimSpace(cleaner(d)(r.HostelName))
	if hostel == "" {
		hostel = "Your hostel"
	}
	made := "Made " + bs.FormatHostelDateTime(r.GeneratedAt, "") + " from live records"
	d.SetMeta(hostel+" - "+periodName(r.Period.Month)+" monthly report", "HostelPalika", "HostelPalika")
	first := perfPen{pdf.NewCursor(d)}
	first.masthead(&r, hostel)
	first.moneyPage(&r)
	moneyDetailPages(d, &r, hostel)
	moneyOutPages(d, &r, hostel)
	d.AddPage()
	people := perfPen{pdf.NewCursor(d)}
	people.runningHeader(&r, hostel)
	people.peoplePage(&r)
	peopleDetailPages(d, &r, hostel)
	total := d.Pages()
	for n := 1; n <= total; n++ {
		d.GoToPage(n)
		label := fmt.Sprintf("Page %d of %d", n, total)
		if head != nil {
			d.DrawFoot(pageLeft, pageRight, 34, []string{made + ".", "Issued by HostelPalika on behalf of " + head.Name + "."}, label)
			continue
		}
		d.Text(pageLeft, 56, export.Sanitize("HostelPalika - "+made), pdf.Regular, 9, pdf.Ink)
		d.Text(pageRight-d.Width(label, pdf.Regular, 9), 56, label, pdf.Regular, 9, pdf.Ink)
	}
	out, err := d.Bytes()
	return out, "performance-" + r.Period.Month + ".pdf", err
}

func (a *Admin) performancePDF(c *gin.Context) {
	p, s, month, ok := a.staffQuery(c)
	if !ok {
		return
	}
	report, err := a.Performance(c, p, s, month)
	if err == nil {
		report, err = a.withDetails(c, s, report)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var head *pdf.Letterhead
	if len(s.ids) > 0 {
		head = pdf.HeadFor(c, s.ids[0])
	}
	body, name, err := RenderPerformancePDF(report, head)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	// Live figures scoped to one hostel: never cached, never in a shared proxy.
	c.Header("cache-control", "no-store")
	c.Header("content-disposition", `attachment; filename="`+name+`"`)
	c.Data(200, "application/pdf", body)
}

// moneyDetailPages lists the people behind the money: who still owes, first and
// before anything else, then every bill and every payment that came in.
func moneyDetailPages(d *pdf.Doc, r *perfReport, hostel string) {
	x := r.Details
	if x == nil {
		return
	}
	clean, month := cleaner(d), monthOnly(r.Period.Month)
	f := pdf.ContinueForm(d, pageLeft, runningTitle(d, r, hostel))

	f.Section("Still owed, all months")
	if len(x.Owing) == 0 {
		f.Note("Nobody owes anything.")
	} else {
		t := f.Table(pdf.Column{Label: "Resident", Weight: 2.6}, pdf.Column{Label: "Room", Weight: 2.2}, pdf.Column{Label: "Bills", Weight: 1, Right: true},
			pdf.Column{Label: "Oldest", Weight: 1.8}, pdf.Column{Label: "Owed", Weight: 1.4, Right: true})
		var owed float64
		var bills int64
		for _, row := range x.Owing {
			owed += row.Owed
			bills += row.Bills
			oldest := "One-off"
			if row.Oldest != "" {
				oldest = periodName(row.Oldest)
			}
			t.Row(clean(row.Name), clean(row.Room), fmt.Sprint(row.Bills), oldest, pdfRupees(row.Owed))
		}
		t.Total(pdfPlural(float64(len(x.Owing)), "resident"), "", fmt.Sprint(bills), "", pdfRupees(owed))
	}

	f.Section("Rent for " + month + " by resident")
	if len(x.Rent) == 0 {
		f.Note("No bills for " + month + ".")
	} else {
		t := f.Table(pdf.Column{Label: "Resident", Weight: 108}, pdf.Column{Label: "Room", Weight: 107}, pdf.Column{Label: "Billed", Weight: 62, Right: true},
			pdf.Column{Label: "Paid", Weight: 62, Right: true}, pdf.Column{Label: "Still owed", Weight: 62, Right: true}, pdf.Column{Label: "Last paid", Weight: 90})
		var billed, paid float64
		for _, row := range x.Rent {
			billed += row.Billed
			paid += row.Paid
			last := "-"
			if row.PaidOn != nil {
				last = r.day(row.PaidOn)
				if row.Method != "" {
					last += ", " + methodLabel(row.Method)
				}
			}
			t.Row(clean(row.Name), clean(row.Room), pdfRupees(row.Billed), pdfRupees(row.Paid), owedCell(row.Billed-row.Paid), last)
		}
		t.Total(pdfPlural(float64(len(x.Rent)), "resident"), "", pdfRupees(billed), pdfRupees(paid), pdfRupees(max(billed-paid, 0)), "")
	}

	f.Section("Money received in " + month)
	if len(x.Received) == 0 {
		f.Note("No payments came in during " + month + ".")
	} else {
		type tally struct {
			count  int
			amount float64
		}
		var total float64
		byMethod := map[string]*tally{}
		methods := []string{}
		for _, row := range x.Received {
			total += row.Amount
			label := methodLabel(row.Method)
			if byMethod[label] == nil {
				byMethod[label] = &tally{}
				methods = append(methods, label)
			}
			byMethod[label].count++
			byMethod[label].amount += row.Amount
		}
		sort.SliceStable(methods, func(i, j int) bool { return byMethod[methods[i]].amount > byMethod[methods[j]].amount })
		mt := f.Table(pdf.Column{Label: "Method", Weight: 3}, pdf.Column{Label: "Payments", Weight: 1.5, Right: true}, pdf.Column{Label: "Amount", Weight: 2, Right: true}, pdf.Column{Label: "Share", Weight: 1.2, Right: true})
		for _, m := range methods {
			share := "-"
			if total > 0 {
				share = fmt.Sprintf("%d%%", int64(plans.JSRound(byMethod[m].amount/total*100)))
			}
			mt.Row(m, pdfCount(float64(byMethod[m].count)), pdfRupees(byMethod[m].amount), share)
		}
		mt.Total("Total", pdfCount(float64(len(x.Received))), pdfRupees(total), "")
		f.Section("Every payment in " + month)
		f.Note("Whichever month's bill it paid.")
		t := f.Table(pdf.Column{Label: "Date (BS)", Weight: 50}, pdf.Column{Label: "Resident", Weight: 122}, pdf.Column{Label: "Room", Weight: 68},
			pdf.Column{Label: "Method", Weight: 46}, pdf.Column{Label: "Receipt", Weight: 132}, pdf.Column{Label: "Amount", Weight: 62, Right: true})
		for _, row := range x.Received {
			// The number alone; the rent list above names the room type.
			room, _, _ := strings.Cut(row.Room, ", ")
			t.Row(r.day(&row.At), clean(row.Name), clean(room), methodLabel(row.Method), clean(row.Receipt), pdfRupees(row.Amount))
		}
		t.Total("Total", pdfPlural(float64(len(x.Received)), "payment"), "", "", "", pdfRupees(total))
	}
}

// peopleDetailPages lists who checked in and out, every room type, and what is still open.
func peopleDetailPages(d *pdf.Doc, r *perfReport, hostel string) {
	x := r.Details
	if x == nil {
		return
	}
	clean, month, day := cleaner(d), monthOnly(r.Period.Month), r.day
	f := pdf.ContinueForm(d, pageLeft, runningTitle(d, r, hostel))

	moves := func(title, empty string, rows []perfMove) {
		f.Section(title)
		if len(rows) == 0 {
			f.Note(empty)
			return
		}
		t := f.Table(pdf.Column{Label: "Date (BS)", Weight: 1.2}, pdf.Column{Label: "Resident", Weight: 3}, pdf.Column{Label: "Room", Weight: 3})
		for _, row := range rows {
			t.Row(day(row.At), clean(row.Name), clean(row.Room))
		}
	}
	moves("Checked in during "+month, "Nobody checked in during "+month+".", x.MovedIn)
	moves("Checked out during "+month, "Nobody checked out during "+month+".", x.MovedOut)

	f.Section("Rooms and beds")
	if len(x.Rooms) == 0 {
		f.Note("No rooms are set up yet.")
	} else {
		cols := []pdf.Column{{Label: "Room type", Weight: 3}, {Label: "Rooms", Weight: 1, Right: true}, {Label: "Beds", Weight: 1, Right: true},
			{Label: "Full", Weight: 1.2, Right: true}, {Label: "Empty", Weight: 1, Right: true}, {Label: "Full %", Weight: 1.3, Right: true}}
		multi := x.Rooms[0].Hostel != ""
		if multi {
			cols = append([]pdf.Column{{Label: "Hostel", Weight: 2.4}}, cols...)
		}
		t := f.Table(cols...)
		rate := func(occupied, beds float64) string {
			if beds <= 0 {
				return "-"
			}
			return fmt.Sprintf("%d%%", int64(plans.JSRound(occupied/beds*100)))
		}
		var rooms, beds, occupied, free float64
		for _, row := range x.Rooms {
			rooms, beds, occupied, free = rooms+row.Rooms, beds+row.Beds, occupied+row.Occupied, free+row.Free
			cells := []string{finance.RoomLabel("", row.Type), pdfCount(row.Rooms), pdfCount(row.Beds), pdfCount(row.Occupied), pdfCount(row.Free), rate(row.Occupied, row.Beds)}
			if multi {
				cells = append([]string{clean(row.Hostel)}, cells...)
			}
			t.Row(cells...)
		}
		total := []string{"Total", pdfCount(rooms), pdfCount(beds), pdfCount(occupied), pdfCount(free), rate(occupied, beds)}
		if multi {
			total = append([]string{"Total"}, append([]string{""}, total[1:]...)...)
		}
		t.Total(total...)
	}

	f.Section("Open complaints")
	if len(x.Complaints) == 0 {
		f.Note("No complaints are open.")
	} else {
		t := f.Table(pdf.Column{Label: "Raised (BS)", Weight: 1.2}, pdf.Column{Label: "Complaint", Weight: 3.4}, pdf.Column{Label: "Category", Weight: 1.5},
			pdf.Column{Label: "Status", Weight: 1.3}, pdf.Column{Label: "Due", Weight: 1})
		for _, row := range x.Complaints {
			due := "On time"
			if row.Late {
				due = "Past due"
			}
			t.Row(day(row.At), clean(row.Title), human(row.Category), human(row.Status), due)
		}
	}

	f.Section("Open repairs")
	if len(x.Repairs) == 0 {
		f.Note("No repairs are open.")
	} else {
		t := f.Table(pdf.Column{Label: "Raised (BS)", Weight: 1.2}, pdf.Column{Label: "Repair", Weight: 3.4}, pdf.Column{Label: "Category", Weight: 1.5},
			pdf.Column{Label: "Priority", Weight: 1.1}, pdf.Column{Label: "Status", Weight: 1.3})
		for _, row := range x.Repairs {
			t.Row(day(row.At), clean(row.Title), human(row.Category), human(row.Priority), human(row.Status))
		}
	}
}

// shortDay is the platform's date without the year when it is the report's own:
// "Bhadra 16", or "Chaitra 28, 2082".
func shortDay(t time.Time, year string) string {
	return strings.TrimSuffix(strings.TrimSuffix(bs.FormatDate(t), " BS"), ", "+year)
}

// day is shortDay for a date that may be missing.
func (r *perfReport) day(t *time.Time) string {
	if t == nil {
		return "-"
	}
	return shortDay(*t, strings.SplitN(r.Period.Month, "-", 2)[0])
}
