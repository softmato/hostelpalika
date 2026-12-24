import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_MAILBOXES, setEmailIdentityResolver } from "@hostel/shared/email/identity";
import { sendEmail, sendEmailBatch, setEmailDresser, type SendEmailInput } from "@hostel/shared/email/sender";

const fetchMock = vi.fn();

function reply(status: number, body: unknown = {}) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  setEmailIdentityResolver(async () => ({
    domain: "softmato.com",
    mailboxes: { ...DEFAULT_MAILBOXES },
    replyTo: "support@softmato.com",
    senderName: "HostelPalika",
  }));
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sendEmail", () => {
  // A 429 used to come back as "not sent" to a caller that never looks.
  it("waits out a 429 and sends", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("", { headers: { "retry-after": "0" }, status: 429 }))
      .mockResolvedValueOnce(reply(200, { id: "email-1" }));

    await expect(
      sendEmail({ html: "<p>Hi</p>", ours: true, subject: "Hi", to: "a@example.com" }),
    ).resolves.toEqual({ id: "email-1", sent: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  // As the end of Go's TestResendTakesNoMore.
  it("asks again with the same key when an answer is lost, so it is one mail", async () => {
    fetchMock
      .mockRejectedValueOnce(new Error("socket closed"))
      .mockResolvedValueOnce(reply(409, { name: "concurrent_idempotent_requests" }))
      // Taken, whatever the rest of the answer is.
      .mockImplementation(async () => new Response("<html>", { status: 200 }));
    const mail = { html: "<p>Hi</p>", ours: true as const, subject: "Hi", to: "a@example.com" };

    expect(await sendEmail(mail)).toEqual({ id: "", sent: true });
    expect(await sendEmail(mail)).toEqual({ id: "", sent: true });
    const keys = fetchMock.mock.calls.map(([, init]) => (init.headers as Record<string, string>)["Idempotency-Key"]);
    expect(keys).toEqual([expect.stringMatching(/.{20}/), keys[0], keys[0], expect.not.stringMatching(keys[0]!)]);
  });
});

describe("sendEmailBatch", () => {
  it("sends a hundred per request and answers one result per email, in order", async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const messages = JSON.parse(String(init.body)) as unknown[];

      return reply(200, { data: messages.map((_, index) => ({ id: `id-${index}` })) });
    });

    const inputs = Array.from({ length: 150 }, (_, index) => ({
      hostelId: "h",
      html: "<p>Due</p>",
      subject: "Fee due",
      to: `resident${index}@example.com`,
      unsubscribe: { oneClickUrl: "https://x.test/u", pageUrl: "https://x.test/p" },
    }));
    const results = await sendEmailBatch(inputs);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]![0]).toBe("https://api.resend.com/emails/batch");
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1].body))).toHaveLength(50);
    // Opt-out headers survive the batch.
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))[0].headers).toMatchObject({
      "List-Unsubscribe": "<https://x.test/u>",
    });
    expect(results).toHaveLength(150);
    expect(results[120]).toEqual({ id: "id-20", sent: true });
  });

  it("marks a refused batch as not sent rather than throwing", async () => {
    fetchMock.mockResolvedValue(reply(422, { message: "bad" }));

    const results = await sendEmailBatch([
      { html: "<p>x</p>", ours: true, subject: "x", to: "a@example.com" },
    ]);

    expect(results).toEqual([
      expect.objectContaining({ reason: "send_failed", sent: false }),
    ]);
  });

  it("does not lose a page for one bad address", async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => (String(init.body).includes("bad@") ? reply(422, { message: "bad" }) : reply(200, { id: "1" })));
    const mail = (to: string) => ({ html: "<p>x</p>", ours: true as const, subject: "x", to });

    expect(await sendEmailBatch([mail("a@example.com"), mail("bad@example.com"), mail("b@example.com")])).toMatchObject([
      { id: "1", sent: true },
      { reason: "send_failed", sent: false },
      { id: "1", sent: true },
    ]);
  });
});

