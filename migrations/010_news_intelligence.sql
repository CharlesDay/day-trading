CREATE TABLE news_assessments (
  id uuid PRIMARY KEY,
  mode text NOT NULL CHECK(mode IN ('paper','live')),
  symbol text NOT NULL,
  version text NOT NULL,
  assessed_at timestamptz NOT NULL,
  price numeric NOT NULL CHECK(price > 0),
  evidence jsonb NOT NULL,
  assessment jsonb NOT NULL,
  proposal jsonb,
  review_status text NOT NULL DEFAULT 'unreviewed' CHECK(review_status IN ('unreviewed','approved','rejected')),
  reviewed_at timestamptz,
  outcomes jsonb NOT NULL DEFAULT '{}'::jsonb,
  outcome_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX news_assessments_mode_created ON news_assessments(mode,created_at DESC);
CREATE INDEX news_assessments_pending ON news_assessments(mode,assessed_at) WHERE outcomes = '{}'::jsonb;
