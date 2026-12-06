CREATE TABLE IF NOT EXISTS learner_s3_profiles (
  learner_id TEXT PRIMARY KEY REFERENCES learners(id) ON DELETE CASCADE,
  active_job TEXT NOT NULL DEFAULT 'software',
  recommended_rune_id TEXT,
  mastered_runes_json TEXT NOT NULL DEFAULT '[]',
  plan_summary_json TEXT NOT NULL DEFAULT '{}',
  resume_summary_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
