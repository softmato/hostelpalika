/**
 * Guides for hostel owners at `/blog` — the supporting articles of the
 * "hostel management software" topic cluster (docs/seo/CONTENT_ROADMAP.md).
 *
 * Rules: every claim about the product is something it does today; no
 * invented statistics, quotes, dates or authors; no legal advice. Each article
 * answers its question in the first lines (`answer`) and links back to the
 * pillar page, `/hostel-management-software`.
 */
export type ArticleSection = {
  heading: string;
  paragraphs: string[];
  list?: string[];
};

export type Article = {
  slug: string;
  title: string;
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

export const ARTICLES: Article[] = [
  {
    slug: "choose-hostel-management-software-nepal",
    title: "How to Choose Hostel Management Software in Nepal: A 12-Point Checklist",
    description:
      "What a hostel in Nepal should check before choosing hostel management software — Bikram Sambat billing, eSewa and Khalti, staff roles, parents, branches, data export and price.",
    answer:
      "Choose software that bills in Bikram Sambat months, checks eSewa and Khalti payment proof against the bill, gives wardens, cooks, residents and parents their own logins, works on the phones your staff already use, handles more than one branch, lets you export your records, and shows its price openly. Test it with your own rooms and residents before you commit.",
    keywords: [
      "best hostel management software in Nepal",
      "hostel management system Nepal",
      "how to choose hostel software",
    ],
    published: "2026-12-07",
    updated: "2026-12-07",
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
          "Bikram Sambat months. Rent periods, invoices and receipts should read in the months residents and parents use — Baisakh to Chaitra — not only in English dates.",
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
        heading: "Where HostelPalika fits",
        paragraphs: [
          "HostelPalika was built for this checklist: rent billed in Bikram Sambat months, eSewa and Khalti proof checked against the invoice, an app with separate screens for owners, wardens, cooks, residents and parents, branches with an Overall view, expenses with a running-balance statement, CSV and PDF exports, and plans listed openly on the Plans & Pricing page. Your hostel also gets a public page where students and parents search.",
        ],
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
    title: "How to Collect Hostel Rent with eSewa and Khalti Without Checking Screenshots by Hand",
    description:
      "A simple way for hostel owners in Nepal to collect rent through eSewa, Khalti and bank transfers, match each payment to the right bill and stop chasing screenshots.",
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
      { href: "/features/fee-collection-billing", label: "Fee collection & billing" },
      { href: "/for/residents", label: "What residents see" },
    ],
  },
  {
    slug: "hostel-billing-bikram-sambat-months",
    title: "Hostel Billing in Bikram Sambat Months: Joining Fees, Part Months and Move-Outs",
    description:
      "How to bill hostel rent by Bikram Sambat month in Nepal — the joining bill, a resident who moves in mid-month, late fines, khata extras and the last month on move-out.",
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
      { href: "/features/fee-collection-billing", label: "Fee collection & billing" },
      { href: "/blog/collect-hostel-rent-esewa-khalti", label: "Collecting rent with eSewa and Khalti" },
    ],
  },
  {
    slug: "manage-multiple-hostel-branches",
    title: "How to Manage More Than One Hostel Branch Without Losing Track",
    description:
      "Running two or more hostel buildings in Nepal: keep each branch's rooms, rent, staff and money apart, and still see every branch together from one place.",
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
    title: "How to Manage a Hostel in Nepal: The Monthly Routine, Step by Step",
    description:
      "A practical routine for running a student hostel in Nepal — rooms and admissions, rent, food, night attendance, parents, staff and expenses — and what to put on software.",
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
];

export function findArticle(slug: string) {
  return ARTICLES.find((article) => article.slug === slug) ?? null;
}