describe("a client's own domain", () => {
  let broken = false;
  const kept: unknown[] = [];
  const refusal = () => reply(403, { message: "The mail.wow.test domain is not verified. Please, add and verify your domain" });
  const from = (call: number) => JSON.parse(String(fetchMock.mock.calls[call]![1].body)) as { from: string; reply_to: string };

  beforeEach(() => {
    broken = false;
    setEmailDresser({
      dress: async (input) =>
        {
        if (input.hostelId !== "wow") return { input };
        const named = { ...input, fromName: "Wow Residency" };
        return broken ? (input.urgent ? { input: named } : { held: true, input }) : { input: named, sender: { domain: "mail.wow.test" } };
      },
      hold: async (input) => void kept.push(input),
      refused: async () => void (broken = true),
    });
  });
  afterEach(() => setEmailDresser(null));

  const mail = { html: "<p>Hi</p>", subject: "Hi", to: "a@example.com" };

  it("is the sender, and replies without a support address come to us", async () => {
    fetchMock.mockImplementation(async () => reply(200, { id: "1" }));
    await sendEmail({ ...mail, category: "billing", hostelId: "wow" });
    await sendEmail({ ...mail, category: "billing", hostelId: "other" });

    expect(from(0).from).toBe("Wow Residency Billing <billing@mail.wow.test>");
    expect(from(0).reply_to).toBe(from(1).reply_to);
    expect(from(1).from).not.toContain("wow");
  });

  it("waits when Resend refuses it, but a code goes from ours in the client's name", async () => {
    fetchMock.mockImplementationOnce(async () => refusal()).mockImplementation(async () => reply(200, { id: "1" }));

    expect(await sendEmail({ ...mail, hostelId: "wow" })).toEqual({ id: "", sent: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await sendEmail({ ...mail, hostelId: "wow", urgent: true })).toEqual({ id: "1", sent: true });
    expect(from(1).from).toMatch(/^Wow Residency .*<(?!.*wow)/);
  });

  it("does not stop another hostel's mail in the same page", async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => (String(init.body).includes("mail.wow.test") ? refusal() : reply(200, { id: "2" })));

    expect(await sendEmailBatch([{ ...mail, hostelId: "wow" }, { ...mail, hostelId: "other" }])).toEqual([
      { id: "", sent: true },
      { id: "2", sent: true },
    ]);
  });

  it("is not blamed for a wrong key", async () => {
    fetchMock.mockImplementation(async () => reply(403, { message: "API key is invalid" }));

    expect(await sendEmail({ ...mail, hostelId: "wow" })).toEqual({ id: "", sent: true });
    expect(kept).toMatchObject([{ ...mail, hostelId: "wow" }]);
    expect(broken).toBe(false);
  });
});

describe("an address that does not work", () => {
  const kept: SendEmailInput[] = [];
  const mail = (to: string) => ({ html: "<p>x</p>", ours: true as const, subject: to, to });
  const page = [mail("dead@x.test"), mail("a@x.test"), mail("held@x.test"), mail("dead@x.test"), mail("b@x.test")];

  beforeEach(() => {
    kept.length = 0;
    vi.stubEnv("BREVO_API_KEY", "");
    setEmailDresser({
      dress: async (input) => ({ dead: input.to === "dead@x.test", held: input.to === "held@x.test", input }),
      hold: async (input) => void kept.push(input),
      refused: async () => {},
    });
  });
  afterEach(() => setEmailDresser(null));

  it("is not mailed, and the mail does not wait", async () => {
    expect(await sendEmail(mail("dead@x.test"))).toEqual({ reason: "dead_address", sent: false });
    expect(await sendEmailBatch([mail("dead@x.test")])).toEqual([{ reason: "dead_address", sent: false }]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(kept).toEqual([]);
  });

  it("is answered in its own place in a page", async () => {
    fetchMock.mockImplementation(async () => reply(200, { data: [{ id: "a" }, { id: "b" }] }));

    expect(await sendEmailBatch(page)).toEqual([
      { reason: "dead_address", sent: false },
      { id: "a", sent: true },
      { id: "", sent: true },
      { reason: "dead_address", sent: false },
      { id: "b", sent: true },
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body)).map((one: { to: string[] }) => one.to)).toEqual([["a@x.test"], ["b@x.test"]]);
  });

  it("keeps its place when Resend takes no more and the rest waits", async () => {
    fetchMock.mockImplementation(async () => reply(429, { name: "daily_quota_exceeded" }));

    expect((await sendEmailBatch(page)).map((one) => one.sent)).toEqual([false, true, true, false, true]);
    expect(kept).toEqual([page[1], page[4]]);
  });
});

