import { existsSync, readFileSync } from "fs";
import path from "path";
import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SURVEY_ACTIVE_PILLARS,
  SURVEY_OPTION_RANK_SCORES,
  SURVEY_PASS_THRESHOLD,
  evaluateEmployeePillarScores,
  evaluateOrganisationSurveyResult,
  findMatchingSnapshotItem,
  groupSurveyQuestionsByPillar,
  isValidUuid,
  resolveMultipleChoiceAnswerScore,
  roundSurveyScore,
  type EmployeePillarScore,
  type SurveySnapshotAnswerInput,
} from "@/lib/survey-defaults";
import type { UserProfileRecord, UserRole } from "@/lib/auth-utils";
import {
  buildConciseImprovementAction,
  getMaintainRecommendation,
  resolveQuestionGuidance,
  type PillarImprovementPlan,
  type SurveyImprovementPlan,
} from "@/lib/survey-improvement-plan";
import { getOrGenerateSurveyImprovementPlan } from "@/lib/survey-improvement-plan-cache";

// Unified brand palette matching Individual Employee PDF standard
const PDF_NAVY: [number, number, number] = [0, 29, 73]; // #001d49
const PDF_ORANGE: [number, number, number] = [255, 95, 21]; // #ff5f15

export function getEmployeePillarPerformanceLabel(score: number | null): string {
  if (score === null || Number.isNaN(score)) return "—";
  return score < SURVEY_PASS_THRESHOLD ? "Needs Improvement" : "Maintain";
}

interface LoadedPngAsset {
  base64: string;
  dataUri: string;
  width: number;
  height: number;
  aspectRatio: number;
}

let cachedLogoAsset: LoadedPngAsset | null | undefined;

function loadSecurePlaceLogo(): LoadedPngAsset | null {
  if (cachedLogoAsset !== undefined) return cachedLogoAsset;

  const candidates = [
    path.join(process.cwd(), "public", "images", "logo.png"),
    path.join(process.cwd(), "public", "assets", "logo.png"),
  ];

  for (const candidate of candidates) {
    try {
      if (!existsSync(candidate)) continue;
      const buf = readFileSync(candidate);
      if (buf.length < 24 || buf.toString("ascii", 1, 4) !== "PNG") continue;
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      if (!width || !height) continue;
      const base64 = buf.toString("base64");
      cachedLogoAsset = {
        base64,
        dataUri: `data:image/png;base64,${base64}`,
        width,
        height,
        aspectRatio: width / height,
      };
      return cachedLogoAsset;
    } catch {
      // Try next candidate
    }
  }

  cachedLogoAsset = null;
  return null;
}

function addExcelBrandHeader(
  workbook: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  headerTitle: string
) {
  const logo = loadSecurePlaceLogo();
  const row1 = sheet.addRow(["", headerTitle]);
  const row2 = sheet.addRow(["", "SecurePlace Workplace Safety Platform"]);
  const row3 = sheet.addRow([]);

  row1.height = 24;
  row2.height = 20;
  row3.height = 14;

  row1.getCell(2).font = { bold: true, size: 14, color: { argb: "FF1A3A76" } };
  row2.getCell(2).font = { size: 10, color: { argb: "FF5A6476" } };

  if (logo) {
    const targetHeightPx = 64;
    const targetWidthPx = Math.round(targetHeightPx * logo.aspectRatio);
    const imageId = workbook.addImage({
      base64: logo.base64,
      extension: "png",
    });
    sheet.addImage(imageId, {
      tl: { col: 0.15, row: 0.15 },
      ext: { width: targetWidthPx, height: targetHeightPx },
    });
  }

  sheet.addRow([]);
}

function joinHumanList(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

function extractGapTheme(gapSummary: string, fallbackQuestionText: string): string {
  const marker = "regarding ";
  const idx = gapSummary.indexOf(marker);
  if (idx >= 0) {
    const extracted = gapSummary
      .slice(idx + marker.length)
      .trim()
      .replace(/\.+$/, "");
    if (extracted) return extracted;
  }
  return fallbackQuestionText.trim().replace(/\?+$/, "").toLowerCase();
}

function consolidatePillarImprovementSummary(pillar: PillarImprovementPlan): {
  overallGapSummary: string;
  overallRecommendedAction: string;
} {
  if (pillar.gaps.length === 0) {
    if (pillar.avgScore !== null && pillar.avgScore < SURVEY_PASS_THRESHOLD) {
      return {
        overallGapSummary: `Below ${SURVEY_PASS_THRESHOLD}% benchmark (${pillar.avgScore}% score): targeted reinforcement needed.`,
        overallRecommendedAction: buildConciseImprovementAction({
          topics: [],
          pillarTitle: pillar.title,
        }),
      };
    }

    return {
      overallGapSummary:
        pillar.avgScore !== null
          ? `Meets ${SURVEY_PASS_THRESHOLD}% benchmark (${pillar.avgScore}% score); no significant gaps.`
          : "No significant gaps identified from completed responses.",
      overallRecommendedAction:
        pillar.recommendedActions[0]?.action ??
        getMaintainRecommendation(
          pillar.key,
          pillar.title,
          pillar.avgScore ?? SURVEY_PASS_THRESHOLD
        ),
    };
  }

  const uniqueThemes = Array.from(
    new Set(
      pillar.gaps.map((g) => extractGapTheme(g.gapSummary, g.questionText))
    )
  );
  const lowestScore = Math.min(...pillar.gaps.map((g) => g.avgScore));
  const gapWord = pillar.gaps.length === 1 ? "question" : "questions";
  const listedThemes = uniqueThemes.slice(0, 3);

  const overallGapSummary = `${pillar.gaps.length} of ${pillar.questionCount} ${gapWord} below ${SURVEY_PASS_THRESHOLD}% (lowest ${lowestScore}%): ${joinHumanList(
    listedThemes
  )}.`;

  const overallRecommendedAction = buildConciseImprovementAction({
    topics: uniqueThemes,
    singleAction: pillar.gaps[0]?.recommendedAction,
    pillarTitle: pillar.title,
  });

  return { overallGapSummary, overallRecommendedAction };
}

export function sanitizeSpreadsheetCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function sanitizeDownloadFilename(value: string, fallback = "Report"): string {
  const cleaned = value
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return cleaned || fallback;
}

function toPdfSafeText(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/\u2605/g, "*")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014/g, "--")
    .replace(/\u2013/g, "-")
    .replace(/\u2022/g, "-")
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, " ");
}

function extractRelationName(
  rel:
    | { name?: string | null; title?: string | null }
    | { name?: string | null; title?: string | null }[]
    | null
    | undefined,
  fallback: string | null = null
): string | null {
  if (!rel) return fallback;
  const entry = Array.isArray(rel) ? rel[0] : rel;
  return entry?.name ?? entry?.title ?? fallback;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
  });
}

export interface SurveyReportScopeResult {
  ok: true;
  scopeFirmId: string | null;
  scopeLocationId: string | null;
  firmName: string | null;
  locationName: string | null;
}

export interface SurveyReportScopeError {
  ok: false;
  status: number;
  error: string;
}

