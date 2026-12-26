/**
 * The product explained one feature at a time, in plain words — read by the
 * feature explorer on `/hostel-management-software`, the swapping card stack on
 * the home page, the SoftwareApplication `featureList` and `/llms.txt`.
 *
 * Every line is something the product does today. No counts, ratings or
 * prices. Pictures are the laptop + phone mockups in `public/`.
 */
export type SoftwareFeatureKey =
  | "rooms"
  | "billing"
  | "collection"
  | "checks"
  | "branches"
  | "portal"
  | "staff"
  | "expenses"
  | "inventory"
  | "food"
  | "safety"
  | "residents"
  | "parents"
  | "joining"
  | "listing";

export type SoftwareFeature = {
  key: SoftwareFeatureKey;
  /** Short label for the wheel, the card head and chips. */
  label: string;
  /** The benefit, one line. */
  title: string;
  /** What it does, in words an owner would use. */
  body: string;
  points: [string, string, string];
  image: string;
  alt: string;
  href: string;
};

export const SOFTWARE_FEATURES: SoftwareFeature[] = [
  {
    key: "rooms",
    label: "Rooms & beds",
    title: "See every bed, filled or free",
    body: "Set up your floors once: rooms, beds and the rent for each room type. Vacant beds stay current as residents move in and out.",
    points: [
      "One rate card per room type, used everywhere",
      "Give or shift a bed in a tap",
      "Residents already living with you come in at the month they paid up to",
    ],
    image: "/mockups/rooms-and-beds.webp",
    alt: "Rooms and beds screen in the HostelPalika portal and app",
    href: "/features#resident-room-management",
  },
  {
    key: "billing",
    label: "Automatic billing",
    title: "Rent bills raise themselves every month",
    body: "Each Bikram Sambat month every resident's rent bill is made from your rate card — no button to press. Joining fees, a part month on move-in and the last month on move-out are worked out too.",
    points: [
      "Monthly invoices in Bikram Sambat months",
      "Optional late fine per day after a grace period",
      "Due reminders go to residents on their own",
    ],
    image: "/mockups/reminders-fines-khata.webp",
    alt: "Late fine, reminders and khata settings for automatic hostel billing",
    href: "/features#fee-collection-billing",
  },
  {
    key: "collection",
    label: "Rent collection",
    title: "Collect rent the way residents already pay",
    body: "Residents pay online from their bank's app, or send an eSewa, Khalti or bank screenshot. Wardens save cash from their phone. Every payment lands on the right bill with a receipt.",
    points: [
      "Paid, part paid and overdue for every resident",
      "Online checkout marks the bill paid by itself",
      "Receipts and a statement with a running balance",
    ],
    image: "/mockups/payments.webp",
    alt: "Hostel rent collection screen with dues, overdue residents and payment claims",
    href: "/features#fee-collection-billing",
  },
  {
    key: "checks",
    label: "Payment checks",
    title: "Screenshots checked before they count",
    body: "Every payment proof is read — who paid, to which account, how much and the reference. Anything that does not add up is flagged before it is marked paid.",
    points: [
      "Wrong amount or wrong account is flagged",
      "Upload a bank statement to reconcile the month",
      "Approve or reject in one tap",
    ],
    image: "/mockups/warden-dashboard-transaction.webp",
    alt: "eSewa and Khalti payment proof being checked against a hostel invoice",
    href: "/features#fee-collection-billing",
  },
  {
    key: "branches",
    label: "Branches",
    title: "One owner, many branches",
    body: "Add a branch with its name and finish its KYC from inside it. Each branch keeps its own rooms, rent, staff and payout account, and Overall shows every branch side by side.",
    points: [
      "Switch branch from the top bar",
      "Overall: collections, dues and occupancy of all branches",
      "One plan bill for the whole group",
    ],
    image: "/mockups/warden-dashboard.webp",
    alt: "Hostel owner dashboard with branch switcher and live occupancy",
    href: "/blog/multi-branch-hostel-management",
  },
  {
    key: "portal",
    label: "Owner portal",
    title: "Run the whole hostel from anywhere",
    body: "A web portal for the desk and an app for the phone, on one account. Wherever you are, you see today's collections, what is still due, who is in tonight and what staff spent.",
    points: [
      "Same live numbers on the web and in the app",
      "A notification for every payment, request and complaint",
      "App lock with a PIN or fingerprint",
    ],
    image: "/mockups/warden-dashboard-finance.webp",
    alt: "Hostel owner web portal and phone app showing finance at a glance",
    href: "/for/owners",
  },
  {
    key: "staff",
    label: "Staff & permissions",
    title: "Each person gets only their part",
    body: "Invite wardens and cooks to their own logins. You decide what each warden may do — take cash, record expenses, check payments, run inventory — and change it any time.",
    points: [
      "Permissions per warden",
      "Cash handed to a warden counts after they tap Got it",
      "Cooks see the kitchen, never the rent book",
    ],
    image: "/mockups/warden-permissions.webp",
    alt: "Warden permission settings in the hostel portal",
    href: "/for/wardens",
  },
  {
    key: "expenses",
    label: "Expenses & reports",
    title: "Know where every rupee went",
    body: "Staff log expenses with a bill photo. The statement shows money in and out with a running balance, and reports download as PDF or CSV for Excel.",
    points: [
      "Bill photo needed by default",
      "Spending by category, month by month",
      "Statement and report PDFs, CSV exports",
    ],
    image: "/mockups/expenses-reports.webp",
    alt: "Hostel expenses and reports with category totals",
    href: "/blog/hostel-accounting-software",
  },
  {
    key: "inventory",
    label: "Inventory",
    title: "Stock without a daily register",
    body: "Record what you buy, what you send between buildings and what you count. What was used is worked out at each count, and a bill you enter becomes the expense too.",
    points: [
      "Bought, Send and Count — nothing daily",
      "Suppliers and rates kept with each bill",
      "Branches share one item list",
    ],
    image: "/mockups/stock.webp",
    alt: "Hostel inventory with items, purchases and stock counts",
    href: "/blog/hostel-inventory-management",
  },
  {
    key: "food",
    label: "Food & kitchen",
    title: "The kitchen on the same page",
    body: "Publish the weekly menu, tell residents when food is ready, and let the cook answer khata asks — extras go on next month's bill by themselves.",
    points: ["Weekly menu for every resident", "Food-ready alert", "Khata items billed automatically"],
    image: "/mockups/food.webp",
    alt: "Hostel mess menu and kitchen screen",
    href: "/features#mess-food-management",
  },
  {
    key: "safety",
    label: "Night status & SOS",
    title: "Know who is in tonight",
    body: "Residents mark their night status in the app and wardens see who is out. Location is used for the check and never stored, and an SOS reaches staff and guardians at once.",
    points: ["Night attendance from the phone", "Who is out, at a glance", "SOS to staff and guardians"],
    image: "/mockups/attendance.webp",
    alt: "Night attendance and safety screen for hostel wardens",
    href: "/features#attendance-safety",
  },
  {
    key: "residents",
    label: "Resident app",
    title: "Residents serve themselves",
    body: "Each resident sees their bill, pays and uploads proof, downloads receipts and a statement, reads the menu and notices, and raises complaints — without asking the office.",
    points: ["Bills, receipts and statement PDF", "Complaints and maintenance requests", "Notices and the weekly menu"],
    image: "/mockups/resident-portal-feepayment.webp",
    alt: "Resident app and portal showing hostel fees and payments",
    href: "/for/residents",
  },
  {
    key: "parents",
    label: "Parents",
    title: "Parents stop calling to ask",
    body: "Each guardian gets a login linked only to their own child: fees, receipts, notices and safety alerts, and nothing about anyone else.",
    points: ["Their child's fees and receipts", "Notices and safety alerts", "Nothing about other residents"],
    image: "/mockups/guardian-portal.webp",
    alt: "Parent portal for a hostel resident's guardian",
    href: "/features#parent-portal",
  },
  {
    key: "joining",
    label: "Online joining",
    title: "New residents join from a link",
    body: "Share a join link or QR. The resident fills the admission form with documents and a signature, staff confirm and pick a bed, and the joining bill goes out.",
    points: ["Join link and QR for your hostel", "Admission form with documents", "Admission fee and deposit on one bill"],
    image: "/mockups/join-link.webp",
    alt: "Resident join link and admission requests in the hostel portal",
    href: "/blog/hostel-admission-form",
  },
  {
    key: "listing",
    label: "Listing",
    title: "Students and parents find you",
    body: "Every live hostel gets a public page with photos, rooms, rent and residents' reviews, a pin on the hostel map, and a place in search and Compare.",
    points: ["Public hostel page and map pin", "Search and Compare", "Reviews only from real residents"],
    image: "/mockups/app-public-facing.webp",
    alt: "Hostel listing in the HostelPalika app where students search",
    href: "/features#listing-marketing",
  },
];

/** The four screens the home page opens wide. The rest of that page tells the others. */
export const HOME_FEATURE_KEYS: SoftwareFeatureKey[] = ["portal", "billing", "collection", "listing"];
