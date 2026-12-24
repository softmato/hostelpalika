import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const main = new Types.ObjectId();
const branch = new Types.ObjectId();
const other = new Types.ObjectId();
const at = vi.hoisted(() => ({ dead: [] as string[], held: [] as { hostelId: string; mail: { html: string } }[], host: "", rows: [] as unknown[] }));

vi.mock("@/lib/db", () => ({ connectToDatabase: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: () => {
    if (!at.host) throw new Error("outside a request");

    return Promise.resolve(new Headers({ host: at.host }));
  },
}));
vi.mock("@hostel/db/models/Hostel", () => ({ HostelModel: { find: () => ({ select: () => ({ lean: async () => [{ _id: branch }] }) }) } }));
vi.mock("@hostel/db/models/EmailPreference", () => ({
  EmailPreferenceModel: {
    find: ({ email }: { email: { $in: string[] } }) => ({
      select: () => ({ lean: async () => at.dead.filter((one) => email.$in.includes(one)).map((one) => ({ email: one })) }),
    }),
  },
}));
vi.mock("@hostel/db/models/HeldMail", () => ({ HeldMailModel: { create: async (row: (typeof at.held)[number]) => void at.held.push(row) } }));
vi.mock("@hostel/db/models/NativeBrand", () => ({
  NativeBrandModel: {
    find: () => ({ lean: async () => at.rows }),
    updateOne: async (match: Record<string, string>, change: { $set: Record<string, string> }) => {
      for (const row of at.rows as { mail?: { domain: string; status: string } }[]) {
        if (row.mail?.domain === match["mail.domain"]) row.mail.status = change.$set["mail.status"]!;
      }
    },
  },
}));

import { ctaButton } from "@hostel/shared/email/templates/layout";

import { askedFrom, dressEmail, hostelSite, inTheirName, mailDomainRefused, mailRoute, originHere, relink } from "@/modules/native-brand/links";
import { forgetNativeBrands } from "@/modules/native-brand/native-brand.service";

const OURS = "https://hostelpalika.com";
const THEIRS = "https://portal.wow.test";

function brand(stage: string, days: number, status = "ACTIVE") {
  at.rows = [{ hostelId: main, period: { end: new Date(Date.now() + days * 86_400_000) }, stage, web: { host: "portal.wow.test", status } }];
  forgetNativeBrands();
}

beforeEach(() => {
  at.dead = [];
  at.host = "";
  brand("LIVE", 10);
});

// The same cases as Go's TestRelink.
describe("relink", () => {
  it.each([
    [`<a href="${OURS}/resident/payments">`, `<a href="${THEIRS}/resident/payments">`],
    [`${OURS}/login`, `${THEIRS}/login`],
    [`${OURS}/reset-password?token=a&amp;b=c`, `${THEIRS}/reset-password?token=a&amp;b=c`],
    [`${OURS}/wow-two/admin/billing now`, `${THEIRS}/wow-two/admin/billing now`],
    [`<${OURS}/api/v1/email-preferences/unsubscribe?token=x>`, `<${THEIRS}/api/v1/email-preferences/unsubscribe?token=x>`],
    [`${OURS}/plans-pricing/checkout?link=/login`, `${OURS}/plans-pricing/checkout?link=/login`],
    [`${OURS}/hostels/wow and ${OURS}/join/abc`, `${OURS}/hostels/wow and ${THEIRS}/join/abc`],
    [`${OURS}, ${OURS}/ and ${OURS}`, `${OURS}, ${OURS}/ and ${OURS}`],
    [`${OURS}/api/v1/webhooks/khalti`, `${OURS}/api/v1/webhooks/khalti`],
    [`${OURS}/residents-guide`, `${OURS}/residents-guide`],
  ])("%s", (text, want) => {
    expect(relink(text, OURS, THEIRS)).toBe(want);
    expect(relink(text, OURS, OURS)).toBe(text);
  });
});

