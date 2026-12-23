import { createHash } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ImprovementPlanQuestionInput,
  ImprovementPlanSubmissionInput,
  SurveyImprovementPlan,
  generateSurveyImprovementPlan,
} from "@/lib/survey-improvement-plan";
import { SURVEY_PASS_THRESHOLD } from "@/lib/survey-defaults";

interface MemoryCacheEntry {
  fingerprint: string;
  plan: SurveyImprovementPlan;
}

const MAX_CACHE_ENTRIES = 200;
const memoryCache = new Map<string, MemoryCacheEntry>();

export function buildImprovementPlanScopeKey(
  scopeFirmId: string | null,
  scopeLocationId: string | null
): string {
  if (scopeFirmId && scopeLocationId) {
    return `firm:${scopeFirmId}|loc:${scopeLocationId}`;
  }
  if (scopeFirmId) {
    return `firm:${scopeFirmId}`;
  }
  if (scopeLocationId) {
    return `loc:${scopeLocationId}`;
  }
  return "all";
}

export function computeImprovementPlanFingerprint(params: {
  surveyId: string;
  scopeKey: string;
  questions: readonly ImprovementPlanQuestionInput[];
  completedSubmissions: readonly (ImprovementPlanSubmissionInput & {
    submittedAt?: string;
  })[];
  organisationAverage: number | null;
}): string {
  const canonicalQuestions = params.questions.map((q) => ({
    id: q.id,
    text: q.question_text,
    type: q.question_type,
    options: Array.isArray(q.options) ? q.options : [],
  }));

  const canonicalSubmissions = params.completedSubmissions
    .filter((s) => s.isComplete)
    .map((s) => ({
      id: s.id,
      submittedAt: s.submittedAt ?? null,
      overallScore: s.overallScore,
      answers: s.rawAnswers.map((a) => ({
        qid: a.question_id ?? null,
        r: a.rating_value ?? null,
        o: a.selected_option ?? null,
        t: a.text_answer ?? null,
      })),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return createHash("sha256")
    .update(
      JSON.stringify({
        v: 3,
        passThreshold: SURVEY_PASS_THRESHOLD,
        surveyId: params.surveyId,
        scopeKey: params.scopeKey,
        organisationAverage: params.organisationAverage,
        questions: canonicalQuestions,
        completed: canonicalSubmissions,
      })
    )
    .digest("hex");
}

function setMemoryCache(key: string, entry: MemoryCacheEntry) {
  if (memoryCache.size >= MAX_CACHE_ENTRIES && !memoryCache.has(key)) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, entry);
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const msg = (error.message ?? "").toLowerCase();
  return msg.includes("survey_improvement_plans") && msg.includes("does not exist");
}

export async function getOrGenerateSurveyImprovementPlan(params: {
  supabase: SupabaseClient;
  surveyId: string;
  scopeFirmId: string | null;
  scopeLocationId: string | null;
  questions: readonly ImprovementPlanQuestionInput[];
  completedSubmissions: readonly (ImprovementPlanSubmissionInput & {
    submittedAt?: string;
  })[];
  organisationAverage: number | null;
  organisationPassed: boolean | null;
  passThreshold: number;
}): Promise<SurveyImprovementPlan> {
  const scopeKey = buildImprovementPlanScopeKey(
    params.scopeFirmId,
    params.scopeLocationId
  );
  const completedSubmissions = params.completedSubmissions.filter((s) => s.isComplete);
  const fingerprint = computeImprovementPlanFingerprint({
    surveyId: params.surveyId,
    scopeKey,
    questions: params.questions,
    completedSubmissions,
    organisationAverage: params.organisationAverage,
  });
  const cacheKey = `${params.surveyId}::${scopeKey}`;

  // 1. Reuse in-memory cache if completed responses & survey questions haven't changed
  const memHit = memoryCache.get(cacheKey);
  if (memHit && memHit.fingerprint === fingerprint) {
    return memHit.plan;
  }

  // 2. Reuse persisted plan from Supabase when available and up-to-date
  let dbCacheAvailable = true;
  try {
    const { data: persisted, error: selectErr } = await params.supabase
      .from("survey_improvement_plans")
      .select("response_fingerprint, plan_payload")
      .eq("survey_id", params.surveyId)
      .eq("scope_key", scopeKey)
      .maybeSingle();

    if (selectErr) {
      if (isMissingTableError(selectErr)) {
        dbCacheAvailable = false;
      }
    } else if (
      persisted &&
      persisted.response_fingerprint === fingerprint &&
      persisted.plan_payload &&
      typeof persisted.plan_payload === "object"
    ) {
      const hydrated = persisted.plan_payload as SurveyImprovementPlan;
      setMemoryCache(cacheKey, { fingerprint, plan: hydrated });
      return hydrated;
    }
  } catch {
    dbCacheAvailable = false;
  }

  // 3. Generate fresh plan strictly from completed responses
  const generated = generateSurveyImprovementPlan({
    questions: params.questions,
    completedSubmissions,
    organisationAverage: params.organisationAverage,
    organisationPassed: params.organisationPassed,
    passThreshold: params.passThreshold,
  });

  setMemoryCache(cacheKey, { fingerprint, plan: generated });

  if (dbCacheAvailable) {
    try {
      await params.supabase.from("survey_improvement_plans").upsert(
        {
          survey_id: params.surveyId,
          scope_key: scopeKey,
          firm_id: params.scopeFirmId,
          location_id: params.scopeLocationId,
          completed_count: generated.completedResponsesCount,
          response_fingerprint: fingerprint,
          overall_score: generated.organisationAverage,
          priority_level: generated.overallPriority ?? "none",
          plan_payload: generated,
          generated_at: generated.generatedAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "survey_id,scope_key" }
      );
    } catch {
      // Best-effort persistence: never block analytics/export if cache write fails
    }
  }

  return generated;
}
