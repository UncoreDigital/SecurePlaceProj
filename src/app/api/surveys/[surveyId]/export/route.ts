import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import {
  ADMIN_ROLES,
  authorizeApiRoles,
  resolveAdminLocationId,
} from "@/lib/auth-utils";
import { isValidUuid } from "@/lib/survey-defaults";
import {
  buildSurveyExcelBuffer,
  loadSurveyReportBundle,
  resolveSurveyReportScope,
  sanitizeDownloadFilename,
} from "@/lib/survey-reports";

// GET /api/surveys/[surveyId]/export?firmId=...&locationId=...
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ surveyId: string }> }
) {
  const auth = await authorizeApiRoles(
    ADMIN_ROLES,
    "Not authorized to export survey responses"
  );
  if (!auth.ok) return auth.response;

  const { surveyId } = await params;
  if (!isValidUuid(surveyId)) {
    return NextResponse.json({ error: "Invalid survey ID." }, { status: 400 });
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

  const bundle = await loadSurveyReportBundle({
    supabase,
    surveyId,
    role: auth.role,
    scope,
  });
  if (!bundle.ok) {
    return NextResponse.json({ error: bundle.error }, { status: bundle.status });
  }

  const buffer = await buildSurveyExcelBuffer(bundle.data);
  const safeTitle = sanitizeDownloadFilename(bundle.data.survey.title, "survey");
  const filename = `survey-${safeTitle}-${new Date().toISOString().slice(0, 10)}.xlsx`;

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
