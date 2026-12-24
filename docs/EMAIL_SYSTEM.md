# EMAIL_SYSTEM.md — Email Triggers & Templates

**Email Provider:** Resend
**Sending Strategy:** Immediate (no batching/digesting in v1)

This document specifies EVERY email trigger in the system. All emails must be implemented from Phase 1 onward as needed per phase.

Sections 1–9 are the *trigger* specification — what gets sent, to whom, with
what data. Section 0 below is the *infrastructure*: how any of it actually
leaves the building.

---

## 0. Sending Infrastructure

### 0.1 The shared Softmato domain

> **Since 2026-12-24 the live server sends from `hostelpalika.com`**, from HostelPalika's own Resend account: `RESEND_API_KEY`
> (may only send), `EMAIL_DOMAIN` and `RESEND_DOMAINS_KEY` (full access, adds clients' domains; on the VPS only) belong to
> that one account and change together. The Softmato pair stays in the VPS `.env`, commented out, as the way back. The Vercel
> standby and the root `.env` still send from `softmato.com`. What follows describes that shared domain.

This product does not own an email domain. It sends through Softmato's central
one, which every Softmato SaaS shares:

```
                    softmato.com
                         |
                  DNS managed by Vercel
                         |
          +--------------+--------------+
          |                             |
        Resend                       ImprovMX
      SEND (outbound)             RECEIVE (inbound)
          |                             |
          |                             v
          |                   work.softmato@gmail.com
          v
   info@ alert@ billing@ security@ support@ noreply@
```

Two consequences the code depends on:

- **The domain is verified as a whole in Resend.** Any local-part on it can send
  without its own verification. Adding a new mailbox to send *from* costs
  nothing and needs no DNS change.
- **Sending and receiving are separate systems.** A Resend sender address does
  not create an inbox. A reply only reaches a person if that same address also
  exists as an **ImprovMX forwarding alias** to `work.softmato@gmail.com`.

Never point the root MX records at a second receiving provider, and never delete
Resend's DKIM/SPF/return-path records. Both are DNS changes made in **Vercel**,
not at the registrar.

### 0.2 Categories — which mailbox a message comes from

Because local-parts are free, the local-part carries meaning. A resident who
sees `alert@` in their inbox knows before opening it that this one is not a
receipt.

| Category | Mailbox | What it carries |
|---|---|---|
| `info` | `info@` | Ordinary product mail — notices, approvals, invitations, confirmations |
| `alert` | `alert@` | Needs attention now — SOS, overdue fees, a gateway that is down, an urgent notice |
| `billing` | `billing@` | Money — invoices, receipts, reminders, refunds |
| `security` | `security@` | Credentials and account safety — OTPs, resets, deletion, issued logins |
| `support` | `support@` | Mail a person will reply to — inquiries, complaint threads |
| `noreply` | `noreply@` | Machine mail with nothing to say back to |

The split is by **what the message is**, not by which module sent it: a payment
gateway going down is an `alert` although it comes out of finance, and a
password reset is `security` although auth also sends ordinary `info` mail.

The display name gains a matching suffix, so `billing` mail arrives from
`HostelHub Billing <billing@softmato.com>` while `info` mail is just
`HostelHub <info@softmato.com>`.

### 0.2a Where replies go

Sending from a mailbox does not make it able to *receive* — that needs an
ImprovMX forwarding alias per address. So the `From` and the `Reply-To` are
answering different questions, and only one of them has to be a real inbox.

Every category except `noreply` carries **`Reply-To: info@<domain>`** unless the
platform owner sets an explicit address. That is derived from the sending domain
at send time, so it can never point somewhere unowned, and it means **one alias
(`info@`) is enough to make every reply in the product reach a human.**

`noreply` carries no `Reply-To` at all — that is the whole meaning of the
category.

> **This was a real bug, briefly.** `Reply-To` originally fell back to the site's
> public support email, whose shipped default is `support@hostelhub.com.np` — a
> domain nobody owns. Sending worked flawlessly and every reply bounced. The
> support email is a contact detail printed in the footer for humans to read; it
> is not a routing address and is no longer consulted here. `replyToFor()` in
> `packages/shared/src/email/identity.ts` owns this now, with tests.

**Inbound aliases to create in ImprovMX:** `info@` is the one that matters —
it catches every reply. Add `support@` and `billing@` only if you want mail sent
*directly* to those addresses (from a business card, the footer) to land too;
replies do not need them. `alert@`, `security@` and `noreply@` are outbound-only
by design.

### 0.3 Where the sender is configured

| Piece | Lives in | Why |
|---|---|---|
| Sending domain | `EMAIL_DOMAIN` env | Must match what Resend verified. A typo in a settings form would silently stop all email. |
| Display name | Website Config → Site Content → **Email Sending** | Branding. Falls back to the site name. |
| Reply-to | same | Falls back to `info@<domain>` — **not** to the public support email. See §0.2a. |
| Local-part per category | same | The platform owner decides which mailboxes exist. Falls back to the table above. |

Every configurable field may be left blank; blank means "use the fallback", so a
fresh database sends correctly branded mail from the right mailboxes without
anyone opening the settings page.

`packages/shared` cannot read the database — it is shared with the mobile app —
so it exposes a resolver hook that `apps/web/src/lib/email-identity.ts` fills in
at boot from `instrumentation.ts`. Settings are cached for 60 seconds and the
in-flight read is shared, so a broadcast of 500 notices costs one settings read,
not 500.

### 0.4 Template structure

Templates are plain TypeScript functions returning `EmailContent`
(`{ category, subject, html }`) — no React Email, no Handlebars, no runtime
template resolution by name.

```
packages/shared/src/email/
  identity.ts            # categories, mailbox map, From-header assembly
  sender.ts              # sendEmail() — the only thing that talks to Resend
  templates/
    layout.ts            # emailLayout / ctaButton / paragraph / greeting / smallPrint /
                         # textLink / detailsTable / escapeHtml / monthName / emailDate
    account/    auth/    billing/    cook/    guardian/    hostel/
    payment/    platform/ resident/  service-provider/     store/
```

Each template declares its own category, so a call site never names one:

```typescript
// packages/shared/src/email/templates/payment/payment-overdue.ts
return {
  category: "alert",
  subject: `Payment overdue — ${monthName(input.month)} · ${input.hostelName}`,
  html: emailLayout({ ... }),
};
```

```typescript
// the call site — spreading the template carries the category with it
await sendEmail({ to: resident.email, ...paymentOverdueEmail({ ... }) });
```

`sendEmail()` never throws: a business flow must not fail because delivery did.
It returns `{ sent: false, reason }` and logs. With no `RESEND_API_KEY` (local
development) it logs the message instead of sending it.

Interpolate anything user-provided through `escapeHtml()` — `bodyHtml` is
trusted markup.

### 0.5 The look

Every email is drawn by `emailLayout`, so these rules hold for all of them:

- **Black, white and green.** Dark text on a white card on a light grey
  canvas. The brand green (`#0a8a4b`) is used for the product name above the
  card and for the one button, and nowhere else. There is no painted header
  block.
- **Red only means "now".** `urgent: true` turns the small label above the
  heading red (`#dc2626`), and nothing else about the email changes.
- **One action per email.** It is `ctaButton`, a table cell rather than a styled
  link so that Outlook keeps its padding. The address is printed under it.
- **Figures go in `detailsTable`, not in sentences.** It shows label left and
  value right, with a hairline between rows. The one figure the email is about
  is set larger with `emphasis`, and a blank value drops its row.
- **A preheader on anything new.** This is the inbox preview line, and it is
  written for the purpose rather than left to the email's first words.
- **Dates in both calendars.** `emailDate` prints `Aswin 1, 2083 BS (17 Sep
  2026)`, read off the Nepal day. `monthName` names a BS period key (`2083-05`)
  as `Bhadra 2083 BS`.
- Inline styles and tables only, because email clients ignore most CSS.

### 0.6 When Resend takes no more

Resend's free plan takes 100 mails a day (each recipient counts, and received mail too), refuses the rest with a 429
`daily_quota_exceeded` and does not keep them. A refusal that is not about the mail itself (429, 401, 403, 5xx, no answer)
goes on like this, in Go (`email.Sender.spare`) and TS (`spare` in `packages/shared/src/email/sender.ts`):

1. **Brevo**, when `BREVO_API_KEY` is set: 300 a day free. `EMAIL_DOMAIN` must be verified there too. We ask Brevo what is
   left, and only security mail and `urgent` mail (an SOS, a failed job) may use the last 50. A paid Brevo plan has no such limit.
2. **The waiting line**, `heldmails`: everything else is kept and counts as sent. Go's hourly `native-mail` job sends it
   when there is room; both limits are days in UTC, which end at 05:45 in Nepal. A mail is dropped a week after its first day
   there, also when it was tried and had to wait again.
3. A code or an SOS never waits. If neither company takes it, the caller is told it was not sent.

- While mail waits, that job fails on purpose, so superadmin gets the "job needs a look" alert (every 6 hours at most).
- A client's own domain (Native Branding) is known to Resend only: its urgent mail then leaves from our address, in the
  client's name, and the rest waits. In the hourly run that mail does not stop ours behind it, which Brevo can still take.
- Every request to Resend has an `Idempotency-Key`. When no answer comes, it is asked once more with the same key before Brevo,
  so a mail it already took is not sent twice. A 409 means our first try is still at work there, and counts as sent.
- When Resend refuses a whole page (`/emails/batch`) for one bad address, each mail of it goes on its own.
- Never add a second Resend account to get past the limit: their acceptable use policy forbids it.
- Brevo's API documents no List-Unsubscribe header, so those mails have only the footer link.
- Brevo's docs do not say what its API answers past its own limit, so we stop on what `GET /account` says is left.
- Brevo's key page says a key expires after 90 days unused. **Not handled yet:** before the key goes in, let a daily job use it.

### 0.7 Addresses that do not work

Resend puts an address that bounced for good on its suppression list, and may pause an account with more than 4% bounces.
Go's hourly `native-mail` job copies that list (`GET /suppressions`, with `RESEND_DOMAINS_KEY`) into `emailpreferences.deadAt`.

- Such an address gets no mail from us; the caller hears `dead_address`. Security and urgent mail is always tried.
- The hostel's admins get one bell row naming the residents, and the resident's page (web and app) says
  "This email does not work. Please correct it." until the address is changed.
- Somebody who marked us as spam is on the list as `complaint`. Their address is fine, so it is left out; Resend drops that mail.
- Works again: take the address off the list in Resend (**Emails → Suppressions**); the next hour clears it here.
- The list belongs to one Resend account. A new account starts empty.

---

## 1. Authentication & Account Emails

### 1.0 Signup One-Time Code

**Trigger:** `POST /api/v1/auth/otp/request` — the OTP signup flow
**Recipients:** the address being verified
**Template:** `auth/otp-code` · **Category:** `security`
**Subject:** "Your verification code"

**Data:**
```typescript
{
  code: string;
  expiresInMinutes?: number;  // from OTP_TTL_MINUTES
  siteName?: string;
}
```

Not in the original spec, and for a while not in the shared system either: the
auth service called Resend directly with its own hand-rolled HTML, its own
`From` header, and "HostelHub" hard coded into the subject, heading and body.
The one email a brand-new user is guaranteed to receive was the one email that
ignored whatever the platform owner had named the product. It now goes through
`sendEmail()` like everything else.

---

### 1.1 Email Verification (PUBLIC Signup)

**Trigger:** User signs up with email/password as PUBLIC role
**Recipients:** New user's email
**Template:** `auth/verification`
**Subject:** "Verify your email - Multi-Hostel Platform"

**Data:**
```typescript
{
  userName: string;
  verificationLink: string; // with time-limited token
  expiresIn: string; // "24 hours"
}
```

**Content:**
- Welcome message
- "Click to verify your email" CTA button
- Expiry notice
- Support contact

---

### 1.2 Hostel Admin Credentials (Post-Approval)

**Trigger:** Superadmin approves a hostel → auto-upgrades owner's account to HOSTEL_ADMIN
**Recipients:** Hostel owner's email
**Template:** `auth/credentials-issued`
**Subject:** "Your hostel has been approved! Login credentials inside"

**Data:**
```typescript
{
  hostelName: string;
  email: string;
  temporaryPassword: string; // only if new account created
  loginLink: string;
  dashboardLink: string;
}
```

**Content:**
- Congratulations message
- Login credentials (if applicable) OR note that existing password works
- Must change password on first login notice
- Dashboard link CTA
- Support contact

---

### 1.3 Warden Credentials

**Trigger:** Hostel admin creates a warden account
**Recipients:** Warden's email
**Template:** `auth/credentials-issued`
**Subject:** "You've been added as a warden - Login credentials"

**Data:**
```typescript
{
  hostelName: string;
  role: 'Warden';
  email: string;
  temporaryPassword: string;
  loginLink: string;
}
```

**Content:**
- "You've been added as warden for [Hostel Name]"
- Login credentials
- Must change password notice
- Support contact

---

### 1.4 Resident QR Activation

**Trigger:** Hostel admin registers a new resident
**Recipients:** Resident's email
**Template:** `resident/qr-activation`
**Subject:** "Welcome to [Hostel Name]! Activate your account"

**Data:**
```typescript
{
  residentName: string;
  hostelName: string;
  qrCodeImageUrl: string; // R2 URL
  activationCode: string; // fallback text code
  activationLink: string; // web activation page
  expiresIn: string; // "7 days"
}
```

**Content:**
- Welcome message
- QR code image (embedded)
- Alternative: manual activation code
- Activation link CTA
- Expiry notice
- Support contact

---

### 1.5 Guardian Invitation

**Trigger:** Resident sends guardian invitation
**Recipients:** Guardian's email
**Template:** `guardian/invitation`
**Subject:** "[Resident Name] has invited you as their guardian"

**Data:**
```typescript
{
  residentName: string;
  hostelName: string;
  relation: string;
  invitationLink: string;
  expiresIn: string;
}
```

**Content:**
- "[Resident Name] has added you as their [relation]"
- Brief explanation of guardian dashboard features
- "Accept invitation" CTA button
- Expiry notice
- Privacy assurance (limited access, not surveillance)

---

### 1.6 Password Reset

**Trigger:** User requests password reset
**Recipients:** User's email
**Template:** `auth/password-reset`
**Subject:** "Reset your password"

**Data:**
```typescript
{
  userName: string;
  resetLink: string;
  expiresIn: string;
}
```

**Content:**
- Password reset request confirmation
- "Reset password" CTA button
- Expiry notice
- "Didn't request this?" security notice

---

### 1.7 Account Upgraded

**Trigger:** PUBLIC account is upgraded to RESIDENT/WARDEN/GUARDIAN (account merge)
**Recipients:** User's email
**Template:** `auth/account-upgraded`
**Subject:** "Your account has been upgraded"

**Data:**
```typescript
{
  userName: string;
  newRole: string;
  hostelName: string;
  dashboardLink: string;
}
```

**Content:**
- "Your account has been upgraded to [Role]"
- New access explanation
- "Go to dashboard" CTA
- No password change needed (existing credentials work)

---

## 2. Hostel Management Emails

### 2.1 Hostel Submission Received

**Trigger:** Hostel owner submits hostel registration form
**Recipients:** Hostel owner's email
**Template:** `hostel/submission-received`
**Subject:** "Your hostel registration has been received"

**Data:**
```typescript
{
  hostelName: string;
  ownerName: string;
  submittedAt: string;
  estimatedReviewTime: string;
}
```

**Content:**
- Thank you message
- Submission confirmation
- What happens next
- Estimated review time
- Support contact

---

### 2.2 Hostel Approved

**Trigger:** Superadmin approves hostel
**Recipients:** Hostel owner's email
**Template:** `hostel/hostel-approved`
**Subject:** "🎉 Your hostel has been approved!"

**Note:** This is the SAME email as 1.2 (credentials issued). **If cook portal is enabled**, include additional section with cook credentials.

**Cook Credentials Section** (if cookPortalEnabled=true):
```
---
Cook Portal Access (Mobile Only)

Your dedicated cook can now use our mobile app to send food notifications:
- Cook Name: [cookName]
- Username: [cookEmail]
- Password: [cookPassword]
- Download App: [iOS Link] | [Android Link]

Features: Food Ready button, photo uploads, resident list
Note: Multiple cooks can share these credentials.
---
```

---

### 2.3 Hostel Rejected

**Trigger:** Superadmin rejects hostel
**Recipients:** Hostel owner's email
**Template:** `hostel/hostel-rejected`
**Subject:** "Hostel registration update"

**Data:**
```typescript
{
  hostelName: string;
  ownerName: string;
  rejectionReason: string;
  resubmitLink?: string;
  supportEmail: string;
}
```

**Content:**
- Professional rejection message
- Reason for rejection
- Option to resubmit with corrections (if applicable)
- Support contact for questions

---

### 2.4 Inquiry Received (to Hostel Admin)

**Trigger:** Public visitor submits inquiry form on hostel profile
**Recipients:** Hostel admin + wardens (if enabled in their settings)
**Template:** `hostel/inquiry-received`
**Subject:** "New inquiry for [Hostel Name]"

**Data:**
```typescript
{
  hostelName: string;
  inquirerName: string;
  inquirerPhone: string;
  inquirerEmail?: string;
  message?: string;
  inquiryLink: string; // link to inquiry in dashboard
  receivedAt: string;
}
```

**Content:**
- "New inquiry from [Name]"
- Contact details
- Message content
- "View in dashboard" CTA
- Quick actions: call, email

---

## 3. Payment Emails

**How often (2026-09-26).** Nobody gets more than one rent email a day:

| Who | Email | Not email (bell / push only) |
|---|---|---|
| Resident | the hostel's window before the due day (7 days by default), the due day, 3 and 7 days late, then weekly ×4 | 3 days before (the fee push goes twice a day from then), proof received |
| Resident with several unpaid bills | one email per run, the overdue one first | the other bills' rungs |
| Hostel admins | one morning digest (07:45): proofs waiting + payments received in the last day; one escalation email per run listing every resident who ran out of reminders | each proof as it arrives (bell with *Verify*), each cleared payment |

### 3.1 Payment Due Reminder

**Trigger:** `payment-reminders` cron (`dunning.service`): the hostel's window
(`paymentReminderDaysBefore`) and the due day. The 3-days-out rung is bell only.
**At most one of 3.1 and 3.2 a week per resident** (`residents.feeMailedAt`), about everything they have to pay:
`payment/fees-unpaid` when that is more than one bill.
**Recipients:** Resident + Guardian (if guardian has `feeStatus` permission enabled)
**Template:** `payment/payment-due-reminder`
**Subject:** "Payment due on [Date] - [Hostel Name]"

**Data:**
```typescript
{
  residentName: string;
  hostelName: string;
  amount: number;
  dueDate: string;
  paymentLink: string; // link to payment page in dashboard
  guardianMode: boolean; // different wording for guardian vs resident
}
```

**Content:**
- Friendly reminder
- Amount due
- Due date
- "Upload payment proof" CTA (for resident)
- "View payment status" link (for guardian)

---

### 3.2 Payment Overdue

**Trigger:** Scheduled job when payment is past due date
**Recipients:** Resident + Guardian (if enabled)
**Template:** `payment/payment-overdue`
**Subject:** "⚠️ Payment overdue - [Hostel Name]"

**Data:**
```typescript
{
  residentName: string;
  hostelName: string;
  amount: number;
  dueDate: string;
  daysOverdue: number;
  lateFee?: number;
  paymentLink: string;
  guardianMode: boolean;
}
```

**Content:**
- Overdue notice
- Amount + late fee (if applicable)
- Days overdue
- Urgent payment request
- "Upload payment proof now" CTA

---

### 3.3 Payments digest (to Admin) *(replaced per-proof email 2026-09-26)*

**Trigger:** `payment-reminders` cron, after the dunning run (`sendAdminPaymentDigest`)
**Recipients:** Owner + active `HOSTEL_ADMIN` members, one email per hostel
**Subject:** "[N] payments to verify - [Hostel Name]" or "[N] payments received - [Hostel Name]"

**Content:** two tables — *To check* (proofs still `PENDING`) and *Received since
yesterday* (receipts issued in the last day) — a row per payment with the
resident's name, month and amount, and a total. Template:
`hostel/staff-alerts.ts` → `paymentSummaryEmail`, beside the other admin
summaries (unpaid fees, overdue complaints, residents away, new complaint).
A hostel with neither
gets nothing. Each proof still reaches the bell and push as it arrives, with a
one-tap *Verify payment*.

---

### 3.4 Payment Verified (to Resident)

**Trigger:** Hostel admin verifies payment proof
**Recipients:** Resident + Guardian (if enabled)
**Template:** `payment/payment-verified`
**Subject:** "✅ Payment verified - [Hostel Name]"

**Data:**
```typescript
{
  residentName: string;
  hostelName: string;
  amount: number;
  month: string;
  verifiedDate: string;
  receiptLink: string; // PDF receipt download
  guardianMode: boolean;
}
```

**Content:**
- "Payment verified!"
- Amount and month
- Receipt attached/link
- "Download receipt" CTA
- Thank you message

---

### 3.5 Payment Rejected (to Resident)

**Trigger:** Hostel admin rejects payment proof
**Recipients:** Resident only (NOT guardian)
**Template:** `payment/payment-rejected`
**Subject:** "Payment proof needs resubmission - [Hostel Name]"

**Data:**
```typescript
{
  residentName: string;
  hostelName: string;
  amount: number;
  month: string;
  rejectionReason: string;
  resubmitLink: string;
}
```

**Content:**
- Professional rejection notice
- Reason for rejection
- "Resubmit payment proof" CTA
- Support contact

---

### 3.6 Plan billing (a hostel paying the platform) *(added 2026-09-15)*

The mobile app takes no plan payments: Google Play requires its own billing for
business software bought in an app, and bans links to other ways of paying. So
these emails, together with the website's billing page, are how an owner pays.
Every payment button opens the website.

| Email | Trigger | Template | Category | Button |
|---|---|---|---|---|
| Plan invoice | An invoice is raised (`onInvoiceIssued`) | `billing/subscription-invoice` | `billing` | *Pay now*, to the progress page for a self-registered hostel or the billing page for a live one. For a team registration it is *View billing*, because the agent is collecting in person |
| Listing is live | A field agent files the hostel (`onRegisteredByTeam`) | `hostel/hostel-registered-by-team` | `info` | *Pay now* to `/{slug}/admin/billing` when a balance is left, otherwise *View your listing* |
| Receipt | Money settles (`onPaymentSettled`) | `billing/subscription-receipt` | `billing` | None; it is paperwork |
| Payment due | 08:00 Nepal, 7 and 3 days before the due day, and on the day (`planEmailsToday`) | `billing/plan-due` → `planDueSoonEmail` | `billing` | *Pay now*, plus the website link in plain text |
| Payment overdue | 08:00 Nepal, every 7 days late until paid, **live hostels only** (`PAST_DUE`) | `billing/plan-due` → `planOverdueEmail` | `alert` | *Pay now*, plus the website link in plain text |

#### Reminder schedule

Four **automatic rows on the superadmin Push tab** (`AUTOMATIC_PUSHES` in
`platform-push.service.ts`), seeded on first use and sent by the every-minute
`platform-push` cron. The superadmin can pause and resume them, not cancel them.

| Row | Time (Nepal) | Days | Push to | Email |
|---|---|---|---|---|
| Plan payment · morning | 08:00 | 7 and 5 days before, then every day from 3 days before until paid | hostel admins | owner: 7, 3 and 0 days before, then weekly |
| Plan payment · evening | 21:00 | every day from 3 days before until paid | hostel admins | |
| Hostel fee · morning | 08:00 | 7 and 5 days before, then every day from 3 days before until paid | residents | |
| Hostel fee · evening | 21:00 | every day from 3 days before until paid | residents | |

Plan reminders:

- **Push** goes to the owner and the hostel's active `HOSTEL_ADMIN` members,
  live hostel only. Category `PAYMENT`, `data.type: "PLAN_DUE"`; a tap opens
  Billing (`/manage/billing` in the app, `/{slug}/admin/billing` on the web).
- **Push text states facts only** (amount, plan, hostel, due day, invoice):
  Google Play's payments policy bars in-app messaging that points to another
  way to pay for business software. The email is where "pay on the website"
  and the link live.
- Nothing is sent while a payment claim is `IN_REVIEW`, on the day the invoice
  was raised, or after the due day unless the hostel is live and owes
  (`PAST_DUE`). One reminder per hostel per run, about its earliest open bill.

Resident fee reminders (`finance/fee-due-reminders.service.ts`): push only,
"Please pay your hostel fee for <month>.", to residents with an unpaid bill;
a tap opens their payments list. The dunning ladder keeps sending the emails
and bell rows, with `push: false` so a resident is not pushed twice.

A run the cron missed by more than 30 minutes is skipped, not replayed.

---

## 4. Resident Activity Emails

### 4.1 New Notice Posted

**Trigger:** Hostel admin posts a notice with `targetAudience: 'residents'` or `'all'`
**Recipients:** All active residents in the hostel
**Recipients (if guardian-targeted):** Guardians if `targetAudience: 'guardians'` or `'all'`
**Template:** `resident/new-notice`
**Subject:** "[URGENT] New notice from [Hostel Name]" (if urgent) OR "New notice from [Hostel Name]"

**Data:**
```typescript
{
  hostelName: string;
  noticeTitle: string;
  noticeBody: string;
  category: string;
  isUrgent: boolean;
  postedDate: string;
  noticeLink: string;
}
```

**Content:**
- Notice title (bold if urgent)
- Notice body (truncated if too long)
- Category badge
- "Read full notice" CTA
- Posted date

**Note:** Urgent notices only (2026-09-26); an everyday notice is a bell row and
a push. Skip email if PlatformConfig.emailSettings.sendNoticeEmails = false

---

### 4.2 Complaint Status Updated

**Trigger:** Hostel admin marks a complaint `REJECTED` (resolved is §4.3).
Moving it to *in progress* is a bell row only (2026-09-26).
**Recipients:** Resident who filed the complaint
**Recipients (guardian):** Guardian ONLY if resident has enabled `complaintStatus` in guardian permissions
**Template:** `resident/complaint-status-updated`
**Subject:** "Complaint update: [Complaint Title]"

**Data:**
```typescript
{
  residentName: string;
  complaintTitle: string;
  oldStatus: string;
  newStatus: string;
  updateMessage?: string;
  complaintLink: string;
  guardianMode: boolean;
}
```

**Content:**
- "Your complaint has been updated"
- Status change: [Old] → [New]
- Admin's update message (if any)
- "View complaint" CTA
- Guardian version: limited details, status only

---

### 4.3 Complaint Resolved

**Trigger:** Hostel admin marks complaint as RESOLVED
**Recipients:** Resident + Guardian (if complaint sharing enabled)
**Template:** `resident/complaint-resolved`
**Subject:** "✅ Your complaint has been resolved"

**Data:**
```typescript
{
  residentName: string;
  complaintTitle: string;
  resolvedDate: string;
  resolutionMessage?: string;
  complaintLink: string;
  confirmationLink: string; // for resident to confirm satisfaction
  guardianMode: boolean;
}
```

**Content:**
- "Complaint resolved!"
- Resolution details
- "Confirm resolution" CTA (for resident to close the loop)
- Thank you message

---

## 5. Safety & Emergency Emails

### 5.1 SOS Triggered

**Trigger:** Resident presses SOS button
**Recipients:**
  - Hostel admin (all admins)
  - Wardens (all active wardens)
  - Guardian (if linked and has emergency access)
**Template:** `guardian/sos-alert`
**Subject:** "🚨 EMERGENCY - SOS Alert from [Resident Name]"

**Data:**
```typescript
{
  residentName: string;
  hostelName: string;
  roomNumber?: string;
  timestamp: string;
  emergencyContact: string;
  dashboardLink: string;
}
```

**Content:**
- "EMERGENCY: [Resident Name] has triggered an SOS alert"
- Timestamp
- Room number (if available)
- Emergency contact number
- "View details" CTA
- Urgent styling (red banner)

**Note:** This is the MOST CRITICAL email - must have highest priority sending

---

## 6. Service Provider Emails

### 6.1 Service Provider Registration Received

**Trigger:** Public user submits service provider registration form
**Recipients:** Service provider's email
**Template:** `service-provider/registration-received`
**Subject:** "Service provider registration received"

**Data:**
```typescript
{
  providerName: string;
  category: string;
  area: string;
  estimatedReviewTime: string;
}
```

**Content:**
- Thank you for registering
- Submission confirmation
- Review process explanation
- Estimated approval time

---

### 6.2 Service Provider Approved

**Trigger:** Superadmin/moderator approves service provider
**Recipients:** Service provider's email
**Template:** `service-provider/provider-approved`
**Subject:** "✅ Your service provider profile has been approved"

**Data:**
```typescript
{
  providerName: string;
  category: string;
  area: string;
  profileLink: string;
}
```

**Content:**
- Approval confirmation
- "Your profile is now live"
- Profile link
- What to expect (hostels may contact you)

**Planned for Phase 6 (PRD.md §8.6):** registration is now gated behind Google
sign-in, so approval also upgrades the applicant's account (`PUBLIC` →
`SERVICE_PROVIDER`) and must hand off login credentials — the same moment
Cook Portal's `cookPortalEnabledEmail` handles for cooks. Add to the data
shape:
```typescript
{
  // ...fields above, plus:
  credentials: { email: string; temporaryPassword: string };
  loginUrl: string; // opens the app / app-store listing, not a web dashboard
}
```
Unlike the Cook Portal email (sent to the hostel admin, because a shared
kitchen account has no real mailbox), this goes straight to the provider's
own inbox — it *is* the Google account they just registered with. Tone is
a congratulations, not a formal notice: "You're approved — your card is
ready, and here's how to log in." Content adds: the temporary password,
"you'll be asked to choose your own password the first time you log in,"
that the "Pending approval" tag on their card is gone now, and that the app
(not the website) is where jobs appear.

