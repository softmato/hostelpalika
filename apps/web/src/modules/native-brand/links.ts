import type { Types } from "mongoose";

import { isClientPage } from "@/lib/route-access";
import { outboundUrl, siteUrl } from "@/lib/site";
import { brandingForHostel } from "@/modules/hostels/hostel-branding.service";
import { deadAddresses } from "@/modules/notifications/email-preference.service";
import { HeldMailModel } from "@hostel/db/models/HeldMail";
import { NativeBrandModel } from "@hostel/db/models/NativeBrand";
import type { DressedEmail, EmailFrom, SendEmailInput } from "@hostel/shared/email/sender";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { brandEmail, EMAIL_GREEN, escapeHtml } from "@hostel/shared/email/templates/layout";

import { brandFamily, forgetNativeBrands, nativeBrandHere, nativeBrandOpens, nativeBrands, nativeBrandShows, type NativeBrandRow } from "./native-brand.service";

/**
 * Which address a link opens on (docs/NATIVE_BRANDING.md D8). Go: `platform/nativebrand/links.go`.
 */

/** Where the person asking is: the client's address this request came in on, else ours. */
export async function originHere(ours = siteUrl()) {
  const row = await nativeBrandHere();

  return row?.web?.host ? `https://${row.web.host}` : ours;
}

/**
 * Where links about a hostel open: the client's address while the brand shows and the address
 * works, or when it was asked for from there; else ours. Without a brand it is always ours.
 */
export async function hostelSite(hostelId: string | Types.ObjectId, ours = outboundUrl()) {
  try {
    const id = hostelId.toString();
    const here = await nativeBrandHere();

    for (const row of await nativeBrands()) {
      const asked = here?.hostelId.toString() === row.hostelId.toString();
      if (!row.web?.host || !(asked || (nativeBrandOpens(row) && nativeBrandShows(row)))) continue;
      if ((await brandFamily(row.hostelId.toString())).has(id)) return `https://${row.web.host}`;
    }
  } catch (error) {
    console.warn(JSON.stringify({ level: "warn", action: "native_brand_link", message: error instanceof Error ? error.message : "Link kept on our address." }));
  }

  return ours;
}

/** Turns links to our site into links to the client's, where the client has that page. */
export function relink(text: string, ours: string, site: string) {
  if (!ours || !site || site === ours) return text;

  return text
    .split(`${ours}/`)
    .map((part, index) => {
      if (index === 0) return part;
      const path = `/${part.split(/["'<> \t\r\n?#&)]/, 1)[0]}`;

      return `${isClientPage(path) || /^\/api\/v1\/email-preferences(\/|$)/.test(path) ? site : ours}/${part}`;
    })
    .join("");
}

/** Whose a person's own mail is, such as a password reset: the client's it was asked from, else ours. */
export async function askedFrom(): Promise<EmailFrom> {
  const row = await nativeBrandHere();

  return row ? { hostelId: row.hostelId.toString() } : { ours: true };
}

/** The client whose brand a hostel's own mail wears, while it shows. */
async function clientOf(hostelId: string) {
  for (const row of (await nativeBrands()).filter((one) => nativeBrandShows(one))) {
    if ((await brandFamily(row.hostelId.toString())).has(hostelId)) return row;
  }

  return null;
}

/**
 * Whose domain a hostel's own mail leaves from (§7). Once a client's stops working, only a
 * mail somebody is locked out or in danger without goes, from ours; the rest waits. One that
 * never worked yet holds nothing: its mail goes from ours. **Pure.** Go: `nativebrand.Mail.Route`.
 */
export function mailRoute(mail: NativeBrandRow["mail"], urgent: boolean): "HOLD" | "OURS" | "THEIRS" {
  if (!mail?.domain) return "OURS";
  if (mail.status === "ACTIVE") return "THEIRS";

  return mail.status === "BROKEN" && !urgent ? "HOLD" : "OURS";
}

