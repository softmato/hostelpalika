package export

import (
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/pdf"
)

// Report is ReportExport: one table, ready for CSV or the branded PDF.
type Report struct {
	Columns        []Column
	Rows           []map[string]any
	FilenamePrefix string
	Period         string
}

const (
	portraitW, portraitH = 595.28, 841.89
	bodySize             = 9.0
)

var (
	numericCell = regexp.MustCompile(`^-?[\d,]+(\.\d+)?%?$`)
	notWinAnsi  = regexp.MustCompile(`[^ -~·]`)
)

// Sanitize is report-pdf's sanitize: what the standard fonts can draw.
func Sanitize(s string) string {
	return notWinAnsi.ReplaceAllString(strings.NewReplacer("‘", "'", "’", "'", "“", `"`, "”", `"`, "–", "-", "—", "-").Replace(s), "")
}

func reportTitle(prefix string) string {
	words := []string{}
	for _, w := range strings.Split(prefix, "-") {
		if w != "" {
			words = append(words, w)
		}
	}
	if len(words) == 0 {
		return "Report"
	}
	first := strings.ToUpper(words[0][:1]) + words[0][1:]
	if len(words) == 1 {
		return first
	}
	return first + " " + strings.Join(words[1:], " ")
}

// RenderPDF is renderReportPdf: the receipt's layout, landscape past six columns.
func RenderPDF(r Report, scopeName string, at time.Time) ([]byte, error) {
	d, margin := pdf.New(), 56.0
	if len(r.Columns) > 6 {
		d, margin = pdf.NewSized(portraitH, portraitW), 40
	}
	title := Sanitize(reportTitle(r.FilenamePrefix))
	d.SetMeta(title, "HostelPalika", "HostelPalika")
	rows := make([][]string, len(r.Rows))
	for i, row := range r.Rows {
		cells := make([]string, len(r.Columns))
		for j, col := range r.Columns {
			cells[j] = Sanitize(CellText(row[col.Key]))
		}
		rows[i] = cells
	}
	cols := make([]pdf.Column, len(r.Columns))
	for j, col := range r.Columns {
		label := Sanitize(col.Label)
		filled, allNumbers := 0, true
		widest := d.Width(label, pdf.Bold, bodySize)
		for i, row := range rows {
			if row[j] != "" {
				filled++
				allNumbers = allNumbers && numericCell.MatchString(row[j])
			}
			if i < 300 {
				widest = max(widest, d.Width(row[j], pdf.Regular, bodySize))
			}
		}
		cols[j] = pdf.Column{Label: label, Weight: min(max(widest+12, 44), 220), Right: filled > 0 && allNumbers}
	}
	f := pdf.NewForm(d, margin, title, Sanitize(scopeName))
	f.Section("Report details")
	noun := "rows"
	if len(rows) == 1 {
		noun = "row"
	}
	f.Fields(false, pdf.Field{Label: "Generated on", Value: Sanitize(bs.FormatHostelDateTime(at, ""))}, pdf.Field{Label: "Period", Value: Sanitize(r.Period)})
	f.Fields(false, pdf.Field{Label: "Rows", Value: strconv.Itoa(len(rows)) + " " + noun})
	f.Section(title)
	t := f.Table(cols...)
	if len(rows) == 0 {
		f.Note("Nothing to report for this period.")
	}
	for _, row := range rows {
		t.Row(row...)
	}
	f.Finish("HostelPalika - " + title + ".")
	return d.Bytes()
}

// WriteReport is reportExportResponse: never cached, a snapshot of today's figures.
func WriteReport(w http.ResponseWriter, r Report, format, scopeName string, at time.Time) error {
	if format == "csv" {
		WriteCSV(w, CSV(r.Columns, r.Rows), CSVFilename(r.FilenamePrefix, at))
		return nil
	}
	body, err := RenderPDF(r, scopeName, at)
	if err != nil {
		return err
	}
	w.Header().Set("cache-control", "no-store")
	w.Header().Set("content-disposition", `attachment; filename="`+r.FilenamePrefix+"-"+at.UTC().Format("2006-01-02")+`.pdf"`)
	w.Header().Set("content-type", "application/pdf")
	w.WriteHeader(http.StatusOK)
	_, err = w.Write(body)
	return err
}