---

### 6.3 Service Provider Rejected

**Trigger:** Superadmin/moderator rejects service provider
**Recipients:** Service provider's email
**Template:** `service-provider/provider-rejected`
**Subject:** "Service provider registration update"

**Data:**
```typescript
{
  providerName: string;
  rejectionReason: string;
  supportEmail: string;
}
```

**Content:**
- Professional rejection
- Reason
- Option to resubmit with corrections
- Support contact

---

### 6.4 Service Provider Login Credentials Reissued (Planned for Phase 6)

**Trigger:** A `SERVICE_PROVIDER` account's password is rotated — e.g. the
provider is locked out with no self-serve reset (the app is mobile-only,
same constraint Cook Portal has) and support/an admin issues a fresh one.
Mirrors Cook Portal's rotation path (`updateCookPortal` issuing a fresh
`temporaryPassword` on re-enable), scoped to a single provider instead of a
whole hostel's shared account.

**Recipients:** Service provider's email
**Template:** `service-provider/credentials-reissued`
**Subject:** "Your HostelHub login was reset"

**Data:**
```typescript
{
  providerName: string;
  credentials: { email: string; temporaryPassword: string };
  loginUrl: string;
}
```

**Content:**
- States plainly that the old password no longer works
- New temporary password, same "you'll choose your own on next login" framing as §6.2
- Note to contact support if this wasn't requested