export async function resolveSurveyReportScope(params: {
  supabase: SupabaseClient;
  role: UserRole;
  userId: string;
  profile: UserProfileRecord;
  requestedFirmId: string | null;
  requestedLocationId: string | null;
  resolveAssignedLocationId: (
    userId: string,
    profile: Pick<UserProfileRecord, "role" | "is_all_location_admin">
  ) => Promise<string | null>;
}): Promise<SurveyReportScopeResult | SurveyReportScopeError> {
  const {
    supabase,
    role,
    userId,
    profile,
    requestedFirmId,
    requestedLocationId,
    resolveAssignedLocationId,
  } = params;

  if (requestedLocationId && !isValidUuid(requestedLocationId)) {
    return { ok: false, status: 400, error: "Invalid location ID." };
  }

  let scopeFirmId: string | null = null;
  let scopeLocationId: string | null = null;

  if (role === "super_admin") {
    if (requestedFirmId && !isValidUuid(requestedFirmId)) {
      return { ok: false, status: 400, error: "Invalid company ID." };
    }
    scopeFirmId = requestedFirmId;
    scopeLocationId = requestedLocationId;
  } else {
    if (!profile.firm_id) {
      return {
        ok: false,
        status: 403,
        error: "Your account has no firm assigned.",
      };
    }
    scopeFirmId = profile.firm_id;
    const assignedLocation = await resolveAssignedLocationId(userId, profile);
    if (role === "location_admin" && !profile.is_all_location_admin) {
      if (!assignedLocation) {
        return {
          ok: false,
          status: 403,
          error: "Your account has no location assigned.",
        };
      }
      scopeLocationId = assignedLocation;
    } else if (requestedLocationId) {
      scopeLocationId = requestedLocationId;
    }
  }

  let locationName: string | null = null;
  if (scopeLocationId) {
    const { data: scopedLoc, error: scopedLocErr } = await supabase
      .from("locations")
      .select("id, firm_id, name")
      .eq("id", scopeLocationId)
      .maybeSingle();

    if (
      scopedLocErr ||
      !scopedLoc ||
      (scopeFirmId && scopedLoc.firm_id !== scopeFirmId)
    ) {
      return {
        ok: false,
        status: 403,
        error: "Not authorized to access the requested location.",
      };
    }
    locationName = (scopedLoc.name as string | null) ?? null;
  }

  let firmName: string | null = null;
  if (scopeFirmId) {
    const { data: firmRow } = await supabase
      .from("firms")
      .select("id, name")
      .eq("id", scopeFirmId)
      .maybeSingle();
    firmName = (firmRow?.name as string | null) ?? null;
  }

  return {
    ok: true,
    scopeFirmId,
    scopeLocationId,
    firmName,
    locationName,
  };
}

export interface ReportQuestionRow {
  id: string;
  question_text: string;
  question_type: string;
  is_required: boolean | null;
  options: unknown;
  order_index: number | null;
}

export interface ReportAnswerRow {
  question_id: string | null;
  question_text: string;
  question_type: string;
  rating_value: number | null;
  selected_option: string | null;
  text_answer: string | null;
}

export interface ReportResponseRow {
  id: string;
  employee_name: string | null;
  employee_email: string | null;
  firm_id: string;
  location_id: string | null;
  submitted_at: string | null;
  questions_snapshot?: SurveySnapshotAnswerInput[] | null;
  firms: { name?: string | null } | { name?: string | null }[] | null;
  locations: { name?: string | null } | { name?: string | null }[] | null;
  survey_response_answers: ReportAnswerRow[] | null;
}

export interface QuestionSummaryRow {
  questionNumber: number;
  pillarTitle: string;
  questionText: string;
  questionType: string;
  answeredCount: number;
  avgScore: number | null;
  avgRating: number | null;
  summaryText: string;
}

export interface SurveyReportBundle {
  survey: {
    id: string;
    title: string;
    description: string | null;
    status: string;
    safetyClassTitle: string | null;
  };
  companyDisplayName: string;
  locationDisplayName: string | null;
  reportingPeriod: string;
  questions: ReportQuestionRow[];
  pillarGroups: ReturnType<typeof groupSurveyQuestionsByPillar<ReportQuestionRow>>;
  evaluatedResponses: {
    row: ReportResponseRow;
    isComplete: boolean;
    pillarScores: EmployeePillarScore[];
    overallScore: number | null;
  }[];
  orgResult: ReturnType<typeof evaluateOrganisationSurveyResult>;
  pillarWeightsConfigured: boolean;
  organisationAverage: number | null;
  organisationPassed: boolean | null;
  pillarAverages: {
    pillarNumber: number;
    key: string;
    title: string;
    weightPercent: number;
    questionCount: number;
    completedCount: number;
    avgScore: number | null;
  }[];
  questionSummaries: QuestionSummaryRow[];
  improvementPlan: SurveyImprovementPlan;
}

export async function loadSurveyReportBundle(params: {
  supabase: SupabaseClient;
  surveyId: string;
  role: UserRole;
  scope: SurveyReportScopeResult;
}): Promise<
  | { ok: true; data: SurveyReportBundle }
  | { ok: false; status: number; error: string }
