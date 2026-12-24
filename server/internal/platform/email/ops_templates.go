package email

import (
	"strconv"
	"strings"
	"unicode/utf16"
)

// jsUnits is String#length; jsPrefix is String#slice(0, n).
func jsUnits(s string) int { return len(utf16.Encode([]rune(s))) }

func jsPrefix(s string, n int) string {
	u := utf16.Encode([]rune(s))
	if len(u) <= n {
		return s
	}
	return string(utf16.Decode(u[:n]))
}

// ResidentNewNotice is residentNewNoticeEmail (templates/resident/new-notice.ts).
// Its mailbox depends on the notice: an urgent one is the hostel raising its voice.
func ResidentNewNotice(body, category, hostelName string, isUrgent bool, noticesURL, title string) Content {
	preview := body
	if units := jsUnits(body); units > 400 {
		preview = strings.TrimRight(jsPrefix(body, 400), " \t\r\n") + "…"
	}
	prefix, heading, cat := "New notice", "New notice", Info
	if isUrgent {
		prefix, heading, cat = "Urgent notice", "Urgent notice", Alert
	}
	lead := "<strong>" + EscapeHTML(hostelName) + "</strong> has a new notice"
	if category != "" {
		lead += " (" + EscapeHTML(category) + ")"
	}
	lead += "."
	return Content{Category: cat, Subject: prefix + ": " + title + " — " + hostelName, HTML: EmailLayout(Layout{
		Heading: heading, Urgent: isUrgent,
		BodyHTML: strings.Join([]string{Paragraph(lead), Paragraph("<strong>" + EscapeHTML(title) + "</strong>"),
			Paragraph(strings.ReplaceAll(EscapeHTML(preview), "\n", "<br/>")), CTAButton(noticesURL, "Read notice")}, "\n")})}
}

var complaintStatusLabel = map[string]string{"IN_PROGRESS": "in progress", "PENDING": "pending", "REJECTED": "closed", "RESOLVED": "fixed"}

// ComplaintStatusUpdated is complaintStatusUpdatedEmail (templates/resident/complaint-status-updated.ts).
func ComplaintStatusUpdated(complaintsURL, hostelName, response, status, title string) Content {
	label, ok := complaintStatusLabel[status]
	if !ok {
		label = strings.ToLower(status)
	}
	parts := []string{Paragraph("<strong>" + EscapeHTML(hostelName) + "</strong> updated your complaint <strong>" + EscapeHTML(title) + "</strong>."),
		Paragraph("Status: <strong>" + EscapeHTML(label) + "</strong>")}
	if response != "" {
		parts = append(parts, Paragraph("Note from the hostel: “"+EscapeHTML(response)+"”"))
	}
	parts = append(parts, CTAButton(complaintsURL, "See complaint"))
	return Content{Category: Support, Subject: "Your complaint is now " + label + " — " + hostelName,
		HTML: EmailLayout(Layout{Heading: "Your complaint is updated", BodyHTML: strings.Join(parts, "\n")})}
}

// ComplaintResolved is complaintResolvedEmail (templates/resident/complaint-resolved.ts).
func ComplaintResolved(complaintsURL, hostelName, response, title string) Content {
	parts := []string{Paragraph("<strong>" + EscapeHTML(hostelName) + "</strong> says your complaint <strong>" + EscapeHTML(title) + "</strong> is fixed.")}
	if response != "" {
		parts = append(parts, Paragraph("What they did: “"+EscapeHTML(response)+"”"))
	}
	parts = append(parts, Paragraph("Is it really fixed? Tap below to say yes. If not, open it again and tell them."), CTAButton(complaintsURL, "Yes, it is fixed"))
	return Content{Category: Support, Subject: "Your complaint is fixed: " + title + " — " + hostelName,
		HTML: EmailLayout(Layout{Heading: "Your complaint is fixed", BodyHTML: strings.Join(parts, "\n")})}
}

// DNSRecord is one a client's people add where their domain is managed.
type DNSRecord struct {
	Type, Name, Value string
	Priority          int
}

// NativeMailBroken tells superadmin and the owner that a client's mail domain lost its
// records. Go only: the check is Go's.
func NativeMailBroken(url, domain, hostelName string, missing []DNSRecord) Content {
	parts := []string{Paragraph("Mail for <strong>" + EscapeHTML(hostelName) + "</strong> can no longer leave from <strong>" + EscapeHTML(domain) + "</strong>, because its DNS records are missing."),
		Paragraph("Login codes and password resets still go, from HostelPalika. Other mail waits up to 7 days and goes by itself when the records are back.")}
	if len(missing) > 0 {
		parts = append(parts, Paragraph("Add these again where the domain is managed:"))
	}
	for _, r := range missing {
		rows := []DetailRow{{Label: "Type", Value: r.Type}, {Label: "Name", Value: r.Name}, {Label: "Value", Value: r.Value}}
		if r.Priority > 0 {
			rows = append(rows, DetailRow{Label: "Priority", Value: strconv.Itoa(r.Priority)})
		}
		parts = append(parts, DetailsTable(rows))
	}
	return Content{Category: Alert, Subject: hostelName + ": mail from " + domain + " stopped", HTML: EmailLayout(Layout{
		Heading: "Your mail domain stopped working", Urgent: true, BodyHTML: strings.Join(append(parts, CTAButton(url, "Open HostelPalika")), "\n")})}
}

// JobAlert tells a superadmin a scheduled job failed, timed out or was missed.
// Go only: TS jobs ran from cron-job.org and alerted nobody.
func JobAlert(cronURL, job, problem string) Content {
	return Content{Category: Alert, Subject: "Scheduled job needs a look: " + job, HTML: EmailLayout(Layout{
		Heading: "A scheduled job needs a look", Urgent: true,
		BodyHTML: strings.Join([]string{Paragraph("<strong>" + EscapeHTML(job) + "</strong> " + EscapeHTML(problem) + "."),
			Paragraph("You get this once per job every 6 hours while it keeps failing."), CTAButton(cronURL, "Open Cron")}, "\n")})}
}