---

## 7. Platform Admin Emails

### 7.1 New Hostel Pending Approval (to Superadmin)

**Trigger:** Hostel owner submits hostel registration
**Recipients:** All SUPERADMIN + PLATFORM_MODERATOR users
**Template:** `platform/new-hostel-pending`
**Subject:** "New hostel pending approval - [Hostel Name]"

**Data:**
```typescript
{
  hostelName: string;
  ownerName: string;
  ownerEmail: string;
  city: string;
  submittedAt: string;
  reviewLink: string;
}
```

**Content:**
- "New hostel submission"
- Basic details
- "Review now" CTA
- Quick approve/reject actions

---

### 7.2 Subscription Expiring Soon

**Trigger:** Scheduled job X days before subscription expires (configurable)
**Recipients:** Hostel admin
**Template:** `platform/subscription-expiring`
**Subject:** "Your subscription expires in [X] days"

**Data:**
```typescript
{
  hostelName: string;
  plan: string;
  expiryDate: string;
  daysRemaining: number;
  renewLink: string;
}
```

**Content:**
- Subscription expiry notice
- Plan details
- Days remaining
- "Renew now" CTA
- Consequences of expiry

---

## Email Opt-In/Opt-Out Matrix

### Per-person opt-out *(built 2026-09-26)*

