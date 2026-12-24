import {
  DEFAULT_EMAIL_CATEGORY,
  fromHeaderFor,
  replyToFor,
  resolveEmailIdentity,
  type EmailIdentity,
  type EmailCategory,
} from "./identity";
import { UNSUBSCRIBE_SLOT } from "./templates/layout";

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const RESEND_BATCH_ENDPOINT = "https://api.resend.com/emails/batch";
/** Resend takes at most this many messages per batch request. */
const BATCH_LIMIT = 100;

/**
 * A file to send alongside the email. `content` is raw bytes; the sender
 * base64-encodes them, which is what Resend's API expects.
 */
export type EmailAttachment = {
  content: Uint8Array;
  /** Shown to the recipient — include the extension. */
  filename: string;
};

export type SendEmailInput = {
  attachments?: EmailAttachment[];
  /**
   * Which mailbox this goes out from. Templates carry their own — every
   * `EmailContent` sets one — so ordinary call sites spread the template and
   * never name a category. Pass it directly only for ad-hoc mail with no
   * template behind it.
   */
  category?: EmailCategory;
  to: string | string[];
  subject: string;
  html: string;
  /** Overrides the configured reply address for this one send. */
  replyTo?: string;
  /**
   * For optional mail only. Adds an unsubscribe line to the footer (`pageUrl`)
   * and the `List-Unsubscribe` one-click headers (RFC 8058, `oneClickUrl`), which
   * Gmail and Yahoo show as their own Unsubscribe button.
   */
  unsubscribe?: { oneClickUrl: string; pageUrl: string };
  /** Somebody is locked out or in danger: a code, a reset, an SOS. Never waits. */
  urgent?: boolean;
  /** The client's name on its own mail, from any domain and by any way. Only the dresser sets it. */
  fromName?: string;
} & EmailFrom;

/**
 * Whose mail it is, said on every one of them. A hostel's own (`hostelId`) wears its look and
 * opens on its address. `ours` is HostelPalika writing for itself: to a hostel about its
 * account with us, whose links still open on that hostel's address when it is named, or to
 * anyone else. Go: `email.Message`.
 */
export type EmailFrom = { hostelId: string; ours?: false } | { hostelId?: string; ours: true };

/** The footer line, in the layout's slot — or appended to a bare HTML fragment. */
export function withUnsubscribeLine(html: string, pageUrl: string) {
  const line = `<a href="${pageUrl.replace(/&/g, "&amp;")}" style="color:inherit;text-decoration:underline;">Unsubscribe or choose which emails you get</a>`;

  return html.includes(UNSUBSCRIBE_SLOT)
    ? html.replace(UNSUBSCRIBE_SLOT, `<br>${line}`)
    : `${html}<p style="margin-top:24px;font-size:12px;line-height:18px;color:#71717a;">${line}</p>`;
}

/**
 * Resend answers 429 past its per-second limit (10 per team by default), which
 * every send on the platform shares. `sendEmail` never throws, so a 429 used to
 * be a notice marked sent that nobody received. Waits the `retry-after` it
 * names, briefly, then gives up as before. Bulk jobs use `sendEmailBatch`, which
 * stays well under the limit in the first place.
 *
 * Resend sends what comes with one key once, so no answer is asked once more with the
 * same key: the mail may be there already.
 */
async function postToResend(url: string, body: unknown, retries = 2, key: string = crypto.randomUUID()): Promise<Response> {
  const send = () =>
    fetch(url, {
      body: JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      method: "POST",
    });
  const response = await send().catch(send);

  // A day's or month's limit is a 429 too, and no second helps it.
  if ((response.status !== 429 && response.status !== 409) || retries <= 0 || (await response.clone().text()).includes("quota_exceeded")) {
    return response;
  }

  const retryAfter = Number(response.headers.get("retry-after"));
  const waitMs = (retryAfter > 0 ? Math.min(retryAfter, 2) : 1) * 1000;

  await new Promise((resolve) => setTimeout(resolve, waitMs + Math.random() * 500));

  return postToResend(url, body, retries - 1, key);
}

/** Resend has the mail. A 409 is its answer while our first try with that key is still at work. */
function taken({ ok, status }: Response) {
  return ok || status === 409;
}

/** A mail ready to go: from a client's own domain when `sender` is set, `held` until that works, or `dead` when no address on it works. */
export type DressedEmail = { dead?: boolean; held?: boolean; input: SendEmailInput; sender?: Pick<EmailIdentity, "domain"> };

