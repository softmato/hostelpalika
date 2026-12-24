package pdf

import (
	"context"
	_ "embed"
	"strings"
	"unicode"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
)

// Letterhead is the hostel at the top of every document it issues (owner,
// 2026-12-18): its logo, name and theme colour when Custom Branding is on,
// otherwise its name, initials and the platform green. HostelPalika is named
// only in the footer. A Doc with a Letterhead draws in Inter (sans.go).
type Letterhead struct {
	Name     string
	Lines    []string // address, phone
	Logo     []byte   // PNG; nil draws the initials
	Accent   RGB
	Deep     RGB
	Soft     RGB
	Branded  bool
	Site     string // where its receipts are checked, when the hostel has its own address
	Initials string
}

// LetterheadFor is set at boot (router): the letterhead of a hostel, or nil.
var LetterheadFor func(ctx context.Context, hostelID bson.ObjectID) *Letterhead

// HeadFor is LetterheadFor, nil-safe; nil keeps the old platform look.
func HeadFor(ctx context.Context, hostelID bson.ObjectID) *Letterhead {
	if LetterheadFor == nil || hostelID.IsZero() {
		return nil
	}
	return LetterheadFor(ctx, hostelID)
}

func hex(s string) RGB {
	v := func(i int) float64 {
		var n int
		for _, c := range s[i : i+2] {
			n *= 16
			switch {
			case c >= '0' && c <= '9':
				n += int(c - '0')
			case c >= 'a' && c <= 'f':
				n += int(c-'a') + 10
			}
		}
		return float64(n) / 255
	}
	return RGB{v(1), v(3), v(5)}
}

// Themes are packages/shared/src/brand/themes.ts's light accents.
var Themes = map[string][3]RGB{
	"palika":   {hex("#0a8a4b"), hex("#046b48"), hex("#e7f4ec")},
	"himal":    {hex("#1d5fd6"), hex("#1748a8"), hex("#e8effc")},
	"phewa":    {hex("#0b7a82"), hex("#075c62"), hex("#e3f3f4")},
	"rhodo":    {hex("#c0265a"), hex("#8f1a42"), hex("#fbe8ee")},
	"dusk":     {hex("#6d3fd1"), hex("#5229a8"), hex("#f0ebfc")},
	"midnight": {hex("#334155"), hex("#1e293b"), hex("#eef1f5")},
}

// NewLetterhead fills the colours from a theme id (unknown = palika) or a client's own
// #rrggbb (Native Branding), and the initials.
func NewLetterhead(name, theme string, lines []string, logo []byte, branded bool) *Letterhead {
	t, ok := Themes[theme]
	if nativebrand.IsColor(theme) {
		accent, deep, soft := nativebrand.Shades(theme)
		t = [3]RGB{hex(accent), hex(deep), hex(soft)}
	} else if !ok {
		t = Themes["palika"]
	}
	return &Letterhead{Name: name, Lines: lines, Logo: logo, Accent: t[0], Deep: t[1], Soft: t[2], Branded: branded, Initials: initials(name)}
}

func initials(name string) string {
	var out []rune
	for _, w := range strings.Fields(name) {
		r := []rune(w)[0]
		if unicode.IsLetter(r) && r < 0x0900 {
			out = append(out, unicode.ToUpper(r))
		}
		if len(out) == 2 {
			break
		}
	}
	if len(out) == 0 {
		return "H"
	}
	return string(out)
}

// Greys of the new documents.
var (
	Muted = hex("#4a5058")
	Faint = hex("#8a9098")
	Line  = hex("#e3e6e9")
	Dash  = hex("#c5cad0")
	Body  = hex("#15181c")
	White = RGB{1, 1, 1}
	Red   = hex("#c62828")
	Green = hex("#0a8a4b")
)

// DrawHead paints the letterhead across the top: logo or initials, the name in
// the theme colour, the lines under it, and pill (the document's kind) flush
// right, over a rule in the accent. Returns the y just under the rule.
func (d *Doc) DrawHead(h *Letterhead, left, right, top, logo float64, nameSize float64, pill string) float64 {
	y := top - logo // logo's bottom
	drawn := false
	if len(h.Logo) > 0 {
		drawn = d.Image(h.Logo, left, y, logo, logo)
	}
	if !drawn {
		d.RoundRect(left, y, logo, logo, logo*0.2, nil, 0, &h.Accent)
		s := logo * 0.38
		d.Text(left+(logo-d.Width(h.Initials, SansHeavy, s))/2, y+logo/2-s*0.36, h.Initials, SansHeavy, s, White)
	}
	x := left + logo + 12
	pw := 0.0
	if pill != "" {
		ps := 8.5
		pw = d.Width(pill, SansBold, ps) + 24
		ph := 21.0
		py := top - logo/2 - ph/2
		d.RoundRect(right-pw, py, pw, ph, ph/2, nil, 0, &h.Accent)
		d.Text(right-pw+12, py+7, pill, SansBold, ps, White)
	}
	width := right - x - pw - 12
	lines := 0
	for _, l := range h.Lines {
		if l != "" {
			lines++
		}
	}
	block := nameSize + float64(lines)*12
	ny := top - logo/2 + block/2 - nameSize*0.8
	d.Text(x, ny, d.Fit(h.Name, width, SansHeavy, nameSize), SansHeavy, nameSize, h.Deep)
	ly := ny - nameSize*0.55 - 8
	for _, l := range h.Lines {
		if l == "" {
			continue
		}
		d.Text(x, ly, d.Fit(l, width, Sans, 8.4), Sans, 8.4, Muted)
		ly -= 12
	}
	rule := y - 12
	d.Line(left, rule, right, rule, 2, h.Accent)
	return rule
}

//go:embed brand/hp-mark.png
var hpMark []byte

// DrawFoot is the line along the bottom: note at the left (one or two lines),
// the page label, and the HostelPalika mark at the right.
func (d *Doc) DrawFoot(left, right, y float64, note []string, page string) {
	d.Line(left, y+18, right, y+18, 0.75, Line)
	for i, l := range note {
		d.Text(left, y+4-float64(i)*10.5, d.Fit(l, right-left-150, Sans, 7.2), Sans, 7.2, Faint)
	}
	// The real HP mark (apps/web/public/brand/hostelpalika-mark.png, 180 px wide), 10 pt tall.
	const markW, markH = 15.6, 10.0
	mw := d.Width("Hostel", SansBold, 7.6) + d.Width("Palika", SansBold, 7.6) + markW + 4
	mx := right - mw
	_ = d.PNG(hpMark, mx, y+1.5, markW, markH)
	tx := mx + markW + 4
	d.Text(tx, y+4, "Hostel", SansBold, 7.6, Muted)
	d.Text(tx+d.Width("Hostel", SansBold, 7.6), y+4, "Palika", SansBold, 7.6, Green)
	if page != "" {
		d.Text(mx-18-d.Width(page, SansSemi, 7.5), y+4, page, SansSemi, 7.5, Muted)
	}
}
