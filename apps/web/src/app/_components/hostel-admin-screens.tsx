import type { ReactNode } from "react";

import { branchesLock } from "@/lib/hostel-workspace";

import { HostelAdminAttendancePageContent } from "@/app/_components/hostel-admin-attendance-page";
import { HostelAdminBillingPageContent } from "@/app/_components/hostel-admin-billing-page";
import { HostelAdminStatementPageContent } from "@/app/_components/hostel-admin-statement-page";
import { HostelAdminBookingsPage } from "@/app/_components/hostel-admin-bookings-page";
import { HostelBranchesPageContent } from "@/app/_components/hostel-branches-page";
import { HostelAdminCommunityPageContent } from "@/app/_components/hostel-admin-community-page";
import { HostelAdminComplaintsPage } from "@/app/_components/hostel-admin-complaints-page";
import { HostelAdminCorrectionsPageContent } from "@/app/_components/hostel-admin-corrections-page";
import { HostelAdminCooksPage } from "@/app/_components/hostel-admin-cooks-page";
import { HostelAdminDashboardPageContent } from "@/app/_components/hostel-admin-dashboard-page";
import { HostelAdminExistingResidentsPage } from "@/app/_components/hostel-admin-existing-residents-page";
import { HostelAdminExpensesPageContent } from "@/app/_components/hostel-admin-expenses-page";
import {
  HostelAdminFeeSchedulePageContent,
  HostelAdminFestivalDiscountsPageContent,
  HostelAdminLateFinePageContent,
  HostelAdminMoneyRulesPageContent,
  HostelAdminOpeningBalancePageContent,
} from "@/app/_components/hostel-admin-fee-schedule-page";
import { HostelAdminFoodPage } from "@/app/_components/hostel-admin-food-page";
import { HostelAdminInquiriesPageContent } from "@/app/_components/hostel-admin-inquiries-page";
import { HostelAdminInviteHostelsPageContent } from "@/app/_components/hostel-admin-invite-hostels-page";
import { HostelAdminMaintenancePageContent } from "@/app/_components/hostel-admin-maintenance-page";
import { HostelAdminMoveChecklistPage } from "@/app/_components/hostel-admin-move-checklist-page";
import { HostelAdminNightStatusPage } from "@/app/_components/hostel-admin-night-status-page";
import { HostelAdminNoticesPage } from "@/app/_components/hostel-admin-notices-page";
import { HostelAdminPaymentGatewaysPageContent } from "@/app/_components/hostel-admin-payment-gateways-page";
import { HostelAdminPaymentProfilePageContent } from "@/app/_components/hostel-admin-payment-profile-page";
import { HostelAdminPaymentsPage } from "@/app/_components/hostel-admin-payments-page";
import { HostelAdminProfilePageContent } from "@/app/_components/hostel-admin-profile-page";
import { HostelAdminReconcilePageContent } from "@/app/_components/hostel-admin-reconcile-page";
import { HostelAdminKycPageContent } from "@/app/_components/hostel-admin-kyc-page";
import { HostelAdminKhataPageContent } from "@/app/_components/khata-pages";
import { HostelAdminBackupPageContent } from "@/app/_components/hostel-admin-backup-page";
import { HostelAdminLeavePageContent } from "@/app/_components/hostel-admin-leave-page";
import { HostelAdminReportsPageContent } from "@/app/_components/hostel-admin-reports-page";
import { HostelAdminResidentsPage } from "@/app/_components/hostel-admin-residents-page";
import { HostelAdminRoomsPageContent } from "@/app/_components/hostel-admin-rooms-page";
import { PortalSettingsPage } from "@/app/_components/portal-settings";
import { HostelAdminSOSAlertsPage } from "@/app/_components/hostel-admin-sos-alerts-page";
import { HostelAdminStorePageContent } from "@/app/_components/hostel-admin-store-page";
import { HostelAdminStockPageContent } from "@/app/_components/hostel-admin-stock-page";
import { HostelAdminSupportAccessPage } from "@/app/_components/hostel-admin-support-access-page";
import { HostelAdminTransactionsPageContent } from "@/app/_components/hostel-admin-transactions-page";
import { HostelAdminWardensPage } from "@/app/_components/hostel-admin-wardens-page";
import { NotificationsPageContent } from "@/app/_components/notifications-page";

/**
 * Every screen of the hostel-owner portal, keyed by the URL segment after
 * `/{hostelSlug}/admin/`. Keeping them in one registry means the tenant-scoped
 * catch-all route stays a single file instead of one wrapper per tab.
 */