> {
  const { supabase, surveyId, role, scope } = params;

  const { data: survey, error: surveyErr } = await supabase
    .from("surveys")
    .select(
      `id, title, description, status, is_active,
       safety_classes:safety_class_id ( title ),
       survey_questions ( id, question_text, question_type, is_required, options, order_index )`
    )
    .eq("id", surveyId)
    .eq("is_active", true)
    .maybeSingle();

  if (surveyErr || !survey) {
    return { ok: false, status: 404, error: "Survey not found" };
  }

  if (role !== "super_admin" && survey.status !== "published") {
    return { ok: false, status: 403, error: "Survey is not published" };
  }

  let respQuery = supabase
    .from("survey_responses")
    .select(
      `id, employee_name, employee_email, firm_id, location_id, submitted_at, questions_snapshot,
       firms:firm_id ( name ),
       locations:location_id ( name ),
       survey_response_answers ( question_id, question_text, question_type, rating_value, selected_option, text_answer )`
    )
    .eq("survey_id", surveyId)
    .order("submitted_at", { ascending: false });

  if (scope.scopeFirmId) respQuery = respQuery.eq("firm_id", scope.scopeFirmId);
  if (scope.scopeLocationId) respQuery = respQuery.eq("location_id", scope.scopeLocationId);

  const { data: responses, error: respErr } = await respQuery;
  if (respErr) {
    return { ok: false, status: 500, error: respErr.message };
  }

  const allResponses = (responses ?? []) as unknown as ReportResponseRow[];
  const questions = [...((survey.survey_questions ?? []) as ReportQuestionRow[])].sort(
    (a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)
  );
  const pillarGroups = groupSurveyQuestionsByPillar(questions);
  const pillarTitleByQId = new Map<string, string>();
  pillarGroups.forEach((g) => {
    g.questions.forEach((item) => {
      pillarTitleByQId.set(item.question.id, g.title);
    });
  });

  const evaluatedResponses = allResponses.map((r) => {
    const evalResult = evaluateEmployeePillarScores(
      questions,
      r.survey_response_answers ?? [],
      r.questions_snapshot ?? null
    );
    return { row: r, ...evalResult };
  });

  const completedEvaluated = evaluatedResponses.filter((e) => e.isComplete);
  const orgResult = evaluateOrganisationSurveyResult(evaluatedResponses);
  const hasRankedScoring = questions.some(
    (q) =>
      q.question_type === "multiple_choice" &&
      Array.isArray(q.options) &&
      q.options.length === 4
  );
  const pillarWeightsConfigured =
    hasRankedScoring && pillarGroups.length === SURVEY_ACTIVE_PILLARS.length;

  const organisationAverage = pillarWeightsConfigured
    ? orgResult.organisationAverage
    : null;
  const organisationPassed = pillarWeightsConfigured ? orgResult.passed : null;

  const weightByKey = new Map<string, number>(
    SURVEY_ACTIVE_PILLARS.map((p) => [p.key, p.weightPercent])
  );

  const pillarAverages = pillarGroups.map((group, idx) => {
    const scores = completedEvaluated
      .map((s) => s.pillarScores.find((p) => p.key === group.key)?.avgScore)
      .filter((v): v is number => typeof v === "number");

    return {
      pillarNumber: idx + 1,
      key: group.key,
      title: group.title,
      weightPercent: weightByKey.get(group.key) ?? 0,
      questionCount: group.questions.length,
      completedCount: scores.length,
      avgScore:
        scores.length > 0
          ? roundSurveyScore(scores.reduce((acc, v) => acc + v, 0) / scores.length)
          : null,
    };
  });

  const improvementPlan = await getOrGenerateSurveyImprovementPlan({
    supabase,
    surveyId,
    scopeFirmId: scope.scopeFirmId,
    scopeLocationId: scope.scopeLocationId,
    questions,
    completedSubmissions: completedEvaluated.map((item) => ({
      id: item.row.id,
      submittedAt: item.row.submitted_at ?? undefined,
      isComplete: item.isComplete,
      overallScore: item.overallScore,
      pillarScores: item.pillarScores,
      rawAnswers: item.row.survey_response_answers ?? [],
      questionsSnapshot: item.row.questions_snapshot ?? null,
    })),
    organisationAverage,
    organisationPassed,
    passThreshold: orgResult.passThreshold,
  });

  const questionSummaries: QuestionSummaryRow[] = questions.map((q, idx) => {
    const matchedEntries = allResponses
      .map((r) => {
        const ans = (r.survey_response_answers ?? []).find(
          (a) =>
            a.question_id === q.id ||
            (a.question_id === null &&
              a.question_text === q.question_text &&
              a.question_type === q.question_type)
        );
        return ans ? { ans, snapshot: r.questions_snapshot ?? null } : null;
      })
      .filter(
        (
          entry
        ): entry is {
          ans: ReportAnswerRow;
          snapshot: SurveySnapshotAnswerInput[] | null;
        } => Boolean(entry)
      );
    const matched = matchedEntries.map((e) => e.ans);

    if (q.question_type === "rating") {
      const vals = matched
        .map((a) => a.rating_value)
        .filter((v): v is number => typeof v === "number" && v >= 1 && v <= 5);
      const avgRating =
        vals.length > 0
          ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2))
          : null;
      return {
        questionNumber: idx + 1,
        pillarTitle: pillarTitleByQId.get(q.id) ?? "General",
        questionText: q.question_text,
        questionType: "Rating (1-5)",
        answeredCount: vals.length,
        avgScore: null,
        avgRating,
        summaryText:
          avgRating !== null ? `Average rating: ${avgRating} / 5 (${vals.length} responses)` : "No responses yet",
      };
    }

    if (q.question_type === "multiple_choice" || q.question_type === "yes_no") {
      const opts: string[] =
        q.question_type === "yes_no"
          ? ["Yes", "No"]
          : Array.isArray(q.options)
            ? (q.options as string[])
            : [];
      const answeredEntries = matchedEntries.filter((e) =>
        Boolean(e.ans.selected_option?.trim())
      );
      const answered = answeredEntries.map((e) => e.ans);
      let scoreSum = 0;
      let scoredCount = 0;
      if (q.question_type === "multiple_choice") {
        for (const entry of answeredEntries) {
          const pts = resolveMultipleChoiceAnswerScore({
            question: q,
            selectedOption: entry.ans.selected_option,
            snapshotItem: findMatchingSnapshotItem(q, entry.snapshot),
          });
          if (pts !== null) {
            scoreSum += pts;
            scoredCount++;
          }
        }
      }
      const avgScore =
        scoredCount > 0 ? roundSurveyScore(scoreSum / scoredCount) : null;

      let topLine = "No responses yet";
      if (answered.length > 0) {
        const optionLines = opts.map((opt, optIdx) => {
          const rankScore =
            q.question_type === "multiple_choice" && opts.length === 4
              ? SURVEY_OPTION_RANK_SCORES[optIdx]
              : null;
          const c = answeredEntries.filter((entry) => {
            if (entry.ans.selected_option === opt) return true;
            if (rankScore !== null) {
              const pts = resolveMultipleChoiceAnswerScore({
                question: q,
                selectedOption: entry.ans.selected_option,
                snapshotItem: findMatchingSnapshotItem(q, entry.snapshot),
              });
              return pts === rankScore;
            }
            return false;
          }).length;
          const pct = Math.round((c / answered.length) * 100);
          const respWord = c === 1 ? "response" : "responses";
          return `Option ${optIdx + 1}: ${opt} - ${c} ${respWord} (${pct}%)`;
        });
        topLine = optionLines.join("\n");
      }

      return {
        questionNumber: idx + 1,
        pillarTitle: pillarTitleByQId.get(q.id) ?? "General",
        questionText: q.question_text,
        questionType: q.question_type === "yes_no" ? "Yes / No" : "Multiple Choice",
        answeredCount: answered.length,
        avgScore,
        avgRating: null,
        summaryText: topLine,
      };
    }

    const written = matched.filter((a) => Boolean(a.text_answer?.trim()));
    return {
      questionNumber: idx + 1,
      pillarTitle: pillarTitleByQId.get(q.id) ?? "General",
      questionText: q.question_text,
      questionType: "Written Answer",
      answeredCount: written.length,
      avgScore: null,
      avgRating: null,
      summaryText:
        written.length > 0
          ? `${written.length} written response${written.length === 1 ? "" : "s"} submitted`
          : "No written responses yet",
    };
  });

  // Reporting period from earliest to latest response timestamp
  const validDates = allResponses
    .map((r) => (r.submitted_at ? new Date(r.submitted_at).getTime() : NaN))
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => a - b);

  let reportingPeriod = "No submissions recorded yet";
  if (validDates.length === 1) {
    reportingPeriod = formatShortDate(new Date(validDates[0]).toISOString());
  } else if (validDates.length > 1) {
    const startStr = formatShortDate(new Date(validDates[0]).toISOString());
    const endStr = formatShortDate(
      new Date(validDates[validDates.length - 1]).toISOString()
    );
    reportingPeriod = startStr === endStr ? startStr : `${startStr} – ${endStr}`;
  }

  // Company / firm display label
  let companyDisplayName = scope.firmName ?? "All Companies";
  if (!scope.firmName && allResponses.length > 0) {
    const distinctFirms = Array.from(
      new Set(
        allResponses
          .map((r) => extractRelationName(r.firms, null))
          .filter((n): n is string => Boolean(n))
      )
    );
    if (distinctFirms.length === 1) {
      companyDisplayName = distinctFirms[0];
    } else if (distinctFirms.length > 1) {
      companyDisplayName = `All Companies (${distinctFirms.length} firms)`;
    }
  }

  const safetyClassTitle = extractRelationName(
    survey.safety_classes as
      | { title?: string | null }
      | { title?: string | null }[]
      | null,
    null
  );

  return {
    ok: true,
    data: {
      survey: {
        id: survey.id,
        title: survey.title,
        description: (survey.description as string | null) ?? null,
        status: survey.status,
        safetyClassTitle,
      },
      companyDisplayName,
      locationDisplayName: scope.locationName,
      reportingPeriod,
      questions,
      pillarGroups,
      evaluatedResponses,
      orgResult,
      pillarWeightsConfigured,
      organisationAverage,
      organisationPassed,
      pillarAverages,
      questionSummaries,
      improvementPlan,
    },
  };
}

