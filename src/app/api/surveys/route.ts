import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import {
  ADMIN_ROLES,
  SUPER_ADMIN_ROLES,
  authorizeApiRoles,
  resolveAdminLocationId,
} from "@/lib/auth-utils";
import {
  SURVEY_TITLE_MAX_LENGTH,
  isValidUuid,
  normalizeSurveyQuestions,
} from "@/lib/survey-defaults";

// GET /api/surveys — list active surveys (super_admin sees all; firm/location admins see published)
export async function GET() {
  const auth = await authorizeApiRoles(ADMIN_ROLES);
  if (!auth.ok) return auth.response;

  let scopeFirmId: string | null = null;
  let scopeLocationId: string | null = null;

  if (auth.role !== "super_admin") {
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
    }
  }

  const supabase = createAdminSupabase();

  let surveyQuery = supabase
    .from("surveys")
    .select(
      `id, title, description, safety_class_id, status, is_active, created_at, updated_at,
       safety_classes:safety_class_id ( id, title )`
    )
    .eq("is_active", true)
    .order("created_at", { ascending: false });

  if (auth.role !== "super_admin") {
    surveyQuery = surveyQuery.eq("status", "published");
  }

  const { data: surveys, error } = await surveyQuery;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const surveyIds = (surveys ?? []).map((s: any) => s.id);
  const countMap: Record<string, number> = {};

  if (surveyIds.length > 0) {
    let respQuery = supabase
      .from("survey_responses")
      .select("survey_id")
      .in("survey_id", surveyIds);

    if (scopeFirmId) {
      respQuery = respQuery.eq("firm_id", scopeFirmId);
    }
    if (scopeLocationId) {
      respQuery = respQuery.eq("location_id", scopeLocationId);
    }

    const { data: responses } = await respQuery;
    for (const r of responses ?? []) {
      countMap[r.survey_id] = (countMap[r.survey_id] ?? 0) + 1;
    }
  }

  return NextResponse.json(
    (surveys ?? []).map((s: any) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      safetyClassId: s.safety_class_id,
      safetyClassTitle: s.safety_classes?.title ?? null,
      status: s.status,
      createdAt: s.created_at,
      updatedAt: s.updated_at,
      responseCount: countMap[s.id] ?? 0,
    }))
  );
}

// POST /api/surveys — create a new feedback survey (super_admin only)
export async function POST(req: NextRequest) {
  const auth = await authorizeApiRoles(
    SUPER_ADMIN_ROLES,
    "Only super admins can create surveys."
  );
  if (!auth.ok) return auth.response;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const description =
    typeof body?.description === "string" ? body.description.trim() || null : null;
  const safetyClassId =
    typeof body?.safetyClassId === "string" && body.safetyClassId.trim()
      ? body.safetyClassId.trim()
      : null;
  const status = body?.status === "published" ? "published" : "draft";

  if (!title) {
    return NextResponse.json({ error: "Survey title is required." }, { status: 400 });
  }
  if (title.length > SURVEY_TITLE_MAX_LENGTH) {
    return NextResponse.json(
      { error: `Survey title must be ${SURVEY_TITLE_MAX_LENGTH} characters or fewer.` },
      { status: 400 }
    );
  }

  const normalized = normalizeSurveyQuestions(body?.questions);
  if (!normalized.ok) {
    return NextResponse.json({ error: normalized.error }, { status: 400 });
  }

  const supabase = createAdminSupabase();

  if (safetyClassId) {
    if (!isValidUuid(safetyClassId)) {
      return NextResponse.json({ error: "Invalid safety class ID." }, { status: 400 });
    }
    const { data: sc } = await supabase
      .from("safety_classes")
      .select("id")
      .eq("id", safetyClassId)
      .eq("is_active", true)
      .maybeSingle();

    if (!sc) {
      return NextResponse.json(
        { error: "Selected safety class was not found or is inactive." },
        { status: 400 }
      );
    }
  }

  const { data: survey, error: surveyErr } = await supabase
    .from("surveys")
    .insert({
      title,
      description,
      safety_class_id: safetyClassId,
      status,
      is_active: true,
      created_by: auth.user.id,
    })
    .select("id, status")
    .single();

  if (surveyErr || !survey) {
    return NextResponse.json(
      { error: surveyErr?.message ?? "Failed to create survey." },
      { status: 500 }
    );
  }

  const questionRows = normalized.questions.map((q, idx) => ({
    survey_id: survey.id,
    question_text: q.question_text,
    question_type: q.question_type,
    is_required: q.is_required,
    options: q.options,
    order_index: idx,
  }));

  const { data: insertedQuestions, error: qErr } = await supabase
    .from("survey_questions")
    .insert(questionRows)
    .select("id, question_text, question_type, is_required, options, order_index")
    .order("order_index", { ascending: true });

  if (qErr) {
    await supabase.from("surveys").delete().eq("id", survey.id);
    return NextResponse.json({ error: qErr.message }, { status: 500 });
  }

  return NextResponse.json(
    { id: survey.id, status: survey.status, questions: insertedQuestions ?? [] },
    { status: 201 }
  );
}
