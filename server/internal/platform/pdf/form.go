package pdf

import (
	"strconv"
	"strings"
)

// The receipt's look (finance.RenderReceiptPDF), shared by every other document
// a user downloads: statements, reports, exports. TS twin: lib/reports/pdf-form.ts.
var (
	Ink       = RGB{}
	Brand     = RGB{R: 0.04, G: 0.54, B: 0.29}
	BandFill  = RGB{R: 0.93, G: 0.95, B: 0.94}
	FieldRule = RGB{R: 0.7, G: 0.7, B: 0.7}
	RowRule   = RGB{R: 0.85, G: 0.85, B: 0.85}
)

const (
	formTop    = 56.89 // the receipt's first baseline, 785 on A4, from the top
	formBottom = 96.0  // body stops here; Finish's footer sits below
	formRow    = 16.0
	formSize   = 9.0
)

// Fit clips text with "..." to width.
func (d *Doc) Fit(text string, width float64, font Font, size float64) string {
	if d.Width(text, font, size) <= width {
		return text
	}
	r := []rune(text)
	for len(r) > 1 && d.Width(string(r)+"...", font, size) > width {
		r = r[:len(r)-1]
	}
	return strings.TrimRight(string(r), " ") + "..."
}

// Form walks a document down the page in the receipt's layout and breaks
// pages itself, repeating a short head on each new one.
type Form struct {
	D           *Doc
	Left, Right float64
	Y           float64
	title       string
	first       int
	bodyTop     float64
	table       *Table
}

// NewForm draws the letterhead on the current page: the wordmark, the
// document's name flush right, one line under it, and a strong rule.
func NewForm(d *Doc, margin float64, title, subtitle string) *Form {
	f := &Form{D: d, Left: margin, Right: d.w - margin, title: strings.ToUpper(title), first: d.Page()}
	if h := d.head; h != nil {
		y := d.DrawHead(h, f.Left, f.Right, d.h-margin+6, 44, 19, f.title)
		if subtitle != "" && !strings.HasPrefix(subtitle, "Issued on behalf of") {
			y -= 26
			d.Text(f.Left, y, d.Fit(subtitle, f.Width(), SansHeavy, 13), SansHeavy, 13, Body)
		}
		f.Y = y - 30
		f.bodyTop = f.Y
		return f
	}
	top := d.h - formTop
	d.Text(f.Left, top, "Hostel", Bold, 20, Ink)
	d.Text(f.Left+d.Width("Hostel", Bold, 20), top, "Palika", Bold, 20, Brand)
	d.Text(f.Right-d.Width(f.title, Bold, 10), top+4, f.title, Bold, 10, Ink)
	if subtitle != "" {
		d.Text(f.Left, top-20, d.Fit(subtitle, f.Right-f.Left, Regular, 12), Regular, 12, Ink)
	}
	d.Line(f.Left, top-42, f.Right, top-42, 1.5, Ink)
	f.Y = top - 68
	f.bodyTop = f.Y
	return f
}

// ContinueForm starts a new page under the short head, for a document whose
// first pages were drawn another way.
func ContinueForm(d *Doc, margin float64, title string) *Form {
	d.AddPage()
	f := &Form{D: d, Left: margin, Right: d.w - margin, title: strings.ToUpper(title), first: d.Page()}
	f.Y = RunningHead(d, f.Left, f.Right, f.title)
	f.bodyTop = f.Y
	return f
}

// Width is the body's width.
func (f *Form) Width() float64 { return f.Right - f.Left }

// Need starts a new page when h points will not fit; an open table's head repeats.
func (f *Form) Need(h float64) {
	if f.Y-h >= f.D.Floor() {
		return
	}
	f.D.AddPage()
	f.Y = RunningHead(f.D, f.Left, f.Right, f.title)
	f.bodyTop = f.Y
	if f.table != nil {
		f.table.head()
	}
}