export async function buildSurveyExcelBuffer(
  bundle: SurveyReportBundle
): Promise<ArrayBuffer> {
  const {
    survey,
    companyDisplayName,
    locationDisplayName,
    reportingPeriod,
    questions,
    pillarGroups,
    evaluatedResponses,
    orgResult,
    pillarAverages,
    improvementPlan,
  } = bundle;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SecurePlace";
  workbook.created = new Date();

  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.columns = [{ width: 34 }, { width: 46 }];
  addExcelBrandHeader(workbook, summarySheet, "Survey Analytics Report");
  const summaryRows: [string, string | number][] = [
    ["Survey", sanitizeSpreadsheetCell(survey.title)],
    ["Company / Firm", sanitizeSpreadsheetCell(companyDisplayName)],
    ...(locationDisplayName
      ? ([["Location", sanitizeSpreadsheetCell(locationDisplayName)]] as [
          string,
          string,
        ][])
      : []),
    ["Reporting Period", sanitizeSpreadsheetCell(reportingPeriod)],
    ["Total Responses", evaluatedResponses.length],
    ["Completed Responses", orgResult.completedCount],
    [
      "Incomplete Responses (Excluded)",
      evaluatedResponses.length - orgResult.completedCount,
    ],
    [
      "Organisation Average (%)",
      bundle.organisationAverage !== null
        ? `${bundle.organisationAverage}%`
        : orgResult.organisationAverage !== null && !bundle.pillarWeightsConfigured
          ? "—"
          : "—",
    ],
    ["Passing Criterion", `>=${orgResult.passThreshold}% (${orgResult.passThreshold} or above)`],
    [
      "Organisation Result",
      bundle.organisationPassed === true
        ? "PASS"
        : bundle.organisationPassed === false
          ? "NOT PASSED"
          : "No Completed Responses",
    ],
    ...pillarAverages.map(
      (p) =>
        [
          `Pillar Score: ${p.title}`,
          p.avgScore !== null ? `${p.avgScore}%` : "—",
        ] as [string, string]
    ),
    ...SURVEY_ACTIVE_PILLARS.map(
      (p) => [`Weight: ${p.title}`, `${p.weightPercent}%`] as [string, string]
    ),
    [
      "Improvement Plan Priority",
      improvementPlan.overallPriorityLabel
        ? `${improvementPlan.overallPriorityLabel} — ${improvementPlan.overallBandInterpretation}`
        : "Pending completed responses",
    ],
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
            ? resolveMultipleChoiceAnswerScore({
                question: q,
                selectedOption: ans.selected_option,
                snapshotItem: findMatchingSnapshotItem(
                  q,
                  r.questions_snapshot ?? null
                ),
              })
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
      sanitizeSpreadsheetCell(String(extractRelationName(r.firms, "Unknown") ?? "Unknown")),
      sanitizeSpreadsheetCell(String(extractRelationName(r.locations, "—") ?? "—")),
      isComplete ? "Completed" : "Incomplete",
      r.submitted_at ? formatDateTime(r.submitted_at) : "—",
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

  const planSheet = workbook.addWorksheet("Improvement Plan");
  planSheet.columns = [
    { width: 16 },
    { width: 28 },
    { width: 18 },
    { width: 22 },
    { width: 34 },
    { width: 52 },
    { width: 56 },
  ];
  addExcelBrandHeader(workbook, planSheet, "Company Improvement Plan");

  const planMetaRows: [string, string | number][] = [
    ["Survey", sanitizeSpreadsheetCell(survey.title)],
    ["Completed Responses Analysed", improvementPlan.completedResponsesCount],
    [
      "Overall Priority Level",
      improvementPlan.overallPriorityLabel
        ? `${improvementPlan.overallPriorityLabel} — ${improvementPlan.overallBandInterpretation}`
        : "Not yet generated",
    ],
    ["Overall Summary", sanitizeSpreadsheetCell(improvementPlan.overallSummary)],
  ];
  for (const [label, val] of planMetaRows) {
    const r = planSheet.addRow([label, val]);
    r.getCell(1).font = { bold: true };
  }

  planSheet.addRow([]);

  if (!improvementPlan.hasCompletedResponses) {
    planSheet.addRow([
      "Notice",
      sanitizeSpreadsheetCell(
        improvementPlan.emptyStateMessage ??
          "No completed employee responses are available yet."
      ),
    ]);
  } else {
    const pillarHeader = planSheet.addRow([
      "Priority Rank",
      "Pillar",
      "Pillar Score (%)",
      "Priority Level",
      "Band Interpretation",
      "Overall Gap Summary",
      "Overall Recommended Action",
    ]);
    pillarHeader.font = { bold: true };
    pillarHeader.eachCell((cell) => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } };
      cell.border = { bottom: { style: "thin" } };
    });

    improvementPlan.pillars.forEach((pillar, idx) => {
      const consolidated = consolidatePillarImprovementSummary(pillar);

      const row = planSheet.addRow([
        idx + 1,
        sanitizeSpreadsheetCell(`Pillar ${pillar.pillarNumber}: ${pillar.title}`),
        pillar.avgScore !== null ? `${pillar.avgScore}%` : "—",
        pillar.priorityLabel,
        pillar.bandInterpretation,
        sanitizeSpreadsheetCell(consolidated.overallGapSummary),
        sanitizeSpreadsheetCell(consolidated.overallRecommendedAction),
      ]);
      row.alignment = { vertical: "top", wrapText: true };
    });
  }

  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
}

function applyBrandPdfChrome(
  doc: jsPDF,
  headerSubtitle: string,
  generatedAtLabel: string
) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const logo = loadSecurePlaceLogo();

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);

    // Top Header Bar (logo only — no "SecurePlace" text label beside logo)
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pageWidth, 19, "F");
    doc.setFillColor(...PDF_NAVY);
    doc.rect(0, 0, pageWidth, 2.2, "F");

    if (logo) {
      const logoH = 12;
      const logoW = logoH * logo.aspectRatio;
      doc.addImage(logo.dataUri, "PNG", 14, 4, logoW, logoH);
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...PDF_NAVY);
    doc.text(toPdfSafeText(headerSubtitle), pageWidth - 14, 11.5, { align: "right" });

    // Orange brand separator rule
    doc.setDrawColor(...PDF_ORANGE);
    doc.setLineWidth(0.7);
    doc.line(14, 18.5, pageWidth - 14, 18.5);
    doc.setLineWidth(0.2);

    // Bottom Footer
    doc.setDrawColor(...PDF_NAVY);
    doc.line(14, pageHeight - 14, pageWidth - 14, pageHeight - 14);
    doc.setFontSize(8);
    doc.setTextColor(...PDF_NAVY);
    doc.text(`Generated: ${toPdfSafeText(generatedAtLabel)}`, 14, pageHeight - 8);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - 14, pageHeight - 8, {
      align: "right",
    });
  }
}

