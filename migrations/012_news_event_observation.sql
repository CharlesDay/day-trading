CREATE TABLE news_observed_articles (
  mode text NOT NULL CHECK(mode IN ('paper','live')),
  symbol text NOT NULL,
  article_id text NOT NULL,
  article_at timestamptz NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  assessed_at timestamptz,
  assessment_id uuid REFERENCES news_assessments(id),
  last_error text,
  PRIMARY KEY (mode,symbol,article_id)
);
CREATE INDEX news_observed_articles_due ON news_observed_articles(mode,next_attempt_at,first_seen_at)
  WHERE assessed_at IS NULL;