export const HOSTEL_ADMIN_SCREENS: Record<string, (slug: string) => ReactNode> = {
  attendance: () => <HostelAdminAttendancePageContent />,
  bookings: () => <HostelAdminBookingsPage />,
  // The hostel's own plan paperwork, from Softmato. Distinct from `payments`,
  // which is residents paying this hostel — a different direction of money and
  // a different merchant of record.
  billing: () => <HostelAdminBillingPageContent />,
  community: () => <HostelAdminCommunityPageContent />,
  cooks: () => <HostelAdminCooksPage />,
  complaints: () => <HostelAdminComplaintsPage />,
  corrections: () => <HostelAdminCorrectionsPageContent />,
  dashboard: () => <HostelAdminDashboardPageContent />,
  // Deviation §3.4: the fee-schedule editor **replaces** the old Fee Plans page.
  // The key stays so bookmarked links still resolve.
  "fee-plans": () => <HostelAdminFeeSchedulePageContent />,
  "fee-schedule": () => <HostelAdminFeeSchedulePageContent />,
  "festival-discounts": () => <HostelAdminFestivalDiscountsPageContent />,
  "late-fine": () => <HostelAdminLateFinePageContent />,
  "money-rules": () => <HostelAdminMoneyRulesPageContent />,
  "opening-balance": () => <HostelAdminOpeningBalancePageContent />,
  food: () => <HostelAdminFoodPage />,
  // The admin's *personal* notification feed. `notifications` below is the
  // outbound campaign composer — a different thing that happens to share a
  // word, which is why the bell points here instead.
  inbox: () => <NotificationsPageContent />,
  // Money Out (docs/EXPENSES_PLAN.md). A warden with `recordExpenses` sees
  // their own rows here; the server keeps the totals for the owner.
  expenses: () => <HostelAdminExpensesPageContent />,
  inquiries: () => <HostelAdminInquiriesPageContent />,
  "invite-hostels": () => <HostelAdminInviteHostelsPageContent />,
  khata: () => <HostelAdminKhataPageContent />,
  kyc: () => <HostelAdminKycPageContent />,
  // Google Drive backup — owner only (docs/FIELD_REVIEW_2026_10_27.md I6).
  backup: () => <HostelAdminBackupPageContent />,
  // Leave the platform — owner only (docs/HOSTEL_LEAVE_PLATFORM.md).
  leave: () => <HostelAdminLeavePageContent />,
  maintenance: () => <HostelAdminMaintenancePageContent />,
  "move-in-out": () => <HostelAdminMoveChecklistPage />,
  "night-status": () => <HostelAdminNightStatusPage />,
  notices: () => <HostelAdminNoticesPage />,
  notifications: () => <NotificationsPageContent />,
  // Its own screen rather than a section of `payment-setup`: that form is a
  // broad PATCH of display text and account numbers, and a signing key must not
  // travel through it.
  "payment-gateways": () => <HostelAdminPaymentGatewaysPageContent />,
  "payment-setup": () => <HostelAdminPaymentProfilePageContent />,
  payments: () => <HostelAdminPaymentsPage />,
  profile: () => <HostelAdminProfilePageContent />,
  branches: async (slug) => <HostelBranchesPageContent lock={await branchesLock(slug)} />,
  reconcile: () => <HostelAdminReconcilePageContent />,
  referrals: () => <HostelAdminInviteHostelsPageContent />,
  reports: () => <HostelAdminReportsPageContent />,
  residents: () => <HostelAdminResidentsPage />,
  "existing-residents": () => <HostelAdminExistingResidentsPage />,
  rooms: () => <HostelAdminRoomsPageContent />,
  // Merged into Maintenance — kept so bookmarked provider links still resolve.
  "service-providers": () => <HostelAdminMaintenancePageContent />,
  settings: () => <PortalSettingsPage />,
  "sos-alerts": () => <HostelAdminSOSAlertsPage />,
  // Bought, Send, Count across the main hostel and its branches (docs/INVENTORY_PLAN.md).
  // Money in and out by day — the app's Finance → Statement (docs/PORTAL_POLISH_2026_10.md).
  statement: () => <HostelAdminStatementPageContent />,
  inventory: () => <HostelAdminStockPageContent />,
  // The supply store — in the menu once STORE_OPEN is on, as in the app.
  store: () => <HostelAdminStorePageContent />,
  // The old address, kept so bookmarks and pushes from before the rename still open it.
  stock: () => <HostelAdminStockPageContent />,
  // When HostelPalika opened this portal, and what changed — owner only.
  "support-access": () => <HostelAdminSupportAccessPage />,
  transactions: () => <HostelAdminTransactionsPageContent />,
  wardens: () => <HostelAdminWardensPage />,
};

export const HOSTEL_ADMIN_SCREEN_NAMES = Object.keys(HOSTEL_ADMIN_SCREENS);