// RunningHead is the short head on a document's later pages; returns the y below it.
func RunningHead(d *Doc, left, right float64, title string) float64 {
	title = strings.ToUpper(title)
	top := d.h - formTop + 6
	if h := d.head; h != nil {
		d.Text(left, top, d.Fit(h.Name, (right-left)*0.6, SansBold, 10.5), SansBold, 10.5, h.Deep)
		d.Text(right-d.Width(title, SansBold, 7.5), top, title, SansBold, 7.5, Muted)
		d.Line(left, top-10, right, top-10, 1, h.Accent)
		return top - 34
	}
	d.Text(left, top, "Hostel", Bold, 11, Ink)
	d.Text(left+d.Width("Hostel", Bold, 11), top, "Palika", Bold, 11, Brand)
	d.Text(right-d.Width(title, Bold, 8), top, title, Bold, 8, Ink)
	d.Line(left, top-10, right, top-10, 0.8, Ink)
	return top - 34
}

// Band is Section's shaded band at baseline y, with an optional note flush right.
func Band(d *Doc, left, right, y float64, title, note string) {
	if h := d.head; h != nil {
		d.RoundRect(left, y-6, right-left, 20, 5, nil, 0, &h.Soft)
		d.Text(left+9, y, strings.ToUpper(title), SansBold, 8, h.Deep)
		if note != "" {
			note = d.Fit(note, (right-left)/2, Sans, 7.5)
			d.Text(right-9-d.Width(note, Sans, 7.5), y, note, Sans, 7.5, Muted)
		}
		return
	}
	d.Rect(left, y-6, right-left, 20, nil, 0, &BandFill)
	d.Text(left+8, y, strings.ToUpper(title), Bold, 10, Ink)
	if note != "" {
		note = d.Fit(note, (right-left)/2, Regular, 8)
		d.Text(right-8-d.Width(note, Regular, 8), y, note, Regular, 8, Ink)
	}
}

// Section is a shaded band with the section's name in capitals.
func (f *Form) Section(title string) {
	f.table = nil
	if f.Y < f.bodyTop {
		f.Y -= 10
	}
	f.Need(28 + 40)
	Band(f.D, f.Left, f.Right, f.Y, title, "")
	f.Y -= 28
}

// Field is one label-over-value pair; Big draws the value as the receipt draws Amount.
type Field struct {
	Label, Value string
	Big          bool
}

// Fields is one row of label-over-value fields on a ruled line, two to a row;
// full gives the one field the whole width. Empty values are left out.
func (f *Form) Fields(full bool, fields ...Field) {
	shown := fields[:0:0]
	for _, x := range fields {
		if x.Value != "" {
			shown = append(shown, x)
		}
	}
	if len(shown) == 0 {
		return
	}
	f.Need(36)
	column := f.Width() / 2
	if full {
		column = f.Width()
	}
	for i, x := range shown {
		left := f.Left + float64(i)*column
		size := 12.0
		if x.Big {
			size = 16
		}
		f.D.Text(left, f.Y, x.Label, Regular, 9, Ink)
		f.D.Text(left, f.Y-16, f.D.Fit(x.Value, column-16, Bold, size), Bold, size, Ink)
		f.D.Line(left, f.Y-22, left+column-16, f.Y-22, 0.5, FieldRule)
	}
	f.Y -= 36
}

// Tiles is a row of headline figures under a letterhead (mockup.html, "tiles");
// a Big one is the figure the page is about.
func (f *Form) Tiles(fields ...Field) {
	h := f.D.head
	if h == nil || len(fields) == 0 {
		return
	}
	const gap, height = 10.0, 44.0
	f.Need(height + 16)
	width := (f.Width() - gap*float64(len(fields)-1)) / float64(len(fields))
	bottom := f.Y - height + 10
	for i, x := range fields {
		left := f.Left + float64(i)*(width+gap)
		border, ink, fill := Line, Body, White
		if x.Big {
			border, ink, fill = h.Accent, h.Deep, h.Soft
		}
		f.D.RoundRect(left, bottom, width, height, 7, &border, 1, &fill)
		f.D.Text(left+10, bottom+height-15, f.D.Fit(x.Label, width-20, Sans, 8), Sans, 8, Muted)
		f.D.Text(left+10, bottom+11, f.D.Fit(x.Value, width-20, SansHeavy, 14), SansHeavy, 14, ink)
	}
	f.Y = bottom - 22
}

// Note is a line of plain text under the body.
func (f *Form) Note(text string) {
	f.Need(formRow)
	f.D.Text(f.Left, f.Y, f.D.Fit(text, f.Width(), Regular, formSize), Regular, formSize, Ink)
	f.Y -= formRow
}

