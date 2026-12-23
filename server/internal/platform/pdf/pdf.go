// Package pdf is the drawing layer every generated document stands on: the
// pdf-lib calls the TS documents make (standard Helvetica/Courier, text at a
// baseline, lines, rectangles, PNG images), in pdf-lib's coordinates — points,
// origin bottom-left — plus the shared Cursor and theme from
// modules/billing/documents/{layout,theme}.ts.
//
// pdf-lib's StandardFonts and fpdf's core fonts are the same Adobe AFM metrics
// with WinAnsi encoding, so measured widths, and therefore every computed x,
// match. Each document type is ported with its module and golden-tested against
// the TS output with Ops (testdata/golden/pdf).
package pdf

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"strings"

	"github.com/go-pdf/fpdf"
	gofpdi "github.com/go-pdf/fpdf/contrib/gofpdi"
)

// A4 in points, as pdf-lib's PageSizes.A4.
const (
	PageWidth  = 595.28
	PageHeight = 841.89
)

// Font is one of the four standard faces the documents use.
type Font int

const (
	Regular  Font = iota // Helvetica
	Bold                 // Helvetica-Bold
	Mono                 // Courier
	MonoBold             // Courier-Bold
)

func (f Font) family() (string, string) {
	switch f {
	case Bold:
		return "Helvetica", "B"
	case Mono:
		return "Courier", ""
	case MonoBold:
		return "Courier", "B"
	}
	return "Helvetica", ""
}

// RGB is pdf-lib's rgb(r, g, b), components 0-1.
type RGB struct{ R, G, B float64 }

func (c RGB) ints() (int, int, int) {
	return int(c.R*255 + 0.5), int(c.G*255 + 0.5), int(c.B*255 + 0.5)
}

// Doc is one PDF being drawn. Not safe for concurrent use.
type Doc struct {
	f      *fpdf.Fpdf
	encode func(string) string
	images int
	imp    *gofpdi.Importer
	w, h   float64
	sans   bool // Inter registered (sans.go)
	head   *Letterhead
}

// SetHead puts the hostel's letterhead on this document: Form draws it, and
// Regular/Bold become Inter (letterhead.go).
func (d *Doc) SetHead(h *Letterhead) { d.head = h }

// Floor is where a page's body stops: the letterhead's footer is one thin line,
// the platform's stands higher.
func (d *Doc) Floor() float64 {
	if d.head != nil {
		return 64
	}
	return formBottom
}

// Head is the letterhead, or nil.
func (d *Doc) Head() *Letterhead { return d.head }

func (d *Doc) face(f Font) Font {
	if d.head == nil {
		return f
	}
	switch f {
	case Regular:
		return Sans
	case Bold:
		return SansBold
	}
	return f
}

// New starts a document with one A4 page.
func New() *Doc {
	f := fpdf.NewCustom(&fpdf.InitType{UnitStr: "pt", Size: fpdf.SizeType{Wd: PageWidth, Ht: PageHeight}})
	f.SetMargins(0, 0, 0)
	f.SetAutoPageBreak(false, 0)
	f.SetCompression(true)
	f.SetCreator("HostelPalika", true)
	d := &Doc{f: f, encode: f.UnicodeTranslatorFromDescriptor("cp1252"), w: PageWidth, h: PageHeight}
	f.AddPage()
	return d
}

// NewSized starts a document whose every page is w by h points, such as a landscape report.
func NewSized(w, h float64) *Doc {
	f := fpdf.NewCustom(&fpdf.InitType{UnitStr: "pt", Size: fpdf.SizeType{Wd: w, Ht: h}})
	f.SetMargins(0, 0, 0)
	f.SetAutoPageBreak(false, 0)
	f.SetCompression(true)
	f.SetCreator("HostelPalika", true)
	d := &Doc{f: f, encode: f.UnicodeTranslatorFromDescriptor("cp1252"), w: w, h: h}
	f.AddPage()
	return d
}

// Pages is how many pages exist; GoToPage goes back to draw on one.
func (d *Doc) Pages() int { return d.f.PageCount() }

// Page is the 1-based page being drawn on.
func (d *Doc) Page() int { return d.f.PageNo() }

// GoToPage is 1-based.
func (d *Doc) GoToPage(n int) { d.f.SetPage(n) }

// StampSystem writes stampSystemDocument's three metadata fields.
func (d *Doc) StampSystem(stamp string) {
	d.f.SetSubject(stamp, true)
	d.f.SetCreator(stamp, true)
	d.f.SetKeywords(stamp, true)
}

// SetMeta is pdf-lib's setTitle, setProducer and setCreator.
func (d *Doc) SetMeta(title, producer, creator string) {
	d.f.SetTitle(title, true)
	d.f.SetProducer(producer, true)
	d.f.SetCreator(creator, true)
}

// AddPage starts another A4 page; drawing continues on it.
func (d *Doc) AddPage() { d.f.AddPage() }