describe("where links open", () => {
  it("sends a live client's hostels, and nobody else's, to its address", async () => {
    expect(await hostelSite(main, OURS)).toBe(THEIRS);
    expect(await hostelSite(branch, OURS)).toBe(THEIRS);
    expect(await hostelSite(other, OURS)).toBe(OURS);
  });

  it("stays on ours in Preview and after the end, unless asked for from their address", async () => {
    for (const [stage, days] of [["PREVIEW", 10], ["LIVE", -5]] as const) {
      brand(stage, days);
      at.host = "";
      expect(await hostelSite(main, OURS)).toBe(OURS);
      at.host = "portal.wow.test";
      expect(await hostelSite(main, OURS)).toBe(THEIRS);
      expect(await hostelSite(other, OURS)).toBe(OURS);
    }
  });

  it("stays on ours while a new address does not work yet", async () => {
    brand("LIVE", 10, "PENDING");
    expect(await hostelSite(main, OURS)).toBe(OURS);
    at.host = "portal.wow.test";
    expect(await hostelSite(main, OURS)).toBe(THEIRS);
  });

  it("goes back to the page the person is on", async () => {
    expect(await originHere(OURS)).toBe(OURS);
    at.host = "hostelpalika.com";
    expect(await originHere(OURS)).toBe(OURS);
    at.host = "portal.wow.test";
    expect(await originHere(OURS)).toBe(THEIRS);
  });
});