Six optional topics (`apps/web/src/modules/notifications/email-topics.ts`, mirrored
in the app's `lib/notification-preferences.ts`; a test keeps them equal):

| Topic | Who | What |
|---|---|---|
| `RENT_REMINDERS` | resident | the dunning ladder's reminders, overdue notices and chases |
| `NOTICES` | resident | urgent notices |
| `COMPLAINT_UPDATES` | resident | complaint resolved / rejected |
| `PAYMENT_SUMMARY` | hostel admins | the morning payments digest, unpaid-fee escalations |
| `COMPLAINT_ALERTS` | hostel admins | new complaint, complaints past SLA |
| `ATTENDANCE_ALERTS` | hostel admins | residents away past the threshold |

- **Stored per address**, not per account (`EmailPreference { email, mutedTopics }`),
  because a resident can be mailed with no login. The app's Settings → Emails
  writes to every address the account is mailed at (its own and its resident
  record's).
- **The gate** is `sendNotificationEmail({ topic })`: a muted address is skipped,
  and any mail with a topic carries a footer link to `/email-preferences?token=…`
  and `List-Unsubscribe` / `List-Unsubscribe-Post` headers (RFC 8058) pointing at
  `POST /api/v1/email-preferences/unsubscribe`. A lookup failure sends.
- **The token** is the address plus an HMAC (`JWT_ACCESS_SECRET`), with no expiry.
  Opening the page changes nothing, so link scanners cannot unsubscribe anyone.
- **Always sent, no topic:** sign-in codes, credentials and invitations,
  receipts, payment verified/rejected/reversed, plan invoices and reminders,
  SOS, account and privacy mail, gateway-down alerts, inquiries, bookings.

### Guardian Control

Guardians receive emails based on resident-set permissions:
- Fee status emails: If `accessPermissions.feeStatus = true`
- Notice emails: If `accessPermissions.notices = true`
- SOS alerts: If `accessPermissions.nightSafety = true` (emergency access)
- Complaint updates: If `accessPermissions.complaintStatus = true`

### Platform Control (PlatformConfig)

Superadmin can disable globally:
- `emailSettings.sendPaymentReminders`
- `emailSettings.sendNoticeEmails`
- `emailSettings.sendComplaintUpdates`

SOS emails CANNOT be disabled.

---

## Implementation Checklist

- [x] Set up Resend account and get API key
- [x] Create email templates in `packages/shared/src/email/templates/` (37 built)
- [x] Implement `sendEmail()` helper function
- [x] Create email service layer in `packages/shared/src/email/`
- [x] Route every send through one function — no module calls Resend directly
- [x] Per-category sender mailboxes (§0.2)
- [x] Sender identity configurable by the platform owner (§0.3)
- [x] Configure SPF/DKIM/return-path for `softmato.com` (Resend records, in Vercel DNS)
- [x] Point every reply at a mailbox on the sending domain (§0.2a)
- [ ] Confirm the inbound ImprovMX alias for `info@` forwards to the team inbox (§0.2a)
- [ ] Add email queue (optional: for delivery reliability under load)
- [ ] Add email preferences to User/Resident/Guardian settings — the opt-out
      matrix below and the three `PlatformConfig.emailSettings` toggles are
      **specified but not built**; every non-SOS email currently sends
      unconditionally
- [ ] Test all email scenarios against a live inbox
- [ ] Set up email logging/monitoring for debugging

---

_End of EMAIL_SYSTEM.md_



---

## 7. Attendance & Location Tracking Emails

### 7.1 Attendance Alert (Resident Absent)

**Trigger:** Resident absent (OUTSIDE or UNKNOWN) for X consecutive days (default: 14)
**Recipients:** Hostel admin + wardens
**Template:** `attendance/resident-absent-alert`
**Subject:** "Attendance Alert: [Resident Name] absent for [X] days"

**Data:**
```typescript
{
  residentName: string;
  roomNumber: string;
  consecutiveDaysAbsent: number;
  lastSeenDate: string;
  attendanceDetailLink: string;
}
```

**Content:**
- Alert: Resident has been absent for X days
- Last seen date/time
- Link to attendance dashboard
- Suggested action: Contact resident or guardian

---

## 8. Community & Notification Emails

### 8.1 Community Post Engagement (Batched)

**Trigger:** Resident's post receives likes/comments (batched hourly)
**Recipients:** Post author
**Template:** `community/post-engagement`
**Subject:** "[X] people engaged with your post"

**Data:**
```typescript
{
  postTitle: string;
  likeCount: number;
  commentCount: number;
  topCommenterName?: string;
  postLink: string;
}
```

**Note:** Batched to avoid spam. Sent max once per hour per user.

---

## 9. Account & Privacy Emails

### 9.1 Account Deletion Requested

**Trigger:** User requests account deletion
**Recipients:** User's email
**Template:** `account/deletion-requested`
**Subject:** "Account deletion requested - 60 days to cancel"

**Data:**
```typescript
{
  userName: string;
  scheduledDeletionDate: string; // 60 days from now
  cancelLink: string;
}
```

**Content:**
- Confirmation of deletion request
- 60-day grace period explanation
- What will be deleted
- Link to cancel deletion
- Urgent: You have until [date] to cancel

**Built:** `packages/shared/src/email/templates/account/deletion-requested.ts`.
Also sent when a superadmin **approves** a hostel owner's `PLATFORM_REVIEW`
request, since that is the moment their 60-day clock actually starts.

### 9.1a Account Deletion Request Needs Review *(added 2026-08-02)*

**Trigger:** A `HOSTEL_ADMIN` asks to delete their account
**Recipients:** every active SUPERADMIN
**Template:** `platform/account-deletion-review`
**Subject:** "Account deletion request from {name}"

Not in the original spec, because the spec assumed every account could delete
itself. A hostel owner's cannot — their residents, payments and staff depend on
it — so the request is routed for review instead (ARCHITECTURE.md §13.0). The
mail carries who asked, their role, the hostels attached to the account, their
reason, and a link to `/platform/account-deletions`. It states plainly that
nothing has changed on the account yet.

### 9.2 Account Deletion Cancelled

**Trigger:** User cancels deletion request during grace period
**Recipients:** User's email
**Template:** `account/deletion-cancelled`
**Subject:** "Your account has been reactivated"

**Content:**
- Confirmation account is active again
- All data preserved
- Login link

**Built:** `packages/shared/src/email/templates/account/deletion-cancelled.ts`.

### 9.3 Location History Deletion Approved

**Trigger:** Admin approves resident's location history deletion request
**Recipients:** Resident's email
**Template:** `privacy/location-history-deleted`
**Subject:** "Location history deleted"

**Content:**
- Confirmation all location data deleted
- What was deleted: AttendanceLog entries
- What was retained: Aggregated statistics (no personal identifiers)

---

_End of EMAIL_SYSTEM.md_
