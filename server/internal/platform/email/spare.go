package email

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

// Resend can refuse a mail for a reason that is not the mail's: its free plan takes 100 a day and
// drops the rest, or it is down. The mail then goes through Brevo. What does not fit there either
// waits in the database (held.go) and is tried every hour. A code or an SOS cannot wait, so the
// last of Brevo's day is kept for those. TS: `spare` in packages/shared/src/email/sender.ts.

// brevoReserve is how many of the free plan's 300 a day only urgent mail may use.
const brevoReserve = 50

// busy says Resend's answer is not about the mail itself, so it may go another way or later.
func busy(status int) bool {
	return status == http.StatusUnauthorized || status == http.StatusForbidden || status == http.StatusTooManyRequests || status >= 500
}

// spare finds another way for a mail Resend did not take. status is 0 when it did not answer.
func (s *Sender) spare(ctx context.Context, d dressed, status int, detail string) Result {
	m := d.Message
	urgent := m.Urgent || m.Category == Security
	slog.WarnContext(ctx, fmt.Sprintf("Resend returned %d", status), "action", "email_refused", "detail", detail, "subject", m.Subject)
	// Only Resend knows a client's own domain, so its urgent mail leaves from ours, as when that
	// domain is broken, and the rest waits.
	if d.theirs == "" || urgent {
		id := d.from
		if d.theirs != "" {
			id = s.Identity(ctx)
		}
		ref, err := s.viaBrevo(ctx, m, id, urgent)
		if err == nil {
			slog.InfoContext(ctx, "Email dispatched via Brevo.", "action", "email_sent", "category", m.Category, "subject", m.Subject, "emailId", ref)
			return Result{Sent: true, ID: ref}
		}
		detail += "; Brevo: " + err.Error()
	}
	if !urgent && !m.waited {
		err := s.hold(ctx, d.before)
		if err == nil {
			slog.WarnContext(ctx, "Email waits for the limit to be over.", "action", "email_waiting", "subject", m.Subject)
			return Result{Sent: true, Held: true}
		}
		detail += "; not kept: " + err.Error()
	}
	slog.ErrorContext(ctx, detail, "action", "email_send_failed", "category", m.Category, "subject", m.Subject)
	return Result{Reason: "send_failed", Detail: detail, later: true, full: status == http.StatusTooManyRequests}
}

// viaBrevo sends one mail through Brevo, which has our own domain only. It takes no
// List-Unsubscribe header; the line in the mail's footer stays.
func (s *Sender) viaBrevo(ctx context.Context, m Message, id Identity, urgent bool) (string, error) {
	from, replyTo := m.between(id)
	if s.BrevoKey == "" || from == "" {
		return "", errors.New("not configured")
	}
	kept := brevoReserve
	if urgent {
		kept = 0
	}
	if left, limited := s.brevoLeft(ctx); limited && left <= kept {
		return "", fmt.Errorf("%d left today", left)
	}
	to := make([]map[string]string, len(m.To))
	for i, address := range m.To {
		to[i] = brevoPerson(address)
	}
	payload := map[string]any{"sender": brevoPerson(from), "to": to, "subject": m.Subject, "htmlContent": body(m, from, replyTo)["html"]}
	if replyTo != "" {
		payload["replyTo"] = brevoPerson(replyTo)
	}
	if len(m.Attachments) > 0 {
		files := make([]map[string]string, len(m.Attachments))
		for i, a := range m.Attachments {
			files[i] = map[string]string{"content": base64.StdEncoding.EncodeToString(a.Content), "name": a.Filename}
		}
		payload["attachment"] = files
	}
	b, _ := json.Marshal(payload)
	var sent struct {
		MessageID string `json:"messageId"`
	}
	if err := s.brevo(ctx, http.MethodPost, "/smtp/email", b, &sent); err != nil {
		return "", err
	}
	s.brevoMu.Lock()
	s.brevoCredits--
	s.brevoMu.Unlock()
	return sent.MessageID, nil
}

// brevoLeft is how many mails Brevo still takes, asked at most once a minute. limited is false
// on a paid plan, or when it does not say: then the send itself finds out.
func (s *Sender) brevoLeft(ctx context.Context) (left int, limited bool) {
	s.brevoMu.Lock()
	defer s.brevoMu.Unlock()
	if time.Since(s.brevoAt) > time.Minute {
		var account struct {
			Plan []struct {
				Credits float64 `json:"credits"`
				Type    string  `json:"type"`
			} `json:"plan"`
		}
		err := s.brevo(ctx, http.MethodGet, "/account", nil, &account)
		if err != nil {
			slog.WarnContext(ctx, "Brevo did not say what is left", "error", err)
		}
		s.brevoAt, s.brevoFree = time.Now(), false
		for _, p := range account.Plan {
			if p.Type == "free" {
				s.brevoCredits, s.brevoFree = int(p.Credits), true
			}
		}
	}
	return s.brevoCredits, s.brevoFree
}

func (s *Sender) brevo(ctx context.Context, method, path string, body []byte, out any) error {
	req, err := http.NewRequestWithContext(context.WithoutCancel(ctx), method, s.BrevoURL+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("api-key", s.BrevoKey)
	req.Header.Set("Content-Type", "application/json")
	res, err := s.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return fmt.Errorf("%d %s", res.StatusCode, raw)
	}
	return json.Unmarshal(raw, out)
}

// brevoPerson turns `Name <a@b.c>` or a bare address into Brevo's shape.
func brevoPerson(address string) map[string]string {
	if i := strings.LastIndex(address, " <"); i > 0 && strings.HasSuffix(address, ">") {
		return map[string]string{"email": address[i+2 : len(address)-1], "name": address[:i]}
	}
	return map[string]string{"email": address}
}