/** Every word of a text, with a tag and the footer's credit line as one. */
const WORDS = new RegExp(`<[^>]*>|Sent by ${PLATFORM_NAME}|[^ \\n<>]+`, "g");
/** The word is a link or a mail address. */
const OUR_ADDRESS = new RegExp(`://|@|${PLATFORM_NAME}\\.[A-Za-z]`);

/**
 * Puts a client's name where ours stands in its own mail. The footer still says who sent it, and
 * links and addresses stay. **Pure.** Go: `inTheirName` in `platform/email`, with the same cases.
 */
export function inTheirName(text: string, name: string) {
  return text.replace(WORDS, (word) => (word.startsWith("<") || word.startsWith("Sent by ") || OUR_ADDRESS.test(word) ? word : word.replaceAll(PLATFORM_NAME, () => name)));
}

/** Keeps a mail that cannot go yet, as it was before it was dressed. Go sends it (`email.Sender.Release`). */
export async function holdMail(input: SendEmailInput) {
  await HeldMailModel.create({
    hostelId: input.hostelId,
    mail: { ...input, attachments: input.attachments?.map((file) => ({ content: Buffer.from(file.content), filename: file.filename })) },
  });
}

/** Every mail passes here on its way out (`setEmailDresser`): who can get it, the hostel's look, its sender, and where its links open. */
export async function dressEmail(input: SendEmailInput, looks = new Map<string, Promise<unknown>>()): Promise<DressedEmail> {
  const urgent = input.category === "security" || input.urgent === true;
  // A login code or an SOS is always tried: the list can be wrong.
  if (!urgent) {
    const all = [input.to].flat();
    const dead = await deadAddresses(all);
    if (dead.size > 0) {
      const to = all.filter((address) => !dead.has(address.trim().toLowerCase()));
      if (to.length === 0) return { dead: true, input };
      input = { ...input, to };
    }
  }

  const { hostelId } = input;
  if (!hostelId) return { input };

  const client = input.ours ? null : await clientOf(hostelId);
  const route = mailRoute(client?.mail, urgent);
  if (route === "HOLD") {
    await holdMail(input);

    return { held: true, input };
  }

  const ours = outboundUrl();
  const site = await hostelSite(hostelId, ours);
  const name = client?.brand?.name?.trim().replace(/\s+/g, " "); // no line break in a header
  let html = relink(input.html, ours, site);
  if (name) html = inTheirName(html, escapeHtml(name));
  if (!input.ours) {
    const look = (looks.get(hostelId) as ReturnType<typeof brandingForHostel> | undefined) ?? brandingForHostel(hostelId).catch(() => null);
    looks.set(hostelId, look);
    html = brandEmail(html, await look);
  }

  // Their colour, name and support address go with it, whichever domain it leaves from.
  const { color = "", supportEmail = "" } = client?.brand ?? {};
  if (color) html = html.replaceAll(EMAIL_GREEN, color);

  return {
    input: {
      ...input,
      html,
      ...(name ? { fromName: name, subject: inTheirName(input.subject, name) } : {}),
      ...(supportEmail && !input.replyTo && input.category !== "noreply" ? { replyTo: supportEmail } : {}),
      ...(input.unsubscribe
        ? { unsubscribe: { oneClickUrl: relink(input.unsubscribe.oneClickUrl, ours, site), pageUrl: relink(input.unsubscribe.pageUrl, ours, site) } }
        : {}),
    },
    ...(route === "THEIRS" ? { sender: { domain: client?.mail?.domain ?? "" } } : {}),
  };
}

/** Resend refused a client's domain between two checks. Go's job sees it, tells people and sends what waited. */
export async function mailDomainRefused(domain: string) {
  await NativeBrandModel.updateOne({ "mail.domain": domain, "mail.status": "ACTIVE" }, { $set: { "mail.status": "BROKEN" } });
  forgetNativeBrands();
}
