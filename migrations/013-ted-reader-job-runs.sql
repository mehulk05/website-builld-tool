-- TED's onboarding flow shows a client's beta site build live: its status, error and steps. TED
-- reads them straight from job_runs / job_steps with its read-only role, the same way it reads the
-- content views (009). Read-only: TED still asks for a retry through /api/webhook/ted-build-retry.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ted_reader') THEN
    GRANT SELECT ON job_runs, job_steps TO ted_reader;
  END IF;
END $$;