function drawPdfTitleBanner(
  doc: jsPDF,
  y: number,
  contentWidth: number,
  title: string,
  subtitle?: string | null
): number {
  const titleLines = doc.splitTextToSize(
    toPdfSafeText(title),
    contentWidth - 6
  );
  const subLines = subtitle
    ? doc.splitTextToSize(toPdfSafeText(subtitle), contentWidth - 6)
    : [];
  const blockH =
    titleLines.length * 6.5 +
    (subLines.length > 0 ? subLines.length * 4.5 + 2 : 0) +
    3;

  doc.setFillColor(...PDF_ORANGE);
  doc.rect(14, y - 4.5, 2, blockH, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(...PDF_NAVY);
  doc.text(titleLines, 19, y);
  let nextY = y + titleLines.length * 6.5 + 1.5;

  if (subLines.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(subLines, 19, nextY);
    nextY += subLines.length * 4.5 + 2;
  }

  return nextY + 2;
}

function drawPdfScoreCallout(
  doc: jsPDF,
  y: number,
  pageWidth: number,
  contentWidth: number,
  headingLabel: string,
  subLabel: string,
  badgeValue: string
): number {
  doc.setFillColor(...PDF_NAVY);
  doc.roundedRect(14, y, contentWidth, 14, 2, 2, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text(toPdfSafeText(headingLabel), 19, y + 6);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(219, 228, 243);
  doc.text(toPdfSafeText(subLabel), 19, y + 10.8);

  doc.setFillColor(...PDF_ORANGE);
  doc.roundedRect(pageWidth - 48, y + 2, 30, 10, 1.5, 1.5, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text(toPdfSafeText(badgeValue), pageWidth - 33, y + 8.6, { align: "center" });

  return y + 19;
}

function drawPdfSectionHeading(
  doc: jsPDF,
  y: number,
  headingText: string,
  underlineWidth = 44
): number {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...PDF_NAVY);
  doc.text(toPdfSafeText(headingText), 14, y);
  doc.setDrawColor(...PDF_ORANGE);
  doc.setLineWidth(0.8);
  doc.line(14, y + 1.8, 14 + underlineWidth, y + 1.8);
  doc.setLineWidth(0.2);
  return y + 5.5;
}

function getLastAutoTableY(doc: jsPDF, fallback: number): number {
  const last = (doc as unknown as { lastAutoTable?: { finalY?: number } })
    .lastAutoTable?.finalY;
  return typeof last === "number" ? last : fallback;
}

function ensurePdfSpace(doc: jsPDF, y: number, neededHeight: number): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  const maxContentY = pageHeight - 22;
  if (y + neededHeight > maxContentY) {
    doc.addPage();
    return 26;
  }
  return y;
}

export function buildSurveyPdfBuffer(bundle: SurveyReportBundle): ArrayBuffer {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - 28;
  const generatedAtLabel = formatDateTime(new Date().toISOString());

  let y = 26;
  y = drawPdfTitleBanner(
    doc,
    y,
    contentWidth,
    `${bundle.survey.title} — Analytics Report`,
    bundle.survey.description
  );

  // Overall Survey Score Callout
  const passText =
    bundle.organisationPassed === true
      ? `Pass (>=${bundle.orgResult.passThreshold}%)`
      : bundle.organisationPassed === false
        ? `Does Not Pass (Below ${bundle.orgResult.passThreshold}%)`
        : "Not Applicable / No Completed Responses";
  const orgScoreDisplay =
    bundle.organisationAverage !== null ? `${bundle.organisationAverage}%` : "—";

  y = drawPdfScoreCallout(
    doc,
    y,
    pageWidth,
    contentWidth,
    "ORGANISATION SURVEY SCORE",
    `Pass Status: ${passText}`,
    orgScoreDisplay
  );

  // Metadata Summary Table
  autoTable(doc, {
    startY: y,
    margin: { top: 24, bottom: 20, left: 14, right: 14 },
    theme: "grid",
    rowPageBreak: "avoid",
    styles: {
      fontSize: 9,
      cellPadding: 2.6,
      lineColor: [214, 222, 235],
      textColor: [30, 41, 59],
    },
    columnStyles: {
      0: {
        fontStyle: "bold",
        fillColor: [242, 245, 250],
        textColor: PDF_NAVY,
        cellWidth: 52,
      },
      1: { cellWidth: contentWidth - 52 },
    },
    body: [
      ["Company / Firm", toPdfSafeText(bundle.companyDisplayName)],
      ...(bundle.locationDisplayName
        ? [["Location", toPdfSafeText(bundle.locationDisplayName)]]
        : []),
      ...(bundle.survey.safetyClassTitle
        ? [["Session", toPdfSafeText(bundle.survey.safetyClassTitle)]]
        : []),
      ["Survey Reporting Period", toPdfSafeText(bundle.reportingPeriod)],
      [
        "Completed Responses",
        `${bundle.orgResult.completedCount} completed (${bundle.evaluatedResponses.length} total, ${
          bundle.evaluatedResponses.length - bundle.orgResult.completedCount
        } incomplete excluded)`,
      ],
      ["Overall Survey Score", orgScoreDisplay],
      ["Organisation Pass Status", passText],
      ["Report Generation Date", generatedAtLabel],
    ],
  });
  y = getLastAutoTableY(doc, y) + 9;

  // Pillar-wise Performance
  if (bundle.pillarAverages.length > 0) {
    y = ensurePdfSpace(doc, y, 36);
    y = drawPdfSectionHeading(
      doc,
      y,
      "1. Pillar-Wise Performance (Completed Responses)",
      54
    );

    autoTable(doc, {
      startY: y,
      margin: { top: 24, bottom: 20, left: 14, right: 14 },
      theme: "striped",
      showHead: "everyPage",
      rowPageBreak: "avoid",
      headStyles: {
        fillColor: PDF_NAVY,
        textColor: 255,
        fontSize: 8.8,
        fontStyle: "bold",
        valign: "middle",
      },
      alternateRowStyles: { fillColor: [247, 249, 252] },
      styles: {
        fontSize: 8.5,
        cellPadding: 2.6,
        overflow: "linebreak",
        valign: "top",
        lineColor: [222, 228, 238],
        textColor: [30, 41, 59],
      },
      columnStyles: {
        1: { halign: "center" },
        2: { halign: "center" },
        3: { halign: "center" },
        4: { halign: "center", fontStyle: "bold" },
      },
      didParseCell(data) {
        if (data.section === "head" && data.column.index >= 1) {
          data.cell.styles.halign = "center";
        }
        if (data.section === "body" && data.column.index === 4) {
          data.cell.styles.textColor = PDF_ORANGE;
        }
      },
      head: [["Pillar", "Questions", "Weight", "Completed", "Avg Score"]],
      body: bundle.pillarAverages.map((p) => [
        toPdfSafeText(`Pillar ${p.pillarNumber}: ${p.title}`),
        String(p.questionCount),
        `${p.weightPercent}%`,
        String(p.completedCount),
        p.avgScore !== null ? `${p.avgScore}%` : "—",
      ]),
    });
    y = getLastAutoTableY(doc, y) + 9;
  }

  // Question-wise Results & Response Summaries
  y = ensurePdfSpace(doc, y, 36);
  y = drawPdfSectionHeading(
    doc,
    y,
    "2. Question-Wise Results & Response Summaries",
    54
  );

  if (bundle.questionSummaries.length === 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(90, 96, 110);
    doc.text("No survey questions configured.", 14, y + 3);
    y += 10;
  } else {
    autoTable(doc, {
      startY: y,
      margin: { top: 24, bottom: 20, left: 14, right: 14 },
      theme: "striped",
      showHead: "everyPage",
      rowPageBreak: "avoid",
      headStyles: {
        fillColor: PDF_NAVY,
        textColor: 255,
        fontSize: 8.5,
        fontStyle: "bold",
        valign: "middle",
      },
      alternateRowStyles: { fillColor: [247, 249, 252] },
      styles: {
        fontSize: 8,
        cellPadding: 2.6,
        overflow: "linebreak",
        valign: "top",
        lineColor: [222, 228, 238],
        textColor: [30, 41, 59],
      },
      tableWidth: contentWidth,
      columnStyles: {
        0: {
          cellWidth: 20,
          minCellWidth: 20,
          halign: "center",
          fontStyle: "bold",
          textColor: PDF_NAVY,
        },
        1: { cellWidth: 26 },
        2: { cellWidth: 44 },
        3: { cellWidth: 22, minCellWidth: 22, halign: "center", fontStyle: "bold" },
        4: { cellWidth: contentWidth - 112 },
      },
      didParseCell(data) {
        if (data.section === "head" && (data.column.index === 0 || data.column.index === 3)) {
          data.cell.styles.halign = "center";
        }
        if (data.section === "body" && data.column.index === 3) {
          data.cell.styles.textColor = PDF_ORANGE;
        }
      },
      head: [["#", "Pillar", "Question", "Score / Avg", "Response Summary"]],
      body: bundle.questionSummaries.map((q) => {
        const metric =
          q.avgScore !== null
            ? `${q.avgScore}%`
            : q.avgRating !== null
              ? `${q.avgRating}/5`
              : "—";
        return [
          `Q${q.questionNumber}`,
          toPdfSafeText(q.pillarTitle),
          toPdfSafeText(q.questionText),
          metric,
          toPdfSafeText(q.summaryText),
        ];
      }),
    });
    y = getLastAutoTableY(doc, y) + 9;
  }

  // Company Improvement Plan Section (Consolidated Pillar-Wise Summary)
  y = ensurePdfSpace(doc, y, 36);
  y = drawPdfSectionHeading(doc, y, "3. Company Improvement Plan", 44);

  const plan = bundle.improvementPlan;
  if (!plan.hasCompletedResponses) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(80, 88, 102);
    const noticeLines = doc.splitTextToSize(
      toPdfSafeText(
        plan.emptyStateMessage ??
          "No completed employee responses are available yet for this scope."
      ),
      contentWidth
    );
    doc.text(noticeLines, 14, y);
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...PDF_NAVY);
    doc.text(
      toPdfSafeText(
        `Overall Status: ${plan.overallPriorityLabel ?? "—"} (${
          plan.overallBandInterpretation ?? ""
        })`
      ),
      14,
      y
    );
    y += 5;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    const summaryLines = doc.splitTextToSize(
      toPdfSafeText(plan.overallSummary),
      contentWidth
    );
    y = ensurePdfSpace(doc, y, summaryLines.length * 4.5 + 4);
    doc.text(summaryLines, 14, y);
    y += summaryLines.length * 4.5 + 4;

    const orderedPillars = [...plan.pillars].sort(
      (a, b) => a.pillarNumber - b.pillarNumber
    );

    autoTable(doc, {
      startY: y,
      margin: { top: 24, bottom: 20, left: 14, right: 14 },
      theme: "grid",
      showHead: "everyPage",
      rowPageBreak: "avoid",
      headStyles: {
        fillColor: PDF_NAVY,
        textColor: 255,
        fontSize: 8.5,
        fontStyle: "bold",
        valign: "middle",
      },
      styles: {
        fontSize: 8,
        cellPadding: 2.8,
        overflow: "linebreak",
        valign: "top",
        lineColor: [222, 228, 238],
        textColor: [30, 41, 59],
      },
      columnStyles: {
        0: { cellWidth: 34, fontStyle: "bold", textColor: PDF_NAVY },
        1: { cellWidth: 26, halign: "center", fontStyle: "bold" },
        2: { cellWidth: 54 },
        3: { cellWidth: contentWidth - 114 },
      },
      didParseCell(data) {
        if (data.section === "head" && data.column.index === 1) {
          data.cell.styles.halign = "center";
        }
        if (data.section === "body" && data.column.index === 1) {
          data.cell.styles.textColor = PDF_ORANGE;
        }
      },
      head: [
        [
          "Pillar",
          "Score & Status",
          "Overall Gap Summary",
          "Overall Recommended Action",
        ],
      ],
      body: orderedPillars.map((pillar) => {
        const consolidated = consolidatePillarImprovementSummary(pillar);

        return [
          toPdfSafeText(`${pillar.pillarNumber}. ${pillar.title}`),
          toPdfSafeText(
            `${pillar.avgScore !== null ? `${pillar.avgScore}%` : "—"}\n${
              pillar.priorityLabel
            }`
          ),
          toPdfSafeText(consolidated.overallGapSummary),
          toPdfSafeText(consolidated.overallRecommendedAction),
        ];
      }),
    });
  }

  applyBrandPdfChrome(
    doc,
    `${bundle.survey.title} — Survey Analytics Report`,
    generatedAtLabel
  );

  return doc.output("arraybuffer");
}

