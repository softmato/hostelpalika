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

// NativeAddressBroken tells superadmin and the owner that a client's web address does not open.
// target is where its record leads, "" for a name on our own domain. Go only: the check is Go's.
func NativeAddressBroken(url, host, hostelName, target string) Content {
	parts := []string{Paragraph("The web address of <strong>" + EscapeHTML(hostelName) + "</strong>, <strong>" + EscapeHTML(host) + "</strong>, does not open."),
		Paragraph("Links in mails open on HostelPalika until it works again. Then they change back by themselves.")}
	if target != "" {
		parts = append(parts, Paragraph("Check that this record is still there, where the domain is managed:"),
			DetailsTable([]DetailRow{{Label: "Type", Value: "CNAME"}, {Label: "Name", Value: host}, {Label: "Value", Value: target}}))
	}
	return Content{Category: Alert, Subject: hostelName + ": " + host + " does not open", HTML: EmailLayout(Layout{
		Heading: "Your web address stopped working", Urgent: true, BodyHTML: strings.Join(append(parts, CTAButton(url, "Open HostelPalika")), "\n")})}
}

// NativeMailBroken tells superadmin and the owner that a client's mail domain lost its
// records, or that Resend refuses it although it has them. Go only: the check is Go's.
func NativeMailBroken(url, domain, hostelName string, missing []DNSRecord) Content {
	why := "because its DNS records are missing"
	if len(missing) == 0 {
		why = "because our mail provider refuses it, although its DNS records are there"
	}
	parts := []string{Paragraph("Mail for <strong>" + EscapeHTML(hostelName) + "</strong> can no longer leave from <strong>" + EscapeHTML(domain) + "</strong>, " + why + "."),
		Paragraph("Login codes and password resets still go, from HostelPalika. Other mail waits up to 7 days and goes by itself when the domain works again.")}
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

// NativeStep is one step of a client's way to live, to the owner or to superadmin: what
// happened, and the one thing to do next. Go only.
type NativeStep struct {
	Heading, Button, URL string
	Lines                []string // plain text
	Rows                 []DetailRow
	Attached             bool // the bill is with it
}

func NativeStepMail(in NativeStep) Content {
	parts := []string{}
	for _, line := range in.Lines {
		parts = append(parts, Paragraph(strings.ReplaceAll(EscapeHTML(line), "\n", "<br>")))
	}
	if len(in.Rows) > 0 {
		parts = append(parts, DetailsTable(in.Rows))
	}
	parts = append(parts, CTAButton(in.URL, in.Button))
	if in.Attached {
		parts = append(parts, SmallPrint("The bill is attached."))
	}
	return Content{Category: Billing, Subject: in.Heading, HTML: EmailLayout(Layout{Eyebrow: "Native Branding", Heading: in.Heading, BodyHTML: strings.Join(parts, "\n")})}
}

// JobAlert tells a superadmin a scheduled job failed, timed out or was missed.
// Go only: TS jobs ran from cron-job.org and alerted nobody.
func JobAlert(cronURL, job, problem string) Content {
	return Content{Category: Alert, Subject: "Scheduled job needs a look: " + job, HTML: EmailLayout(Layout{
		Heading: "A scheduled job needs a look", Urgent: true,
		BodyHTML: strings.Join([]string{Paragraph("<strong>" + EscapeHTML(job) + "</strong> " + EscapeHTML(problem) + "."),
			Paragraph("You get this once per job every 6 hours while it keeps failing."), CTAButton(cronURL, "Open Cron")}, "\n")})}
}
