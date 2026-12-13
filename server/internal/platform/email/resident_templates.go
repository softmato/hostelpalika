package email

import (
	"github.com/softmato/hostelpalika/server/internal/platform/money"
	"strconv"
	"strings"
	"time"
)

// SOSAlert is sosAlertEmail (templates/guardian/sos-alert.ts).
func SOSAlert(actionURL, hostelName, message string, guardian bool, residentName, residentPhone string, triggeredAt time.Time) Content {
	lead := "<strong>" + EscapeHTML(residentName) + "</strong> pressed SOS at <strong>" + EscapeHTML(hostelName) + "</strong>. They need help. Please go now."
	if guardian {
		lead = "<strong>" + EscapeHTML(residentName) + "</strong> pressed SOS at <strong>" + EscapeHTML(hostelName) + "</strong>. They need help. The hostel staff also got this message."
	}
	parts := []string{Paragraph(lead), Paragraph("Time: " + EscapeHTML(triggeredAt.UTC().Format("2006-01-02 15:04")) + " UTC.")}
	if residentPhone != "" {
		parts = append(parts, Paragraph("Resident phone: <strong>"+EscapeHTML(residentPhone)+"</strong>"))
	}
	if message != "" {
		parts = append(parts, Paragraph("Message: \u201c"+EscapeHTML(message)+"\u201d"))
	}
	parts = append(parts, CTAButton(actionURL, "Open SOS"))
	return Content{Category: Alert, Subject: "SOS: " + residentName + " needs help \u2014 " + hostelName, HTML: EmailLayout(Layout{
		Heading: "\U0001F6A8 SOS \u2014 needs help now", Urgent: true, BodyHTML: strings.Join(parts, "\n")})}
}

// NewComplaint is newComplaintEmail (templates/hostel/staff-alerts.ts).
func NewComplaint(complaintsURL, from, hostelName, title, kind string) Content {
	return Content{Category: Support, Subject: "New complaint: " + title + " \u2014 " + hostelName, HTML: EmailLayout(Layout{
		Heading: "New complaint",
		BodyHTML: strings.Join([]string{DetailsTable([]DetailRow{{Label: "From", Value: from}, {Label: "Type", Value: typeLabel(kind)}, {Label: "Complaint", Value: title}}),
			CTAButton(complaintsURL, "Open complaints")}, "\n")})}
}

func typeLabel(kind string) string {
	lower := strings.ReplaceAll(strings.ToLower(kind), "_", " ")
	if lower == "" {
		return ""
	}
	return strings.ToUpper(lower[:1]) + lower[1:]
}

// ClearedMembership names one staff place stood down.
type ClearedMembership struct{ HostelName, Role string }

func roleLabel(role string) string {
	switch role {
	case "GUARDIAN":
		return "Guardian"
	case "HOSTEL_ADMIN":
		return "Hostel admin"
	case "RESIDENT":
		return "Resident"
	case "SERVICE_PROVIDER":
		return "Service provider"
	case "WARDEN":
		return "Warden"
	}
	return strings.ReplaceAll(strings.ToLower(role), "_", " ")
}

// ResidentAccessCleared is residentAccessClearedEmail: says exactly what becoming
// a resident took away.
func ResidentAccessCleared(memberships []ClearedMembership, clearedRole, hostelName string, reactivatedInvite bool, residentName string) Content {
	var items strings.Builder
	item := func(html string) { items.WriteString(`<li style="margin:0 0 8px;">` + html + `</li>`) }
	if clearedRole != "" {
		item("Your old <strong>" + EscapeHTML(roleLabel(clearedRole)) + "</strong> access is closed. Your account is now a resident account.")
	}
	for _, m := range memberships {
		item("You are no longer " + EscapeHTML(strings.ToLower(roleLabel(m.Role))) + " at <strong>" + EscapeHTML(m.HostelName) + "</strong>.")
	}
	if reactivatedInvite {
		item("An old invite you did not accept is closed. Your account is now on.")
	}
	return Content{Category: Info, Subject: "Your account is now a resident account at " + hostelName, HTML: EmailLayout(Layout{
		Heading: "Your account has changed",
		BodyHTML: strings.Join([]string{
			Paragraph("Hi " + EscapeHTML(residentName) + ", <strong>" + EscapeHTML(hostelName) + "</strong> added you as a resident. So now you log in as a resident."),
			Paragraph("So we removed this:"),
			`<ul style="margin:0 0 16px;padding-left:20px;font-size:15px;line-height:1.6;">` + items.String() + `</ul>`,
			Paragraph("Your password and Google login are the same. Log in the same way as before. Nothing else changed."),
			Paragraph("Something wrong? Reply to this email and we will fix it."),
		}, "\n")})}
}

