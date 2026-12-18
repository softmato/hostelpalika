package pdf

import (
	"bytes"
	_ "embed"
	"sync"

	"github.com/go-pdf/fpdf"
	"github.com/go-text/typesetting/di"
	gofont "github.com/go-text/typesetting/font"
	"github.com/go-text/typesetting/font/opentype"
	"github.com/go-text/typesetting/language"
	"github.com/go-text/typesetting/shaping"
	"golang.org/x/image/math/fixed"
)

// The hostel documents' typeface (owner, 2026-12-18): Inter for Latin, Mukta for
// Devanagari, so a Nepali name prints as written rather than being stripped.
//
// Latin text is a UTF-8 font fpdf embeds and subsets, so it stays selectable
// (the evidence check reads a receipt's footer). fpdf cannot shape Devanagari —
// a vowel sign before its consonant, a half form in a conjunct — so a Devanagari
// run is shaped here with go-text (a HarfBuzz port) and drawn as glyph outlines.

const (
	Sans      Font = iota + 10 // Inter Medium
	SansSemi                   // Inter SemiBold
	SansBold                   // Inter Bold
	SansHeavy                  // Inter ExtraBold
)

var (
	//go:embed fonts/Inter-Medium.ttf
	interMedium []byte
	//go:embed fonts/Inter-SemiBold.ttf
	interSemi []byte
	//go:embed fonts/Inter-Bold.ttf
	interBold []byte
	//go:embed fonts/Inter-ExtraBold.ttf
	interHeavy []byte
	//go:embed fonts/Mukta-Medium.ttf
	muktaMedium []byte
	//go:embed fonts/Mukta-Bold.ttf
	muktaBold []byte
)

func (f Font) sans() bool { return f >= Sans && f <= SansHeavy }

var sansFamilies = map[Font]struct {
	name string
	data []byte
}{
	Sans: {"inter-m", interMedium}, SansSemi: {"inter-s", interSemi}, SansBold: {"inter-b", interBold}, SansHeavy: {"inter-x", interHeavy},
}

// useSans registers the four Inter weights on this document, once.
func (d *Doc) useSans() {
	if d.sans {
		return
	}
	d.sans = true
	for _, fam := range sansFamilies {
		d.f.AddUTF8FontFromBytes(fam.name, "", fam.data)
	}
}

var (
	muktaOnce  sync.Once
	muktaFaces [2]*gofont.Face
)

func mukta(bold bool) *gofont.Face {
	muktaOnce.Do(func() {
		for i, b := range [][]byte{muktaMedium, muktaBold} {
			face, err := gofont.ParseTTF(bytes.NewReader(b))
			if err != nil {
				panic(err) // embedded file
			}
			muktaFaces[i] = face
		}
	})
	if bold {
		return muktaFaces[1]
	}
	return muktaFaces[0]
}

func isDeva(r rune) bool { return (r >= 0x0900 && r <= 0x097F) || r == 0x200C || r == 0x200D }

type run struct {
	text string
	deva bool
}

// runs splits s into Latin and Devanagari pieces; a space joins the piece it follows.
func runs(s string) []run {
	var out []run
	var cur []rune
	deva, started := false, false
	for _, r := range s {
		d := isDeva(r)
		if r == ' ' && started {
			d = deva
		}
		if started && d != deva {
			out = append(out, run{string(cur), deva})
			cur = nil
		}
		cur, deva, started = append(cur, r), d, true
	}
	if len(cur) > 0 {
		out = append(out, run{string(cur), deva})
	}
	return out
}

func hasDeva(s string) bool {
	for _, r := range s {
		if isDeva(r) {
			return true
		}
	}
	return false
}

func shapeDeva(text string, bold bool, size float64) (shaping.Output, *gofont.Face) {
	face := mukta(bold)
	rs := []rune(text)
	var sh shaping.HarfbuzzShaper
	out := sh.Shape(shaping.Input{Text: rs, RunStart: 0, RunEnd: len(rs), Direction: di.DirectionLTR, Face: face,
		Size: fixed.Int26_6(size * 64), Script: language.Devanagari, Language: language.NewLanguage("ne")})
	return out, face
}

func f26(v fixed.Int26_6) float64 { return float64(v) / 64 }

func (d *Doc) sansWidth(s string, font Font, size float64) float64 {
	d.useSans()
	w := 0.0
	for _, r := range runs(s) {
		if r.deva {
			out, _ := shapeDeva(r.text, font >= SansBold, size)
			w += f26(out.Advance)
			continue
		}
		d.f.SetFont(sansFamilies[font].name, "", size)
		w += d.f.GetStringWidth(r.text)
	}
	return w
}

func (d *Doc) sansText(x, y float64, s string, font Font, size float64, color RGB) {
	d.useSans()
	d.f.SetTextColor(color.ints())
	d.f.SetFillColor(color.ints())
	for _, r := range runs(s) {
		if !r.deva {
			d.f.SetFont(sansFamilies[font].name, "", size)
			d.f.Text(x, d.h-y, r.text)
			x += d.f.GetStringWidth(r.text)
			continue
		}
		out, face := shapeDeva(r.text, font >= SansBold, size)
		scale := size / float64(face.Upem())
		pen := x
		for _, g := range out.Glyphs {
			ox, oy := pen+f26(g.XOffset), y+f26(g.YOffset)
			if outline, ok := face.GlyphDataOutline(g.GlyphID); ok && len(outline.Segments) > 0 {
				d.glyphPath(outline, ox, oy, scale)
			}
			pen += f26(g.Advance)
		}
		x = pen
	}
}

