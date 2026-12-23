import type { NextRequest } from "next/server";

import { requireHostelStaffPrincipal } from "@/lib/api-auth";
import { handleRouteError } from "@/lib/api-response";
import {
  performancePdfFilename,
  renderPerformanceReportPdf,
} from "@/modules/reports/performance-report-pdf";
import { documentBrand } from "@/modules/hostels/document-brand.service";
import { getPerformanceDetails } from "@/modules/reports/performance-details.service";
import { getHostelPerformanceReport } from "@/modules/reports/performance-report.service";
import { hostelFilter } from "@/modules/reports/report.service";
import { performanceReportQuerySchema } from "@/modules/reports/report.validation";

export const runtime = "nodejs";

/** The same payload as `reports/performance`, as an A4 PDF, with the people and bills behind it. */
export async function GET(request: NextRequest) {
  try {
    const principal = await requireHostelStaffPrincipal(request);
    const query = performanceReportQuerySchema.parse(
      Object.fromEntries(request.nextUrl.searchParams.entries()),
    );
    const report = await getHostelPerformanceReport(query, principal);
    const details = await getPerformanceDetails(hostelFilter(principal, query.hostelId), report.period.month);
    const bytes = await renderPerformanceReportPdf(
      report,
      details,
      await documentBrand(query.hostelId ?? principal.hostelIds[0], report.hostelName),
    );

    return new Response(bytes as BodyInit, {
      headers: {
        // Live figures scoped to one hostel: never cached, never in a shared proxy.
        "cache-control": "no-store",
        "content-disposition": `attachment; filename="${performancePdfFilename(report.period.month)}"`,
        "content-type": "application/pdf",
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
