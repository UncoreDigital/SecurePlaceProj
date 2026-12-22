import { redirect } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { createServerSupabase } from "@/lib/supabase/server";
import Link from "next/link";
import { ChartNoAxesColumn, FileText } from "lucide-react";

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

async function requireFirmAdmin() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/");

  const { data: me } = await supabase
    .from("user_profiles")
    .select("role, firm_id")
    .eq("id", user.id)
    .single();

  if (!me || (me.role !== "firm_admin" && me.role !== "super_admin")) {
    redirect(me?.role === "website_admin" ? "/website" : "/safety-classes");
  }

  return { role: me.role as string, firmId: me.firm_id as string | null };
}

import { getServerAuthContext, resolveAdminLocationId } from "@/lib/auth-utils";

export default async function FormAnalyticsPage() {
  const me = await requireFirmAdmin();
  const authCtx = await getServerAuthContext();

  const supabase = adminClient();

  // Fetch all safety classes that have an active form
  const { data: forms } = await supabase
    .from("class_forms")
    .select(`
      id, title, pass_score,
      safety_classes (id, title, mode, type)
    `)
    .eq("is_active", true);

  // For each form, get the submission count filtered by this firm
  const firmId = me.firmId;

  // Also fetch published active feedback surveys + response counts scoped to this firm/location
  const { data: publishedSurveys } = await supabase
    .from("surveys")
    .select(
      `id, title, description,
       safety_classes:safety_class_id ( title )`
    )
    .eq("status", "published")
    .eq("is_active", true)
    .order("created_at", { ascending: false });

  const surveyIds = (publishedSurveys ?? []).map((s: any) => s.id);
  const surveyCountMap: Record<string, number> = {};
  if (surveyIds.length > 0) {
    let sRespQuery = supabase
      .from("survey_responses")
      .select("survey_id")
      .in("survey_id", surveyIds);

    if (firmId) {
      sRespQuery = sRespQuery.eq("firm_id", firmId);
    }
    if (authCtx.authenticated) {
      const locId = await resolveAdminLocationId(authCtx.user.id, authCtx.profile);
      if (locId) {
        sRespQuery = sRespQuery.eq("location_id", locId);
      }
    }

    const { data: surveyResponses } = await sRespQuery;
    for (const sr of surveyResponses ?? []) {
      surveyCountMap[sr.survey_id] = (surveyCountMap[sr.survey_id] ?? 0) + 1;
    }
  }

  const surveyList = (publishedSurveys ?? []).map((s: any) => ({
    id: s.id as string,
    title: s.title as string,
    description: (s.description as string | null) ?? null,
    safetyClassTitle: (s.safety_classes?.title as string | null) ?? null,
    responseCount: surveyCountMap[s.id] ?? 0,
  }));

  const formIds = (forms ?? []).map((f) => f.id);
  let responseCounts: Record<string, { total: number; passed: number }> = {};

  if (formIds.length > 0 && firmId) {
    const { data: responses } = await supabase
      .from("form_responses")
      .select("form_id, passed")
      .in("form_id", formIds)
      .eq("firm_id", firmId);

    for (const r of responses ?? []) {
      if (!responseCounts[r.form_id]) responseCounts[r.form_id] = { total: 0, passed: 0 };
      responseCounts[r.form_id].total++;
      if (r.passed) responseCounts[r.form_id].passed++;
    }
  }

  const formList = (forms ?? []).map((f) => ({
    formId: f.id,
    formTitle: f.title,
    passScore: f.pass_score,
    safetyClass: (f.safety_classes as any),
    stats: responseCounts[f.id] ?? { total: 0, passed: 0 },
  }));

  return (
    <div className="container mx-auto py-6 px-4">
      {/* Header */}
      <div className="mb-6">
        <nav className="text-sm text-gray-500 mb-1">Home &gt; Form Analytics</nav>
        <h1 className="text-3xl font-bold text-brand-blue flex items-center gap-2">
          <ChartNoAxesColumn className="h-7 w-7" /> Form Analytics
        </h1>
        <p className="text-gray-500 text-sm mt-1">View assessment results for your company</p>
      </div>

      {formList.length === 0 ? (
        <div className="text-center py-20">
          <FileText className="h-12 w-12 mx-auto mb-3 text-gray-300" />
          <p className="text-lg font-medium text-gray-600">No forms available yet</p>
          <p className="text-sm text-gray-400 mt-1">Forms will appear here once they are published for safety classes.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {formList.map((item) => {
            const passRate = item.stats.total > 0
              ? Math.round((item.stats.passed / item.stats.total) * 100)
              : null;

            return (
              <Link
                key={item.formId}
                href={`/safety-classes/${item.safetyClass?.id}/analytics`}
                className="block group"
              >
                <div className="bg-white border rounded-xl p-5 hover:shadow-md transition-shadow hover:border-brand-blue/30 h-full flex flex-col">
                  <div className="flex items-start justify-between mb-3">
                    <div className="h-10 w-10 bg-blue-50 rounded-lg flex items-center justify-center flex-shrink-0">
                      <ChartNoAxesColumn className="h-5 w-5 text-brand-blue" />
                    </div>
                    <span className="text-xs text-gray-400 bg-gray-50 px-2 py-1 rounded-full">
                      {item.safetyClass?.mode === "InPerson" ? "In-Person" : item.safetyClass?.mode}
                    </span>
                  </div>

                  <p className="font-semibold text-gray-800 text-sm leading-snug mb-1 group-hover:text-brand-blue transition-colors">
                    {item.safetyClass?.title ?? "Unknown Class"}
                  </p>
                  <p className="text-xs text-gray-400 mb-4">{item.formTitle}</p>

                  <div className="mt-auto grid grid-cols-3 gap-2 text-center">
                    <div className="bg-gray-50 rounded-lg py-2">
                      <p className="text-lg font-bold text-gray-800">{item.stats.total}</p>
                      <p className="text-xs text-gray-400">Responses</p>
                    </div>
                    <div className="bg-green-50 rounded-lg py-2">
                      <p className="text-lg font-bold text-green-700">{item.stats.passed}</p>
                      <p className="text-xs text-gray-400">Passed</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg py-2">
                      <p className="text-lg font-bold text-gray-700">
                        {passRate !== null ? `${passRate}%` : "—"}
                      </p>
                      <p className="text-xs text-gray-400">Pass Rate</p>
                    </div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {/* Employee Feedback Surveys */}
      {surveyList.length > 0 && (
        <div className="mt-10">
          <div className="mb-4">
            <h2 className="text-xl font-bold text-brand-blue">
              Employee Feedback Surveys
            </h2>
            <p className="text-sm text-gray-500">
              Session, training programme, and awareness event feedback collected from your
              employees
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {surveyList.map((survey) => (
              <Link
                key={survey.id}
                href={`/form-management/surveys/${survey.id}/analytics`}
                className="block group"
              >
                <div className="bg-white border rounded-xl p-5 hover:shadow-md transition-shadow hover:border-brand-blue/30 h-full flex flex-col">
                  <div className="flex items-start justify-between mb-3">
                    <div className="h-10 w-10 bg-blue-50 rounded-lg flex items-center justify-center flex-shrink-0">
                      <ChartNoAxesColumn className="h-5 w-5 text-brand-blue" />
                    </div>
                    <span className="text-xs text-green-700 bg-green-50 px-2 py-1 rounded-full">
                      Survey
                    </span>
                  </div>

                  <p className="font-semibold text-gray-800 text-sm leading-snug mb-1 group-hover:text-brand-blue transition-colors">
                    {survey.title}
                  </p>
                  <p className="text-xs text-gray-400 mb-4 line-clamp-2">
                    {survey.safetyClassTitle || survey.description || "Employee Feedback"}
                  </p>

                  <div className="mt-auto bg-gray-50 rounded-lg py-2 px-3 flex items-center justify-between">
                    <span className="text-xs text-gray-500">Responses</span>
                    <span className="text-lg font-bold text-gray-800">
                      {survey.responseCount}
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
