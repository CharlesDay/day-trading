CREATE TABLE backtest_runs (
  id uuid PRIMARY KEY,
  mode text NOT NULL CHECK(mode IN ('paper','live')),
  strategy_id text NOT NULL,
  strategy_version text NOT NULL,
  dataset jsonb NOT NULL,
  parameters jsonb NOT NULL,
  result jsonb NOT NULL,
  checks_requested boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX backtest_runs_created ON backtest_runs(created_at DESC);