describe("a mail on its way out", () => {
  const mail = {
    html: "https://hostelpalika.com/login https://hostelpalika.com/plans-pricing",
    subject: "Hello",
    to: "r@wow.test",
    unsubscribe: { oneClickUrl: "https://hostelpalika.com/api/v1/email-preferences/unsubscribe?a", pageUrl: "https://hostelpalika.com/email-preferences?a" },
  };

  beforeEach(() => vi.stubEnv("APP_URL", OURS));

  it("is not touched for a hostel without a brand, or when it is ours", async () => {
    expect(await dressEmail({ ...mail, hostelId: other.toString() })).toEqual({ input: { ...mail, hostelId: other.toString() } });
    expect(await dressEmail({ ...mail, ours: true })).toEqual({ input: { ...mail, ours: true } });
  });

  it("leaves out an address that does not work, but always tries a code or an SOS", async () => {
    at.dead = ["dead@wow.test"];
    const both = { ...mail, ours: true as const, to: [" Dead@wow.test", "r@wow.test"] };
    expect(await dressEmail(both)).toEqual({ input: { ...both, to: ["r@wow.test"] } });

    const one = { ...mail, hostelId: other.toString(), to: "dead@wow.test" };
    expect(await dressEmail(one)).toEqual({ dead: true, input: one });
    expect(await dressEmail({ ...one, category: "security" })).toEqual({ input: { ...one, category: "security" } });
    expect(await dressEmail({ ...one, urgent: true })).toEqual({ input: { ...one, urgent: true } });
  });

  it("opens on the client's address, by its hostel or by where it was asked for", async () => {
    const want = {
      html: `${THEIRS}/login ${OURS}/plans-pricing`,
      unsubscribe: { oneClickUrl: `${THEIRS}/api/v1/email-preferences/unsubscribe?a`, pageUrl: `${THEIRS}/email-preferences?a` },
    };
    expect(await dressEmail({ ...mail, hostelId: branch.toString() })).toMatchObject({ input: want });
    expect(await dressEmail({ ...mail, hostelId: branch.toString(), ours: true })).toMatchObject({ input: want });
    expect(await askedFrom()).toEqual({ ours: true });
    at.host = "portal.wow.test";
    expect(await dressEmail({ ...mail, ...(await askedFrom()) })).toMatchObject({ input: want });
  });

  it("wears its hostel's look, and ours keeps our own", async () => {
    const page = { ...mail, hostelId: main.toString(), html: `<td style="padding:0 4px 16px;">ours</td>` };
    const looks = new Map<string, Promise<unknown>>([[main.toString(), Promise.resolve({ logoUrl: null, name: "Wow Residency" })]]);
    expect((await dressEmail(page, looks)).input.html).toContain("Wow Residency");
    expect((await dressEmail({ ...page, ours: true }, looks)).input.html).toBe(page.html);
  });

  // The same cases as Go's TestMailRoute.
  it.each([
    [undefined, false, "OURS"],
    [{ domain: null, status: "PENDING" }, false, "OURS"],
    [{ domain: "mail.wow.test", status: "ACTIVE" }, false, "THEIRS"],
    [{ domain: "mail.wow.test", status: "ACTIVE" }, true, "THEIRS"],
    [{ domain: "mail.wow.test", status: "BROKEN" }, false, "HOLD"],
    [{ domain: "mail.wow.test", status: "BROKEN" }, true, "OURS"],
    [{ domain: "mail.wow.test", status: "PENDING" }, false, "OURS"],
    [{ domain: "mail.wow.test", status: "PENDING" }, true, "OURS"],
  ] as const)("%o, urgent %s: %s", (state, urgent, want) => {
    expect(mailRoute(state, urgent)).toBe(want);
  });

  // The same cases as Go's TestInTheirName.
  it.each([
    ["Reset your HostelPalika password", "Reset your Wow Residency password"],
    [`<p title="HostelPalika">HostelPalika's app, HostelPalika.</p>`, `<p title="HostelPalika">Wow Residency's app, Wow Residency.</p>`],
    ["<b>HostelPalika</b>\nHostelPalika&#847;", "<b>Wow Residency</b>\nWow Residency&#847;"],
    ["Sent by HostelPalika \u00b7 Powered by Softmato<br>", "Sent by HostelPalika \u00b7 Powered by Softmato<br>"],
    [`<a href="https://x.test/HostelPalika">https://x.test/HostelPalika</a>`, `<a href="https://x.test/HostelPalika">https://x.test/HostelPalika</a>`],
    ["info@HostelPalika.com, HostelPalika.com and https://hostelpalika.com/a?b=c&amp;d", "info@HostelPalika.com, HostelPalika.com and https://hostelpalika.com/a?b=c&amp;d"],
  ])("in their name: %s", (text, want) => {
    expect(inTheirName(text, "Wow Residency")).toBe(want);
  });

  it("says the client's name where ours stands, and ours keeps our own", async () => {
    Object.assign(at.rows[0] as object, { brand: { name: "Wow &\r\nTwo" } });
    const reset = { ...mail, hostelId: main.toString(), html: "<p>HostelPalika</p>Sent by HostelPalika", subject: "Reset your HostelPalika password" };

    expect((await dressEmail(reset)).input).toMatchObject({
      fromName: "Wow & Two",
      html: "<p>Wow &amp; Two</p>Sent by HostelPalika",
      subject: "Reset your Wow & Two password",
    });
    expect((await dressEmail({ ...reset, ours: true })).input).toMatchObject({ html: reset.html, subject: reset.subject });
  });

  it("leaves from the client's domain, and waits while that is broken", async () => {
    Object.assign(at.rows[0] as object, { brand: { color: "#7a1f2b", name: "Wow Residency", supportEmail: "help@wow.test" }, mail: { domain: "mail.wow.test", status: "ACTIVE" } });
    const bill = { ...mail, hostelId: branch.toString() };
    const theirs = { fromName: "Wow Residency", replyTo: "help@wow.test" };

    expect(await dressEmail(bill)).toMatchObject({ input: theirs, sender: { domain: "mail.wow.test" } });
    expect((await dressEmail({ ...bill, replyTo: "x@wow.test" })).input.replyTo).toBe("x@wow.test");
    expect((await dressEmail({ ...bill, category: "noreply" })).input.replyTo).toBeUndefined();
    expect((await dressEmail({ ...bill, ours: true })).input.fromName).toBeUndefined();
    const button = { ...bill, html: ctaButton("https://hostelpalika.com/login", "Pay") };
    expect((await dressEmail(button)).input.html).toMatch(/background:#7a1f2b;(?![^]*#0a8a4b)/);
    expect((await dressEmail({ ...button, ours: true })).input.html).toContain("background:#0a8a4b;");
    expect((await dressEmail({ ...bill, ours: true })).sender).toBeUndefined();
    expect((await dressEmail({ ...bill, hostelId: other.toString() })).sender).toBeUndefined();

    await mailDomainRefused("mail.wow.test");
    for (const urgent of [{ category: "security" as const }, { urgent: true }]) {
      const code = await dressEmail({ ...bill, ...urgent });
      expect([code.held, code.sender, code.input.html]).toEqual([undefined, undefined, `${THEIRS}/login ${OURS}/plans-pricing`]);
      expect(code.input).toMatchObject(theirs);
    }
    expect(at.held).toHaveLength(0);
    expect((await dressEmail(bill)).held).toBe(true);
    at.dead = [mail.to];
    // A dead address is dropped first, so nothing waits for it.
    expect(await dressEmail(bill)).toEqual({ dead: true, input: bill });
    at.dead = [];
    // Kept as it was, to be dressed on the day it goes.
    expect(at.held).toMatchObject([{ hostelId: branch.toString(), mail: { html: mail.html } }]);
    expect(at.held[0]).not.toHaveProperty("mail.fromName");

    // A package whose mail we send: our address, their name and their replies.
    Object.assign(at.rows[0] as object, { mail: undefined });
    const fromOurs = await dressEmail(bill);
    expect([fromOurs.input.fromName, fromOurs.input.replyTo, fromOurs.sender]).toEqual([theirs.fromName, theirs.replyTo, undefined]);
  });
});