export interface EmployeeReportQuestionItem {
  questionNumber: number;
  pillarTitle: string;
  questionText: string;
  questionTypeLabel: string;
  submittedAnswer: string;
  scoreLabel: string;
  numericScore: number | null;
}

export interface IndividualImprovementRecommendation {
  pillarKey: string;
  pillarTitle: string;
  pillarScore: number | null;
  performanceLabel: string;
  priorityOrder: number;
  focusSummary: string;
  recommendation: string;
}

export interface IndividualEmployeeImprovementPlan {
  hasWeakPillars: boolean;
  summaryMessage: string;
  recommendations: IndividualImprovementRecommendation[];
}

export interface EmployeeResponseReportData {
  surveyId: string;
  surveyTitle: string;
  responseId: string;
  employeeName: string;
  employeeEmail: string;
  firmName: string;
  locationName: string | null;
  submittedAt: string;
  statusLabel: "Completed" | "Incomplete";
  overallScore: number | null;
  pillarScores: EmployeePillarScore[];
  questionItems: EmployeeReportQuestionItem[];
}

export async function loadScopedEmployeeResponseReport(params: {
  supabase: SupabaseClient;
  surveyId: string;
  responseId: string;
  role: UserRole;
  scope: SurveyReportScopeResult;
}): Promise<
  | { ok: true; data: EmployeeResponseReportData }
  | { ok: false; status: number; error: string }
> {
  const { supabase, surveyId, responseId, role, scope } = params;

  const { data: survey, error: surveyErr } = await supabase
    .from("surveys")
    .select(
      `id, title, status, is_active,
       survey_questions ( id, question_text, question_type, is_required, options, order_index )`
    )
    .eq("id", surveyId)
    .eq("is_active", true)
    .maybeSingle();

  if (surveyErr || !survey) {
    return { ok: false, status: 404, error: "Survey not found" };
  }

  if (role !== "super_admin" && survey.status !== "published") {
    return { ok: false, status: 403, error: "Survey is not published" };
  }

  let respQuery = supabase
    .from("survey_responses")
    .select(
      `id, survey_id, firm_id, location_id, employee_name, employee_email, submitted_at, questions_snapshot,
       firms:firm_id ( name ),
       locations:location_id ( name ),
       survey_response_answers ( question_id, question_text, question_type, rating_value, selected_option, text_answer )`
    )
    .eq("id", responseId)
    .eq("survey_id", surveyId);

  if (scope.scopeFirmId) respQuery = respQuery.eq("firm_id", scope.scopeFirmId);
  if (scope.scopeLocationId) respQuery = respQuery.eq("location_id", scope.scopeLocationId);

  const { data: respRow, error: respErr } = await respQuery.maybeSingle();
  if (respErr) {
    return { ok: false, status: 500, error: respErr.message };
  }
  if (!respRow) {
    return {
      ok: false,
      status: 404,
      error: "Employee survey response not found or not accessible.",
    };
  }

  const questions = [...((survey.survey_questions ?? []) as ReportQuestionRow[])].sort(
    (a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)
  );
  const pillarGroups = groupSurveyQuestionsByPillar(questions);
  const pillarTitleByQId = new Map<string, string>();
  pillarGroups.forEach((g) => {
    g.questions.forEach((item) => {
      pillarTitleByQId.set(item.question.id, g.title);
    });
  });

  const respAnswers = ((respRow.survey_response_answers ?? []) as unknown) as ReportAnswerRow[];
  const snapshotList = Array.isArray(respRow.questions_snapshot)
    ? (respRow.questions_snapshot as SurveySnapshotAnswerInput[])
    : null;
  const { isComplete, pillarScores, overallScore } = evaluateEmployeePillarScores(
    questions,
    respAnswers,
    snapshotList
  );

  const typeLabel = (t: string): string => {
    if (t === "rating") return "Rating (1-5)";
    if (t === "multiple_choice") return "Multiple Choice";
    if (t === "yes_no") return "Yes / No";
    return "Written Answer";
  };

  const questionItems: EmployeeReportQuestionItem[] = questions.map((q, idx) => {
    const ans = respAnswers.find(
      (a) =>
        a.question_id === q.id ||
        (a.question_id === null &&
          a.question_text === q.question_text &&
          a.question_type === q.question_type)
    );
    const snapItem = findMatchingSnapshotItem(q, snapshotList);

    let submittedAnswer = "Not answered";
    let scoreLabel = "—";
    let numericScore: number | null = null;

    if (ans) {
      if (q.question_type === "rating" && ans.rating_value !== null) {
        submittedAnswer = `${ans.rating_value} / 5`;
        numericScore = roundSurveyScore((ans.rating_value / 5) * 100);
      } else if (ans.selected_option?.trim()) {
        submittedAnswer = ans.selected_option.trim();
        if (q.question_type === "multiple_choice") {
          const pts = resolveMultipleChoiceAnswerScore({
            question: q,
            selectedOption: ans.selected_option,
            snapshotItem: snapItem,
          });
          if (pts !== null) {
            scoreLabel = `${pts} pts`;
            numericScore = pts;
          } else {
            console.warn(
              `[survey-reports] Unmatched multiple_choice score for response=${respRow.id} question=${q.id} ("${ans.selected_option}")`
            );
          }
        } else if (q.question_type === "yes_no") {
          numericScore =
            ans.selected_option.trim().toLowerCase() === "yes" ? 100 : 25;
        }
      } else if (ans.text_answer?.trim()) {
        submittedAnswer = ans.text_answer.trim();
      }
    }

    return {
      questionNumber: idx + 1,
      pillarTitle: pillarTitleByQId.get(q.id) ?? "General",
      questionText: q.question_text,
      questionTypeLabel: typeLabel(q.question_type),
      submittedAnswer,
      scoreLabel,
      numericScore,
    };
  });

  return {
    ok: true,
    data: {
      surveyId: survey.id,
      surveyTitle: survey.title,
      responseId: respRow.id as string,
      employeeName: ((respRow.employee_name as string | null) ?? "").trim() || "Anonymous",
      employeeEmail: ((respRow.employee_email as string | null) ?? "").trim() || "—",
      firmName:
        extractRelationName(
          respRow.firms as { name?: string | null } | { name?: string | null }[] | null,
          "Unknown"
        ) ?? "Unknown",
      locationName: extractRelationName(
        respRow.locations as { name?: string | null } | { name?: string | null }[] | null,
        null
      ),
      submittedAt: formatDateTime(respRow.submitted_at as string | null),
      statusLabel: isComplete ? "Completed" : "Incomplete",
      overallScore,
      pillarScores,
      questionItems,
    },
  };
}

