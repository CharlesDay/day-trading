CREATE TABLE operation_incidents (
  id bigserial PRIMARY KEY,
  mode text NOT NULL CHECK(mode IN ('paper','live')),
  code text NOT NULL,
  severity text NOT NULL CHECK(severity IN ('critical','warning')),
  title text NOT NULL,
  detail text NOT NULL,
  section text NOT NULL,
  first_seen_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  resolved_at timestamptz,
  observations integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX operation_incidents_active ON operation_incidents(mode,code) WHERE resolved_at IS NULL;
CREATE INDEX operation_incidents_history ON operation_incidents(mode,first_seen_at DESC,id DESC);
