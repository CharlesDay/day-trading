ALTER TABLE news_assessments ADD COLUMN ai_analysis jsonb;
ALTER TABLE news_assessments ADD COLUMN ai_analyzed_at timestamptz;