// GuardianInvitation is guardianInvitationEmail.
func GuardianInvitation(acceptURL string, expiresInDays int, hostelName string, permissions []string, residentName string) Content {
	list := Paragraph("They have not shared anything yet. You will only see the hostel's contact details.")
	if len(permissions) > 0 {
		var b strings.Builder
		for _, x := range permissions {
			b.WriteString("<li>" + EscapeHTML(x) + "</li>")
		}
		list = `<ul style="margin:0 0 16px;padding-left:20px;font-size:15px;line-height:1.6;">` + b.String() + `</ul>`
	}
	return Content{Category: Info, Subject: residentName + " added you as their guardian \u2014 " + hostelName, HTML: EmailLayout(Layout{
		Heading: "You are invited as guardian",
		BodyHTML: strings.Join([]string{
			Paragraph("<strong>" + EscapeHTML(residentName) + "</strong> added you as their guardian at <strong>" + EscapeHTML(hostelName) + "</strong>."),
			Paragraph("You can see:"), list,
			Paragraph("You will only see the things above. The resident can change this any time."),
			CTAButton(acceptURL, "Accept"),
			Paragraph(`<span style="color:#64748b;font-size:13px;">This link works for ` + strconv.Itoa(expiresInDays) + ` days.</span>`),
		}, "\n")})}
}

// CredentialsIssued is credentialsIssuedEmail.
func CredentialsIssued(roleLabel, addr, temporaryPassword, loginURL string) Content {
	return Content{Category: Security, Subject: "Your " + PlatformName + " login details", HTML: EmailLayout(Layout{
		Heading: "Your account is ready",
		BodyHTML: strings.Join([]string{
			Paragraph("We made a " + PlatformName + " account for you as <strong>" + EscapeHTML(roleLabel) + "</strong>."),
			Paragraph("Email: <strong>" + EscapeHTML(addr) + "</strong><br/>Temporary password: <strong>" + EscapeHTML(temporaryPassword) + "</strong>"),
			Paragraph("When you first log in, you will set a new password. Do not share this password with anyone."),
			CTAButton(loginURL, "Log in"),
		}, "\n")})}
}

// AccountUpgraded is accountUpgradedEmail.
func AccountUpgraded(roleLabel, dashboardURL, hostelName string) Content {
	context := ""
	if hostelName != "" {
		context = " for <strong>" + EscapeHTML(hostelName) + "</strong>"
	}
	return Content{Category: Security, Subject: "You have new access on " + PlatformName, HTML: EmailLayout(Layout{
		Heading: "You have new access",
		BodyHTML: strings.Join([]string{
			Paragraph("Your " + PlatformName + " account is now <strong>" + EscapeHTML(roleLabel) + "</strong>" + context + "."),
			Paragraph("Log in the same way as before (email and password, or Google). You will see your new dashboard."),
			CTAButton(dashboardURL, "Open dashboard"),
		}, "\n")})}
}

// HostelReclaimed is hostelReclaimedEmail.
func HostelReclaimed(hostelName, ownerName, portalURL string) Content {
	return Content{Category: Info, Subject: hostelName + " is back on HostelPalika", HTML: EmailLayout(Layout{
		Heading: "Your hostel is back",
		BodyHTML: strings.Join([]string{
			Greeting(ownerName),
			Paragraph("You claimed <strong>" + EscapeHTML(hostelName) + "</strong> back. Its portal and data are as you left them."),
			CTAButton(portalURL, "Open portal"),
		}, "\n"),
	})}
}

// ResidentLinked is residentLinkedEmail: the account already belongs to them,
// so no credentials travel.
func ResidentLinked(dashboardURL, hostelName, residentName string) Content {
	return Content{Category: Info, Subject: "You are now a resident of " + hostelName, HTML: EmailLayout(Layout{
		Heading: "Welcome to your hostel",
		BodyHTML: strings.Join([]string{
			Paragraph("Hi " + EscapeHTML(residentName) + ", <strong>" + EscapeHTML(hostelName) + "</strong> added you as a resident on " + PlatformName + "."),
			Paragraph("No new password needed. Log in the same way as before (email and password, or Google)."),
			CTAButton(dashboardURL, "Open my dashboard"),
			Paragraph("There you can see rent, payments, meals and notices, and send complaints."),
		}, "\n")})}
}

