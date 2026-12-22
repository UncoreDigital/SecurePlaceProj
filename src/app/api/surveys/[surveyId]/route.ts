import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { SUPER_ADMIN_ROLES, authorizeApiRoles } from "@/lib/auth-utils";
import {
  SURVEY_TITLE_MAX_LENGTH,
  isValidUuid,
  normalizeSurveyQuestions,
} from "@/lib/survey-defaults";

// GET /api/surveys/[surveyId] — fetch survey + questions for editing (super_admin only)
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ surveyId: string }> }
) {
  const auth = await authorizeApiRoles(
    SUPER_ADMIN_ROLES,
    "Only super admins can manage surveys."
  );
  if (!auth.ok) return auth.response;

  const { surveyId } = await params;
  if (!isValidUuid(surveyId)) {
    return NextResponse.json({ error: "Invalid survey ID." }, { status: 400 });
  }

  const supabase = createAdminSupabase();

  const { data: survey, error } = await supabase
    .from("surveys")
    .select(
      `id, title, description, safety_class_id, status, is_active, created_at, updated_at,
       survey_questions ( id, question_text, question_type, is_required, options, order_index )`
    )
    .eq("id", surveyId)
    .eq("is_active", true)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!survey) {
    return NextResponse.json({ error: "Survey not found" }, { status: 404 });
  }

  const questions = [...(survey.survey_questions ?? [])].sort(
    (a: any, b: any) => (a.order_index ?? 0) - (b.order_index ?? 0)
  );

  return NextResponse.json({
    ...survey,
    survey_questions: questions,
  });
}

// PATCH /api/surveys/[surveyId] — update survey details, status, and questions (super_admin only)
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ surveyId: string }> }
) {
  const auth = await authorizeApiRoles(
    SUPER_ADMIN_ROLES,
    "Only super admins can update surveys."
  );
  if (!auth.ok) return auth.response;

  const { surveyId } = await params;
  if (!isValidUuid(surveyId)) {
    return NextResponse.json({ error: "Invalid survey ID." }, { status: 400 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const supabase = createAdminSupabase();

  let nextTitle: string | null = null;
  if (body?.title !== undefined) {
    if (typeof body.title !== "string" || !body.title.trim()) {
      return NextResponse.json({ error: "Survey title is required." }, { status: 400 });
    }
    const trimmed = body.title.trim();
    if (trimmed.length > SURVEY_TITLE_MAX_LENGTH) {
      return NextResponse.json(
        { error: `Survey title must be ${SURVEY_TITLE_MAX_LENGTH} characters or fewer.` },
        { status: 400 }
      );
    }
    nextTitle = trimmed;
  }

  const updateDescription = body?.description !== undefined;
  const nextDescription =
    updateDescription && typeof body.description === "string"
      ? body.description.trim() || null
      : null;

  const updateSafetyClassId = body?.safetyClassId !== undefined;
  let nextSafetyClassId: string | null = null;
  if (updateSafetyClassId) {
    const rawScId =
      typeof body.safetyClassId === "string" ? body.safetyClassId.trim() : "";
    if (rawScId) {
      if (!isValidUuid(rawScId)) {
        return NextResponse.json({ error: "Invalid safety class ID." }, { status: 400 });
      }
      const { data: sc } = await supabase
        .from("safety_classes")
        .select("id")
        .eq("id", rawScId)
        .eq("is_active", true)
        .maybeSingle();
      if (!sc) {
        return NextResponse.json(
          { error: "Selected safety class was not found or is inactive." },
          { status: 400 }
        );
      }
      nextSafetyClassId = rawScId;
    }
  }

  let nextStatus: "draft" | "published" | null = null;
  if (body?.status !== undefined) {
    if (body.status !== "draft" && body.status !== "published") {
      return NextResponse.json({ error: "Invalid survey status." }, { status: 400 });
    }
    nextStatus = body.status;
  }

  let nextQuestionsPayload: any[] | null = null;
  if (body?.questions !== undefined) {
    const normalized = normalizeSurveyQuestions(body.questions);
    if (!normalized.ok) {
      return NextResponse.json({ error: normalized.error }, { status: 400 });
    }
    nextQuestionsPayload = normalized.questions.map((q, idx) => ({
      ...(q.id ? { id: q.id } : {}),
      question_text: q.question_text,
      question_type: q.question_type,
      is_required: q.is_required,
      options: q.options,
      order_index: idx,
    }));
  }

  const { data: savedRows, error: rpcErr } = await supabase.rpc(
    "save_survey_with_questions",
    {
      p_survey_id: surveyId,
      p_title: nextTitle,
      p_description: nextDescription,
      p_update_description: updateDescription,
      p_safety_class_id: nextSafetyClassId,
      p_update_safety_class_id: updateSafetyClassId,
      p_status: nextStatus,
      p_questions: nextQuestionsPayload,
    }
  );

  if (rpcErr) {
    if (rpcErr.code === "P0002") {
      return NextResponse.json({ error: "Survey not found" }, { status: 404 });
    }
    if (rpcErr.code === "22023") {
      return NextResponse.json({ error: rpcErr.message }, { status: 400 });
    }
    return NextResponse.json({ error: rpcErr.message }, { status: 500 });
  }

  const saved = Array.isArray(savedRows) ? savedRows[0] : savedRows;
  if (!saved) {
    return NextResponse.json({ error: "Survey not found" }, { status: 404 });
  }

  return NextResponse.json({
    id: saved.id,
    status: saved.status,
    questions: saved.questions ?? [],
  });
}

// DELETE /api/surveys/[surveyId] — deactivate survey (super_admin only)
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ surveyId: string }> }
) {
  const auth = await authorizeApiRoles(
    SUPER_ADMIN_ROLES,
    "Only super admins can delete surveys."
  );
  if (!auth.ok) return auth.response;

  const { surveyId } = await params;
  if (!isValidUuid(surveyId)) {
    return NextResponse.json({ error: "Invalid survey ID." }, { status: 400 });
  }
  const supabase = createAdminSupabase();

  const { data, error } = await supabase
    .from("surveys")
    .update({ is_active: false })
    .eq("id", surveyId)
    .eq("is_active", true)
    .select("id")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Survey not found" }, { status: 404 });
  }

  return NextResponse.json({ id: data.id });
}
