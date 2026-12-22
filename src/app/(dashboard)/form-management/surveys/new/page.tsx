import { createAdminSupabase } from "@/lib/supabase/admin";
import { requireSuperAdminPageAccess } from "@/lib/auth-utils";
import SurveyBuilder from "../_components/SurveyBuilder.client";

export const dynamic = "force-dynamic";

export default async function NewSurveyPage() {
  await requireSuperAdminPageAccess();

  const supabase = createAdminSupabase();

  const [
    { data: safetyClasses },
    { data: firms, error: firmsError },
    { data: locations },
  ] = await Promise.all([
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
    console.error("NewSurveyPage: failed to fetch firms:", firmsError.message);
  }

  return (
    <div className="container mx-auto py-6 px-4">
      <SurveyBuilder
        safetyClasses={safetyClasses ?? []}
        firms={firms ?? []}
        locations={locations ?? []}
      />
    </div>
  );
}