// WardRegistered is wardRegisteredEmail: tells a guardian their ward now lives
// at a hostel. A zero moveInDate drops the row; roomType's underscores read as spaces.
func WardRegistered(guardianName, hostelName, hostelPhone string, moveInDate time.Time, relation, residentName, roomType string) Content {
	rel := strings.ToLower(relation)
	if rel == "" {
		rel = "guardian"
	}
	return Content{Category: Info, Subject: residentName + " now stays at " + hostelName, HTML: EmailLayout(Layout{
		Heading: residentName + " now stays at " + hostelName,
		BodyHTML: strings.Join([]string{
			Paragraph("Hi " + EscapeHTML(guardianName) + ", <strong>" + EscapeHTML(hostelName) + "</strong> added <strong>" + EscapeHTML(residentName) + "</strong> as a resident and added you as their " + EscapeHTML(rel) + "."),
			DetailsTable([]DetailRow{
				{Label: "Hostel", Value: hostelName},
				{Label: "Room", Value: strings.ReplaceAll(roomType, "_", " ")},
				{Label: "Checking in", Value: EmailDate(moveInDate)},
				{Label: "Hostel phone", Value: hostelPhone},
			}),
			Paragraph("The hostel will call you in an emergency. Something wrong? Tell the hostel."),
		}, "\n")})}
}

// SectionTitle is sectionTitle: a bold line that opens a group of rows.
func SectionTitle(text string) string {
	return `<p style="margin:24px 0 4px;font-family:` + font + `;font-size:15px;line-height:22px;font-weight:700;color:` + colorStrong + `;">` + EscapeHTML(text) + `</p>`
}

// RegisteredFirstMonth is the rent bill raised with a registration.
type RegisteredFirstMonth struct {
	Amount        int64
	DueDate       time.Time
	Period        string
	Prorated      bool
	ReferenceCode string
}

// RegisteredInput is residentRegisteredEmail's argument; a zero money field is blank.
type RegisteredInput struct {
	AdmissionFee, DepositAmount, MonthlyRent int64
	DashboardURL, HostelName                 string
	FirstMonth                               *RegisteredFirstMonth
	MoveInDate                               time.Time
	ResidentName, RoomNumber, RoomType       string
	SignIn                                   string // ACTIVATION_CODE | EXISTING_ACCOUNT | NEW_ACCOUNT
	SignInEmail                              string
}

// ResidentRegistered is residentRegisteredEmail.
func ResidentRegistered(in RegisteredInput) Content {
	money := func(v int64) string {
		if v == 0 {
			return ""
		}
		return "NPR " + money.GroupUS(v)
	}
	first := ""
	if f := in.FirstMonth; f != nil {
		parts := []string{SectionTitle("To pay now"), DetailsTable([]DetailRow{
			{Label: "Month", Value: MonthName(f.Period)},
			{Emphasis: true, Label: "Amount", Value: money(f.Amount)},
			{Label: "Pay by", Value: EmailDate(f.DueDate)},
			{Label: "Reference code", Value: f.ReferenceCode},
		})}
		if f.Prorated {
			parts = append(parts, SmallPrint("Only from the day you check in, not the full month."))
		} else {
			parts = append(parts, "")
		}
		if f.ReferenceCode != "" {
			parts = append(parts, SmallPrint("Write the reference code when you pay, so the hostel knows it is you."))
		} else {
			parts = append(parts, "")
		}
		first = strings.Join(parts, "\n")
	}
	room := RoomTypeLabel(in.RoomType)
	if in.RoomNumber != "" {
		room += " · " + in.RoomNumber
	}
	var signIn string
	switch in.SignIn {
	case "EXISTING_ACCOUNT":
		signIn = "Log in the same way as before. No new password needed."
	case "NEW_ACCOUNT":
		addr := in.SignInEmail
		if addr == "" {
			addr = "this email"
		}
		signIn = "Your account is ready on " + EscapeHTML(addr) + ". Log in with Google, or tap “Forgot password” on the login page to set one."
	default:
		signIn = "To use the app, sign up or log in with this email address."
	}
	var body []string
	for _, b := range []string{
		Paragraph("Hi " + EscapeHTML(in.ResidentName) + ", <strong>" + EscapeHTML(in.HostelName) + "</strong> added you as a resident."),
		DetailsTable([]DetailRow{{Label: "Room", Value: room}, {Label: "Checking in", Value: EmailDate(in.MoveInDate)}, {Label: "Monthly rent", Value: money(in.MonthlyRent)},
			{Label: "Admission fee", Value: money(in.AdmissionFee)}, {Label: "Deposit", Value: money(in.DepositAmount)}}),
		first, CTAButton(in.DashboardURL, "Open my account"), SmallPrint(signIn), SmallPrint("Something wrong? Tell the hostel before you pay."),
	} {
		if b != "" {
			body = append(body, b)
		}
	}
	return Content{Category: Info, Subject: "Welcome to " + in.HostelName, HTML: EmailLayout(Layout{Heading: "Welcome to your hostel", BodyHTML: strings.Join(body, "\n")})}
}

