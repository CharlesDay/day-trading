CREATE TABLE parameter_runner (
  mode text PRIMARY KEY CHECK (mode = 'paper'),
  version integer NOT NULL CHECK (version > 0),
  state text NOT NULL CHECK (state IN ('off', 'observe', 'paper')),
  values jsonb NOT NULL,
  last_bar_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE parameter_runner_evaluations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mode text NOT NULL CHECK (mode = 'paper'),
  version integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('bar', 'deadline')),
  bar_at timestamptz NOT NULL,
  action text NOT NULL,
  reason text NOT NULL,
  outcome text NOT NULL,
  signal_id uuid,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mode, version, kind, bar_at)
);
CREATE INDEX parameter_runner_evaluations_recent ON parameter_runner_evaluations(mode, created_at DESC);
CREATE INDEX market_data_recent_bars ON market_data(mode, created_at DESC) WHERE kind = 'bar';
