CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE runtime_state (mode text PRIMARY KEY CHECK(mode IN ('paper','live')), data jsonb NOT NULL);
CREATE TABLE signals (
  id uuid PRIMARY KEY, mode text NOT NULL, payload jsonb NOT NULL, status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE decisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, signal_id uuid NOT NULL REFERENCES signals(id),
  data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE risk_evaluations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, signal_id uuid NOT NULL REFERENCES signals(id),
  data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE orders (
  client_id text PRIMARY KEY, signal_id uuid UNIQUE REFERENCES signals(id), mode text NOT NULL,
  broker_id text, status text NOT NULL, request jsonb NOT NULL, broker_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_mode_status ON orders(mode,status);
CREATE TABLE order_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, client_id text NOT NULL REFERENCES orders(client_id),
  data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE fills (id text PRIMARY KEY, mode text NOT NULL, broker_order_id text NOT NULL, data jsonb NOT NULL);
CREATE TABLE snapshots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, mode text NOT NULL, kind text NOT NULL,
  data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market_data (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, mode text NOT NULL, kind text NOT NULL,
  data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, mode text NOT NULL, kind text NOT NULL,
  data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  id uuid PRIMARY KEY, mode text NOT NULL, started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz
);