// IDCardIssued is idCardIssuedEmail; the card rides along as PNG attachments.
func IDCardIssued(cardLabel, holderName, residentID, siteName string) Content {
	card := cardLabel + " ID card"
	return Content{Category: Info, Subject: "Your " + siteName + " " + card, HTML: EmailLayout(Layout{
		Heading:  "Your " + card,
		SiteName: siteName,
		BodyHTML: strings.Join([]string{
			Paragraph("Hi " + EscapeHTML(holderName) + ", your <strong>" + EscapeHTML(card) + "</strong> is attached to this email (front and back)."),
			Paragraph(`Your ID number:<br/><strong style="font-size:22px;letter-spacing:3px;">` + EscapeHTML(residentID) + `</strong>`),
			Paragraph("Save it on your phone. You can also download it again from your " + EscapeHTML(siteName) + " account."),
			Paragraph("Do not post this card online. Anyone who scans it can see your shared details."),
		}, "\n")})}
}

// ResidentQRActivation is residentQrActivationEmail; an empty qrImageURL falls
// back to the scan-in-the-app line.
func ResidentQRActivation(activationURL, code string, expiresAt time.Time, hostelName, qrImageURL, residentName string) Content {
	qrBlock := Paragraph("Scan the QR code in the " + PlatformName + " app, or use the code below on the web.")
	if qrImageURL != "" {
		qrBlock = `<p style="margin:0 0 16px;text-align:center;">
    <img src="` + EscapeHTML(qrImageURL) + `" alt="Activation QR code" width="200" height="200" style="border:1px solid #dbeee8;border-radius:12px;" />
  </p>`
	}
	return Content{Category: Security, Subject: "Start your " + PlatformName + " account — " + hostelName, HTML: EmailLayout(Layout{
		Heading: "Start your account",
		BodyHTML: strings.Join([]string{
			Paragraph("Hi " + EscapeHTML(residentName) + ", <strong>" + EscapeHTML(hostelName) + "</strong> made your account on " + PlatformName + "."),
			qrBlock,
			Paragraph(`Cannot scan? Type this code:<br/><strong style="font-size:22px;letter-spacing:3px;">` + EscapeHTML(code) + `</strong>`),
			CTAButton(activationURL, "Start my account"),
			Paragraph("This code works till <strong>" + EscapeHTML(expiresAt.UTC().Format("Mon, 02 Jan 2006 15:04:05 GMT")) + "</strong>. After that, ask your hostel for a new one."),
		}, "\n")})}
}

// OfferAwarded is offerAwardedEmail.
func OfferAwarded(kind, offerProgramURL string, percentOff float64, quarterLabel, residentName, title string) Content {
	how := "Our team will contact you to hand it over."
	if kind == "FEE_OFF" {
		how = "It comes off your next monthly fee: " + EscapeHTML("HostelPalika") + " pays " + strconv.FormatFloat(percentOff, 'f', -1, 64) + "% of it to your hostel for you. You do not need to do anything."
	}
	return Content{Category: Info, Subject: "You got an offer: " + title + " · Resident Offer Program", HTML: EmailLayout(Layout{
		Heading: "You got an offer",
		BodyHTML: strings.Join([]string{
			Paragraph("Hi " + EscapeHTML(residentName) + ", thank you for paying with your reference code in <strong>" + EscapeHTML(quarterLabel) + "</strong>. " + EscapeHTML("HostelPalika") + " is giving you:"),
			Paragraph("<strong>" + EscapeHTML(title) + "</strong>"),
			Paragraph(how),
			CTAButton(offerProgramURL, "See your offers"),
		}, "\n"),
	})}
}
