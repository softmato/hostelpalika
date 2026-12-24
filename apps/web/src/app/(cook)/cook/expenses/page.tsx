import { ExpensesPageContent } from "@/app/_components/hostel-admin-expenses-page";

export default function CookExpensesRoute() {
  return <ExpensesPageContent endpoint="/api/v1/cook/expenses" />;
}