// Gap moves down.
func (f *Form) Gap(points float64) { f.Y -= points }

// Column is one table column; Weight shares the width out, Right aligns numbers.
type Column struct {
	Label  string
	Weight float64
	Right  bool
}

// Table is a ruled table that carries its head onto every page it runs to.
type Table struct {
	f             *Form
	cols          []Column
	lefts, rights []float64
}

// Table opens a table under the current section and draws its head.
func (f *Form) Table(cols ...Column) *Table {
	total := 0.0
	for _, c := range cols {
		total += c.Weight
	}
	t := &Table{f: f, cols: cols, lefts: make([]float64, len(cols)), rights: make([]float64, len(cols))}
	x := f.Left
	for i, c := range cols {
		t.lefts[i] = x
		x += c.Weight / total * f.Width()
		t.rights[i] = x
	}
	f.Need(formRow * 3)
	f.table = t
	t.head()
	return t
}

func (t *Table) head() {
	f := t.f
	t.cells(t.labels(), Bold)
	f.D.Line(f.Left, f.Y-5, f.Right, f.Y-5, 0.8, Ink)
	f.Y -= formRow + 2
}

func (t *Table) labels() []string {
	out := make([]string, len(t.cols))
	for i, c := range t.cols {
		out[i] = c.Label
	}
	return out
}

func (t *Table) cells(cells []string, font Font) {
	d := t.f.D
	for i, cell := range cells {
		if i >= len(t.cols) || cell == "" {
			continue
		}
		pad := 4.0
		if i == 0 {
			pad = 0
		}
		width := t.rights[i] - t.lefts[i] - pad - 4
		if t.cols[i].Right {
			width -= 8
		}
		if i == len(t.cols)-1 {
			width += 4
		}
		// A figure is never cut short: it may use the gap before it instead.
		text := cell
		if !t.cols[i].Right {
			text = d.Fit(cell, width, font, formSize)
		}
		if t.cols[i].Right {
			edge := t.rights[i] - 12
			if i == len(t.cols)-1 {
				edge = t.rights[i]
			}
			d.Text(edge-d.Width(text, font, formSize), t.f.Y, text, font, formSize, Ink)
		} else {
			d.Text(t.lefts[i]+pad, t.f.Y, text, font, formSize, Ink)
		}
	}
}

// Row draws one row; a cell longer than its column is clipped.
func (t *Table) Row(cells ...string) {
	t.f.Need(formRow)
	t.cells(cells, Regular)
	t.f.D.Line(t.f.Left, t.f.Y-5, t.f.Right, t.f.Y-5, 0.5, RowRule)
	t.f.Y -= formRow
}

// Total draws a bold row under a strong rule.
func (t *Table) Total(cells ...string) {
	f := t.f
	f.Need(formRow + 4)
	f.D.Line(f.Left, f.Y+formRow-5, f.Right, f.Y+formRow-5, 0.8, Ink)
	t.cells(cells, Bold)
	f.Y -= formRow + 4
}

// Finish writes the footer on every page the form drew: lines at the bottom
// left, as the receipt's, and the page number when there is more than one.
func (f *Form) Finish(lines ...string) {
	last := f.D.Page()
	count := last - f.first + 1
	if f.D.head != nil {
		for n := f.first; n <= last; n++ {
			f.D.GoToPage(n)
			label := ""
			if count > 1 {
				label = "Page " + strconv.Itoa(n-f.first+1) + " of " + strconv.Itoa(count)
			}
			f.D.DrawFoot(f.Left, f.Right, 34, lines, label)
		}
		f.D.GoToPage(last)
		return
	}
	for n := f.first; n <= last; n++ {
		f.D.GoToPage(n)
		for i, line := range lines {
			y := 56 + 14*float64(len(lines)-1-i)
			f.D.Text(f.Left, y, f.D.Fit(line, f.Width()-70, Regular, formSize), Regular, formSize, Ink)
		}
		if count > 1 {
			label := "Page " + strconv.Itoa(n-f.first+1) + " of " + strconv.Itoa(count)
			f.D.Text(f.Right-f.D.Width(label, Regular, formSize), 56, label, Regular, formSize, Ink)
		}
	}
	f.D.GoToPage(last)
}
