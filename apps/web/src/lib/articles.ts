import { FEATURE_TOPICS, type FeatureTopic } from "@/lib/feature-topics";

/**
 * Guides for hostel owners at `/blog` — the supporting articles of the
 * "hostel management software" topic cluster (docs/seo/CONTENT_ROADMAP.md).
 *
 * Rules: every claim about the product is something it does today; no
 * invented statistics, quotes, dates or authors; no legal advice. Each article
 * answers its question in the first lines (`answer`) and links back to the
 * pillar page, `/hostel-management-software`. Facts that are not ours name their
 * source.
 *
 * SMS: planned, not live (owner, 2026-12-25), so it is worded as coming. The day
 * SMS ships, change every line listed in docs/SEO.md → "When SMS goes live".
 */
export type ArticleSection = {
  heading: string;
  paragraphs: string[];
  list?: string[];
  table?: { head: string[]; rows: string[][] };
  /** Text to copy, shown as written. */
  samples?: Array<{ label: string; text: string }>;
  image?: { alt: string; src: string };
};

export type Article = {
  slug: string;
  title: string;
  /** Short name for breadcrumbs, cards and links. */
  label: string;
  /** Who it is for; hostel owners when absent. */
  audience?: "students";
  /** Only when it is not English. */
  language?: "ne";
  /** Where the facts that are not ours come from. */
  sources?: Array<{ href: string; label: string }>;
  description: string;
  /** The direct answer, shown first — what an answer engine should quote. */
  answer: string;
  keywords: string[];
  published: string;
  updated: string;
  sections: ArticleSection[];
  faq: Array<{ question: string; answer: string }>;
  related: Array<{ href: string; label: string }>;
};

const PILLAR = { href: "/hostel-management-software", label: "Hostel management software for Nepal" };

/** A one-job guide from `lib/feature-topics.ts`, in the shape every guide has. */
function topicArticle({ alt, image, points, steps, table, ...topic }: FeatureTopic): Article {
  return {
    ...topic,
    published: "2026-12-26",
    updated: "2026-12-26",
    sections: [
      { heading: "What it does", image: { alt, src: image }, list: points.map((point) => `${point.title}: ${point.body}`), paragraphs: [] },
      { heading: table.title, paragraphs: [], table },
      { heading: "How it works, step by step", list: steps.map((step) => `${step.title}: ${step.body}`), paragraphs: [] },
    ],
  };
}

