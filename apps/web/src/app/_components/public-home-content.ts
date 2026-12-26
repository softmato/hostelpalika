import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

/**
 * The home page's questions, shown on the page and stated in its FAQPage record.
 * Every answer is something the product does today.
 */
export const HOME_FAQ: Array<{ answer: string; question: string }> = [
  {
    answer: `${PLATFORM_NAME} is hostel management software for private hostels in Nepal. Owners, wardens, cooks, residents and parents each get their own login for rent, rooms, food, night status, notices and complaints, on the phone and on the web. Hostels that go live also get a public page where students and parents can find them.`,
    question: `What is ${PLATFORM_NAME}?`,
  },
  {
    answer:
      "Boys hostels, girls hostels and co-living houses, from one building run by the owner alone to several branches with their own staff.",
    question: "Which hostels is it for?",
  },
  {
    answer:
      "Yes. Every Bikram Sambat month each resident's bill is made from the rent you set for their room type. Reminders go out before the due day, and you can add a late fine per day after a grace period if you want one.",
    question: "Does it make rent bills on its own?",
  },
  {
    answer:
      "Online, by sending a screenshot, or at the desk. With online checkout turned on, they pay from their bank's app and the bill turns paid by itself. An eSewa, Khalti or bank screenshot is read and checked against the bill before you approve it. Cash is saved by you or your warden, with a receipt.",
    question: "How do residents pay?",
  },
  {
    answer:
      "Yes. Add the residents already living with you and the month each one has paid up to, so nobody is billed twice. You can keep your register book beside it until you are comfortable.",
    question: "Can I bring in the residents I already have?",
  },
  {
    answer:
      "No. Everything works from a phone in the app. A web browser is there when a bigger screen is easier, on the same account.",
    question: "Do I need a computer?",
  },
  {
    answer:
      "Yes. Every hostel starts on a free trial. After it, a small hostel can stay on the Free plan for as long as it runs, and a bigger one picks the plan that fits.",
    question: "Can I try it before I pay?",
  },
];

/** Guides linked beside the questions — slugs in `lib/articles.ts`. */
export const HOME_GUIDE_SLUGS = [
  "how-to-manage-a-hostel-in-nepal",
  "hostel-billing-bikram-sambat-months",
  "collect-hostel-rent-esewa-khalti",
];
