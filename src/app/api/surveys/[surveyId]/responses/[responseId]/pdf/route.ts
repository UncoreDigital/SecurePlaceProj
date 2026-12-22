import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import {
  ADMIN_ROLES,
  authorizeApiRoles,
  resolveAdminLocationId,
} from "@/lib/auth-utils";
import { isValidUuid } from "@/lib/survey-defaults";
import {
  buildEmployeePdfBuffer,
  loadScopedEmployeeResponseReport,
  resolveSurveyReportScope,
  sanitizeDownloadFilename,
} from "@/lib/survey-reports";

// GET /api/surveys/[surveyId]/responses/[responseId]/pdf
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ surveyId: string; responseId: string }> }
) {
  const auth = await authorizeApiRoles(
    ADMIN_ROLES,
    "Not authorized to download employee survey PDF reports"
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

  const pdfBuffer = buildEmployeePdfBuffer(report.data);
  const safeName = sanitizeDownloadFilename(report.data.employeeName, "Anonymous");
  const filename = `Employee_Report_${safeName}.pdf`;

  return new NextResponse(pdfBuffer, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
