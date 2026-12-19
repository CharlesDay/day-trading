CREATE TABLE parameter_runner_observation_trades (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  version integer NOT NULL CHECK (version > 0),
  symbol text NOT NULL,
  entry_at timestamptz NOT NULL,
  entry_price numeric(20, 8) NOT NULL CHECK (entry_price > 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  entry_evaluation_id bigint NOT NULL UNIQUE REFERENCES parameter_runner_evaluations(id),
  exit_at timestamptz,
  exit_price numeric(20, 8) CHECK (exit_price > 0),
  pnl numeric(20, 8),
  exit_evaluation_id bigint UNIQUE REFERENCES parameter_runner_evaluations(id),
  CHECK ((exit_at IS NULL AND exit_price IS NULL AND pnl IS NULL AND exit_evaluation_id IS NULL)
    OR (exit_at IS NOT NULL AND exit_price IS NOT NULL AND pnl IS NOT NULL AND exit_evaluation_id IS NOT NULL))
);
CREATE UNIQUE INDEX parameter_runner_observation_one_open
  ON parameter_runner_observation_trades(version) WHERE exit_at IS NULL;
CREATE INDEX parameter_runner_observation_recent
  ON parameter_runner_observation_trades(version, id DESC);
