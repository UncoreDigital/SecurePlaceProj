import { notFound } from "next/navigation";
import { createAdminSupabase } from "@/lib/supabase/admin";
import SurveyPageClient from "./SurveyPage.client";
import { isValidUuid, type SurveyQuestionType } from "@/lib/survey-defaults";

export const dynamic = "force-dynamic";

export default async function PublicSurveyPage({
  params,
  searchParams,
}: {
  params: Promise<{ surveyId: string }>;
  searchParams: Promise<{ firmId?: string; locationId?: string }>;
}) {
  const { surveyId } = await params;
  if (!isValidUuid(surveyId)) {
    notFound();
  }

  const sp = await searchParams;
  const firmId = typeof sp?.firmId === "string" ? sp.firmId.trim() : "";
  const locationId = typeof sp?.locationId === "string" ? sp.locationId.trim() : "";

  const supabase = createAdminSupabase();

  const { data: survey } = await supabase
    .from("surveys")
    .select(
      `id, title, description, status, is_active,
       safety_classes:safety_class_id ( title ),
       survey_questions ( id, question_text, question_type, is_required, options, order_index )`
    )
    .eq("id", surveyId)
    .eq("status", "published")
    .eq("is_active", true)
    .maybeSingle();

  if (!survey) {
    notFound();
  }

  if (!firmId) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-xl border shadow-sm p-6 text-center space-y-2">
          <h1 className="text-xl font-bold text-brand-blue">Company Link Required</h1>
          <p className="text-sm text-gray-600">
            Please open the full survey link shared by your organisation (including your
            company identifier).
          </p>
        </div>
      </div>
    );
  }

  if (!isValidUuid(firmId)) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-xl border shadow-sm p-6 text-center space-y-2">
          <h1 className="text-xl font-bold text-brand-blue">Invalid Company Link</h1>
          <p className="text-sm text-gray-600">
            This survey link contains an invalid company identifier. Please request an
            updated link from your administrator.
          </p>
        </div>
      </div>
    );
  }

  const { data: firm, error: firmErr } = await supabase
    .from("firms")
    .select("id, name")
    .eq("id", firmId)
    .maybeSingle();

  if (firmErr) {
    console.error("PublicSurveyPage: failed to fetch firm:", firmErr.message);
  }

  if (!firm) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-xl border shadow-sm p-6 text-center space-y-2">
          <h1 className="text-xl font-bold text-brand-blue">Company Not Found</h1>
          <p className="text-sm text-gray-600">
            This survey link does not match an active company. Please request an updated
            link from your administrator.
          </p>
        </div>
      </div>
    );
  }

  let location: { id: string; name: string } | null = null;
  if (locationId) {
    if (!isValidUuid(locationId)) {
      return (
        <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-xl border shadow-sm p-6 text-center space-y-2">
            <h1 className="text-xl font-bold text-brand-blue">Invalid Location Link</h1>
            <p className="text-sm text-gray-600">
              The location specified in this survey link is invalid.
            </p>
          </div>
        </div>
      );
    }

    const { data: loc } = await supabase
      .from("locations")
      .select("id, name")
      .eq("id", locationId)
      .eq("firm_id", firmId)
      .eq("is_active", true)
      .maybeSingle();

    if (!loc) {
      return (
        <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-xl border shadow-sm p-6 text-center space-y-2">
            <h1 className="text-xl font-bold text-brand-blue">Invalid Location Link</h1>
            <p className="text-sm text-gray-600">
              The location specified in this survey link is not valid for {firm.name}.
            </p>
          </div>
        </div>
      );
    }
    location = loc;
  }

  type RawPublicQuestion = {
    id: string;
    question_text: string;
    question_type: string;
    is_required: boolean | null;
    options: unknown;
    order_index: number | null;
  };

  const orderedQuestions = [...((survey.survey_questions ?? []) as RawPublicQuestion[])]
    .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
    .map((q) => ({
      id: q.id,
      question_text: q.question_text,
      question_type: q.question_type as SurveyQuestionType,
      is_required: Boolean(q.is_required),
      options: Array.isArray(q.options) ? (q.options as string[]) : [],
    }));

  const rawSafetyClass = survey.safety_classes as
    | { title: string | null }
    | { title: string | null }[]
    | null;
  const safetyClassTitle = Array.isArray(rawSafetyClass)
    ? rawSafetyClass[0]?.title ?? null
    : rawSafetyClass?.title ?? null;

  return (
    <SurveyPageClient
      survey={{
        id: survey.id,
        title: survey.title,
        description: survey.description,
        safetyClassTitle,
      }}
      firm={firm}
      location={location}
      questions={orderedQuestions}
    />
  );
}