// The same as Go's TestResendTakesNoMore.
describe("when Resend takes no more", () => {
  const news = { html: "<p>n</p>", ours: true as const, subject: "News", to: "n@example.com" };
  const code = { ...news, category: "security" as const, subject: "Code" };
  let credits = 300;
  let kept: SendEmailInput[] = [];
  let resend = () => reply(429, { name: "daily_quota_exceeded" });
  const to = (host: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(host));
  const box = () => to("brevo.com/v3/smtp/email").map(([, init]) => JSON.parse(String(init.body)));
  let hour = 0;

  beforeEach(() => {
    credits = 300;
    kept = [];
    resend = () => reply(429, { name: "daily_quota_exceeded" });
    vi.stubEnv("BREVO_API_KEY", "brevo");
    // What is left is remembered for a minute.
    vi.useFakeTimers({ now: Date.now() + (hour += 1) * 3_600_000, toFake: ["Date"] });
    setEmailDresser({ dress: async (input) => ({ input }), hold: async (input) => void kept.push(input), refused: async () => {} });
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/account")) return reply(200, { plan: [{ credits, creditsType: "sendLimit", type: "free" }] });
      if (url.includes("brevo")) return init?.method === "POST" ? reply(201, { messageId: "<b1>" }) : reply(404);

      return resend();
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    setEmailDresser(null);
  });

  it("goes through Brevo, whole, and does not ask Resend again and again", async () => {
    const bill = {
      attachments: [{ content: Buffer.from("pdf"), filename: "a.pdf" }],
      category: "billing" as const,
      hostelId: "h",
      html: "<p>x</p>",
      subject: "Bill",
      to: "r@example.com",
      unsubscribe: { oneClickUrl: "https://x.test/u", pageUrl: "https://x.test/p" },
    };

    expect(await sendEmail(bill)).toEqual({ id: "<b1>", sent: true });
    expect(to("resend.com")).toHaveLength(1);
    expect(box()).toMatchObject([
      {
        attachment: [{ content: "cGRm", name: "a.pdf" }],
        replyTo: { email: "support@softmato.com" },
        sender: { email: "billing@softmato.com", name: "HostelPalika Billing" },
        subject: "Bill",
        to: [{ email: "r@example.com" }],
      },
    ]);
    expect(box()[0].htmlContent).toContain("https://x.test/p");
  });

  it("keeps the last 50 of the day for codes, and the rest waits", async () => {
    credits = 51;
    expect(await sendEmailBatch([news, news, code])).toEqual([
      { id: "<b1>", sent: true },
      { id: "", sent: true },
      { id: "<b1>", sent: true },
    ]);
    expect(kept).toEqual([news]);
    expect(box().map((mail) => mail.subject)).toEqual(["News", "Code"]);
  });

  it("says so when a code cannot go", async () => {
    credits = 0;
    expect(await sendEmail(code)).toMatchObject({ reason: "send_failed", sent: false });
    expect(kept).toEqual([]);
  });

  it("waits without Brevo, and when Resend does not answer", async () => {
    vi.stubEnv("BREVO_API_KEY", "");
    resend = () => {
      throw new Error("socket closed");
    };
    expect(await sendEmail(news)).toEqual({ id: "", sent: true });
    expect(kept).toEqual([news]);
  });

  it("does not keep a mail that is itself wrong", async () => {
    resend = () => reply(422, { name: "validation_error" });
    expect(await sendEmail(news)).toMatchObject({ reason: "send_failed", sent: false });
    expect(kept).toEqual([]);
    expect(box()).toEqual([]);
  });
});
