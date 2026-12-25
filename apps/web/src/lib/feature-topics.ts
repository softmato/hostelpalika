import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

/**
 * Feature pages for one job an owner searches for by name ("rent reminder
 * software", "hostel admission form"), at `/features/[slug]` beside the module
 * pages from Website Config → SEO. A module page answers "what does it cover";
 * these answer one question in full, so they live in code like the role pages
 * and the guides.
 *
 * Every line is something the product does today, and what it does not do is
 * said plainly. Add a page only for a search we have no page for, never a second
 * page for the same one.
 *
 * SMS: planned, not live (owner, 2026-12-25), so it is worded as coming. The day
 * SMS ships, change every line listed in docs/SEO.md → "When SMS goes live".
 */
export type FeatureTopic = {
  alt: string;
  /** The direct answer, first on the page. */
  answer: string;
  description: string;
  faq: Array<{ answer: string; question: string }>;
  headline: string;
  image: string;
  keywords: string[];
  /** Short name for chips and links. */
  label: string;
  /** The module page it belongs under. */
  parent: string;
  points: Array<{ body: string; icon: string; title: string }>;
  related: Array<{ href: string; label: string }>;
  /** The plan service it is sold as, so the plan named is the live one. */
  service?: string;
  slug: string;
  steps: Array<{ body: string; title: string }>;
  table: { head: [string, string]; rows: Array<[string, string]>; title: string };
  title: string;
};

