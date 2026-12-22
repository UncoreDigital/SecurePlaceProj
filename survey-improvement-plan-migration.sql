-- =============================================================================
-- ADDITIVE MIGRATION: Survey Improvement Plan Persistence Cache
-- Preserves all existing survey tables, scoring logic, and historical responses.
-- Run this in your Supabase SQL Editor when convenient.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.survey_improvement_plans (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  survey_id UUID REFERENCES public.surveys(id) ON DELETE CASCADE NOT NULL,
  scope_key TEXT NOT NULL,
  firm_id UUID REFERENCES public.firms(id) ON DELETE CASCADE,
  location_id UUID REFERENCES public.locations(id) ON DELETE CASCADE,
  completed_count INTEGER NOT NULL DEFAULT 0,
  response_fingerprint TEXT NOT NULL,
  overall_score NUMERIC(5,2),
  priority_level VARCHAR(20) NOT NULL DEFAULT 'none',
  plan_payload JSONB NOT NULL,
  generated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CONSTRAINT uniq_survey_improvement_plans_scope UNIQUE (survey_id, scope_key)
);

CREATE INDEX IF NOT EXISTS idx_survey_improvement_plans_survey_scope
  ON public.survey_improvement_plans(survey_id, scope_key);

CREATE INDEX IF NOT EXISTS idx_survey_improvement_plans_firm_id
  ON public.survey_improvement_plans(firm_id);

-- Keep updated_at current on upsert
DROP TRIGGER IF EXISTS update_survey_improvement_plans_updated_at
  ON public.survey_improvement_plans;

CREATE TRIGGER update_survey_improvement_plans_updated_at
  BEFORE UPDATE ON public.survey_improvement_plans
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Strictly server-side access via service_role after server API authorization & firm scoping.
-- Blocks direct PostgREST reads/writes by anon, public employees, website_admin, or cross-firm callers.
ALTER TABLE public.survey_improvement_plans ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.survey_improvement_plans
  FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.survey_improvement_plans
  TO service_role;