type EmailDresser = {
  /** `looks` lives as long as one send, so a page of one hostel's mail asks for its look once. */
  dress(input: SendEmailInput, looks: Map<string, Promise<unknown>>): Promise<DressedEmail>;
  /** The client's domain was refused: it is broken until somebody looks. */
  refused(domain: string): Promise<void>;
  /** Keeps a mail nobody takes now. Go sends it when it can. */
  hold(input: SendEmailInput): Promise<void>;
};

let dresser: EmailDresser | null = null;

/** Lets `apps/web` give a mail its hostel's look, address and sender; this package has no database. */
export function setEmailDresser(next: EmailDresser | null) {
  dresser = next;
}

/** A mail that cannot be dressed still goes, as it is. */
async function dressed(input: SendEmailInput, looks = new Map<string, Promise<unknown>>()): Promise<DressedEmail> {
  return dresser ? dresser.dress(input, looks).catch(() => ({ input })) : { input };
}

/** The answer for a mail that does not go to Resend now. A held one goes by itself later, so to the caller it is sent. */
function settled({ dead, held }: DressedEmail): SendEmailResult | null {
  if (dead) return { sent: false, reason: "dead_address" };

  return held ? { sent: true, id: "" } : null;
}

/** A client without a support address gets its replies at ours: nobody reads a mailbox on their mail domain. */
function identityOf(ours: EmailIdentity, sender: DressedEmail["sender"]): EmailIdentity {
  return sender ? { ...ours, ...sender, replyTo: replyToFor("info", ours) } : ours;
}

/** Resend's answer for a domain whose records are gone. A wrong key is a 403 too, and is not this. */
function domainRefused(status: number, detail: string) {
  return status === 403 && /domain is not verified/i.test(detail);
}