export async function buildEmployeeExcelBuffer(
  report: EmployeeResponseReportData
): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SecurePlace";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Employee Report");
  sheet.columns = [
    { width: 12 },
    { width: 30 },
    { width: 46 },
    { width: 18 },
    { width: 42 },
    { width: 16 },
  ];

  addExcelBrandHeader(workbook, sheet, "Employee Survey Response Report");

  const metaRows: [string, string][] = [
    ["Survey Title", sanitizeSpreadsheetCell(report.surveyTitle)],
    ["Employee Name", sanitizeSpreadsheetCell(report.employeeName)],
    ["Work Email", sanitizeSpreadsheetCell(report.employeeEmail)],
    ["Company / Firm", sanitizeSpreadsheetCell(report.firmName)],
    ...(report.locationName
      ? ([["Location", sanitizeSpreadsheetCell(report.locationName)]] as [
          string,
          string,
        ][])
      : []),
    ["Submission Date", sanitizeSpreadsheetCell(report.submittedAt)],
    ["Completion Status", report.statusLabel],
    [
      "Overall Score",
      report.overallScore !== null ? `${report.overallScore}%` : "—",
    ],
  ];

  for (const [label, val] of metaRows) {
    const r = sheet.addRow([label, val]);
    r.getCell(1).font = { bold: true };
  }

  if (report.pillarScores.length > 0) {
    sheet.addRow([]);
    const pSec = sheet.addRow(["Pillar-Wise Scores"]);
    pSec.font = { bold: true, size: 12 };
    const pHead = sheet.addRow([
      "Pillar #",
      "Pillar",
      "Weight (%)",
      "Answered / Total",
      "Pillar Score (%)",
    ]);
    pHead.font = { bold: true };
    pHead.eachCell((cell) => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } };
      cell.border = { bottom: { style: "thin" } };
    });

    report.pillarScores.forEach((p, idx) => {
      sheet.addRow([
        idx + 1,
        sanitizeSpreadsheetCell(p.title),
        `${p.weightPercent}%`,
        `${p.answeredCount} / ${p.questionCount}`,
        p.avgScore !== null ? `${p.avgScore}%` : "—",
      ]);
    });
  }

  sheet.addRow([]);
  const qSec = sheet.addRow(["Question-by-Question Responses"]);
  qSec.font = { bold: true, size: 12 };

  const qHead = sheet.addRow([
    "Q#",
    "Pillar",
    "Question",
    "Type",
    "Submitted Answer",
    "Score",
  ]);
  qHead.font = { bold: true };
  qHead.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } };
    cell.border = { bottom: { style: "thin" } };
  });

  for (const item of report.questionItems) {
    const r = sheet.addRow([
      item.questionNumber,
      sanitizeSpreadsheetCell(item.pillarTitle),
      sanitizeSpreadsheetCell(item.questionText),
      item.questionTypeLabel,
      sanitizeSpreadsheetCell(item.submittedAnswer),
      item.scoreLabel,
    ]);
    r.alignment = { vertical: "top", wrapText: true };
  }

  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
}

export function buildIndividualEmployeeImprovementPlan(
  report: Pick<
    EmployeeResponseReportData,
    "employeeName" | "overallScore" | "pillarScores" | "questionItems"
  >
): IndividualEmployeeImprovementPlan {
  const scoredPillars = report.pillarScores.filter(
    (p): p is EmployeePillarScore & { avgScore: number } =>
      typeof p.avgScore === "number"
  );

  if (scoredPillars.length === 0) {
    return {
      hasWeakPillars: false,
      summaryMessage:
        "No scored safety awareness pillars are available for this submission yet.",
      recommendations: [],
    };
  }

  const weakPillars = [...scoredPillars]
    .filter((p) => p.avgScore < SURVEY_PASS_THRESHOLD)
    .sort((a, b) => a.avgScore - b.avgScore);

  const strongPillars = [...scoredPillars]
    .filter((p) => p.avgScore >= SURVEY_PASS_THRESHOLD)
    .sort((a, b) => b.avgScore - a.avgScore);

  if (weakPillars.length === 0) {
    const overallLabel =
      report.overallScore !== null ? ` (${report.overallScore}% overall)` : "";
    return {
      hasWeakPillars: false,
      summaryMessage: `Meets the ${SURVEY_PASS_THRESHOLD}% pass criterion across all evaluated pillars${overallLabel}. Maintain awareness through regular refreshers and drills.`,
      recommendations: strongPillars.map((p, idx) => ({
        pillarKey: p.key,
        pillarTitle: p.title,
        pillarScore: p.avgScore,
        performanceLabel: getEmployeePillarPerformanceLabel(p.avgScore),
        priorityOrder: idx + 1,
        focusSummary: `Meets ${SURVEY_PASS_THRESHOLD}% benchmark (${p.avgScore}% score).`,
        recommendation: getMaintainRecommendation(p.key, p.title, p.avgScore),
      })),
    };
  }

  const recommendations: IndividualImprovementRecommendation[] = [];

  weakPillars.forEach((pillar, idx) => {
    const perfLabel = getEmployeePillarPerformanceLabel(pillar.avgScore);
    const pillarQuestions = report.questionItems.filter(
      (q) => q.pillarTitle === pillar.title
    );

    const strictBelowThreshold = pillarQuestions.filter(
      (q) =>
        typeof q.numericScore === "number" &&
        q.numericScore < SURVEY_PASS_THRESHOLD
    );
    const lowerQuestions = (
      strictBelowThreshold.length > 0
        ? strictBelowThreshold
        : pillarQuestions.filter(
            (q) => typeof q.numericScore === "number" && q.numericScore < 100
          )
    ).sort(
      (a, b) =>
        (a.numericScore ?? 100) - (b.numericScore ?? 100) ||
        a.questionNumber - b.questionNumber
    );

    const topWeakQuestions = lowerQuestions.slice(0, 3);
    const guidanceList = topWeakQuestions.map((q) =>
      resolveQuestionGuidance(q.questionText, pillar.title)
    );
    const uniqueIssues = Array.from(new Set(guidanceList.map((g) => g.issueLabel)));
    const uniqueActions = Array.from(new Set(guidanceList.map((g) => g.action)));

    const focusSummary =
      uniqueIssues.length > 0
        ? `Below ${SURVEY_PASS_THRESHOLD}% (${pillar.avgScore}%): gaps in ${joinHumanList(
            uniqueIssues.slice(0, 3)
          )}.`
        : `Below ${SURVEY_PASS_THRESHOLD}% (${pillar.avgScore}%): review ${pillar.title} guidance.`;

    const recommendation = buildConciseImprovementAction({
      topics: uniqueIssues,
      singleAction: uniqueActions[0],
      pillarTitle: pillar.title,
    });

    recommendations.push({
      pillarKey: pillar.key,
      pillarTitle: pillar.title,
      pillarScore: pillar.avgScore,
      performanceLabel: perfLabel,
      priorityOrder: idx + 1,
      focusSummary,
      recommendation,
    });
  });

  if (strongPillars.length > 0) {
    const strongNames = joinHumanList(
      strongPillars.map((p) => `${p.title} (${p.avgScore}%)`)
    );
    recommendations.push({
      pillarKey: "strong-maintain",
      pillarTitle: strongPillars.map((p) => p.title).join(" / "),
      pillarScore: strongPillars[0].avgScore,
      performanceLabel: "Maintain",
      priorityOrder: recommendations.length + 1,
      focusSummary: `Meets ${SURVEY_PASS_THRESHOLD}% benchmark (${strongNames}).`,
      recommendation: `Meets the ${SURVEY_PASS_THRESHOLD}% benchmark. Maintain strong readiness with periodic refresher sessions and safety drills.`,
    });
  }

  const topWeakNames = joinHumanList(
    weakPillars.slice(0, 2).map((p) => `${p.title} (${p.avgScore}%)`)
  );

  return {
    hasWeakPillars: true,
    summaryMessage: `Prioritise improvement in ${topWeakNames} (below ${SURVEY_PASS_THRESHOLD}%) for ${report.employeeName}, while maintaining pillars at or above ${SURVEY_PASS_THRESHOLD}%.`,
    recommendations,
  };
}

