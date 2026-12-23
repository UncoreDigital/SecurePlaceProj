import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import {
  ADMIN_ROLES,
  authorizeApiRoles,
  resolveAdminLocationId,
} from "@/lib/auth-utils";
import {
  SURVEY_ACTIVE_PILLARS,
  SURVEY_OPTION_RANK_SCORES,
  evaluateEmployeePillarScores,
  evaluateOrganisationSurveyResult,
  findMatchingSnapshotItem,
  getRankedOptionScore,
  groupSurveyQuestionsByPillar,
  isValidUuid,
  resolveMultipleChoiceAnswerScore,
  roundSurveyScore,
} from "@/lib/survey-defaults";
import { getOrGenerateSurveyImprovementPlan } from "@/lib/survey-improvement-plan-cache";

// GET /api/surveys/[surveyId]/analytics?firmId=xxx&locationId=yyy
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ surveyId: string }> }
) {
  const auth = await authorizeApiRoles(ADMIN_ROLES);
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

  if (scopeLocationId && scopeFirmId) {
    const { data: scopedLoc, error: scopedLocErr } = await supabase
      .from("locations")
      .select("id, firm_id")
      .eq("id", scopeLocationId)
      .maybeSingle();

    if (scopedLocErr || !scopedLoc || scopedLoc.firm_id !== scopeFirmId) {
      return NextResponse.json(
        { error: "Not authorized to access the requested location." },
        { status: 403 }
      );
    }
  }

  const { data: survey, error: surveyErr } = await supabase
    .from("surveys")
    .select(
      `id, title, description, status, is_active, safety_class_id,
       safety_classes:safety_class_id ( id, title ),
       survey_questions ( id, question_text, question_type, is_required, options, order_index )`
    )
    .eq("id", surveyId)
    .eq("is_active", true)
    .maybeSingle();

  if (surveyErr || !survey) {
    return NextResponse.json({ error: "Survey not found" }, { status: 404 });
  }

  if (auth.role !== "super_admin" && survey.status !== "published") {
    return NextResponse.json({ error: "Survey is not published" }, { status: 403 });
  }

  let respQuery = supabase
    .from("survey_responses")
    .select(
      `id, employee_name, employee_email, firm_id, location_id, submitted_at, questions_snapshot,
       firms:firm_id ( name ),
       locations:location_id ( name ),
       survey_response_answers ( id, question_id, question_text, question_type, rating_value, selected_option, text_answer )`
    )
    .eq("survey_id", surveyId)
    .order("submitted_at", { ascending: false });

  if (scopeFirmId) respQuery = respQuery.eq("firm_id", scopeFirmId);
  if (scopeLocationId) respQuery = respQuery.eq("location_id", scopeLocationId);

  const { data: responses, error: respErr } = await respQuery;
  if (respErr) {
    return NextResponse.json({ error: respErr.message }, { status: 500 });
  }

  interface QuestionRow {
    id: string;
    question_text: string;
    question_type: string;
    is_required: boolean | null;
    options: unknown;
    order_index: number | null;
  }

  interface ResponseAnswerRow {
    id: string;
    question_id: string | null;
    question_text: string;
    question_type: string;
    rating_value: number | null;
    selected_option: string | null;
    text_answer: string | null;
  }

  interface SnapshotAnswer {
    questionId?: string | null;
    questionText: string;
    questionType: string;
    options?: unknown;
    ratingValue?: number | null;
    selectedOption?: string | null;
    textAnswer?: string | null;
    answerScore?: number | null;
  }

  interface ResponseRow {
    id: string;
    employee_name: string | null;
    employee_email: string | null;
    firm_id: string;
    location_id: string | null;
    submitted_at: string;
    questions_snapshot: SnapshotAnswer[] | null;
    firms: { name?: string | null } | { name?: string | null }[] | null;
    locations: { name?: string | null } | { name?: string | null }[] | null;
    survey_response_answers: ResponseAnswerRow[] | null;
  }

  const allResponses = (responses ?? []) as unknown as ResponseRow[];
  const questions = [...((survey.survey_questions ?? []) as QuestionRow[])].sort(
    (a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)
  );

  const pillarGroups = groupSurveyQuestionsByPillar(questions);
  const questionPillarById = new Map<string, { key: string; title: string }>();
  for (const group of pillarGroups) {
    for (const item of group.questions) {
      questionPillarById.set(item.question.id, {
        key: group.key,
        title: group.title,
      });
    }
  }
  const questionById = new Map<string, QuestionRow>(questions.map((q) => [q.id, q]));

  let totalRatingSum = 0;
  let totalRatingCount = 0;
  let positiveRatingCount = 0; // ratings >= 4

  let yesCountTotal = 0;
  let yesNoAnsweredTotal = 0;

  const extractName = (
    rel: { name?: string | null } | { name?: string | null }[] | null,
    fallback: string | null
  ) => (Array.isArray(rel) ? rel[0]?.name ?? fallback : rel?.name ?? fallback);

  const questionAnalytics = questions.map((q) => {
    const pillarInfo = questionPillarById.get(q.id) ?? null;
    const matchedAnswers: (ResponseAnswerRow & {
      employeeName: string;
      firmName: string;
      submittedAt: string;
      snapshot: SnapshotAnswer[] | null;
    })[] = [];
    for (const r of allResponses) {
      const ans = (r.survey_response_answers ?? []).find(
        (a) =>
          a.question_id === q.id ||
          (a.question_id === null &&
            a.question_text === q.question_text &&
            a.question_type === q.question_type)
      );
      if (ans) {
        matchedAnswers.push({
          ...ans,
          employeeName: r.employee_name || "Anonymous",
          firmName: extractName(r.firms, "Unknown") ?? "Unknown",
          submittedAt: r.submitted_at,
          snapshot: r.questions_snapshot ?? null,
        });
      }
    }

    if (q.question_type === "rating") {
      const ratingVals = matchedAnswers
        .map((a) => a.rating_value)
        .filter((v): v is number => typeof v === "number" && v >= 1 && v <= 5);

      const sum = ratingVals.reduce((acc, v) => acc + v, 0);
      const count = ratingVals.length;
      totalRatingSum += sum;
      totalRatingCount += count;
      positiveRatingCount += ratingVals.filter((v) => v >= 4).length;

      const distribution = [5, 4, 3, 2, 1].map((star) => {
        const starCount = ratingVals.filter((v) => v === star).length;
        return {
          rating: star,
          count: starCount,
          percentage: count > 0 ? Math.round((starCount / count) * 100) : 0,
        };
      });

      return {
        questionId: q.id,
        questionText: q.question_text,
        questionType: "rating" as const,
        isRequired: Boolean(q.is_required),
        pillarKey: pillarInfo?.key ?? null,
        pillarTitle: pillarInfo?.title ?? null,
        totalAnswered: count,
        avgRating: count > 0 ? Number((sum / count).toFixed(2)) : null,
        avgScore: null,
        distribution,
      };
    }

    if (q.question_type === "multiple_choice" || q.question_type === "yes_no") {
      const baseOptions: string[] =
        q.question_type === "yes_no"
          ? ["Yes", "No"]
          : Array.isArray(q.options)
            ? (q.options as string[])
            : [];

      const answered = matchedAnswers.filter((a) => Boolean(a.selected_option));
      const count = answered.length;

      if (q.question_type === "yes_no") {
        yesNoAnsweredTotal += count;
        yesCountTotal += answered.filter((a) => a.selected_option === "Yes").length;
      }

      let scoreSum = 0;
      let scoredCount = 0;
      if (q.question_type === "multiple_choice") {
        for (const a of answered) {
          const pts = resolveMultipleChoiceAnswerScore({
            question: q,
            selectedOption: a.selected_option,
            snapshotItem: findMatchingSnapshotItem(q, a.snapshot),
          });
          if (pts !== null) {
            scoreSum += pts;
            scoredCount++;
          }
        }
      }

      const optionStats = baseOptions.map((opt, optIdx) => {
        const rankScore =
          q.question_type === "multiple_choice" && baseOptions.length === 4
            ? SURVEY_OPTION_RANK_SCORES[optIdx]
            : null;
        const optCount = answered.filter((a) => {
          if (a.selected_option === opt) return true;
          if (rankScore !== null) {
            const pts = resolveMultipleChoiceAnswerScore({
              question: q,
              selectedOption: a.selected_option,
              snapshotItem: findMatchingSnapshotItem(q, a.snapshot),
            });
            return pts === rankScore;
          }
          return false;
        }).length;
        return {
          option: opt,
          count: optCount,
          percentage: count > 0 ? Math.round((optCount / count) * 100) : 0,
          points:
            q.question_type === "multiple_choice"
              ? getRankedOptionScore(baseOptions, opt)
              : null,
        };
      });

      return {
        questionId: q.id,
        questionText: q.question_text,
        questionType: q.question_type as "multiple_choice" | "yes_no",
        isRequired: Boolean(q.is_required),
        pillarKey: pillarInfo?.key ?? null,
        pillarTitle: pillarInfo?.title ?? null,
        totalAnswered: count,
        avgScore: scoredCount > 0 ? roundSurveyScore(scoreSum / scoredCount) : null,
        options: optionStats,
      };
    }

    // Written answers (text)
    const writtenResponses = matchedAnswers
      .filter((a) => typeof a.text_answer === "string" && a.text_answer.trim().length > 0)
      .map((a) => ({
        id: a.id,
        text: a.text_answer as string,
        employeeName: a.employeeName,
        firmName: a.firmName,
        submittedAt: a.submittedAt,
      }));

    return {
      questionId: q.id,
      questionText: q.question_text,
      questionType: "text" as const,
      isRequired: Boolean(q.is_required),
      pillarKey: pillarInfo?.key ?? null,
      pillarTitle: pillarInfo?.title ?? null,
      totalAnswered: writtenResponses.length,
      avgScore: null,
      writtenResponses,
    };
  });

  const rawAnswersByResponseId = new Map<
    string,
    { answers: ResponseAnswerRow[]; snapshot: SnapshotAnswer[] | null }
  >();

  const submissions = allResponses.map((r) => {
    const respAnswers = r.survey_response_answers ?? [];
    rawAnswersByResponseId.set(r.id, {
      answers: respAnswers,
      snapshot: r.questions_snapshot ?? null,
    });

    const rawAnswersList: SnapshotAnswer[] =
      Array.isArray(r.questions_snapshot) && r.questions_snapshot.length > 0
        ? r.questions_snapshot
        : respAnswers.map((a) => ({
            questionId: a.question_id,
            questionText: a.question_text,
            questionType: a.question_type,
            ratingValue: a.rating_value,
            selectedOption: a.selected_option,
            textAnswer: a.text_answer,
          }));

    const enrichedAnswers = rawAnswersList.map((a) => {
      const matchedQ =
        (a.questionId ? questionById.get(a.questionId) : undefined) ??
        questions.find(
          (q) =>
            q.question_text === a.questionText && q.question_type === a.questionType
        );
      const storedScore =
        typeof a.answerScore === "number" ? a.answerScore : null;
      const derivedScore =
        storedScore !== null
          ? storedScore
          : a.questionType === "multiple_choice"
            ? getRankedOptionScore(
                Array.isArray(a.options) && a.options.length === 4
                  ? a.options
                  : matchedQ?.options,
                a.selectedOption
              )
            : null;

      return {
        ...a,
        answerScore: derivedScore,
      };
    });

    const { isComplete, pillarScores, overallScore } = evaluateEmployeePillarScores(
      questions,
      respAnswers,
      r.questions_snapshot ?? null
    );

    return {
      id: r.id,
      employeeName: r.employee_name || "Anonymous",
      employeeEmail: r.employee_email || null,
      firmId: r.firm_id,
      firmName: extractName(r.firms, "Unknown") ?? "Unknown",
      locationName: extractName(r.locations, null),
      submittedAt: r.submitted_at,
      isComplete,
      overallScore,
      pillarScores,
      answers: enrichedAnswers,
    };
  });

  const completedSubmissions = submissions.filter((s) => s.isComplete);
  const completedResponsesCount = completedSubmissions.length;
  const incompleteResponsesCount = submissions.length - completedResponsesCount;

  const weightByKey = new Map<string, number>(
    SURVEY_ACTIVE_PILLARS.map((p) => [p.key, p.weightPercent])
  );

  const pillarAverages = pillarGroups.map((group) => {
    const scores = completedSubmissions
      .map((s) => s.pillarScores.find((p) => p.key === group.key)?.avgScore)
      .filter((v): v is number => typeof v === "number");

    return {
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

  const hasRankedScoring = questions.some(
    (q) =>
      q.question_type === "multiple_choice" &&
      Array.isArray(q.options) &&
      q.options.length === 4
  );

  const orgResult = evaluateOrganisationSurveyResult(submissions);
  const pillarWeightsConfigured =
    hasRankedScoring && pillarGroups.length === SURVEY_ACTIVE_PILLARS.length;

  const organisationAverage = pillarWeightsConfigured
    ? orgResult.organisationAverage
    : null;
  const organisationPassed = pillarWeightsConfigured ? orgResult.passed : null;

  const improvementPlan = await getOrGenerateSurveyImprovementPlan({
    supabase,
    surveyId,
    scopeFirmId,
    scopeLocationId,
    questions,
    completedSubmissions: completedSubmissions.map((s) => {
      const entry = rawAnswersByResponseId.get(s.id);
      return {
        id: s.id,
        submittedAt: s.submittedAt,
        isComplete: s.isComplete,
        overallScore: s.overallScore,
        pillarScores: s.pillarScores,
        rawAnswers: entry?.answers ?? [],
        questionsSnapshot: entry?.snapshot ?? null,
      };
    }),
    organisationAverage,
    organisationPassed,
    passThreshold: orgResult.passThreshold,
  });

  const safetyClassRel = survey.safety_classes as
    | { title?: string | null }
    | { title?: string | null }[]
    | null;
  const safetyClassTitle = Array.isArray(safetyClassRel)
    ? safetyClassRel[0]?.title ?? null
    : safetyClassRel?.title ?? null;

  return NextResponse.json({
    surveyId: survey.id,
    title: survey.title,
    description: survey.description,
    status: survey.status,
    safetyClassTitle,
    totalResponses: allResponses.length,
    completedResponsesCount,
    incompleteResponsesCount,
    hasRankedScoring,
    pillarWeightsConfigured,
    organisationAverage,
    organisationPassed,
    passThreshold: orgResult.passThreshold,
    pillarAverages,
    improvementPlan,
    overallAvgRating:
      totalRatingCount > 0 ? Number((totalRatingSum / totalRatingCount).toFixed(2)) : null,
    positiveSatisfactionPercent:
      totalRatingCount > 0
        ? Math.round((positiveRatingCount / totalRatingCount) * 100)
        : null,
    yesRatePercent:
      yesNoAnsweredTotal > 0
        ? Math.round((yesCountTotal / yesNoAnsweredTotal) * 100)
        : null,
    questionAnalytics,
    submissions,
  });
}
