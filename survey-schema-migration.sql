
-- =============================================================================
-- SURVEY FORMS MIGRATION (Additive — preserves all existing class_forms data)
-- Run this in your Supabase SQL Editor. Idempotent where possible.
-- =============================================================================

-- 1. Surveys table
CREATE TABLE IF NOT EXISTS public.surveys (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  safety_class_id UUID REFERENCES public.safety_classes(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- 2. Survey questions
CREATE TABLE IF NOT EXISTS public.survey_questions (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  survey_id UUID REFERENCES public.surveys(id) ON DELETE CASCADE NOT NULL,
  question_text TEXT NOT NULL,
  question_type VARCHAR(30) NOT NULL
    CHECK (question_type IN ('rating', 'multiple_choice', 'yes_no', 'text')),
  is_required BOOLEAN NOT NULL DEFAULT true,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- 3. Survey responses
CREATE TABLE IF NOT EXISTS public.survey_responses (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  survey_id UUID REFERENCES public.surveys(id) ON DELETE CASCADE NOT NULL,
  firm_id UUID REFERENCES public.firms(id) ON DELETE CASCADE NOT NULL,
  location_id UUID REFERENCES public.locations(id) ON DELETE SET NULL,
  employee_name VARCHAR(255),
  employee_email VARCHAR(255),
  questions_snapshot JSONB,
  submitted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- 4. Individual survey answers
CREATE TABLE IF NOT EXISTS public.survey_response_answers (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  response_id UUID REFERENCES public.survey_responses(id) ON DELETE CASCADE NOT NULL,
  question_id UUID REFERENCES public.survey_questions(id) ON DELETE SET NULL,
  question_text TEXT NOT NULL,
  question_type VARCHAR(30) NOT NULL
    CHECK (question_type IN ('rating', 'multiple_choice', 'yes_no', 'text')),
  rating_value SMALLINT
    CHECK (rating_value IS NULL OR (rating_value >= 1 AND rating_value <= 5)),
  selected_option TEXT,
  text_answer TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- 5. Indexes
CREATE INDEX IF NOT EXISTS idx_surveys_status_active
  ON public.surveys(status, is_active);

CREATE INDEX IF NOT EXISTS idx_surveys_safety_class_id
  ON public.surveys(safety_class_id);

CREATE INDEX IF NOT EXISTS idx_survey_questions_survey_id
  ON public.survey_questions(survey_id, order_index);

CREATE INDEX IF NOT EXISTS idx_survey_responses_survey_id
  ON public.survey_responses(survey_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_survey_responses_firm_id
  ON public.survey_responses(firm_id);

CREATE INDEX IF NOT EXISTS idx_survey_responses_location_id
  ON public.survey_responses(location_id);

CREATE INDEX IF NOT EXISTS idx_survey_response_answers_response_id
  ON public.survey_response_answers(response_id);

CREATE INDEX IF NOT EXISTS idx_survey_response_answers_question_id
  ON public.survey_response_answers(question_id);

-- Prevent duplicate submissions when an email is provided
CREATE UNIQUE INDEX IF NOT EXISTS uniq_survey_responses_survey_email
  ON public.survey_responses (survey_id, lower(employee_email))
  WHERE employee_email IS NOT NULL;

-- 6. Updated_at trigger
DROP TRIGGER IF EXISTS update_surveys_updated_at ON public.surveys;

CREATE TRIGGER update_surveys_updated_at
  BEFORE UPDATE ON public.surveys
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- 7. Row Level Security
ALTER TABLE public.surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_response_answers ENABLE ROW LEVEL SECURITY;

-- Public/employee read-only access to published, active surveys
DROP POLICY IF EXISTS "Public can read published surveys"
  ON public.surveys;

CREATE POLICY "Public can read published surveys"
  ON public.surveys
  FOR SELECT TO anon, authenticated
  USING (status = 'published' AND is_active = true);

DROP POLICY IF EXISTS "Public can read published survey questions"
  ON public.survey_questions;

CREATE POLICY "Public can read published survey questions"
  ON public.survey_questions
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.surveys s
      WHERE s.id = survey_questions.survey_id
        AND s.status = 'published'
        AND s.is_active = true
    )
  );

-- Super admins manage survey definitions
DROP POLICY IF EXISTS "Super admins manage surveys"
  ON public.surveys;

CREATE POLICY "Super admins manage surveys"
  ON public.surveys
  FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "Super admins manage survey questions"
  ON public.survey_questions;

CREATE POLICY "Super admins manage survey questions"
  ON public.survey_questions
  FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()));

-- Responses: strictly private
DROP POLICY IF EXISTS "Super admins manage survey responses"
  ON public.survey_responses;

CREATE POLICY "Super admins manage survey responses"
  ON public.survey_responses
  FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "Firm admins view own firm survey responses"
  ON public.survey_responses;

CREATE POLICY "Firm admins view own firm survey responses"
  ON public.survey_responses
  FOR SELECT TO authenticated
  USING (
    firm_id = public.get_user_firm_id(auth.uid())
    AND public.is_firm_admin(auth.uid())
  );

DROP POLICY IF EXISTS "Super admins manage survey response answers"
  ON public.survey_response_answers;

CREATE POLICY "Super admins manage survey response answers"
  ON public.survey_response_answers
  FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "Firm admins view own firm survey answers"
  ON public.survey_response_answers;

CREATE POLICY "Firm admins view own firm survey answers"
  ON public.survey_response_answers
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.survey_responses sr
      WHERE sr.id = survey_response_answers.response_id
        AND sr.firm_id = public.get_user_firm_id(auth.uid())
        AND public.is_firm_admin(auth.uid())
    )
  );