// glyphPath fills one glyph's outline; font units, y up, scaled onto the page.
func (d *Doc) glyphPath(o gofont.GlyphOutline, x, y, scale float64) {
	px := func(p opentype.SegmentPoint) (float64, float64) {
		return x + float64(p.X)*scale, d.h - (y + float64(p.Y)*scale)
	}
	open := false
	for _, s := range o.Segments {
		switch s.Op {
		case opentype.SegmentOpMoveTo:
			if open {
				d.f.ClosePath()
			}
			d.f.MoveTo(px(s.Args[0]))
			open = true
		case opentype.SegmentOpLineTo:
			d.f.LineTo(px(s.Args[0]))
		case opentype.SegmentOpQuadTo:
			cx, cy := px(s.Args[0])
			ex, ey := px(s.Args[1])
			d.f.CurveTo(cx, cy, ex, ey)
		case opentype.SegmentOpCubeTo:
			c1x, c1y := px(s.Args[0])
			c2x, c2y := px(s.Args[1])
			ex, ey := px(s.Args[2])
			d.f.CurveBezierCubicTo(c1x, c1y, c2x, c2y, ex, ey)
		}
	}
	if open {
		d.f.ClosePath()
	}
	d.f.DrawPath("F")
}

// RoundRect is Rect with rounded corners of radius r.
func (d *Doc) RoundRect(x, y, w, h, r float64, border *RGB, borderWidth float64, fill *RGB) {
	style := ""
	if fill != nil {
		d.f.SetFillColor(fill.ints())
		style += "F"
	}
	if border != nil && borderWidth > 0 {
		d.f.SetDrawColor(border.ints())
		d.f.SetLineWidth(borderWidth)
		style += "D"
	}
	if style == "" {
		return
	}
	// Our own path: fpdf's RoundedRect opens a "q" it never closes, which
	// leaks into every later transform (Rotated) on the page.
	k := 0.5523 * r
	top, bot := d.h-y-h, d.h-y
	f := d.f
	f.MoveTo(x+r, top)
	f.LineTo(x+w-r, top)
	f.CurveBezierCubicTo(x+w-r+k, top, x+w, top+r-k, x+w, top+r)
	f.LineTo(x+w, bot-r)
	f.CurveBezierCubicTo(x+w, bot-r+k, x+w-r+k, bot, x+w-r, bot)
	f.LineTo(x+r, bot)
	f.CurveBezierCubicTo(x+r-k, bot, x, bot-r+k, x, bot-r)
	f.LineTo(x, top+r)
	f.CurveBezierCubicTo(x, top+r-k, x+r-k, top, x+r, top)
	f.ClosePath()
	f.DrawPath(style)
}

// DashedLine is Line drawn in dashes.
func (d *Doc) DashedLine(x1, y1, x2, y2, thickness float64, color RGB, dash, gap float64) {
	d.f.SetDashPattern([]float64{dash, gap}, 0)
	d.Line(x1, y1, x2, y2, thickness, color)
	d.f.SetDashPattern([]float64{}, 0)
}

// Rotated draws what fn draws turned by deg (counter-clockwise) about (x, y).
func (d *Doc) Rotated(deg, x, y float64, fn func()) {
	d.f.TransformBegin()
	d.f.TransformRotate(deg, x, d.h-y)
	fn()
	d.f.TransformEnd()
}

// Image draws a PNG or JPEG (sniffed), (x, y) its bottom-left corner, fitted
// inside w×h without stretching. False when the bytes are neither.
func (d *Doc) Image(data []byte, x, y, w, h float64) bool {
	kind := ""
	switch {
	case bytes.HasPrefix(data, []byte("\x89PNG")):
		kind = "PNG"
	case bytes.HasPrefix(data, []byte("\xff\xd8")):
		kind = "JPG"
	default:
		return false
	}
	d.images++
	name := "img" + string(rune('a'+d.images%26)) + itoa(d.images)
	info := d.f.RegisterImageOptionsReader(name, fpdf.ImageOptions{ImageType: kind}, bytes.NewReader(data))
	if d.f.Error() != nil || info == nil {
		d.f.ClearError()
		return false
	}
	iw, ih := info.Width(), info.Height()
	if iw <= 0 || ih <= 0 {
		return false
	}
	s := min(w/iw, h/ih)
	dw, dh := iw*s, ih*s
	d.f.ImageOptions(name, x+(w-dw)/2, d.h-y-h+(h-dh)/2, dw, dh, false, fpdf.ImageOptions{ImageType: kind}, 0, "")
	if d.f.Error() != nil {
		d.f.ClearError()
		return false
	}
	return true
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b []byte
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	return string(b)
}

// PageSize is the page's width and height in points.
func (d *Doc) PageSize() (float64, float64) { return d.w, d.h }
