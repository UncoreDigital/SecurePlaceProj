import { notFound } from "next/navigation";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { requireAdminPageAccess, resolveAdminLocationId } from "@/lib/auth-utils";
import SurveyAnalyticsClient from "./SurveyAnalytics.client";

export const dynamic = "force-dynamic";

export default async function SurveyAnalyticsPage({
  params,
}: {
  params: Promise<{ surveyId: string }>;
}) {
  const auth = await requireAdminPageAccess();
  const { surveyId } = await params;

  const supabase = createAdminSupabase();

  const { data: survey } = await supabase
    .from("surveys")
    .select("id, status, is_active")
    .eq("id", surveyId)
    .eq("is_active", true)
    .maybeSingle();

  if (!survey) {
    notFound();
  }

  if (auth.role !== "super_admin" && survey.status !== "published") {
    notFound();
  }

  const defaultLocationId = await resolveAdminLocationId(auth.user.id, auth.profile);

  let firms: { id: string; name: string }[] = [];
  if (auth.role === "super_admin") {
    const { data, error: firmsError } = await supabase
      .from("firms")
      .select("id, name")
      .order("name");
    if (firmsError) {
      console.error("SurveyAnalyticsPage: failed to fetch firms:", firmsError.message);
    }
    firms = data ?? [];
  }

  return (
    <div className="container mx-auto py-6 px-4">
      <SurveyAnalyticsClient
        surveyId={surveyId}
        userRole={auth.role}
        defaultFirmId={auth.profile.firm_id}
        defaultLocationId={defaultLocationId}
        firms={firms}
      />
    </div>
  );
}
