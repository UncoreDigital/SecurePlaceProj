import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { getRankedOptionScore, isValidUuid } from "@/lib/survey-defaults";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface IncomingAnswer {
  rating?: unknown;
  option?: unknown;
  text?: unknown;
}

// POST /api/surveys/[surveyId]/submit — public employee survey submission
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ surveyId: string }> }
) {
  const { surveyId } = await params;
  if (!isValidUuid(surveyId)) {
    return NextResponse.json(
      { error: "Survey not found or not currently accepting responses." },
      { status: 404 }
    );
  }

  interface SubmitSurveyBody {
    firmId?: unknown;
    locationId?: unknown;
    employeeName?: unknown;
    employeeEmail?: unknown;
    answers?: unknown;
  }

  let body: SubmitSurveyBody;
  try {
    body = (await req.json()) as SubmitSurveyBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const firmId = typeof body?.firmId === "string" ? body.firmId.trim() : "";
  const locationId =
    typeof body?.locationId === "string" && body.locationId.trim()
      ? body.locationId.trim()
      : null;
  const employeeName =
    typeof body?.employeeName === "string" ? body.employeeName.trim() : "";
  const rawEmail =
    typeof body?.employeeEmail === "string" ? body.employeeEmail.trim() : "";
  const answers = body?.answers;

  if (!firmId) {
    return NextResponse.json({ error: "Company identifier is required." }, { status: 400 });
  }
  if (!isValidUuid(firmId)) {
    return NextResponse.json({ error: "Invalid company identifier." }, { status: 400 });
  }
  if (locationId && !isValidUuid(locationId)) {
    return NextResponse.json({ error: "Invalid location identifier." }, { status: 400 });
  }
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    return NextResponse.json({ error: "Answers payload is invalid." }, { status: 400 });
  }

  if (!employeeName) {
    return NextResponse.json(
      { error: "Your name is required." },
      { status: 400 }
    );
  }
  if (employeeName.length > 255) {
    return NextResponse.json({ error: "Name is too long." }, { status: 400 });
  }

  if (!rawEmail) {
    return NextResponse.json(
      { error: "Work email is required." },
      { status: 400 }
    );
  }
  if (!EMAIL_RE.test(rawEmail) || rawEmail.length > 255) {
    return NextResponse.json(
      { error: "Please enter a valid email address." },
      { status: 400 }
    );
  }
  const normalizedEmail = rawEmail.toLowerCase();

  const supabase = createAdminSupabase();

  // Fetch published active survey FIRST before firm/location/duplicate checks
  const { data: survey, error: surveyErr } = await supabase
    .from("surveys")
    .select(
      `id, title, status, is_active,
       survey_questions ( id, question_text, question_type, is_required, options, order_index )`
    )
    .eq("id", surveyId)
    .eq("status", "published")
    .eq("is_active", true)
    .maybeSingle();

  if (surveyErr || !survey) {
    return NextResponse.json(
      { error: "Survey not found or not currently accepting responses." },
      { status: 404 }
    );
  }

  interface SurveyQuestionRow {
    id: string;
    question_text: string;
    question_type: string;
    is_required: boolean | null;
    options: unknown;
    order_index: number | null;
  }

  const questions = [...((survey.survey_questions ?? []) as SurveyQuestionRow[])].sort(
    (a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)
  );

  if (questions.length === 0) {
    return NextResponse.json({ error: "Survey has no questions." }, { status: 400 });
  }

  // Verify firm exists
  const { data: firm, error: firmErr } = await supabase
    .from("firms")
    .select("id")
    .eq("id", firmId)
    .maybeSingle();

  if (firmErr) {
    console.error("POST /api/surveys/[surveyId]/submit: firm lookup failed:", firmErr.message);
    return NextResponse.json(
      { error: "Failed to verify company." },
      { status: 500 }
    );
  }

  if (!firm) {
    return NextResponse.json(
      { error: "Company not found." },
      { status: 404 }
    );
  }

  // Verify optional location belongs to this firm and is active
  if (locationId) {
    const { data: loc } = await supabase
      .from("locations")
      .select("id")
      .eq("id", locationId)
      .eq("firm_id", firmId)
      .eq("is_active", true)
      .maybeSingle();

    if (!loc) {
      return NextResponse.json({ error: "Invalid location for this company." }, { status: 400 });
    }
  }

  // Prevent duplicate submission when an email is provided (exact lowercase match)
  if (normalizedEmail) {
    const { data: existing } = await supabase
      .from("survey_responses")
      .select("id")
      .eq("survey_id", surveyId)
      .eq("employee_email", normalizedEmail)
      .maybeSingle();

    if (existing) {
      return NextResponse.json(
        { error: "A response has already been submitted with this email address." },
        { status: 409 }
      );
    }
  }

  const answerRows: {
    question_id: string;
    question_text: string;
    question_type: string;
    rating_value: number | null;
    selected_option: string | null;
    text_answer: string | null;
  }[] = [];

  const questionsSnapshot: {
    questionId: string;
    questionText: string;
    questionType: string;
    isRequired: boolean | null;
    options: unknown;
    ratingValue: number | null;
    selectedOption: string | null;
    textAnswer: string | null;
    answerScore: number | null;
  }[] = [];

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const rawAns = (answers as Record<string, IncomingAnswer | undefined>)[q.id];

    let ratingValue: number | null = null;
    let selectedOption: string | null = null;
    let textAnswer: string | null = null;

    if (q.question_type === "rating") {
      const val = rawAns?.rating;
      const isEmpty =
        val === undefined ||
        val === null ||
        (typeof val === "string" && val.trim() === "");

      if (!isEmpty) {
        let parsedNum: number | null = null;
        if (typeof val === "number") {
          parsedNum = val;
        } else if (typeof val === "string" && /^[1-5]$/.test(val.trim())) {
          parsedNum = Number(val.trim());
        }

        if (
          parsedNum === null ||
          !Number.isInteger(parsedNum) ||
          parsedNum < 1 ||
          parsedNum > 5
        ) {
          return NextResponse.json(
            { error: `Question ${i + 1} rating must be between 1 and 5.` },
            { status: 400 }
          );
        }
        ratingValue = parsedNum;
      } else if (q.is_required) {
        return NextResponse.json(
          { error: `Please answer required question ${i + 1}.` },
          { status: 400 }
        );
      }
    } else if (q.question_type === "multiple_choice") {
      const opt = typeof rawAns?.option === "string" ? rawAns.option.trim() : "";
      const allowed: string[] = Array.isArray(q.options) ? q.options : [];
      if (opt) {
        if (!allowed.includes(opt)) {
          return NextResponse.json(
            { error: `Question ${i + 1} has an invalid option selected.` },
            { status: 400 }
          );
        }
        selectedOption = opt;
      } else if (q.is_required) {
        return NextResponse.json(
          { error: `Please answer required question ${i + 1}.` },
          { status: 400 }
        );
      }
    } else if (q.question_type === "yes_no") {
      const opt = typeof rawAns?.option === "string" ? rawAns.option.trim() : "";
      if (opt) {
        if (opt !== "Yes" && opt !== "No") {
          return NextResponse.json(
            { error: `Question ${i + 1} must be Yes or No.` },
            { status: 400 }
          );
        }
        selectedOption = opt;
      } else if (q.is_required) {
        return NextResponse.json(
          { error: `Please answer required question ${i + 1}.` },
          { status: 400 }
        );
      }
    } else if (q.question_type === "text") {
      const txt = typeof rawAns?.text === "string" ? rawAns.text.trim() : "";
      if (txt.length > 5000) {
        return NextResponse.json(
          { error: `Question ${i + 1} answer exceeds 5000 characters.` },
          { status: 400 }
        );
      }
      if (txt) {
        textAnswer = txt;
      } else if (q.is_required) {
        return NextResponse.json(
          { error: `Please answer required question ${i + 1}.` },
          { status: 400 }
        );
      }
    }

    answerRows.push({
      question_id: q.id,
      question_text: q.question_text,
      question_type: q.question_type,
      rating_value: ratingValue,
      selected_option: selectedOption,
      text_answer: textAnswer,
    });

    const answerScore =
      q.question_type === "multiple_choice"
        ? getRankedOptionScore(q.options, selectedOption)
        : null;

    questionsSnapshot.push({
      questionId: q.id,
      questionText: q.question_text,
      questionType: q.question_type,
      isRequired: q.is_required,
      options: q.options ?? [],
      ratingValue,
      selectedOption,
      textAnswer,
      answerScore,
    });
  }

  const { data: response, error: respErr } = await supabase
    .from("survey_responses")
    .insert({
      survey_id: surveyId,
      firm_id: firmId,
      location_id: locationId,
      employee_name: employeeName || null,
      employee_email: normalizedEmail,
      questions_snapshot: questionsSnapshot,
    })
    .select("id")
    .single();

  if (respErr || !response) {
    if (respErr?.code === "23505") {
      return NextResponse.json(
        { error: "A response has already been submitted with this email address." },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: respErr?.message ?? "Failed to save survey response." },
      { status: 500 }
    );
  }

  const { error: ansErr } = await supabase
    .from("survey_response_answers")
    .insert(
      answerRows.map((row) => ({
        ...row,
        response_id: response.id,
      }))
    );

  if (ansErr) {
    await supabase.from("survey_responses").delete().eq("id", response.id);
    return NextResponse.json({ error: ansErr.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, id: response.id }, { status: 201 });
}