// Width is widthOfTextAtSize: AFM advance widths plus pdf-lib's kerning
// pairs (it kerns when measuring, not when drawing).
func (d *Doc) Width(s string, font Font, size float64) float64 {
	font = d.face(font)
	if font.sans() {
		return d.sansWidth(s, font, size)
	}
	family, style := font.family()
	d.f.SetFont(family, style, size)
	w := d.f.GetStringWidth(d.encode(s))
	if pairs := kerning[font]; pairs != nil {
		runes := []rune(s)
		for i := 1; i < len(runes); i++ {
			w += float64(pairs[string(runes[i-1:i+1])]) * size / 1000
		}
	}
	return w
}

// kerning.json is pdf-lib's pair table for Helvetica and Helvetica-Bold
// (Courier has none), written by testdata/vectors/generate.ts.
//
//go:embed kerning.json
var kerningJSON []byte

var kerning = func() map[Font]map[string]int {
	var raw map[string]map[string]int
	if err := json.Unmarshal(kerningJSON, &raw); err != nil {
		panic(err) // generated file
	}
	return map[Font]map[string]int{Regular: raw["Helvetica"], Bold: raw["Helvetica-Bold"]}
}()

// Text draws s with its baseline at y (from the bottom), as page.drawText.
func (d *Doc) Text(x, y float64, s string, font Font, size float64, color RGB) {
	font = d.face(font)
	if font.sans() {
		d.sansText(x, y, s, font, size, color)
		return
	}
	family, style := font.family()
	d.f.SetFont(family, style, size)
	d.f.SetTextColor(color.ints())
	d.f.Text(x, d.h-y, d.encode(s))
}

// Line is page.drawLine.
func (d *Doc) Line(x1, y1, x2, y2, thickness float64, color RGB) {
	d.f.SetLineWidth(thickness)
	d.f.SetDrawColor(color.ints())
	d.f.Line(x1, d.h-y1, x2, d.h-y2)
}

// Rect is page.drawRectangle with (x, y) its bottom-left corner. A nil fill
// draws the border only; a zero border width draws the fill only.
func (d *Doc) Rect(x, y, w, h float64, border *RGB, borderWidth float64, fill *RGB) {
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
	d.f.Rect(x, d.h-y-h, w, h, style)
}

// PNG is page.drawImage of an embedded PNG, (x, y) its bottom-left corner.
func (d *Doc) PNG(png []byte, x, y, w, h float64) error {
	d.images++
	name := fmt.Sprintf("img%d", d.images)
	d.f.RegisterImageOptionsReader(name, fpdf.ImageOptions{ImageType: "PNG"}, bytes.NewReader(png))
	if err := d.f.Error(); err != nil {
		return err
	}
	d.f.ImageOptions(name, x, d.h-y-h, w, h, false, fpdf.ImageOptions{ImageType: "PNG"}, 0, "")
	return d.f.Error()
}

// Bytes finishes the document.
func (d *Doc) Bytes() ([]byte, error) {
	var buf bytes.Buffer
	if err := d.f.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// Encodable reports whether every rune survives WinAnsi; pdf-lib throws on the
// rest, so callers sanitise names before drawing them.
func Encodable(s string) bool {
	for _, r := range s {
		if r > 0xff && !strings.ContainsRune("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ", r) {
			return false
		}
	}
	return true
}

// ImportPage reads one page of an existing PDF as a template for DrawImported.
func (d *Doc) ImportPage(file []byte, page int) int {
	var rs io.ReadSeeker = bytes.NewReader(file)
	d.imp = gofpdi.NewImporter()
	return d.imp.ImportPageFromStream(d.f, &rs, page, "/MediaBox")
}

// DrawImported paints an imported page over the whole current page.
func (d *Doc) DrawImported(tpl int) {
	d.imp.UseImportedTemplate(d.f, tpl, 0, 0, PageWidth, d.h)
}

// Polyline strokes joined points, round-capped; (x, y) are from the page's bottom.
func (d *Doc) Polyline(points [][2]float64, width float64, color RGB) {
	r, g, b := color.ints()
	d.f.SetDrawColor(r, g, b)
	d.f.SetLineWidth(width)
	d.f.SetLineCapStyle("round")
	d.f.SetLineJoinStyle("round")
	for i := 1; i < len(points); i++ {
		d.f.Line(points[i-1][0], d.h-points[i-1][1], points[i][0], d.h-points[i][1])
	}
	d.f.SetLineCapStyle("butt")
}

// PNGOpacity is PNG drawn at the given opacity.
func (d *Doc) PNGOpacity(png []byte, x, y, w, h, opacity float64) error {
	d.f.SetAlpha(opacity, "Normal")
	defer d.f.SetAlpha(1, "Normal")
	return d.PNG(png, x, y, w, h)
}

// AppendPDF draws every page of file onto new pages of d.
func (d *Doc) AppendPDF(file []byte) {
	tpl := d.ImportPage(file, 1)
	pages := len(d.imp.GetPageSizes())
	for n := 1; ; n++ {
		d.AddPage()
		d.DrawImported(tpl)
		if n >= pages {
			return
		}
		tpl = d.ImportPage(file, n+1)
	}
}
