import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import {
  ADMIN_ROLES,
  authorizeApiRoles,
  resolveAdminLocationId,
} from "@/lib/auth-utils";
import { isValidUuid } from "@/lib/survey-defaults";
import {
  buildEmployeeExcelBuffer,
  loadScopedEmployeeResponseReport,
  resolveSurveyReportScope,
  sanitizeDownloadFilename,
} from "@/lib/survey-reports";

// GET /api/surveys/[surveyId]/responses/[responseId]/export
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ surveyId: string; responseId: string }> }
) {
  const auth = await authorizeApiRoles(
    ADMIN_ROLES,
    "Not authorized to download employee survey reports"
  );
  if (!auth.ok) return auth.response;

  const { surveyId, responseId } = await params;
  if (!isValidUuid(surveyId) || !isValidUuid(responseId)) {
    return NextResponse.json(
      { error: "Invalid survey or response ID." },
      { status: 400 }
    );
  }

  const supabase = createAdminSupabase();
  const scope = await resolveSurveyReportScope({
    supabase,
    role: auth.role,
    userId: auth.user.id,
    profile: auth.profile,
    requestedFirmId: req.nextUrl.searchParams.get("firmId")?.trim() || null,
    requestedLocationId: req.nextUrl.searchParams.get("locationId")?.trim() || null,
    resolveAssignedLocationId: resolveAdminLocationId,
  });
  if (!scope.ok) {
    return NextResponse.json({ error: scope.error }, { status: scope.status });
  }

  const report = await loadScopedEmployeeResponseReport({
    supabase,
    surveyId,
    responseId,
    role: auth.role,
    scope,
  });
  if (!report.ok) {
    return NextResponse.json({ error: report.error }, { status: report.status });
  }

  const buffer = await buildEmployeeExcelBuffer(report.data);
  const safeName = sanitizeDownloadFilename(report.data.employeeName, "Anonymous");
  const filename = `Employee_Report_${safeName}.xlsx`;

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
