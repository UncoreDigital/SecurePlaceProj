import { revalidatePath } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import SafetyClassesClient from "./SafetyClasses.client";
import { SafetyClass } from "./types";
import { Suspense } from "react";
import { AdminGuard } from "@/components/AuthGuard";
import { requireAdminAction, requireAdminPageAccess } from "@/lib/auth-utils";

// Use dynamic rendering so user context is available
export const dynamic = 'force-dynamic';

// Simple function to get safety classes (NO CACHE)
async function getSafetyClasses(): Promise<SafetyClass[]> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  try {
    const startTime = Date.now();

    let query = supabase
      .from("safety_classes")
      .select(`
        id,
        title,
        duration_minutes,
        is_required,
        thumbnail_url,
        type,
        mode,
        created_at,
        description,
        video_url,
        is_active,
        updated_at,
        firm_id
      `)
      .eq("is_active", true)
      .order("created_at", { ascending: false })
      .limit(20);

    const { data: safetyClasses, error } = await query;
    const queryTime = Date.now() - startTime;

    if (error) {
      console.error("Error fetching safety classes:", error);
      throw new Error(`Failed to fetch safety classes: ${error.message}`);
    }

    console.log(`✅ Fetched ${safetyClasses?.length || 0} safety classes in ${queryTime}ms`);

    if (queryTime > 1000) {
      console.warn(`⚠️ Slow query detected: ${queryTime}ms for safety classes`);
    }

    return safetyClasses || [];
  } catch (error) {
    console.error("Unexpected error in getSafetyClasses:", error);
    return [];
  }
}

// Server action to create a new safety class — returns the new class ID
export async function createSafetyClass(formData: FormData): Promise<{ id: string }> {
  "use server";
  await requireAdminAction();

  const title = String(formData.get("title") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const videoUrl = String(formData.get("videoUrl") || "").trim();
  const duration = parseInt(String(formData.get("duration") || "0"));
  const isRequired = String(formData.get("isRequired") || "") === "on";
  const thumbnailUrl = String(formData.get("thumbnailUrl") || "").trim();
  const type = String(formData.get("type") || "Safety Class").trim();
  const mode = String(formData.get("mode") || "Remote").trim();

  if (!title || !description || !videoUrl || duration <= 0) {
    throw new Error("Please fill in all required fields");
  }

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const { data: newClass, error } = await admin
    .from("safety_classes")
    .insert({
      firm_id: null,
      title,
      description,
      video_url: videoUrl,
      duration_minutes: duration,
      is_required: isRequired,
      thumbnail_url: thumbnailUrl || null,
      type: type as "Safety Class" | "Drill",
      mode: mode as "Remote" | "InPerson",
    })
    .select("id")
    .single();

  if (error || !newClass) {
    console.error("Error creating safety class:", error);
    throw new Error("Failed to create safety class");
  }

  revalidatePath("/safety-classes");
  return { id: newClass.id };
}

// Server action to update an existing safety class — returns the class ID
export async function updateSafetyClass(formData: FormData): Promise<{ id: string }> {
  "use server";
  await requireAdminAction();

  const id = String(formData.get("id") || "").trim();
  const title = String(formData.get("title") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const videoUrl = String(formData.get("videoUrl") || "").trim();
  const duration = parseInt(String(formData.get("duration") || "0"));
  const isRequired = String(formData.get("isRequired") || "") === "on";
  const thumbnailUrl = String(formData.get("thumbnailUrl") || "").trim();
  const type = String(formData.get("type") || "Safety Class").trim();
  const mode = String(formData.get("mode") || "Remote").trim();

  if (!id || !title || !description || !videoUrl || duration <= 0) {
    throw new Error("Please fill in all required fields");
  }

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const { error } = await admin.from("safety_classes").update({
    title,
    description,
    video_url: videoUrl,
    duration_minutes: duration,
    is_required: isRequired,
    thumbnail_url: thumbnailUrl || null,
    type: type as "Safety Class" | "Drill",
    mode: mode as "Remote" | "InPerson",
  }).eq("id", id);

  if (error) {
    console.error("Error updating safety class:", error);
    throw new Error("Failed to update safety class");
  }

  revalidatePath("/safety-classes");
  return { id };
}

// Loading spinner component
function LoadingSpinner() {
  return (
    <div className="container mx-auto flex items-center justify-center min-h-screen">
      <div className="flex flex-col items-center">
        <img src="/loadingImg.svg" alt="Loading..." className="h-16 w-16" />
        <p className="mt-2 text-gray-600 text-lg">Loading Safety Classes...</p>
      </div>
    </div>
  );
}

// Main component that loads data
async function SafetyClassesContent({
  searchParams,
}: {
  searchParams?: Promise<{ category?: string; type?: string }>;
}) {
  await requireAdminPageAccess();
  // searchParams is a Promise in Next 15; reading it synchronously threw the
  // sync-dynamic-apis error on every request to this page.
  const sp = await searchParams;
  const category = sp?.category ?? "all";
  const type = sp?.type ?? "remote";

  const safetyClasses = await getSafetyClasses();

  return (
    <div className="container mx-auto">
      <SafetyClassesClient
        safetyClasses={safetyClasses}
        initialCategory={category}
        initialType={type}
        isSuperAdmin={true} // Will be controlled by AdminGuard
        createSafetyClass={createSafetyClass}
        updateSafetyClass={updateSafetyClass}
      />
    </div>
  );
}

export default function SafetyClassesPage({
  searchParams,
}: {
  searchParams?: Promise<{ category?: string; type?: string }>;
}) {
  // AdminGuard already allows exactly these three roles, so passing them again
  // was ignored at runtime and only failed the type check.
  return (
    <AdminGuard>
      <Suspense fallback={<LoadingSpinner />}>
        <SafetyClassesContent searchParams={searchParams} />
      </Suspense>
    </AdminGuard>
  );
}
