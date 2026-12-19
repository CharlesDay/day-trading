CREATE TABLE parameter_runner_versions (
  mode text NOT NULL CHECK (mode = 'paper'),
  version integer NOT NULL CHECK (version > 0),
  state text NOT NULL CHECK (state IN ('off', 'observe', 'paper')),
  values jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (mode, version)
);

ALTER TABLE parameter_runner_observation_trades
  ADD COLUMN retired_at timestamptz,
  ADD COLUMN retired_reason text;

UPDATE parameter_runner_observation_trades t
SET retired_at=greatest(r.updated_at,t.entry_at),
    retired_reason='Settings version superseded before retirement tracking'
FROM parameter_runner r
WHERE r.mode='paper' AND t.version<r.version AND t.exit_at IS NULL;

CREATE INDEX parameter_runner_observation_closed
  ON parameter_runner_observation_trades(version,exit_at,id) WHERE exit_at IS NOT NULL;

INSERT INTO parameter_runner_versions(mode,version,state,values,created_at)
SELECT mode,(data->>'version')::integer,data->>'state',data->'values',created_at
FROM events
WHERE mode='paper' AND kind='parameter_runner_configured'
  AND (data->>'version') ~ '^[1-9][0-9]*$'
  AND data->>'state' IN ('off','observe','paper')
  AND jsonb_typeof(data->'values')='object'
ON CONFLICT (mode,version) DO NOTHING;

INSERT INTO parameter_runner_versions(mode,version,state,values,created_at)
SELECT mode,version,state,values,updated_at FROM parameter_runner
ON CONFLICT (mode,version) DO NOTHING;
