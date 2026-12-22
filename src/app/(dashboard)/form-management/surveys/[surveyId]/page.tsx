import { notFound } from "next/navigation";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { requireSuperAdminPageAccess } from "@/lib/auth-utils";
import SurveyBuilder from "../_components/SurveyBuilder.client";
import type { SurveyQuestionType, SurveyStatus } from "@/lib/survey-defaults";

export const dynamic = "force-dynamic";

export default async function EditSurveyPage({
  params,
}: {
  params: Promise<{ surveyId: string }>;
}) {
  await requireSuperAdminPageAccess();

  const { surveyId } = await params;
  const supabase = createAdminSupabase();

  const [
    { data: survey },
    { data: safetyClasses },
    { data: firms, error: firmsError },
    { data: locations },
  ] = await Promise.all([
    supabase
      .from("surveys")
      .select(
        `id, title, description, safety_class_id, status, is_active,
           survey_questions ( id, question_text, question_type, is_required, options, order_index )`
      )
      .eq("id", surveyId)
      .eq("is_active", true)
      .maybeSingle(),
    supabase
      .from("safety_classes")
      .select("id, title, mode, type")
      .eq("is_active", true)
      .order("created_at", { ascending: false }),
    supabase.from("firms").select("id, name").order("name"),
    supabase
      .from("locations")
      .select("id, name, firm_id")
      .eq("is_active", true)
      .order("name"),
  ]);

  if (firmsError) {
    console.error("EditSurveyPage: failed to fetch firms:", firmsError.message);
  }

  if (!survey) {
    notFound();
  }

  type RawQuestionRow = {
    id: string;
    question_text: string;
    question_type: string;
    is_required: boolean | null;
    options: unknown;
    order_index: number | null;
  };

  const orderedQuestions = [...((survey.survey_questions ?? []) as RawQuestionRow[])]
    .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
    .map((q) => ({
      id: q.id,
      question_text: q.question_text,
      question_type: q.question_type as SurveyQuestionType,
      is_required: Boolean(q.is_required),
      options: Array.isArray(q.options) ? (q.options as string[]) : [],
      order_index: q.order_index ?? 0,
    }));

  return (
    <div className="container mx-auto py-6 px-4">
      <SurveyBuilder
        existingSurvey={{
          id: survey.id,
          title: survey.title,
          description: survey.description,
          safety_class_id: survey.safety_class_id,
          status: survey.status as SurveyStatus,
          survey_questions: orderedQuestions,
        }}
        safetyClasses={safetyClasses ?? []}
        firms={firms ?? []}
        locations={locations ?? []}
      />
    </div>
  );
}
