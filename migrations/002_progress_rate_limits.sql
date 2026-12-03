BEGIN;

SELECT pg_advisory_xact_lock(732800221, 1);

CREATE TABLE IF NOT EXISTS progress_rate_limits (
  scope text NOT NULL,
  identity text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL,
  PRIMARY KEY (scope, identity)
);

CREATE INDEX IF NOT EXISTS idx_progress_rate_limits_window ON progress_rate_limits (window_start);

COMMIT;