-- 8. Explicit table grants
REVOKE ALL ON public.surveys, public.survey_questions
  FROM PUBLIC, anon;

REVOKE ALL ON public.survey_responses, public.survey_response_answers
  FROM PUBLIC, anon;

GRANT SELECT ON public.surveys, public.survey_questions
  TO anon, authenticated;

GRANT INSERT, UPDATE, DELETE ON public.surveys, public.survey_questions
  TO authenticated;

GRANT SELECT ON public.survey_responses, public.survey_response_answers
  TO authenticated;

GRANT ALL ON public.surveys, public.survey_questions,
  public.survey_responses, public.survey_response_answers
  TO service_role;

-- =============================================================================
-- 9. Atomic survey + question save RPC
-- Preserves existing question UUIDs on edit and reorder.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.save_survey_with_questions(
  p_survey_id UUID,
  p_title VARCHAR(255) DEFAULT NULL,
  p_description TEXT DEFAULT NULL,
  p_update_description BOOLEAN DEFAULT false,
  p_safety_class_id UUID DEFAULT NULL,
  p_update_safety_class_id BOOLEAN DEFAULT false,
  p_status VARCHAR(20) DEFAULT NULL,
  p_questions JSONB DEFAULT NULL
)
RETURNS TABLE (id UUID, status VARCHAR(20), questions JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_survey_id UUID;
  v_status VARCHAR(20);
  v_questions JSONB;
  v_elem JSONB;
  v_idx INTEGER := 0;
  v_q_id UUID;
  v_kept_ids UUID[] := ARRAY[]::UUID[];
BEGIN
  SELECT s.id, s.status
  INTO v_survey_id, v_status
  FROM public.surveys s
  WHERE s.id = p_survey_id
    AND s.is_active = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Survey not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF p_title IS NOT NULL
     OR p_update_description
     OR p_update_safety_class_id
     OR p_status IS NOT NULL THEN

    UPDATE public.surveys s
    SET
      title = COALESCE(p_title, s.title),
      description = CASE
        WHEN p_update_description THEN p_description
        ELSE s.description
      END,
      safety_class_id = CASE
        WHEN p_update_safety_class_id THEN p_safety_class_id
        ELSE s.safety_class_id
      END,
      status = COALESCE(p_status, s.status)
    WHERE s.id = p_survey_id
    RETURNING s.status INTO v_status;
  END IF;

  IF p_questions IS NOT NULL THEN

    -- Validate non-empty JSON array.
    IF jsonb_typeof(p_questions) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_questions) = 0 THEN
      RAISE EXCEPTION 'At least one survey question is required.'
        USING ERRCODE = '22023';
    END IF;

    -- Reject elements that are not JSON objects.
    FOR v_elem IN
      SELECT value
      FROM jsonb_array_elements(p_questions)
    LOOP
      IF jsonb_typeof(v_elem) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION
          'Every survey question must be a JSON object.'
          USING ERRCODE = '22023';
      END IF;
    END LOOP;

    -- Validate existing question IDs and reject duplicates.
    FOR v_elem IN
      SELECT value
      FROM jsonb_array_elements(p_questions)
    LOOP
      IF NULLIF(BTRIM(COALESCE(v_elem->>'id', '')), '') IS NOT NULL THEN

        v_q_id := (v_elem->>'id')::UUID;

        IF v_q_id = ANY(v_kept_ids) THEN
          RAISE EXCEPTION 'Duplicate survey question ID: %', v_q_id
            USING ERRCODE = '22023';
        END IF;

        IF NOT EXISTS (
          SELECT 1
          FROM public.survey_questions sq
          WHERE sq.id = v_q_id
            AND sq.survey_id = p_survey_id
        ) THEN
          RAISE EXCEPTION
            'Question % does not belong to this survey.', v_q_id
            USING ERRCODE = '22023';
        END IF;

        v_kept_ids := array_append(v_kept_ids, v_q_id);
      END IF;
    END LOOP;

    -- Delete only questions explicitly removed.
    DELETE FROM public.survey_questions sq
    WHERE sq.survey_id = p_survey_id
      AND NOT (sq.id = ANY(v_kept_ids));

    -- Update existing questions and insert new ones.
    FOR v_elem IN
      SELECT value
      FROM jsonb_array_elements(p_questions)
    LOOP

      IF NULLIF(BTRIM(COALESCE(v_elem->>'id', '')), '') IS NOT NULL THEN

        v_q_id := (v_elem->>'id')::UUID;

        UPDATE public.survey_questions sq
        SET
          question_text = v_elem->>'question_text',
          question_type = v_elem->>'question_type',
          is_required = COALESCE(
            (v_elem->>'is_required')::BOOLEAN,
            true
          ),
          options = COALESCE(
            v_elem->'options',
            '[]'::jsonb
          ),
          order_index = v_idx
        WHERE sq.id = v_q_id
          AND sq.survey_id = p_survey_id;

      ELSE

        INSERT INTO public.survey_questions (
          survey_id,
          question_text,
          question_type,
          is_required,
          options,
          order_index
        )
        VALUES (
          p_survey_id,
          v_elem->>'question_text',
          v_elem->>'question_type',
          COALESCE(
            (v_elem->>'is_required')::BOOLEAN,
            true
          ),
          COALESCE(
            v_elem->'options',
            '[]'::jsonb
          ),
          v_idx
        );

      END IF;

      v_idx := v_idx + 1;
    END LOOP;
  END IF;

  -- Return saved questions in their correct order.
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sq.id,
        'question_text', sq.question_text,
        'question_type', sq.question_type,
        'is_required', sq.is_required,
        'options', sq.options,
        'order_index', sq.order_index
      )
      ORDER BY sq.order_index ASC
    ),
    '[]'::jsonb
  )
  INTO v_questions
  FROM public.survey_questions sq
  WHERE sq.survey_id = p_survey_id;

  RETURN QUERY
  SELECT v_survey_id, v_status, v_questions;

END;
$$;

-- Restrict RPC execution to service_role.
REVOKE ALL ON FUNCTION public.save_survey_with_questions(
  UUID, VARCHAR, TEXT, BOOLEAN, UUID, BOOLEAN, VARCHAR, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_survey_with_questions(
  UUID, VARCHAR, TEXT, BOOLEAN, UUID, BOOLEAN, VARCHAR, JSONB
) TO service_role;
