
-- =============================================================================
-- ADDITIVE MIGRATION: Atomic survey question update RPC
-- Preserves existing survey_questions UUIDs when editing/reordering questions
-- and executes header + question updates in a single transaction.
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

    IF jsonb_typeof(p_questions) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_questions) = 0 THEN
      RAISE EXCEPTION 'At least one survey question is required.'
        USING ERRCODE = '22023';
    END IF;

    -- Reject non-object question entries.
    FOR v_elem IN
      SELECT value
      FROM jsonb_array_elements(p_questions)
    LOOP
      IF jsonb_typeof(v_elem) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Every survey question must be a JSON object.'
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

    -- Delete only removed questions.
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

  -- Return saved questions in the correct order.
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

REVOKE ALL ON FUNCTION public.save_survey_with_questions(
  UUID, VARCHAR, TEXT, BOOLEAN, UUID, BOOLEAN, VARCHAR, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_survey_with_questions(
  UUID, VARCHAR, TEXT, BOOLEAN, UUID, BOOLEAN, VARCHAR, JSONB
) TO service_role;