export const FEATURE_TOPICS: FeatureTopic[] = [
  {
    alt: "Late fine and reminder settings in the HostelPalika portal and app",
    answer: `${PLATFORM_NAME} reminds each resident about their own rent bill without anyone at the hostel doing it. A notification reaches their phone a week before the due date, again at five days, then every morning and evening from three days before until the bill is paid.`,
    description:
      "Rent reminders that send themselves: each resident is told a week before, five days before, then twice a day until the bill is paid. For hostels in Nepal.",
    faq: [
      {
        answer: `Yes. Once a bill exists, ${PLATFORM_NAME} sends the reminders on its own at 8 in the morning and 9 at night, Nepal time. There is no list to keep and no button to press.`,
        question: "Can hostel rent reminders be sent automatically?",
      },
      {
        answer:
          "SMS rent reminders are planned and not live yet. Today the reminders go as app and browser notifications and by email, with no charge per message. If you send an SMS yourself, our rent reminder guide has short messages in English and Nepali to copy.",
        question: "Can I send rent reminders by SMS?",
      },
      {
        answer:
          "The bill stays open for the amount still due, and the reminders carry on for that amount until it is cleared.",
        question: "What happens after a part payment?",
      },
      {
        answer:
          "Yes, if you switch it on. You choose the free days and the daily amount; the fine is added to the unpaid bill by itself and you can waive it.",
        question: "Can a late fine be added automatically?",
      },
    ],
    headline: "Automatic Rent Reminders for Hostels",
    image: "/mockups/reminders-fines-khata.webp",
    keywords: [
      "automatic rent reminder",
      "hostel rent reminder software",
      "hostel fee reminder app Nepal",
      "hostel rent reminder SMS",
    ],
    label: "Rent reminders",
    parent: "fee-collection-billing",
    points: [
      { body: "The reminder names the month and opens the bill, where the resident pays or sends proof.", icon: "bell", title: "On the resident's own phone" },
      { body: "Every reminder is counted from that bill's own due date, so residents billed on different days are each told at the right time.", icon: "target", title: "Counted from their due date" },
      { body: "As soon as the payment is approved, the reminders for that bill end.", icon: "badge-check", title: "Stops when it is paid" },
      { body: "Email backs up the notification, never more than one about rent in a week. SMS reminders are planned next.", icon: "mail", title: "Email too, SMS coming" },
      { body: "Set free days and a daily amount once. The bill works the fine out by itself.", icon: "receipt", title: "A late fine if you want one" },
      { body: "When a bill stays unpaid after the reminders, the owner is told so a person can step in.", icon: "eye", title: "You hear about the hard ones" },
    ],
    related: [
      { href: "/blog/hostel-rent-reminder-messages", label: "Rent reminder messages to copy" },
      { href: "/features/fee-collection-billing", label: "Fee collection & billing" },
      { href: "/for/residents", label: "What residents see" },
    ],
    slug: "automatic-rent-reminders",
    steps: [
      { body: "Made from your rate card, in Bikram Sambat months or from the resident's joining day.", title: "The bill is made" },
      { body: "A week before the due date, then at five days, then twice a day from three days before.", title: "Reminders start" },
      { body: "Online, by wallet or bank with proof, or in cash at the desk.", title: "The resident pays" },
      { body: "The payment is approved, the receipt is ready on their phone and the reminders stop.", title: "It goes quiet" },
    ],
    table: {
      head: ["When", "What the resident gets"],
      rows: [
        ["7 days before the due date", "A notification in the morning, and an email"],
        ["5 days before", "A notification in the morning"],
        ["3 days before until paid", "A notification every morning and evening"],
        ["After the free days", "A daily late fine, only if you turned it on"],
        ["Still unpaid after weeks", "Email chases stop and the owner is told"],
      ],
      title: "When each reminder goes out",
    },
    title: "Automatic Rent Reminders for Hostels in Nepal",
  },
  {
    alt: "Hostel expenses by category in the HostelPalika portal and app",
    answer: `${PLATFORM_NAME} keeps a hostel's money in one statement: rent received, expenses paid and cash given to staff, each with its date and a running balance. Staff add an expense with a photo of the bill, and the statement downloads as PDF or CSV for your accountant.`,
    description:
      "Hostel accounting software for Nepal: rent in, expenses with bill photos, staff cash, supplier dues and one statement with a running balance. PDF and CSV.",
    faq: [
      {
        answer: `It keeps the day-to-day money of a hostel: rent, expenses, staff cash, supplier dues and a statement. It does not file tax or replace your accountant. They can work from the PDF and CSV files you download.`,
        question: `Is ${PLATFORM_NAME} full accounting software?`,
      },
      {
        answer:
          "Yes. Choose a month or any dates and the statement shows money in, money out and the balance after every entry.",
        question: "Can I see money in and money out for one month?",
      },
      {
        answer:
          "Yes, if you allow it. You decide who may add expenses and whether a bill photo is needed. Cash you hand to a warden counts only after the warden confirms it.",
        question: "Can my warden and cook add expenses?",
      },
      {
        answer:
          "A receipt shared into the app is saved once. If a second person shares the same receipt, it is not counted again.",
        question: "What stops the same bill being entered twice?",
      },
    ],
    headline: "Hostel Accounting & Expense Software",
    image: "/mockups/expenses-reports.webp",
    keywords: ["hostel accounting software Nepal", "hostel expense tracking", "hostel income and expense"],
    label: "Accounting & expenses",
    parent: "reports-analytics",
    points: [
      { body: "Each approved payment goes in with its resident, month and reference.", icon: "receipt", title: "Rent coming in" },
      { body: "Groceries, gas, electricity, salary, repairs and your own categories, each with a photo of the bill.", icon: "wallet", title: "Expenses going out" },
      { body: "Cash handed to a warden is a transfer, not spending. You see what is left in each person's hand.", icon: "users", title: "Cash with staff" },
      { body: "Start from your opening balance. Every line shows the balance after it.", icon: "file-text", title: "One running balance" },
      { body: "What you still owe each shop, from the bills you enter in Inventory.", icon: "scale", title: "Supplier dues" },
      { body: "See each branch alone, or the whole group together in Overall.", icon: "building", title: "Branch by branch" },
    ],
    related: [
      { href: "/features/hostel-inventory-management", label: "Inventory management" },
      { href: "/features/reports-analytics", label: "Reports & analytics" },
      { href: "/vs/excel-spreadsheets", label: `${PLATFORM_NAME} vs Excel` },
    ],
    service: "expense-tracking",
    slug: "hostel-accounting-software",
    steps: [
      { body: "Enter what the hostel has in hand and in the bank today.", title: "Set the opening balance" },
      { body: "Approved rent goes into the statement with no typing.", title: "Rent adds itself" },
      { body: "Type it, take a photo, or share the receipt from another app.", title: "Staff add expenses" },
      { body: "Download the statement as PDF or CSV and hand it over.", title: "Close the month" },
    ],
    table: {
      head: ["Money", "How it shows in the statement"],
      rows: [
        ["Rent, admission fee, deposit", "Money in, against the resident and the month"],
        ["Groceries, gas, salary, repairs", "Money out, by category, with the bill photo"],
        ["Cash given to a warden", "A transfer, not an expense, until it is spent"],
        ["Part payment to a shop", "What you paid is money out; the rest is a supplier due"],
        ["Khata items and late fines", "On the resident's bill, so they come in with the rent"],
      ],
      title: "Where each rupee goes",
    },
    title: "Hostel Accounting Software in Nepal",
  },
  {
    alt: "Hostel stock value, items and low stock in the HostelPalika portal and app",
    answer: `${PLATFORM_NAME} keeps the hostel's store in the app: what you bought, what the kitchen used, what was wasted and what is left, with its value and what you still owe each shop. There is no daily register to fill, and an item running low sends a notification.`,
    description:
      "Hostel inventory software for rice, oil, gas and vegetables: purchases with bill photos, kitchen use, waste, stock counts, low stock alerts and supplier dues.",
    faq: [
      {
        answer:
          "Rice, daal, oil, gas and cleaning goods are kept and counted as store items. Vegetables, meat and milk are daily items: they count as used on the day they come, so nobody enters them twice.",
        question: "Which items can a hostel track?",
      },
      {
        answer:
          "Yes. The cook enters what was used or thrown away from their own app and never sees a price. The owner can switch this off.",
        question: "Can the cook enter what the kitchen used?",
      },
      {
        answer:
          "Do a count. The app shows what the book says and how much is missing while you type, and asks for a reason when they differ.",
        question: "How do I find missing stock?",
      },
      {
        answer:
          "Yes. What you paid on a bill becomes an expense at once, and what you did not pay stays as a due to that supplier.",
        question: "Does a purchase bill go into expenses?",
      },
    ],
    headline: "Hostel Inventory Management",
    image: "/mockups/stock.webp",
    keywords: ["hostel inventory management", "hostel stock management", "mess inventory software"],
    label: "Inventory",
    parent: "mess-food-management",
    points: [
      { body: "Supplier, bill number, photo and items in one entry. The stock and the supplier's due change together.", icon: "receipt", title: "Buy with the bill" },
      { body: "The cook taps what was taken from the store. It takes a few seconds.", icon: "utensils", title: "Use from the kitchen app" },
      { body: "Spoiled, expired and damaged goods are written down with a reason, not lost quietly.", icon: "alert-triangle", title: "Waste, with a reason" },
      { body: "Count a shelf and see what is missing against the book.", icon: "eye", title: "Count and compare" },
      { body: "Send goods from one building to another. They arrive when that building taps Got it.", icon: "building", title: "Move between branches" },
      { body: "Set a low mark once and get a notification when an item drops below it.", icon: "bell", title: "Low stock alert" },
    ],
    related: [
      { href: "/features/mess-food-management", label: "Mess & food management" },
      { href: "/features/hostel-accounting-software", label: "Accounting & expenses" },
      { href: "/for/cooks", label: "What cooks see" },
    ],
    service: "inventory-management",
    slug: "hostel-inventory-management",
    steps: [
      { body: "Add your items and what is in the store today.", title: "Enter the opening stock" },
      { body: "Each bill adds stock and records what you paid.", title: "Buy" },
      { body: "The kitchen enters what it takes, or a count works it out.", title: "Use" },
      { body: "Compare the shelf with the book and correct the difference.", title: "Count" },
    ],
    table: {
      head: ["Question", "Where the answer is"],
      rows: [
        ["What is left in the store?", "Each item, with its value at average cost"],
        ["How much did we use this week?", "The Used screen: today, this week or this month"],
        ["What was thrown away?", "Waste entries with a reason and a name"],
        ["Who do we owe?", "Each supplier with a running balance"],
        ["What must I buy now?", "The Running low list"],
      ],
      title: "What you can answer at any time",
    },
    title: "Hostel Inventory Management Software",
  },
  {
    alt: "Hostel owner portal with a branch switcher and finance at a glance",
    answer: `${PLATFORM_NAME} runs several hostel buildings from one owner account. Each branch keeps its own rooms, rent, residents, staff, payout account and public page. The owner switches between branches, opens Overall to see them side by side, and pays one plan bill for the group.`,
    description:
      "Run several hostel buildings from one account: each branch with its own rooms, rent, staff and payout, an Overall view side by side, and one plan bill.",
    faq: [
      {
        answer:
          "No. Branches come with the top plan and share its one bill. The Plans & Pricing page shows how many branches it includes.",
        question: "Do I pay for each branch?",
      },
      {
        answer:
          "Open Branches in the portal or the app, tap Add branch and fill in its name, address, rooms and rent. Our team reviews it before it goes live.",
        question: "How do I add a branch?",
      },
      {
        answer:
          "Yes. A branch can use its own PAN and payout account, so rent for that building goes to the right place.",
        question: "Can a branch have a different PAN and bank account?",
      },
      {
        answer:
          "No. A warden works in the building they were added to and sees only its residents, payments and food.",
        question: "Can a warden of one branch see another branch?",
      },
    ],
    headline: "Multi-Branch Hostel Management",
    image: "/mockups/warden-dashboard-finance.webp",
    keywords: ["multi branch hostel management", "manage multiple hostels", "hostel chain software Nepal"],
    label: "Multi-branch",
    parent: "reports-analytics",
    points: [
      { body: "Rooms, beds, rates and residents belong to one building and never mix.", icon: "bed", title: "Each building on its own" },
      { body: "Wardens and cooks see only the branch they work in.", icon: "users", title: "Its own staff" },
      { body: "Rent for each building goes to that building's account.", icon: "wallet", title: "Its own payout" },
      { body: "Occupancy, collections, dues and expenses of every branch side by side.", icon: "layout-dashboard", title: "Overall view" },
      { body: "One item list for the group, and goods sent from one store to another.", icon: "receipt", title: "Shared inventory" },
      { body: "A public page and map pin for every branch, so each one is found in its own area.", icon: "map-pin", title: "Listed on its own" },
    ],
    related: [
      { href: "/blog/manage-multiple-hostel-branches", label: "Guide: managing several branches" },
      { href: "/features/hostel-inventory-management", label: "Inventory management" },
      { href: "/plans-pricing", label: "Plans & pricing" },
    ],
    service: "multi-property-control",
    slug: "multi-branch-hostel-management",
    steps: [
      { body: "Your main hostel stays as it is.", title: "Open Branches" },
      { body: "Name, address, rooms, rent, and its own PAN or payout if different.", title: "Add the building" },
      { body: "Our team checks the branch as it checked your first hostel.", title: "We review it" },
      { body: "Pick a branch from the switcher, or open Overall.", title: "Run them together" },
    ],
    table: {
      head: ["Kept apart for each branch", "Shared by the group"],
      rows: [
        ["Rooms, beds and rent", "One owner login"],
        ["Residents and their bills", "One plan bill"],
        ["Wardens and cooks", "Item list and suppliers"],
        ["PAN and payout account", "Overall view of every branch"],
        ["Public page, photos and reviews", "Goods sent between stores"],
      ],
      title: "What is separate and what is shared",
    },
    title: "Multi-Branch Hostel Management Software",
  },
  {
    alt: "Hostel admission form filled on a phone from a QR code",
    answer: `With ${PLATFORM_NAME} a hostel shows one QR code and the new resident fills the admission form on their own phone, with a photo, ID, guardian and signature. The form reaches the hostel's Residents list, staff pick a bed, and the joining bill is made.`,
    description:
      "An online hostel admission form your residents fill by scanning one QR: photo, ID, guardian, address and signature. See what the form should ask.",
    faq: [
      {
        answer:
          "Full name and photo, phone, permanent address, date of birth, study or work, a guardian and an emergency contact, food preference, a copy of an official ID, the joining date and room type, and a signature.",
        question: "What should a hostel admission form include?",
      },
      {
        answer:
          "No. The QR opens the form in the phone's browser. The app is useful later for bills, notices and the menu.",
        question: "Does the resident need to install an app?",
      },
      {
        answer:
          "Personal details are encrypted before they are stored, ID photos are kept in private storage, and only your hostel's staff can open the form.",
        question: "Is the resident's information safe?",
      },
      {
        answer:
          "They use a different link. Each one adds their own details, you confirm them, and you set the month they have already paid up to so nobody is billed twice.",
        question: "What about residents who already live here?",
      },
    ],
    headline: "Online Hostel Admission Form",
    image: "/mockups/resident-register-whole-process.webp",
    keywords: ["hostel admission form", "hostel admission form online", "hostel registration form Nepal"],
    label: "Admission form",
    parent: "resident-room-management",
    points: [
      { body: "Print it or show it on a phone. The same QR works for everyone who joins.", icon: "qr-code", title: "One QR for the hostel" },
      { body: "The resident types their own details, so names and numbers are right the first time.", icon: "user-plus", title: "They fill it, not you" },
      { body: "A photo, an official ID and a signature come with the form.", icon: "file-text", title: "Documents included" },
      { body: "A guardian and an emergency contact are on record from the first day.", icon: "users", title: "Who to call" },
      { body: "Open the form, choose a room and bed, and the resident is added.", icon: "bed", title: "Straight to a bed" },
      { body: "The admission fee and deposit go out as one bill with its own reference.", icon: "receipt", title: "The joining bill" },
    ],
    related: [
      { href: "/features/resident-room-management", label: "Residents & rooms" },
      { href: "/blog/hostel-records-and-rules-kathmandu", label: "Records a hostel should keep" },
      { href: "/blog/hostel-house-rules-template", label: "House rules to copy" },
    ],
    slug: "hostel-admission-form",
    steps: [
      { body: "From the Residents screen, on your phone or printed at the desk.", title: "Show the QR" },
      { body: "On their own phone, with photos of their ID.", title: "The resident fills it" },
      { body: "You get a notification and check the details.", title: "You read it" },
      { body: "Choose the bed and joining date. The login and the first bill follow.", title: "Give a bed" },
    ],
    table: {
      head: ["Ask for", "Why the hostel needs it"],
      rows: [
        ["Full name, photo and date of birth", "To know who lives in the building"],
        ["Phone, email and permanent address", "To reach the resident and for official lists"],
        ["Guardian and emergency contact", "To call someone at once when it matters"],
        ["College or workplace", "To know their routine and reach them by day"],
        ["Citizenship or another official ID", "Proof that the details are true"],
        ["Food preference and health notes", "For the kitchen, and for safe care"],
        ["Joining date, room type and rent", "So the first bill is right"],
        ["Signature on the hostel's rules", "So both sides agreed to the same thing"],
      ],
      title: "What a hostel admission form should ask",
    },
    title: "Online Hostel Admission Form with QR",
  },
];

