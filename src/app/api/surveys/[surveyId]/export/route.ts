import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { createAdminSupabase } from "@/lib/supabase/admin";
import {
  ADMIN_ROLES,
  authorizeApiRoles,
  resolveAdminLocationId,
} from "@/lib/auth-utils";
import {
  SURVEY_ACTIVE_PILLARS,
  evaluateEmployeePillarScores,
  evaluateOrganisationSurveyResult,
  getRankedOptionScore,
  groupSurveyQuestionsByPillar,
  isValidUuid,
} from "@/lib/survey-defaults";

function sanitizeSpreadsheetCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

// GET /api/surveys/[surveyId]/export?firmId=...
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

  const requestedFirmId = req.nextUrl.searchParams.get("firmId")?.trim() || null;
  const requestedLocationId =
    req.nextUrl.searchParams.get("locationId")?.trim() || null;

  if (requestedLocationId && !isValidUuid(requestedLocationId)) {
    return NextResponse.json({ error: "Invalid location ID." }, { status: 400 });
  }

  let scopeFirmId: string | null = null;
  let scopeLocationId: string | null = null;

  if (auth.role === "super_admin") {
    if (requestedFirmId && !isValidUuid(requestedFirmId)) {
      return NextResponse.json({ error: "Invalid company ID." }, { status: 400 });
    }
    scopeFirmId = requestedFirmId;
    scopeLocationId = requestedLocationId;
  } else {
    if (!auth.profile.firm_id) {
      return NextResponse.json(
        { error: "Your account has no firm assigned." },
        { status: 403 }
      );
    }
    scopeFirmId = auth.profile.firm_id;
    const assignedLocation = await resolveAdminLocationId(auth.user.id, auth.profile);
    if (auth.role === "location_admin" && !auth.profile.is_all_location_admin) {
      if (!assignedLocation) {
        return NextResponse.json(
          { error: "Your account has no location assigned." },
          { status: 403 }
        );
      }
      scopeLocationId = assignedLocation;
    } else if (requestedLocationId) {
      scopeLocationId = requestedLocationId;
    }
  }

  const supabase = createAdminSupabase();

  const { data: survey } = await supabase
    .from("surveys")
    .select(
      `id, title, status, is_active,
       survey_questions ( id, question_text, question_type, is_required, options, order_index )`
    )
    .eq("id", surveyId)
    .eq("is_active", true)
    .maybeSingle();

  if (!survey) {
    return NextResponse.json({ error: "Survey not found" }, { status: 404 });
  }

  if (auth.role !== "super_admin" && survey.status !== "published") {
    return NextResponse.json({ error: "Survey is not published" }, { status: 403 });
  }

  let respQuery = supabase
    .from("survey_responses")
    .select(
      `id, employee_name, employee_email, submitted_at,
       firms:firm_id ( name ),
       locations:location_id ( name ),
       survey_response_answers ( question_id, question_text, question_type, rating_value, selected_option, text_answer )`
    )
    .eq("survey_id", surveyId)
    .order("submitted_at", { ascending: false });

  if (scopeFirmId) respQuery = respQuery.eq("firm_id", scopeFirmId);
  if (scopeLocationId) respQuery = respQuery.eq("location_id", scopeLocationId);

  const { data: responses, error: respErr } = await respQuery;
  if (respErr) {
    return NextResponse.json({ error: respErr.message }, { status: 500 });
  }

  interface ExportQuestionRow {
    id: string;
    question_text: string;
    question_type: string;
    is_required: boolean | null;
    options: unknown;
    order_index: number | null;
  }

  interface ExportAnswerRow {
    question_id: string | null;
    question_text: string;
    question_type: string;
    rating_value: number | null;
    selected_option: string | null;
    text_answer: string | null;
  }

  interface ExportResponseRow {
    id: string;
    employee_name: string | null;
    employee_email: string | null;
    submitted_at: string | null;
    firms: { name?: string | null } | { name?: string | null }[] | null;
    locations: { name?: string | null } | { name?: string | null }[] | null;
    survey_response_answers: ExportAnswerRow[] | null;
  }

  const extractName = (
    rel: { name?: string | null } | { name?: string | null }[] | null,
    fallback: string
  ) => (Array.isArray(rel) ? rel[0]?.name ?? fallback : rel?.name ?? fallback);

  const allResponses = (responses ?? []) as unknown as ExportResponseRow[];
  const questions = [...((survey.survey_questions ?? []) as ExportQuestionRow[])].sort(
    (a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)
  );
  const pillarGroups = groupSurveyQuestionsByPillar(questions);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SecurePlace";
  workbook.created = new Date();

  const evaluatedResponses = allResponses.map((r) => {
    const evalResult = evaluateEmployeePillarScores(
      questions,
      r.survey_response_answers ?? []
    );
    return { row: r, ...evalResult };
  });

  const orgResult = evaluateOrganisationSurveyResult(evaluatedResponses);
  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.columns = [{ width: 34 }, { width: 36 }];
  const summaryRows: [string, string | number][] = [
    ["Survey", sanitizeSpreadsheetCell(survey.title)],
    ["Total Responses", allResponses.length],
    ["Completed Responses", orgResult.completedCount],
    [
      "Incomplete Responses (Excluded)",
      allResponses.length - orgResult.completedCount,
    ],
    [
      "Organisation Average (%)",
      orgResult.organisationAverage !== null
        ? `${orgResult.organisationAverage}%`
        : "—",
    ],
    ["Passing Criterion", `Strictly > ${orgResult.passThreshold}%`],
    [
      "Organisation Result",
      orgResult.passed === true
        ? "PASS"
        : orgResult.passed === false
          ? "NOT PASSED"
          : "No Completed Responses",
    ],
    ...SURVEY_ACTIVE_PILLARS.map(
      (p) => [`Weight: ${p.title}`, `${p.weightPercent}%`] as [string, string]
    ),
  ];
  for (const [label, val] of summaryRows) {
    const row = summarySheet.addRow([label, val]);
    row.getCell(1).font = { bold: true };
  }

  const sheet = workbook.addWorksheet("Survey Responses");
  const headers = [
    "#",
    "Name",
    "Email",
    "Company",
    "Location",
    "Status",
    "Submitted At",
    ...pillarGroups.map((g) => sanitizeSpreadsheetCell(`${g.title} (%)`)),
    "Overall Score (%)",
    ...questions.map((q, i) =>
      sanitizeSpreadsheetCell(`Q${i + 1}: ${q.question_text}`)
    ),
  ];

  const headerRow = sheet.addRow(headers);
  headerRow.font = { bold: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } };
    cell.border = { bottom: { style: "thin" } };
  });

  evaluatedResponses.forEach(({ row: r, isComplete, pillarScores, overallScore }, idx) => {
    const pillarValues = pillarGroups.map((g) => {
      const found = pillarScores.find((p) => p.key === g.key);
      return found && found.avgScore !== null ? `${found.avgScore}%` : "—";
    });

    const answerValues = questions.map((q) => {
      const ans = (r.survey_response_answers ?? []).find(
        (a) =>
          a.question_id === q.id ||
          (a.question_id === null && a.question_text === q.question_text)
      );
      if (!ans) return "—";
      if (ans.rating_value !== null && ans.rating_value !== undefined) {
        return `${ans.rating_value}/5`;
      }
      if (ans.selected_option) {
        const pts =
          q.question_type === "multiple_choice"
            ? getRankedOptionScore(q.options, ans.selected_option)
            : null;
        const formatted =
          pts !== null ? `${ans.selected_option} (${pts} pts)` : String(ans.selected_option);
        return sanitizeSpreadsheetCell(formatted);
      }
      if (ans.text_answer) return sanitizeSpreadsheetCell(String(ans.text_answer));
      return "—";
    });

    sheet.addRow([
      idx + 1,
      sanitizeSpreadsheetCell(String(r.employee_name || "Anonymous")),
      sanitizeSpreadsheetCell(String(r.employee_email || "—")),
      sanitizeSpreadsheetCell(String(extractName(r.firms, "Unknown"))),
      sanitizeSpreadsheetCell(String(extractName(r.locations, "—"))),
      isComplete ? "Completed" : "Incomplete",
      r.submitted_at ? new Date(r.submitted_at).toLocaleString() : "—",
      ...pillarValues,
      overallScore !== null ? `${overallScore}%` : "—",
      ...answerValues,
    ]);
  });

  sheet.columns.forEach((col, i) => {
    col.width =
      i === 0
        ? 5
        : i <= 6
          ? 20
          : i <= 7 + pillarGroups.length
            ? 24
            : 34;
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const safeTitle =
    survey.title
      .replace(/[^a-zA-Z0-9-_ ]/g, "")
      .replace(/\s+/g, "-")
      .slice(0, 60) || "survey";
  const filename = `survey-${safeTitle}-${new Date().toISOString().slice(0, 10)}.xlsx`;

  return new NextResponse(buffer as ArrayBuffer, {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
