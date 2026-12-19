CREATE TABLE paper_acceptance (
  account_id text PRIMARY KEY,
  verified_at timestamptz NOT NULL DEFAULT now(),
  buy_signal_id uuid NOT NULL,
  close_signal_id uuid NOT NULL,
  evidence jsonb NOT NULL
);

ALTER TABLE news_assessments ADD COLUMN execution jsonb;
