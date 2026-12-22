import { redirect } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { createServerSupabase } from "@/lib/supabase/server";
import FormManagementClient from "./FormManagementClient";

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

async function requireSuperAdmin() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/");

  const { data: me } = await supabase
    .from("user_profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!me || me.role !== "super_admin") {
    redirect(me?.role === "website_admin" ? "/website" : "/safety-classes");
  }
}

export default async function FormManagementPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  await requireSuperAdmin();
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const tab = resolvedSearchParams?.tab;

  const supabase = adminClient();

  // Fetch all active safety classes
  const { data: safetyClasses } = await supabase
    .from("safety_classes")
    .select("id, title, mode, type, is_active")
    .eq("is_active", true)
    .order("created_at", { ascending: false });

  // Fetch all active forms (to know which classes already have a form)
  const { data: forms } = await supabase
    .from("class_forms")
    .select("id, safety_class_id, title, pass_score, is_active")
    .eq("is_active", true);

  // Fetch active feedback surveys + firms (safe if migration has not run yet)
  const [{ data: surveys }, { data: firms, error: firmsError }] = await Promise.all([
    supabase
      .from("surveys")
      .select(
        `id, title, description, status, created_at,
         safety_classes:safety_class_id ( title )`
      )
      .eq("is_active", true)
      .order("created_at", { ascending: false }),
    supabase.from("firms").select("id, name").order("name"),
  ]);

  if (firmsError) {
    console.error("FormManagementPage: failed to fetch firms:", firmsError.message);
  }

  type SurveyQueryRow = {
    id: string;
    title: string;
    description: string | null;
    status: string;
    created_at: string;
    safety_classes: { title: string | null } | { title: string | null }[] | null;
  };

  const surveyList = (surveys ?? []) as SurveyQueryRow[];
  const surveyIds = surveyList.map((s) => s.id);
  const surveyResponseCounts: Record<string, number> = {};
  if (surveyIds.length > 0) {
    const { data: surveyResponses } = await supabase
      .from("survey_responses")
      .select("survey_id")
      .in("survey_id", surveyIds);

    for (const r of surveyResponses ?? []) {
      surveyResponseCounts[r.survey_id] =
        (surveyResponseCounts[r.survey_id] ?? 0) + 1;
    }
  }

  const mappedSurveys = surveyList.map((s) => {
    const scTitle = Array.isArray(s.safety_classes)
      ? s.safety_classes[0]?.title ?? null
      : s.safety_classes?.title ?? null;
    return {
      id: s.id,
      title: s.title,
      description: s.description ?? null,
      safetyClassTitle: scTitle,
      status: (s.status === "published" ? "published" : "draft") as "draft" | "published",
      createdAt: s.created_at,
      responseCount: surveyResponseCounts[s.id] ?? 0,
    };
  });

  const formBySafetyClassId = Object.fromEntries(
    (forms ?? []).map((f) => [f.safety_class_id, f])
  );

  const classesWithFormStatus = (safetyClasses ?? []).map((sc) => ({
    ...sc,
    form: formBySafetyClassId[sc.id] ?? null,
  }));

  return (
    <div className="container mx-auto py-6 px-4">
      <FormManagementClient
        classes={classesWithFormStatus}
        surveys={mappedSurveys}
        firms={firms ?? []}
        initialTab={tab === "surveys" ? "surveys" : "forms"}
      />
    </div>
  );
}