export function buildEmployeePdfBuffer(
  report: EmployeeResponseReportData
): ArrayBuffer {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - 28;
  const generatedAtLabel = formatDateTime(new Date().toISOString());

  let y = 26;
  y = drawPdfTitleBanner(
    doc,
    y,
    contentWidth,
    `Employee Survey Report — ${report.employeeName}`,
    report.surveyTitle
  );

  // Overall Score Highlight Strip (Navy bar with Orange score callout)
  const scoreDisplay =
    report.overallScore !== null ? `${report.overallScore}%` : "—";
  const passResultText =
    report.overallScore === null
      ? "Pending / Incomplete"
      : report.overallScore >= SURVEY_PASS_THRESHOLD
        ? `Pass (>=${SURVEY_PASS_THRESHOLD}%)`
        : `Does Not Pass (Below ${SURVEY_PASS_THRESHOLD}%)`;

  y = drawPdfScoreCallout(
    doc,
    y,
    pageWidth,
    contentWidth,
    "OVERALL AWARENESS SCORE",
    `Completion: ${report.statusLabel} | Result: ${passResultText}`,
    scoreDisplay
  );

  // Employee & Survey Metadata Table
  autoTable(doc, {
    startY: y,
    margin: { top: 24, bottom: 20, left: 14, right: 14 },
    theme: "grid",
    rowPageBreak: "avoid",
    styles: {
      fontSize: 9,
      cellPadding: 2.6,
      lineColor: [214, 222, 235],
      textColor: [30, 41, 59],
    },
    columnStyles: {
      0: {
        fontStyle: "bold",
        fillColor: [242, 245, 250],
        textColor: PDF_NAVY,
        cellWidth: 46,
      },
      1: { cellWidth: contentWidth - 46 },
    },
    body: [
      ["Survey Title", toPdfSafeText(report.surveyTitle)],
      ["Employee Name", toPdfSafeText(report.employeeName)],
      ["Work Email", toPdfSafeText(report.employeeEmail)],
      ["Company / Firm", toPdfSafeText(report.firmName)],
      ...(report.locationName
        ? [["Location", toPdfSafeText(report.locationName)]]
        : []),
      ["Submission Date", toPdfSafeText(report.submittedAt)],
      ["Completion Status", report.statusLabel],
      ["Overall Score", scoreDisplay],
      ["Pass Result", passResultText],
    ],
  });
  y = getLastAutoTableY(doc, y) + 9;

  // Pillar Scores Table (No "Answered Questions" metric; 70% criterion Performance labels)
  if (report.pillarScores.length > 0) {
    y = ensurePdfSpace(doc, y, 36);
    y = drawPdfSectionHeading(doc, y, "1. Pillar-Wise Scores", 36);

    autoTable(doc, {
      startY: y,
      margin: { top: 24, bottom: 20, left: 14, right: 14 },
      theme: "striped",
      showHead: "everyPage",
      rowPageBreak: "avoid",
      headStyles: {
        fillColor: PDF_NAVY,
        textColor: 255,
        fontSize: 8.8,
        fontStyle: "bold",
        valign: "middle",
      },
      alternateRowStyles: { fillColor: [247, 249, 252] },
      styles: {
        fontSize: 8.5,
        cellPadding: 2.8,
        overflow: "linebreak",
        valign: "top",
        lineColor: [222, 228, 238],
        textColor: [30, 41, 59],
      },
      columnStyles: {
        0: { cellWidth: contentWidth - 88 },
        1: { cellWidth: 20, halign: "center" },
        2: { cellWidth: 20, halign: "center", fontStyle: "bold", textColor: PDF_NAVY },
        3: { cellWidth: 48, halign: "center", fontStyle: "bold" },
      },
      didParseCell(data) {
        if (data.section === "head" && data.column.index >= 1) {
          data.cell.styles.halign = "center";
        }
        if (data.section === "body" && data.column.index === 2) {
          data.cell.styles.textColor = PDF_ORANGE;
        }
      },
      head: [["Pillar", "Weight", "Score", "Performance"]],
      body: report.pillarScores.map((p, idx) => [
        toPdfSafeText(`Pillar ${idx + 1}: ${p.title}`),
        `${p.weightPercent}%`,
        p.avgScore !== null ? `${p.avgScore}%` : "—",
        toPdfSafeText(getEmployeePillarPerformanceLabel(p.avgScore)),
      ]),
    });
    y = getLastAutoTableY(doc, y) + 9;
  }

  // Question & Answer Table
  y = ensurePdfSpace(doc, y, 36);
  y = drawPdfSectionHeading(doc, y, "2. Question-by-Question Responses", 46);

  if (report.questionItems.length === 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(90, 96, 110);
    doc.text("No questions recorded for this survey.", 14, y + 3);
    y += 10;
  } else {
    autoTable(doc, {
      startY: y,
      margin: { top: 24, bottom: 20, left: 14, right: 14 },
      theme: "striped",
      showHead: "everyPage",
      rowPageBreak: "avoid",
      headStyles: {
        fillColor: PDF_NAVY,
        textColor: 255,
        fontSize: 8.5,
        fontStyle: "bold",
        valign: "middle",
      },
      alternateRowStyles: { fillColor: [247, 249, 252] },
      styles: {
        fontSize: 8,
        cellPadding: 2.6,
        overflow: "linebreak",
        valign: "top",
        lineColor: [222, 228, 238],
        textColor: [30, 41, 59],
      },
      tableWidth: contentWidth,
      columnStyles: {
        0: {
          cellWidth: 20,
          minCellWidth: 20,
          halign: "center",
          fontStyle: "bold",
          textColor: PDF_NAVY,
        },
        1: { cellWidth: 28 },
        2: { cellWidth: 52 },
        3: { cellWidth: contentWidth - 120 },
        4: { cellWidth: 20, minCellWidth: 20, halign: "center", fontStyle: "bold" },
      },
      didParseCell(data) {
        if (data.section === "head" && (data.column.index === 0 || data.column.index === 4)) {
          data.cell.styles.halign = "center";
        }
        if (data.section === "body" && data.column.index === 4) {
          data.cell.styles.textColor = PDF_ORANGE;
        }
      },
      head: [["Q#", "Pillar", "Question", "Submitted Answer", "Score"]],
      body: report.questionItems.map((item) => [
        `Q${item.questionNumber}`,
        toPdfSafeText(item.pillarTitle),
        toPdfSafeText(item.questionText),
        toPdfSafeText(item.submittedAnswer),
        toPdfSafeText(item.scoreLabel),
      ]),
    });
    y = getLastAutoTableY(doc, y) + 9;
  }

  // Section 3: Individual Improvement Plan (strictly derived from this employee's responses)
  y = ensurePdfSpace(doc, y, 36);
  y = drawPdfSectionHeading(doc, y, "3. Individual Improvement Plan", 44);

  const individualPlan = buildIndividualEmployeeImprovementPlan(report);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  const introLines = doc.splitTextToSize(
    toPdfSafeText(individualPlan.summaryMessage),
    contentWidth
  );
  y = ensurePdfSpace(doc, y, introLines.length * 4.5 + 4);
  doc.text(introLines, 14, y);
  y += introLines.length * 4.5 + 4;

  if (individualPlan.recommendations.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { top: 24, bottom: 20, left: 14, right: 14 },
      theme: "grid",
      showHead: "everyPage",
      rowPageBreak: "avoid",
      headStyles: {
        fillColor: PDF_NAVY,
        textColor: 255,
        fontSize: 8.5,
        fontStyle: "bold",
        valign: "middle",
      },
      styles: {
        fontSize: 8,
        cellPadding: 2.8,
        overflow: "linebreak",
        valign: "top",
        lineColor: [214, 222, 235],
        textColor: [30, 41, 59],
      },
      columnStyles: {
        0: { cellWidth: 16, halign: "center", fontStyle: "bold", textColor: PDF_NAVY },
        1: { cellWidth: 38, fontStyle: "bold", textColor: PDF_NAVY },
        2: { cellWidth: 48 },
        3: { cellWidth: contentWidth - 102 },
      },
      didParseCell(data) {
        if (data.section === "head" && data.column.index === 0) {
          data.cell.styles.halign = "center";
        }
        if (data.section === "body" && data.column.index === 0) {
          data.cell.styles.textColor = PDF_ORANGE;
        }
      },
      head: [["Priority", "Pillar & Performance", "Observed Focus", "Recommended Action"]],
      body: individualPlan.recommendations.map((rec) => [
        `#${rec.priorityOrder}`,
        toPdfSafeText(
          `${rec.pillarTitle}\n${
            rec.pillarScore !== null ? `${rec.pillarScore}% · ` : ""
          }${rec.performanceLabel}`
        ),
        toPdfSafeText(rec.focusSummary),
        toPdfSafeText(rec.recommendation),
      ]),
    });
  }

  applyBrandPdfChrome(
    doc,
    `${report.surveyTitle} — Individual Employee Report`,
    generatedAtLabel
  );

  return doc.output("arraybuffer");
}