export const ARTICLES: Article[] = [
  {
    slug: "choose-hostel-management-software-nepal",
    title: "How to Choose Hostel Management Software in Nepal",
    label: "Choosing hostel software",
    description:
      "A 12-point checklist for private hostels in Nepal: Bikram Sambat billing, eSewa and Khalti, reminders, staff roles, parents, branches, exports and price.",
    answer:
      "Choose software that bills in Bikram Sambat months, checks eSewa and Khalti payment proof against the bill, gives wardens, cooks, residents and parents their own logins, works on the phones your staff already use, handles more than one branch, lets you export your records, and shows its price openly. Test it with your own rooms and residents before you commit.",
    keywords: [
      "best hostel management software in Nepal",
      "hostel management system Nepal",
      "how to choose hostel software",
    ],
    published: "2026-12-07",
    updated: "2026-12-25",
    sections: [
      {
        heading: "Start with how your hostel actually runs",
        paragraphs: [
          "Most hostels in Nepal run on a register book, a rent notebook, a spreadsheet and a few WhatsApp groups. Before comparing products, write down the work that takes the most time each month — for most owners it is raising bills, chasing dues, checking payment screenshots and answering parents. The right software removes that work; a pretty dashboard that still leaves it to you does not.",
        ],
      },
      {
        heading: "The checklist",
        paragraphs: ["Ask every vendor to show each of these working, not to describe them:"],
        list: [
          "Bikram Sambat months. Rent periods, invoices and receipts should read in the months residents and parents use, Baisakh to Chaitra. If you bill people from the day they joined, it should do that too.",
          "Reminders that go out alone. A due date should tell the resident by itself, and stop when the rent is paid.",
          "Bills that raise themselves. Monthly rent should be invoiced from your rate card without anyone pressing a button, including the joining bill and a part month when someone moves in mid-month.",
          "eSewa and Khalti checks. Residents already pay by wallet and send a screenshot. The software should read that proof and flag a wrong amount or a payment to the wrong account before it is marked paid.",
          "Cash with a trail. Cash taken by a warden should be recorded with a receipt, so the owner sees it the same day.",
          "A login for every role. Owner, warden, cook, resident and parent should each see only their part. A cook does not need the rent book; a parent should see only their own child.",
          "Permissions you control. You should decide what each warden may do — take cash, record expenses, approve payments — and change it any time.",
          "A real phone app. Staff and residents live on Android phones. A website that only works on a laptop will not be used on the floor.",
          "Branches. If you have or plan a second building, each branch needs its own rooms, rent, staff and payout account, and you need one view across all of them.",
          "Expenses and a statement. Money out matters as much as rent in; look for expenses with bill photos and a statement with a running balance.",
          "Your data, exportable. Records should download as CSV or PDF so you are never locked in.",
          "Security. Personal details of residents should be protected, and the app should lock with a PIN or fingerprint.",
          "An open price. The plan, what it includes and what happens when you grow should be on the website, not only in a sales call.",
        ],
      },
      {
        heading: "Run a real month before you decide",
        paragraphs: [
          "Enter a few of your real rooms and residents, raise a month of bills, record one cash payment and one wallet payment, and invite one warden. You will learn more in that hour than from any feature list. Ask how residents already living with you are brought in — they should start from the month they have already paid up to, so nobody is billed twice.",
        ],
      },
      {
        heading: "Compare the price the same way",
        paragraphs: ["Vendors price differently, so ask these before you compare two numbers:"],
        list: [
          "Is it per hostel, per resident or per building?",
          "Does one price cover every feature you need, or are some sold on top?",
          "Is there a setup fee, and does the price change when you grow?",
          "Can you try it free with your own rooms, and what happens to your data if you leave?",
        ],
      },
      {
        heading: "Where HostelPalika fits",
        paragraphs: [
          "HostelPalika is made for private hostels in Nepal. This is what it does today and what it does not do, so you can hold it to the same checklist.",
        ],
        table: {
          head: ["Check", "HostelPalika today"],
          rows: [
            ["Bikram Sambat billing", "Yes. By month, or from each resident's joining day"],
            ["Automatic rent bills", "Yes, with part months, late fine and khata items"],
            ["Rent reminders", "Yes, by app notification and email. SMS is planned, not live"],
            ["eSewa and Khalti", "Payment screenshots are read and checked against the bill"],
            ["Pay inside the app", "Yes, by Fonepay QR once your bank has set it up"],
            ["Logins", "Owner, warden, cook, resident and parent"],
            ["Night attendance", "Yes, from the phone. No RFID or fingerprint gate machine"],
            ["Food and inventory", "Menu, kitchen use, stock counts and supplier dues"],
            ["Branches", "Yes, on the top plan, with one bill for the group"],
            ["Accounts", "Expenses, staff cash and a running statement. No payroll"],
            ["Exports", "CSV and PDF"],
            ["Your own name and app", "Yes, with Native Branding, rented on top of any plan"],
            ["Try it first", "Free trial, and a Free plan for a very small hostel"],
          ],
        },
        image: { alt: "Hostel payments in the HostelPalika portal and app", src: "/mockups/payments.webp" },
      },
    ],
    faq: [
      {
        question: "Is free hostel software good enough?",
        answer:
          "A free spreadsheet works for a small house kept by one person. Once staff share the work, parents ask what has been paid, or you check many wallet screenshots a month, the time saved by software that bills and checks payments on its own usually matters more than the plan price.",
      },
      {
        question: "Does hostel software need internet all the time?",
        answer:
          "Cloud hostel software needs a connection to save and sync, which is what lets the owner see the same numbers from anywhere. Mobile data on a phone is enough for daily work.",
      },
      {
        question: "Can I move from Excel to hostel software mid-year?",
        answer:
          "Yes. Bring in the residents already living with you along with the month each has paid up to, so billing continues from the next unpaid month.",
      },
    ],
    related: [
      PILLAR,
      { href: "/vs/excel-spreadsheets", label: "HostelPalika vs Excel" },
      { href: "/plans-pricing", label: "Plans & pricing" },
    ],
  },
  {
    slug: "collect-hostel-rent-esewa-khalti",
    title: "How to Collect Hostel Rent with eSewa and Khalti",
    label: "Rent with eSewa & Khalti",
    description:
      "Collect hostel rent by eSewa, Khalti and bank in Nepal, match each payment to the right bill, and stop checking screenshots by hand.",
    answer:
      "Give every resident a bill for the month, let them pay by eSewa, Khalti or bank to your account, and have them upload the payment screenshot against that bill. Then check four things before marking it paid: that it shows money going out, that it went to your account, that the amount matches what is due, and that the reference matches the bill. Software can do these checks for you.",
    keywords: ["hostel fee collection", "collect rent eSewa Khalti", "hostel rent online payment Nepal"],
    published: "2026-12-07",
    updated: "2026-12-07",
    sections: [
      {
        heading: "Why screenshots go wrong",
        paragraphs: [
          "A screenshot in a WhatsApp chat has no link to a bill. Two residents send the same amount on the same day, one sends half, another sends a screenshot of a payment that never left their wallet — and the owner finds out weeks later when the totals do not add up.",
        ],
      },
      {
        heading: "A process that holds up",
        paragraphs: ["Whatever tool you use, these steps keep every rupee traceable:"],
        list: [
          "One bill per resident per month, with a reference only that bill carries.",
          "Residents pay to the hostel's own account and quote the reference.",
          "The proof is uploaded against the bill, not into a group chat.",
          "Before approving, check direction, receiving account, amount and reference.",
          "Cash goes in as a payment too, with a receipt, by whoever took it.",
          "Once a month, match the bank or wallet statement against what was approved.",
        ],
      },
      {
        heading: "What to check on every proof",
        paragraphs: [
          "Direction: the screenshot must show money leaving the payer, not arriving. Receiving account: it must be paid to the hostel, not to someone else. Amount: it should match what is outstanding — a part payment is fine, but record it as part. Reference: the bill's code should appear, so one screenshot cannot be used for two bills.",
        ],
      },
      {
        heading: "How HostelPalika does it",
        paragraphs: [
          "In HostelPalika each resident pays from their own bill and uploads the proof there. The proof is read and checked against the invoice — whether it shows money going out, whether it was paid to your account, the amount against what is outstanding, and the reference — and anything that does not add up is flagged for the warden before it counts. Staff record cash with a receipt, and an uploaded bank statement reconciles the month. Residents and parents see the same balance you do.",
        ],
      },
    ],
    faq: [
      {
        question: "Can residents pay hostel fees with eSewa or Khalti?",
        answer:
          "Yes. Residents pay the way they already do and upload the screenshot against their bill; it is checked before the payment is recorded.",
      },
      {
        question: "What if a resident pays only part of the rent?",
        answer: "Record it as a part payment. The rest stays due on the same bill until it is paid.",
      },
      {
        question: "Do I still need to check the bank statement?",
        answer:
          "Once a month is enough. Matching the statement line by line against approved payments catches anything a screenshot could hide.",
      },
    ],
    related: [
      PILLAR,
      { href: "/features#fee-collection-billing", label: "Fee collection & billing" },
      { href: "/for/residents", label: "What residents see" },
    ],
  },
  {
    slug: "hostel-billing-bikram-sambat-months",
    title: "Hostel Billing in Bikram Sambat Months",
    label: "Billing in BS months",
    description:
      "How to bill hostel rent by Bikram Sambat month: the joining bill, a resident who moves in mid-month, late fines, khata extras and the last month.",
    answer:
      "Bill rent once per Bikram Sambat month from a fixed rate for each room type. Put the admission fee and deposit on one joining bill, charge only the days left when someone moves in mid-month, add extras such as khata items to the next month's bill, apply any late fine by a rule residents know in advance, and stop billing on the agreed move-out date.",
    keywords: ["hostel billing Nepal", "hostel fee structure", "Bikram Sambat rent billing"],
    published: "2026-12-07",
    updated: "2026-12-07",
    sections: [
      {
        heading: "Use the months residents count in",
        paragraphs: [
          "Residents and parents in Nepal think of rent as Baisakh's rent or Kartik's rent. A bill dated in English months forces everyone to translate, and that is where disputes start. Bill each Bikram Sambat month, and show the month's name on the invoice and the receipt.",
        ],
      },
      {
        heading: "One price per room type",
        paragraphs: [
          "Keep a single rate card: the monthly rent for a single, two-sharing, three-sharing room and so on. Every bill is made from it, so two residents in the same kind of room never pay different amounts by accident. When the rate changes, change it in one place.",
        ],
      },
      {
        heading: "The moments that need care",
        paragraphs: ["Most billing mistakes happen at the edges of a stay:"],
        list: [
          "Joining: put the admission fee and the deposit on one joining bill, so a new resident makes one payment.",
          "Moving in mid-month: charge the part of the month that is left, not the whole month.",
          "Extras: items a resident takes on khata from the kitchen go on the next month's bill as one line.",
          "Late payment: if you charge a late fine, set it as a rule — a fixed amount or a percentage per day after a grace period — and tell residents before you switch it on.",
          "Moving out: agree the leaving date in advance; billing stops on that date and the last month is worked out for the days stayed.",
        ],
      },
      {
        heading: "How HostelPalika does it",
        paragraphs: [
          "HostelPalika raises every resident's rent bill each Bikram Sambat month from the rate card, with no button to press. The joining bill carries the admission fee and deposit together, a mid-month move-in is charged for the part month, khata items land on the next bill, an optional late fine runs per day after the grace days you set, and the bill stops on the approved move-out date. Due reminders go to residents on their own.",
        ],
      },
    ],
    faq: [
      {
        question: "Does HostelPalika bill in the Nepali calendar?",
        answer:
          "Yes. Rent periods are Bikram Sambat months, so invoices, receipts and dues show the months residents and parents already use.",
      },
      {
        question: "Can I waive a late fine?",
        answer: "Yes. Staff can waive the fine on a bill when there is a good reason.",
      },
    ],
    related: [
      PILLAR,
      { href: "/features#fee-collection-billing", label: "Fee collection & billing" },
      { href: "/blog/collect-hostel-rent-esewa-khalti", label: "Collecting rent with eSewa and Khalti" },
    ],
  },
  {
    slug: "manage-multiple-hostel-branches",
    title: "How to Manage More Than One Hostel Branch",
    label: "Managing branches",
    description:
      "Running two or more hostel buildings in Nepal: keep each branch's rooms, rent, staff and money apart, and still see them all from one place.",
    answer:
      "Treat each branch as its own hostel — its own rooms, rent, staff, payout account and records — so nothing mixes by accident. Then use one owner view that puts every branch side by side for collections, dues, occupancy and expenses, and move between branches from the same login.",
    keywords: ["multiple hostel management", "hostel branches software", "manage two hostels"],
    published: "2026-12-07",
    updated: "2026-12-07",
    sections: [
      {
        heading: "Why a second building breaks the notebook",
        paragraphs: [
          "One register works for one building. With two, rent paid in one branch gets written in the other's book, a warden's petty cash covers both, and the owner spends evenings adding columns. The fix is not a bigger spreadsheet — it is keeping each branch separate by design.",
        ],
      },
      {
        heading: "What each branch should keep for itself",
        paragraphs: ["Separate these per branch from the first day:"],
        list: [
          "Rooms, beds and the rate card",
          "Residents and their bills",
          "Wardens and cooks, with their own permissions",
          "The payout account residents pay into",
          "Expenses and the cash each warden holds",
        ],
      },
      {
        heading: "What the owner needs across all of them",
        paragraphs: [
          "The owner needs the opposite: one place that adds the branches up. Collections, what is still due, how full each building is and what was spent — side by side, with each branch's numbers still labelled. Mixing should happen only in that view, never in the branch records.",
        ],
      },
      {
        heading: "How HostelPalika does it",
        paragraphs: [
          "On the Max plan you add a branch with its name and finish its KYC from inside it. Each branch keeps its own rooms, rent, staff, KYC and payout account and gets its own public page. Overall shows every branch side by side, the switcher in the top bar moves you between them, and one plan bill covers the group. Inventory can be shared, with goods sent between buildings counted only when the receiving branch confirms.",
        ],
      },
    ],
    faq: [
      {
        question: "Can I manage more than one hostel on HostelPalika?",
        answer:
          "Yes, on the Max plan. Each branch has its own rooms, rent, staff, KYC and payout details, and Overall shows every branch side by side with one bill for all of them.",
      },
      {
        question: "Can a branch use a different PAN and bank account?",
        answer: "Yes. A branch can use a different PAN and payout account from the main hostel.",
      },
    ],
    related: [PILLAR, { href: "/plans-pricing", label: "Plans & pricing" }, { href: "/for/owners", label: "For hostel owners" }],
  },
  {
    slug: "how-to-manage-a-hostel-in-nepal",
    title: "How to Manage a Hostel in Nepal, Month by Month",
    label: "The monthly routine",
    description:
      "A practical routine for running a private hostel in Nepal: rooms and admissions, rent, food, night attendance, parents, staff and expenses.",
    answer:
      "Keep one up-to-date record of rooms and residents, bill rent every Bikram Sambat month and follow up dues the same week, publish the food menu, take night attendance, keep parents informed, give each staff member a clear job and limits, record every expense with a bill, and review the month's money in and out before the next month starts.",
    keywords: ["how to manage a hostel", "how to run a hostel business", "hostel management Nepal"],
    published: "2026-12-07",
    updated: "2026-12-07",
    sections: [
      {
        heading: "Rooms and admissions",
        paragraphs: [
          "Know at any moment which beds are free. When a new resident joins, take the admission form and documents once, put the admission fee and deposit on one bill, and give them a bed. A join link or QR that residents fill in themselves saves the office from typing.",
        ],
      },
      {
        heading: "Rent, every month",
        paragraphs: [
          "Raise every resident's bill at the start of the month from your rate card, collect by wallet, bank or cash, and follow up anything unpaid within the first week. Late follow-up is how dues pile up into months.",
        ],
      },
      {
        heading: "Daily life",
        paragraphs: ["The routine that keeps residents and parents calm:"],
        list: [
          "Publish the weekly menu and tell residents when food is ready.",
          "Take night attendance and know who is out.",
          "Answer complaints and maintenance requests with a record of what was done.",
          "Send notices once, to everyone who needs them, instead of to several groups.",
          "Give parents a way to see fees and safety alerts without phoning the warden.",
        ],
      },
      {
        heading: "Staff and money out",
        paragraphs: [
          "Decide what each warden may do and write it down — or set it as permissions in software. Record every expense with the bill photo and track cash handed to staff. At month end, look at money in, money out and the running balance before the next month begins.",
        ],
      },
      {
        heading: "Putting the routine on one app",
        paragraphs: [
          "HostelPalika runs each part of this routine in one app with a login for every role: rooms and beds, online joining, automatic Bikram Sambat billing, eSewa and Khalti checks, the menu, night status and SOS, notices and complaints, the parent portal, warden permissions, expenses and a running-balance statement — on the web for the desk and on Android for the floor.",
        ],
      },
    ],
    faq: [
      {
        question: "What does a hostel warden do?",
        answer:
          "A warden runs the floor: residents and rooms, collecting and checking payments, night attendance, notices and complaints — usually within limits the owner sets.",
      },
      {
        question: "What records should a hostel keep?",
        answer:
          "Residents and their documents, room allocation, bills and payments with receipts, expenses with bills, attendance, and complaints. Keeping them in one system makes month-end and parent questions quick.",
      },
    ],
    related: [
      PILLAR,
      { href: "/blog/choose-hostel-management-software-nepal", label: "How to choose hostel software" },
      { href: "/vs/paper-register", label: "HostelPalika vs a register book" },
    ],
  },
  {
    slug: "hostel-rent-reminder-messages",
    title: "Hostel Rent Reminder SMS: Samples to Copy",
    label: "Rent reminder messages",
    description:
      "Polite hostel rent reminder messages for SMS, WhatsApp or Viber, in English and Nepali: before the due date, on the day, late rent, part payment and parents.",
    answer:
      "A good rent reminder names the resident, the month, the amount and the last day, says how to pay, and stays polite. Send one a week before the due date, one on the day and one a few days after. The samples below fit an SMS and work the same on WhatsApp or Viber.",
    keywords: ["hostel rent reminder message", "rent reminder SMS Nepal", "hostel fee reminder SMS", "rent reminder message in Nepali"],
    published: "2026-12-25",
    updated: "2026-12-25",
    sections: [
      {
        heading: "Messages in English",
        paragraphs: ["Replace the words in [brackets] with your own."],
        samples: [
          { label: "A week before", text: "Hi [name], your hostel rent for [month] is Rs [amount]. The last day to pay is [date]. Thank you. - [hostel]" },
          { label: "On the due date", text: "Hi [name], today is the last day for [month] rent, Rs [amount]. Please send the screenshot after you pay. - [hostel]" },
          { label: "A few days late", text: "Hi [name], your [month] rent of Rs [amount] is still due. Can you pay today? Tell us if there is a problem. - [hostel]" },
          { label: "After a part payment", text: "Hi [name], we got Rs [paid] for [month]. Rs [left] is left. Please pay it by [date]. - [hostel]" },
          { label: "To a parent", text: "Namaste, this is [hostel]. [name]'s rent for [month], Rs [amount], is due. Please have a look. Thank you." },
        ],
      },
      {
        heading: "Messages in Nepali",
        paragraphs: ["The same five, the way people speak."],
        samples: [
          { label: "एक हप्ता अगाडि", text: "नमस्ते [नाम] जी, [महिना] को होस्टल भाडा रु [रकम] हो। तिर्ने अन्तिम दिन [मिति] हो। धन्यवाद। - [होस्टल]" },
          { label: "तिर्ने दिन", text: "नमस्ते [नाम] जी, आज [महिना] को भाडा रु [रकम] तिर्ने अन्तिम दिन हो। तिरेपछि स्क्रिनसट पठाइदिनुहोला। - [होस्टल]" },
          { label: "ढिला भएपछि", text: "नमस्ते [नाम] जी, [महिना] को भाडा रु [रकम] अझै बाँकी छ। आज तिर्न मिल्छ? केही समस्या भए भन्नुहोला। - [होस्टल]" },
          { label: "अलिकति तिरेपछि", text: "नमस्ते [नाम] जी, [महिना] को रु [तिरेको] पाइयो। रु [बाँकी] बाँकी छ। [मिति] भित्र तिरिदिनुहोला। - [होस्टल]" },
          { label: "अभिभावकलाई", text: "नमस्ते, [होस्टल] बाट। [नाम] को [महिना] को भाडा रु [रकम] बाँकी छ। एकपटक हेरिदिनुहोला। धन्यवाद।" },
        ],
      },
      {
        heading: "Before you send an SMS",
        paragraphs: ["Small things decide whether a reminder is paid or ignored:"],
        list: [
          "An SMS in English letters holds 160 characters. One in Nepali letters holds 70, so a longer Nepali message is sent and charged as two or more.",
          "One message is about one bill. Two months in one text is easy to misread.",
          "Send in the morning or early evening, never late at night.",
          "Do not write a resident's dues in a group chat. Send it to them, or to their parent.",
          "Stop when they have paid. A reminder after payment costs you trust.",
        ],
      },
      {
        heading: "Reminders that send themselves",
        paragraphs: [
          "HostelPalika makes each resident's bill and reminds them on its own: a week before the due date, at five days, then every morning and evening from three days before until it is paid. Today the reminders go as app and browser notifications and by email. SMS reminders are planned.",
        ],
        image: { alt: "Late fine and reminder settings in the HostelPalika portal and app", src: "/mockups/reminders-fines-khata.webp" },
      },
    ],
    faq: [
      {
        question: "How do I politely remind a resident to pay rent?",
        answer: "Use their name, say the month and the exact amount, give the last day, and offer help if there is a problem. Keep it to two or three short lines.",
      },
      {
        question: "How many times should I remind someone?",
        answer: "Once a week before, once on the due date and once a few days after is enough by message. If it is still unpaid, call or talk in person.",
      },
      {
        question: "Can hostel software send the reminders?",
        answer: "Yes. HostelPalika reminds each resident by notification and email with no work from the hostel. SMS is planned and not live yet.",
      },
    ],
    related: [
      { href: "/blog/automatic-rent-reminders", label: "Automatic rent reminders" },
      { href: "/blog/collect-hostel-rent-esewa-khalti", label: "Rent with eSewa & Khalti" },
      PILLAR,
    ],
  },
  {
    slug: "hostel-records-and-rules-kathmandu",
    title: "Kathmandu Hostel Rules 2026: Papers to Keep",
    label: "Kathmandu rules & papers",
    description:
      "What the Kathmandu district office asked hostels for in August 2026: registration, resident lists, agreements, fees on display, CCTV and safety. With sources.",
    answer:
      "In August 2026 the District Administration Office, Kathmandu gave hostels one month to meet 21 requirements. In short: be registered and renewed, keep the resident and staff list up to date and share it with the nearest police office, have a written agreement with every student and with your landlord, show your fees openly, and have a responsible warden, CCTV in common areas and basic safety equipment.",
    keywords: ["hostel rules Kathmandu 2026", "hostel registration Nepal", "hostel standards Kathmandu", "documents required for hostel in Nepal"],
    published: "2026-12-25",
    updated: "2026-12-25",
    sources: [
      {
        href: "https://english.onlinekhabar.com/kathmandu-hostels-given-1-month-deadline-to-meet-standards.html",
        label: "Onlinekhabar, 23 August 2026: Kathmandu hostels given a one-month deadline to meet standards",
      },
      {
        href: "https://www.collegenp.com/news/kathmandu-metropolitan-city-directs-wards-on-hostel-registration-and-renewal",
        label: "CollegeNP, May 2026: Kathmandu Metropolitan City on hostel registration and renewal",
      },
    ],
    sections: [
      {
        heading: "What was asked, and what to keep ready",
        paragraphs: [
          "This table follows the news report of the notice linked under Sources. It is general information, not legal advice. Read the notice itself, or ask the district office or your ward, before you act on it.",
        ],
        table: {
          head: ["What was reported", "What to keep ready"],
          rows: [
            ["The hostel is registered and renewed", "The registration paper and the last renewal"],
            ["Residents are reported to the nearest police office", "One current list with name, contact, address and room"],
            ["The operator's and warden's details are given too", "Names, phone numbers and ID copies"],
            ["A written agreement with each student", "Signed copies, easy to find by name"],
            ["A lease with the building's owner", "The lease and its end date"],
            ["Fees are displayed and charged as displayed", "One rate list at the desk and on your page"],
            ["A responsible warden and security day and night", "A duty list with phone numbers"],
            ["CCTV in places that are not private", "Working cameras at entrances and corridors, never in rooms"],
            ["Fire extinguishers, first aid, emergency numbers", "Expiry dates checked, and numbers on the wall"],
          ],
        },
      },
      {
        heading: "Registering and renewing in Kathmandu",
        paragraphs: [
          "A Kathmandu Metropolitan City notice from May 2026 was reported to say that hostels already registered at a ward continue to renew and pay tax there, while new hostels register through the city's Education Department. Other cities and municipalities have their own steps, so ask your ward office first.",
          "The August report also says that some hostels had already been fined or sealed for breaking the rules. If a paper is missing, start with registration and the resident list.",
        ],
      },
      {
        heading: "Keeping the papers without a cupboard",
        paragraphs: ["Most of this is one job done well: a list that is right today. In HostelPalika:"],
        list: [
          "Every resident fills one admission form with a photo, ID, address, guardian and signature.",
          "The resident list downloads as a file for Excel when an office asks for it.",
          "The rent on your public page comes from the same rate list you bill from.",
          "Emergency contacts, night status and SOS are on the warden's phone.",
        ],
        image: { alt: "Hostel admission form filled on a phone", src: "/mockups/resident-register-whole-process.webp" },
      },
    ],
    faq: [
      {
        question: "Which documents does a hostel in Kathmandu need?",
        answer:
          "From the 2026 reports: registration and its renewal, an agreement with each student, a lease with the building's owner, a current resident list, and the operator's and warden's details. Your ward or the district office can confirm the full list.",
      },
      {
        question: "Do these rules apply outside Kathmandu?",
        answer:
          "The August 2026 notice is from the Kathmandu district office. Other districts and municipalities set their own rules, though the same papers are useful anywhere.",
      },
      {
        question: "Does a hostel have to show its fees?",
        answer: "The Kathmandu notice was reported to ask hostels to display their fees and charge what is displayed. It also saves arguments with parents.",
      },
    ],
    related: [
      { href: "/blog/hostel-admission-form", label: "Online admission form" },
      { href: "/blog/start-a-hostel-business-in-nepal", label: "Starting a hostel" },
      { href: "/blog/hostel-house-rules-template", label: "House rules template" },
      PILLAR,
    ],
  },
  {
    slug: "hostel-house-rules-template",
    title: "Hostel Rules and Regulations: A Free Template",
    label: "House rules template",
    description:
      "A ready list of house rules for a private hostel in Nepal: rent, gate time, guests, food, rooms, safety and moving out. Copy it and change it to fit your hostel.",
    answer:
      "Good hostel rules are short, fair and signed. Cover seven things: rent and deposit, gate time and nights away, guests, food, rooms and shared places, safety, and moving out. Give each new resident the list before they pay, and have them sign it with the admission form.",
    keywords: ["hostel rules and regulations", "hostel rules Nepal", "hostel house rules template", "rules for hostel students"],
    published: "2026-12-25",
    updated: "2026-12-25",
    sections: [
      {
        heading: "The template",
        paragraphs: ["Change the words in [brackets] and remove what does not fit your hostel."],
        samples: [
          {
            label: "Rent and deposit",
            text: "1. Rent is paid by the [5th] of each month.\n2. After [5] free days a fine of Rs [amount] is added per day.\n3. The deposit of Rs [amount] is returned within [7] days of leaving, after dues and damage are taken out.\n4. Every payment gets a receipt.",
          },
          {
            label: "Gate time and nights away",
            text: "5. The gate closes at [8:00 PM].\n6. Tell the warden before you stay out for a night, and say when you will be back.\n7. Mark your night status every evening.",
          },
          {
            label: "Guests",
            text: "8. Guests sign in at the desk and stay in the visiting area.\n9. No guest stays overnight without the owner's permission.",
          },
          {
            label: "Food",
            text: "10. Meals are served at the times on the menu.\n11. Tell the kitchen by [time] if you will miss a meal.\n12. Take what you will eat, and return your plate.",
          },
          {
            label: "Rooms and shared places",
            text: "13. Keep your room and the bathroom clean.\n14. No loud music after [9:00 PM].\n15. Damage is paid for by the person who caused it.\n16. No heaters, stoves or irons in rooms unless the hostel allows it.",
          },
          {
            label: "Safety and respect",
            text: "17. No smoking, alcohol or drugs in the hostel.\n18. No fighting, bullying or harassment of anyone, including staff.\n19. Keep your own valuables locked. Tell the warden about anything unsafe at once.",
          },
          {
            label: "Moving out",
            text: "20. Give [15] days' notice before you leave.\n21. Return the keys and clear your dues on the last day.",
          },
        ],
      },
      {
        heading: "Making rules people follow",
        paragraphs: ["The list matters less than how it is used:"],
        list: [
          "Show the rules before the resident pays, not after.",
          "Get a signature, and give the resident a copy.",
          "Treat everyone the same. One exception ends the rule.",
          "Fine only for what is written, and only the amount written.",
          "Read them again once a year and tell everyone what changed.",
        ],
      },
      {
        heading: "Rules inside the app",
        paragraphs: [
          "HostelPalika keeps the rules where residents already look. They sit on the hostel's page, the agreement is read and signed on the resident's phone on the top plan, the late fine follows the free days you set, and notice days are counted when someone asks to leave.",
        ],
      },
    ],
    faq: [
      {
        question: "What rules should a private hostel have?",
        answer: "Rent dates and fines, deposit, gate time, nights away, guests, meal times, cleanliness, noise, damage, safety, and how much notice to give before leaving.",
      },
      {
        question: "Can a hostel fine residents for paying late?",
        answer: "Agree on it in writing before the resident joins, keep the amount small and count it the same way for everyone. Ask a local adviser if you are unsure what is allowed.",
      },
      {
        question: "Should parents see the rules?",
        answer: "Yes. For a student hostel, share the list with the guardian and note their phone number on the same form.",
      },
    ],
    related: [
      { href: "/blog/hostel-admission-form", label: "Online admission form" },
      { href: "/blog/hostel-records-and-rules-kathmandu", label: "Kathmandu rules & papers" },
      { href: "/blog/how-to-manage-a-hostel-in-nepal", label: "The monthly routine" },
      PILLAR,
    ],
  },
  {
    slug: "start-a-hostel-business-in-nepal",
    title: "How to Start a Hostel Business in Nepal",
    label: "Starting a hostel",
    description:
      "Nine steps to open a private hostel in Nepal: who it is for, the building, registration, costs to plan, staff, rules, rent and finding your first residents.",
    answer:
      "Decide who the hostel is for, find a building near them, sign a lease that allows a hostel, and register it with your local office before you open. Then set the rent and deposit, hire a warden and a cook, write the house rules and the admission form, and list the hostel where students and parents search.",
    keywords: ["how to start a hostel business in Nepal", "open a hostel in Kathmandu", "hostel business plan Nepal"],
    published: "2026-12-25",
    updated: "2026-12-25",
    sources: [
      {
        href: "https://www.collegenp.com/news/kathmandu-metropolitan-city-directs-wards-on-hostel-registration-and-renewal",
        label: "CollegeNP, May 2026: Kathmandu Metropolitan City on hostel registration and renewal",
      },
    ],
    sections: [
      {
        heading: "The nine steps",
        paragraphs: ["Do them in this order. Each one decides the next."],
        list: [
          "Choose who it is for. Boys, girls or co-living; students or people who work. It decides the area, the rooms and the rules.",
          "Choose the area. Walk from the colleges, offices or bus stops your residents use, and look at the hostels already there.",
          "Find the building. Count bathrooms, water storage, sunlight, exits and kitchen space before you count beds.",
          "Sign the right lease. It should say the building will be a hostel, for how long, and who pays for repairs.",
          "Register. Ask your ward or municipality what a hostel needs, and get a PAN. In Kathmandu, new hostels were told in 2026 to register through the city's Education Department.",
          "Set rent and deposit for each room type, and write down what is included.",
          "Hire a warden and a cook, and decide what each may do and spend.",
          "Prepare the admission form, the house rules and the agreement before the first resident comes.",
          "Get found. Good photos, clear rent and a map pin on the places where students and parents search.",
        ],
      },
      {
        heading: "Costs to plan before you sign",
        paragraphs: ["Prices change by city and by year, so get your own quotes. This is the list to get them for:"],
        table: {
          head: ["Before opening", "Every month"],
          rows: [
            ["Building advance or deposit", "Building rent"],
            ["Beds, mattresses, cupboards, tables", "Food and gas"],
            ["Kitchen equipment", "Salary for warden, cook and cleaner"],
            ["Water tank, inverter, internet, CCTV", "Electricity, water and internet"],
            ["Paint, repair, fire safety", "Repairs and cleaning goods"],
            ["Registration and signboard", "Software, tax and renewals"],
          ],
        },
      },
      {
        heading: "How many beds make it pay",
        paragraphs: [
          "Add up one month of costs and divide by the rent of one bed. That is how many beds must be full before you earn anything. Plan for empty beds between college sessions, and keep a few months of building rent aside.",
        ],
      },
      {
        heading: "Run it properly from the first resident",
        paragraphs: [
          "Records are easiest to keep when there are five residents, not fifty. HostelPalika has a Free plan for a very small hostel and a free trial of everything else: rooms, admission form, automatic rent bills, expenses, and a public page where students and parents can find you.",
        ],
        image: { alt: "Rooms and beds in the HostelPalika portal and app", src: "/mockups/rooms-and-beds.webp" },
      },
    ],
    faq: [
      {
        question: "Do I need to register a hostel in Nepal?",
        answer:
          "Yes, register before you open. The office and the papers depend on where you are, so ask your ward or municipality first. In Kathmandu, new hostels were told in May 2026 to register through the city's Education Department.",
      },
      {
        question: "Is a hostel a good business in Nepal?",
        answer:
          "It depends on the building rent and how many beds stay full. Work out how many full beds cover one month of costs, and compare that with hostels already in the same area.",
      },
      {
        question: "How do new hostels find residents?",
        answer:
          "A location near colleges, honest photos, clear rent and quick replies. List the hostel online, tell nearby colleges, and ask your first residents to bring friends.",
      },
    ],
    related: [
      { href: "/blog/hostel-records-and-rules-kathmandu", label: "Kathmandu rules & papers" },
      { href: "/blog/hostel-house-rules-template", label: "House rules template" },
      { href: "/register-hostel", label: "List your hostel" },
      PILLAR,
    ],
  },
  {
    slug: "hostel-rent-agreement-format",
    title: "Hostel Rent Agreement Format for Nepal",
    label: "Rent agreement format",
    description:
      "A plain hostel rent agreement format to copy: names, room, rent, deposit, notice, rules and signatures. For private hostels, residents and parents in Nepal.",
    answer:
      "A hostel rent agreement should name the hostel, the resident and the guardian, then state the room and bed, the monthly rent and what it includes, the deposit and when it comes back, the late fine, the notice before leaving, and the house rules. Both sides sign two copies and keep one each.",
    keywords: ["hostel rent agreement format", "hostel agreement format Nepal", "hostel resident agreement"],
    published: "2026-12-25",
    updated: "2026-12-25",
    sources: [
      {
        href: "https://english.onlinekhabar.com/kathmandu-hostels-given-1-month-deadline-to-meet-standards.html",
        label: "Onlinekhabar, 23 August 2026: Kathmandu hostels given a one-month deadline to meet standards",
      },
    ],
    sections: [
      {
        heading: "The format",
        paragraphs: [
          "Change the words in [brackets]. This is a plain starting point, not legal advice, so have a local lawyer read it once before you use it.",
        ],
        samples: [
          {
            label: "1. Who is agreeing",
            text: "This agreement is between [hostel name], [address], registration no. [number], and [resident's name], citizenship no. [number], permanent address [address]. Guardian: [name], [relation], [phone].",
          },
          {
            label: "2. Room and dates",
            text: "The hostel gives the resident bed [number] in room [number], a [two]-person room, from [date].",
          },
          {
            label: "3. Rent and what it includes",
            text: "Rent is Rs [amount] a month, paid by the [5th]. It includes [meals a day], electricity, water and internet. These cost extra: [laundry, extra meals].",
          },
          {
            label: "4. Admission fee and deposit",
            text: "The resident pays an admission fee of Rs [amount], which is not returned, and a deposit of Rs [amount]. The deposit is returned within [7] days of leaving, after dues and damage are taken out.",
          },
          {
            label: "5. Late payment",
            text: "After [5] free days, a fine of Rs [amount] is added for each day the rent is late.",
          },
          {
            label: "6. Leaving",
            text: "Either side gives [15] days' notice in writing. If the resident leaves in the middle of a month, rent is counted for [the days stayed / the full month].",
          },
          {
            label: "7. House rules",
            text: "The resident has read the hostel's rules, attached to this paper, and agrees to follow them.",
          },
          {
            label: "8. Signatures",
            text: "Resident: ____________  Guardian: ____________\nFor the hostel: ____________  Date: ____________",
          },
        ],
      },
      {
        heading: "Check these before you sign",
        paragraphs: ["For residents and parents, these five points cause most arguments later:"],
        list: [
          "Is food included every day, and what happens when you go home for a festival?",
          "When does the deposit come back, and what can be taken out of it?",
          "Can the rent change, and how early will you be told?",
          "How many days' notice do you give before leaving?",
          "Does the amount on the paper match the rent on the hostel's rate list?",
        ],
      },
      {
        heading: "Why a hostel should have one",
        paragraphs: [
          "In August 2026 the Kathmandu district office was reported to ask hostels for a written agreement with every student. Even where nobody asks, one page ends most arguments about deposits.",
          "In HostelPalika the resident reads and signs the agreement on their own phone on the top plan, and the rent, deposit and late fine come from the same settings the bills use.",
        ],
      },
    ],
    faq: [
      {
        question: "Does a hostel need a written agreement with each resident?",
        answer: "The Kathmandu notice of August 2026 was reported to ask for one with every student. Other places differ, but a signed page protects both sides anywhere.",
      },
      {
        question: "Who signs for a student under 18?",
        answer: "Have the parent or guardian sign too, and write their phone number on the paper.",
      },
      {
        question: "Is a deposit the same as an admission fee?",
        answer: "No. A deposit comes back when the resident leaves, after dues and damage. An admission fee usually does not. Write both amounts separately.",
      },
    ],
    related: [
      { href: "/blog/hostel-house-rules-template", label: "House rules template" },
      { href: "/blog/hostel-admission-form", label: "Online admission form" },
      { href: "/blog/hostel-records-and-rules-kathmandu", label: "Kathmandu rules & papers" },
      PILLAR,
    ],
  },
  {
    slug: "how-to-choose-a-hostel-in-nepal",
    audience: "students",
    title: "How to Choose a Hostel in Nepal: Student Checklist",
    label: "Choosing a hostel",
    description:
      "A checklist for students and parents choosing a hostel in Kathmandu or anywhere in Nepal: location, real cost, food, safety, rules and what to ask on the visit.",
    answer:
      "Choose three hostels close to your college, compare the full monthly cost and not only the rent, then visit each one at meal time. Look at the bathroom, water and exits, talk to someone who lives there, and ask about the deposit, gate time and notice before you pay anything.",
    keywords: ["how to choose a hostel in Kathmandu", "hostel for students in Nepal", "girls hostel checklist", "hostel visit checklist"],
    published: "2026-12-25",
    updated: "2026-12-25",
    sources: [
      {
        href: "https://english.onlinekhabar.com/kathmandu-hostels-given-1-month-deadline-to-meet-standards.html",
        label: "Onlinekhabar, 23 August 2026: Kathmandu hostels given a one-month deadline to meet standards",
      },
    ],
    sections: [
      {
        heading: "Start with the distance",
        paragraphs: [
          "The road you take twice a day matters more than a nicer room. Look for hostels you can walk to, or that need one bus only. Then compare the three nearest ones.",
        ],
      },
      {
        heading: "Count the full cost, not the rent",
        paragraphs: ["Two hostels with the same rent can cost very different amounts. Ask for each of these:"],
        table: {
          head: ["Cost", "What to ask"],
          rows: [
            ["Monthly rent", "Is it for your room size, and can it change during the year?"],
            ["Food", "How many meals a day are included, on Saturdays and holidays too?"],
            ["Admission fee", "How much is it, and does any of it come back?"],
            ["Deposit", "When is it returned, and what can be taken out?"],
            ["Electricity, water, internet", "Included, or shared at the end of the month?"],
            ["Laundry and extras", "What is the price list?"],
            ["Late fine", "How many free days are there after the due date?"],
          ],
        },
      },
      {
        heading: "What to look at on the visit",
        paragraphs: ["Go at meal time, and take a parent or a friend with you."],
        list: [
          "Turn on the tap and flush. Ask when water runs short.",
          "See the exact room and bed you will get, not the best one.",
          "Look at the kitchen, and eat there once if you can.",
          "Find the fire extinguisher, the second exit and the first-aid box.",
          "Check that there are cameras at the entrance and none in private places.",
          "Ask who is on duty at night, and take their number.",
          "Talk to a resident without the staff beside you.",
        ],
      },
      {
        heading: "For a girls hostel, ask these too",
        paragraphs: ["The same checklist applies, with a few more questions:"],
        list: [
          "Is a woman warden there at night?",
          "Who can enter the building, and is there a visitor book?",
          "What is the gate time, and what happens if a class ends late?",
          "Will the parent be told if a resident is not back at night?",
        ],
      },
      {
        heading: "Before you pay",
        paragraphs: [
          "Ask whether the hostel is registered, and read the rules. In August 2026 Kathmandu hostels were told to display their fees and sign an agreement with every student, so both are fair to ask for. Pay to the hostel's own account and keep the receipt.",
          "On HostelPalika you can search verified hostels by area, room and rent, compare three side by side, and read reviews that only people who stayed there can write.",
        ],
      },
    ],
    faq: [
      {
        question: "How much does a hostel in Kathmandu cost?",
        answer:
          "It depends on the area and how many people share the room. The Hostels in Kathmandu page shows today's lowest and highest rent for each room size, from the hostels listed there.",
      },
      {
        question: "Is food included in hostel rent?",
        answer: "In many hostels it is, but not in all. Ask how many meals a day, and whether Saturdays and holidays are the same.",
      },
      {
        question: "Should I book before visiting?",
        answer: "Visit first if you can. If you are coming from another city, ask for a video call that shows the room, bathroom and kitchen, and read the refund terms before paying.",
      },
    ],
    related: [
      { href: "/hostels", label: "Find a hostel" },
      { href: "/compare", label: "Compare hostels" },
      { href: "/map", label: "Hostels on the map" },
      { href: "/blog/hostel-rent-agreement-format", label: "Rent agreement format" },
    ],
  },
  {
    slug: "hostel-management-software-nepali",
    title: "होस्टल म्यानेजमेन्ट सफ्टवेयर: नेपालका होस्टलका लागि",
    label: "नेपालीमा पढ्नुहोस्",
    language: "ne",
    description:
      "होस्टल म्यानेजमेन्ट सफ्टवेयर के हो, केके गर्छ र कसरी छान्ने? भाडाको बिल, रिमाइन्डर, eSewa र Khalti, खाना, हाजिरी र अभिभावक, सजिलो नेपालीमा।",
    answer:
      "होस्टल म्यानेजमेन्ट सफ्टवेयर भनेको होस्टलको रजिस्टर, भाडाको कापी र नोटिस बोर्डको सट्टा चल्ने एउटै सिस्टम हो। यसले हरेक महिना भाडाको बिल आफैं बनाउँछ, तिर्न बाँकी भए रिमाइन्डर पठाउँछ, र कोठा, खाना, हाजिरी र खर्चको हिसाब एकै ठाउँमा राख्छ।",
    keywords: ["होस्टल म्यानेजमेन्ट सफ्टवेयर", "होस्टल व्यवस्थापन प्रणाली", "होस्टल एप नेपाल"],
    published: "2026-12-25",
    updated: "2026-12-25",
    sections: [
      {
        heading: "HostelPalika ले केके गर्छ",
        paragraphs: ["HostelPalika नेपालका प्राइभेट होस्टलका लागि बनेको हो। बोइज होस्टल, गर्ल्स होस्टल र को-लिभिङ, तीनैमा चल्छ।"],
        list: [
          "कोठा र बेड: कुन बेड खाली छ, कुन भरिएको छ, एकै ठाउँमा देखिन्छ।",
          "भाडाको बिल: बिक्रम संवत्को महिनाअनुसार बिल आफैं बन्छ। चाहनुभयो भने रेजिडेन्ट आएको दिनअनुसार पनि बनाउन मिल्छ।",
          "रिमाइन्डर: भाडा तिर्ने दिन नजिकिँदा रेजिडेन्टको फोनमा आफैं जान्छ।",
          "eSewa र Khalti: रेजिडेन्टले पठाएको स्क्रिनसट बिलसँग मिल्छ कि मिल्दैन, जाँचिन्छ।",
          "खाना र किचन: हप्ताको मेनु सबैको फोनमा, कुकको आफ्नै एप।",
          "हाजिरी र SOS: राति को भित्र छ, को बाहिर छ, वार्डनले देख्छन्।",
          "खर्च: बिलको फोटोसहित खर्च लेख्ने, र महिनाको आम्दानी र खर्च एउटै स्टेटमेन्टमा।",
          "अभिभावक: आफ्नो छोराछोरीको भाडा, नोटिस र सुरक्षाको खबर आफ्नै लगइनबाट।",
          "आफ्नै नाम: Native Branding लिनुभयो भने पोर्टल र एप तपाईंकै होस्टलको नाम, लोगो र रङमा चल्छ।",
        ],
      },
      {
        heading: "कसका लागि कस्तो लगइन",
        paragraphs: [],
        table: {
          head: ["को", "के देख्छन्"],
          rows: [
            ["होस्टल मालिक", "सबै कुरा: कोठा, भाडा, स्टाफ, खर्च र रिपोर्ट"],
            ["वार्डन", "मालिकले दिएको काम मात्र"],
            ["कुक", "मेनु, खाना खाने मान्छेको संख्या र किचनको सामान"],
            ["रेजिडेन्ट", "आफ्नो बिल, रसिद, मेनु र नोटिस"],
            ["अभिभावक", "आफ्नो छोराछोरीको कुरा मात्र"],
          ],
        },
      },
      {
        heading: "Roman Nepali ma, chhoto ma",
        paragraphs: [
          "HostelPalika Nepal ko private hostel ko lagi baneko hostel management software ho. Bhada ko bill aafai banchha, tirna baki bhaye reminder aafai janchha, ra kotha, khana, hajiri ra kharcha ko hisab eutai app ma hunchha. Suru ma free trial chha.",
        ],
      },
      {
        heading: "छान्नुअघि सोध्नुपर्ने कुरा",
        paragraphs: [],
        list: [
          "बिल बिक्रम संवत्को महिनामा बन्छ?",
          "वार्डन, कुक र अभिभावकको छुट्टाछुट्टै लगइन छ?",
          "मोबाइल एप छ, कि कम्प्युटरमा मात्र चल्छ?",
          "एकभन्दा बढी होस्टल भए के हुन्छ?",
          "मूल्य वेबसाइटमा खुला छ?",
          "आफ्नो डाटा डाउनलोड गर्न मिल्छ?",
        ],
      },
      {
        heading: "कसरी सुरु गर्ने",
        paragraphs: [
          "आफ्नो नाम, फोन नम्बर र होस्टलको नाम राखेर रजिस्टर गर्नुहोस्। फ्री ट्रायल त्यही बेला सुरु हुन्छ, पैसा तिर्नु पर्दैन। त्यसपछि कोठा र भाडा राख्ने, कागजपत्र पठाउने र वार्डनलाई जोड्ने। सानो होस्टलका लागि Free प्लान पनि छ।",
        ],
        image: { alt: "HostelPalika मा होस्टलको भाडा र भुक्तानी", src: "/mockups/payments.webp" },
      },
    ],
    faq: [
      {
        question: "होस्टल म्यानेजमेन्ट सफ्टवेयरको मूल्य कति पर्छ?",
        answer: "HostelPalika को मूल्य Plans & Pricing पेजमा खुला छ। एउटै मूल्यमा प्लानका सबै फिचर आउँछन्, र सुरुमा फ्री ट्रायल पाइन्छ।",
      },
      {
        question: "मोबाइलबाट मात्र चलाउन मिल्छ?",
        answer: "मिल्छ। Android एप Google Play मा छ। iPhone र कम्प्युटरमा ब्राउजरबाट चल्छ।",
      },
      {
        question: "SMS बाट रिमाइन्डर जान्छ?",
        answer: "अहिले एपको नोटिफिकेसन र इमेलबाट जान्छ। SMS पनि थप्ने योजना छ।",
      },
    ],
    related: [
      { href: "/hostel-management-software", label: "Hostel management software (English)" },
      { href: "/plans-pricing", label: "Plans & pricing" },
      { href: "/register-hostel", label: "List your hostel" },
    ],
  },
  ...FEATURE_TOPICS.map(topicArticle),
];

export function findArticle(slug: string) {
  return ARTICLES.find((article) => article.slug === slug) ?? null;
}