function messageBody(input: SendEmailInput, from: string, replyTo: string | null | undefined) {
  return {
    from,
    to: Array.isArray(input.to) ? input.to : [input.to],
    subject: input.subject,
    html: input.unsubscribe
      ? withUnsubscribeLine(input.html, input.unsubscribe.pageUrl)
      : input.html,
    ...(input.unsubscribe
      ? {
          headers: {
            "List-Unsubscribe": `<${input.unsubscribe.oneClickUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }
      : {}),
    ...(replyTo ? { reply_to: replyTo } : {}),
  };
}

/** From and Reply-To under an identity. */
function between(input: SendEmailInput, identity: EmailIdentity) {
  const category = input.category ?? DEFAULT_EMAIL_CATEGORY;

  return {
    from: fromHeaderFor(category, input.fromName ? { ...identity, senderName: input.fromName } : identity),
    replyTo: input.replyTo ?? replyToFor(category, identity),
  };
}

/** Resend's answer is not about the mail itself, so it may go another way or later. */
function busy(status: number) {
  return status === 401 || status === 403 || status === 429 || status >= 500;
}

const BREVO = "https://api.brevo.com/v3";
/** How many of the free plan's 300 a day only urgent mail may use. */
const BREVO_RESERVE = 50;
const brevoDay = { at: 0, credits: 0, free: false };

async function brevo(path: string, body?: unknown) {
  const response = await fetch(BREVO + path, {
    headers: { "Content-Type": "application/json", "api-key": process.env.BREVO_API_KEY ?? "" },
    ...(body ? { body: JSON.stringify(body), method: "POST" } : {}),
  });
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);

  return (await response.json()) as unknown;
}

/** How many mails Brevo still takes, asked at most once a minute. Endless on a paid plan, or when it does not say. */
async function brevoLeft() {
  if (Date.now() - brevoDay.at > 60_000) {
    const account = (await brevo("/account").catch(() => ({}))) as { plan?: { credits: number; type: string }[] };
    const plan = account.plan?.find((one) => one.type === "free");
    Object.assign(brevoDay, { at: Date.now(), credits: plan?.credits ?? 0, free: Boolean(plan) });
  }

  return brevoDay.free ? brevoDay.credits : Infinity;
}

/** `Name <a@b.c>` or a bare address, in Brevo's shape. */
function brevoPerson(address: string) {
  const named = /^(.+) <([^<>]+)>$/.exec(address);

  return named ? { email: named[2]!, name: named[1]! } : { email: address };
}

/** One mail through Brevo, which has our own domain only. It takes no List-Unsubscribe header; the footer's line stays. */
async function viaBrevo(input: SendEmailInput, identity: EmailIdentity, urgent: boolean) {
  const { from, replyTo } = between(input, identity);
  if (!process.env.BREVO_API_KEY || !from) throw new Error("not configured");
  const left = await brevoLeft();
  if (left <= (urgent ? 0 : BREVO_RESERVE)) throw new Error(`${left} left today`);

  const { html, to } = messageBody(input, from, replyTo);
  const sent = (await brevo("/smtp/email", {
    htmlContent: html,
    sender: brevoPerson(from),
    subject: input.subject,
    to: to.map(brevoPerson),
    ...(replyTo ? { replyTo: brevoPerson(replyTo) } : {}),
    ...(input.attachments?.length
      ? { attachment: input.attachments.map((file) => ({ content: Buffer.from(file.content).toString("base64"), name: file.filename })) }
      : {}),
  })) as { messageId?: string };
  brevoDay.credits -= 1;

  return sent.messageId ?? "";
}

/**
 * Another way for a mail Resend did not take: its free plan takes 100 a day and drops the rest, or
 * it is down (`status` 0). Brevo first; what does not fit there waits in the database, and Go tries
 * it every hour. A code or an SOS cannot wait, so the last of Brevo's day is kept for those. Go:
 * `Sender.spare`.
 */
async function spare(original: SendEmailInput, { input, sender }: DressedEmail, status: number, detail: string): Promise<SendEmailResult> {
  const { category, subject } = input;
  const urgent = category === "security" || input.urgent === true;
  const log = (level: "error" | "info", action: string, message: string) => console[level](JSON.stringify({ level, action, category, message, subject }));
  let why = `Resend returned ${status}: ${detail}`;

  // Only Resend knows a client's own domain, so its urgent mail leaves from ours, as when that
  // domain is broken, and the rest waits.
  if (!sender || urgent) {
    try {
      const id = await viaBrevo(input, await resolveEmailIdentity(), urgent);
      log("info", "email_sent", "Email dispatched via Brevo.");
      return { sent: true, id };
    } catch (error) {
      why += `; Brevo: ${error instanceof Error ? error.message : error}`;
    }
  }
  if (!urgent && dresser) {
    try {
      await dresser.hold(original);
      log("info", "email_waiting", why);
      return { sent: true, id: "" };
    } catch (error) {
      why += `; not kept: ${error instanceof Error ? error.message : error}`;
    }
  }
  log("error", "email_send_failed", why);

  return { sent: false, reason: "send_failed", detail };
}

export type SendEmailResult =
  | { sent: true; id: string }
  | { sent: false; reason: "dead_address" | "not_configured" | "send_failed"; detail?: string };

/**
 * Sends a transactional email through Resend (docs/EMAIL_SYSTEM.md).
 *
 * The `From` header is built per send from the platform owner's configured
 * identity and the message's category, so `billing@` and `alert@` mail carries
 * the right sender without any call site knowing how the address is assembled.
 *
 * Never throws: callers must not fail a business flow because email delivery
 * failed. Failures are logged and reported in the result so callers can
 * surface/queue them if needed. With no `RESEND_API_KEY` (local dev), the email
 * is logged instead of sent.
 */
export async function sendEmail(original: SendEmailInput): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const mail = await dressed(original);
  const { input, sender } = mail;
  const answered = settled(mail);
  if (answered) return answered;

  const category = input.category ?? DEFAULT_EMAIL_CATEGORY;
  const { from, replyTo } = between(input, identityOf(await resolveEmailIdentity(), sender));

  if (!apiKey || !from) {
    console.info(
      JSON.stringify({
        level: "info",
        action: "email_skipped",
        category,
        message: "Resend not configured (RESEND_API_KEY / EMAIL_DOMAIN); email not sent.",
        subject: input.subject,
        to: input.to,
      }),
    );
    return { sent: false, reason: "not_configured" };
  }

  try {
    const response = await postToResend(RESEND_ENDPOINT, {
      ...messageBody(input, from, replyTo),
      ...(input.attachments?.length
        ? {
            attachments: input.attachments.map((attachment) => ({
              content: Buffer.from(attachment.content).toString("base64"),
              filename: attachment.filename,
            })),
          }
        : {}),
    });

    if (!taken(response)) {
      const detail = await response.text();
      if (sender?.domain && dresser && domainRefused(response.status, detail)) {
        // Now it is broken, so the second try waits, or leaves from ours when it cannot.
        await dresser.refused(sender.domain);
        return sendEmail(original);
      }
      if (busy(response.status)) return spare(original, mail, response.status, detail);
      console.error(
        JSON.stringify({
          level: "error",
          action: "email_send_failed",
          category,
          from,
          message: `Resend returned ${response.status}`,
          subject: input.subject,
        }),
      );
      return { sent: false, reason: "send_failed", detail };
    }

    // It went, also when the rest of the answer cannot be read.
    const payload = (await response.json().catch(() => null)) as { id?: string } | null;
    console.info(
      JSON.stringify({
        level: "info",
        action: "email_sent",
        category,
        from,
        message: "Email dispatched via Resend.",
        subject: input.subject,
        emailId: payload?.id ?? null,
      }),
    );
    return { sent: true, id: payload?.id ?? "" };
  } catch (error) {
    return spare(original, mail, 0, error instanceof Error ? error.message : "Unknown email error");
  }
}

/**
 * Up to a hundred emails per Resend call (`/emails/batch`), for a job that mails
 * a page of people at once — one request per message pushed a run of reminders
 * past the team's per-second limit. One result per input, in order, like
 * `sendEmail`, and never throws. No attachments: the batch endpoint takes none.
 */
export async function sendEmailBatch(
  inputs: SendEmailInput[],
): Promise<SendEmailResult[]> {
  if (inputs.length === 0) {
    return [];
  }

  const ours = await resolveEmailIdentity();
  const results: SendEmailResult[] = [];
  const looks = new Map<string, Promise<unknown>>();

  for (let start = 0; start < inputs.length; start += BATCH_LIMIT) {
    const originals = inputs.slice(start, start + BATCH_LIMIT);
    const all = await Promise.all(originals.map((input) => dressed(input, looks)));
    const slice = all.filter((mail) => !settled(mail));
    /** Each on its own, when the page as a whole was refused. */
    const alone = async (send: (original: SendEmailInput, mail: DressedEmail) => Promise<SendEmailResult>) => {
      const sent: SendEmailResult[] = [];
      for (const [index, mail] of all.entries()) if (!settled(mail)) sent.push(await send(originals[index]!, mail));
      answer((index) => sent[index]!);
    };
    // One result per input, in order, with a held or dead one answered in its own place.
    const answer = (of: (index: number) => SendEmailResult) => {
      let next = 0;
      results.push(...all.map((mail) => settled(mail) ?? of(next++)));
    };
    if (slice.length === 0) {
      answer(() => ({ sent: true, id: "" }));
      continue;
    }

    const messages = slice.map(({ input, sender }) => {
      const { from, replyTo } = between(input, identityOf(ours, sender));

      return from ? messageBody(input, from, replyTo) : null;
    });

    if (!process.env.RESEND_API_KEY || messages.some((message) => !message)) {
      console.info(
        JSON.stringify({
          level: "info",
          action: "email_skipped",
          count: slice.length,
          message: "Resend not configured (RESEND_API_KEY / EMAIL_DOMAIN); batch not sent.",
        }),
      );
      answer(() => ({ sent: false, reason: "not_configured" }));
      continue;
    }

    try {
      const response = await postToResend(RESEND_BATCH_ENDPOINT, messages);

      if (!taken(response)) {
        const detail = await response.text();

        if ((domainRefused(response.status, detail) && slice.some((mail) => mail.sender)) || (slice.length > 1 && !busy(response.status))) {
          // One client's broken domain or one bad address refuses the whole page, so each goes on its own.
          await alone((original) => sendEmail(original));
          continue;
        }
        if (busy(response.status)) {
          await alone((original, mail) => spare(original, mail, response.status, detail));
          continue;
        }
        console.error(
          JSON.stringify({
            level: "error",
            action: "email_batch_failed",
            count: slice.length,
            message: `Resend returned ${response.status}`,
          }),
        );
        answer(() => ({ sent: false, reason: "send_failed", detail }));
        continue;
      }

      const payload = (await response.json().catch(() => null)) as { data?: Array<{ id?: string }> } | null;

      console.info(
        JSON.stringify({
          level: "info",
          action: "email_batch_sent",
          count: slice.length,
          message: "Email batch dispatched via Resend.",
        }),
      );
      answer((index) => ({ sent: true, id: payload?.data?.[index]?.id ?? "" }));
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown email error";
      await alone((original, mail) => spare(original, mail, 0, detail));
    }
  }

  return results;
}