export function findFeatureTopic(slug: string) {
  return FEATURE_TOPICS.find((topic) => topic.slug === slug) ?? null;
}

/** Questions for each module page (Website Config → SEO), by its slug. */
export const MODULE_FAQ: Record<string, Array<{ answer: string; question: string }>> = {
  "attendance-safety": [
    {
      answer:
        "Residents mark whether they are in from their phone, and the warden sees who is in and who is out. Location is used only to check the answer and is never stored.",
      question: "How does night attendance work without a gate register?",
    },
    {
      answer: "It reaches the hostel's staff and the resident's guardians at the same moment, so nobody has to pass the message on.",
      question: "Who gets an SOS alert?",
    },
    {
      answer: "No. It works on the phones residents and wardens already have. There is no card reader or gate device to buy.",
      question: "Do I need a fingerprint or RFID machine?",
    },
  ],
  "fee-collection-billing": [
    {
      answer: `No. ${PLATFORM_NAME} makes numbered bills and receipts for rent, and prints your hostel's PAN on them if you add it. They are records between you and the resident. They are not tax invoices sent to the Inland Revenue Department, so ask your accountant what your hostel has to issue.`,
      question: "Is this IRD-approved tax billing software?",
    },
    {
      answer:
        "Yes. You choose for each resident: one bill per Bikram Sambat month, or one bill from the same day each month, such as the 20th. A part month at the start is worked out by days.",
      question: "Can rent be billed from each resident's joining date?",
    },
    {
      answer:
        "The payment is recorded as part of the bill. The rest stays due, stays on the resident's phone and keeps being reminded.",
      question: "What happens when a resident pays only part of the rent?",
    },
    {
      answer:
        "The screenshot is read for the amount, date, receiving account and transaction number and checked against the bill. Anything that does not match is flagged for a person to decide.",
      question: "How are eSewa and Khalti screenshots checked?",
    },
    {
      answer:
        "Yes. The owner or an allowed warden records cash at the desk and the resident gets a receipt on their phone.",
      question: "Can residents still pay in cash?",
    },
  ],
  "listing-marketing": [
    {
      answer:
        "Your hostel gets its own public page, a pin on the hostel map, and a place in search, city pages and Compare once our team has verified it.",
      question: "Where will students see my hostel?",
    },
    {
      answer: "Only residents who really lived in the hostel can leave a review, so a rating cannot be bought or written by a rival.",
      question: "Who can review my hostel?",
    },
    {
      answer: "Yes. Vacant beds come from your room records, so the page shows what is really free.",
      question: "Does the page show free beds?",
    },
  ],
  "maintenance-management": [
    {
      answer: "From their phone, with a photo or a short voice note. The request goes to staff with a status until it is closed.",
      question: "How does a resident report a repair?",
    },
    {
      answer: "Yes. You can reach checked plumbers, electricians and other workers from the request.",
      question: "Can it help me find a plumber or electrician?",
    },
    {
      answer: "Yes. The resident sees each update, so they do not have to ask at the desk.",
      question: "Can the resident follow the repair?",
    },
  ],
  "mess-food-management": [
    {
      answer: "Publish the week's menu once and every resident sees it on their phone, along with a notification when food is ready.",
      question: "How do residents see the mess menu?",
    },
    {
      answer: "The menu, how many people to cook for, khata requests and the kitchen stock. A cook never sees rent or resident records.",
      question: "What does the cook see?",
    },
    {
      answer: "Yes. Extra items are written on the resident's khata and added to their next rent bill by themselves.",
      question: "Can extra food be added to the monthly bill?",
    },
  ],
  "notices-complaints": [
    {
      answer: "On their phone as a notification and inside the app, so nothing depends on a paper on the wall or a group chat.",
      question: "Where do residents get notices?",
    },
    {
      answer: "Every complaint keeps a status and its replies until it is closed. The owner sees the open ones on the dashboard.",
      question: "How are complaints followed up?",
    },
    {
      answer: "Yes. You can send now, set a time, or repeat a notice daily or weekly, such as washing day.",
      question: "Can a notice repeat every week?",
    },
  ],
  "parent-portal": [
    {
      answer: "Their own child's fees and receipts, notices, the menu and safety alerts. The resident decides what is shared, and nothing about others is shown.",
      question: "What can parents see?",
    },
    {
      answer: "No. Parent logins come with the hostel's plan.",
      question: "Do parents pay for the app?",
    },
    {
      answer: "The resident invites them, and the parent signs in with their own account linked only to that resident.",
      question: "How does a parent get a login?",
    },
  ],
  "reports-analytics": [
    {
      answer: "Residents, payments, complaints and occupancy download as CSV for Excel, and the statement and performance reports as PDF.",
      question: "Which hostel reports can I download?",
    },
    {
      answer: "Yes. The dashboard and the reports are the same on the web and in the app, wherever you are.",
      question: "Can I see the numbers when I am away?",
    },
    {
      answer: "Yes. Overall puts every branch side by side, and you can open any one of them for the detail.",
      question: "Can I compare my branches?",
    },
  ],
  "resident-room-management": [
    {
      answer: "Share one link. They add their own details, you confirm each person and set the month they have paid up to, so nobody is billed twice.",
      question: "How do I add residents who already live in my hostel?",
    },
    {
      answer: "Yes. A bed is free again the day a resident leaves, and the room list and your public page both change with it.",
      question: "Does it show which beds are free?",
    },
    {
      answer: "The resident sends a notice from the app, the last bill is cut to the leaving day, and what happens to the deposit is recorded with it.",
      question: "What happens when a resident moves out?",
    },
  ],
};
