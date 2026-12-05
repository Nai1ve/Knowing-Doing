-- 067_planning_experiment_intent.sql
-- Extends planning_assessments with quick/deep mode and roadmap_nodes with
-- NodeExperimentIntent & KnowledgeCard linkage (docs/v2/01-CONTRACTS.md §1, §4.2, §4.3).

ALTER TABLE planning_assessments ADD COLUMN mode TEXT NOT NULL DEFAULT 'quick';

ALTER TABLE roadmap_nodes ADD COLUMN experiment_intent_json TEXT;
ALTER TABLE roadmap_nodes ADD COLUMN knowledge_card_id TEXT;

CREATE INDEX IF NOT EXISTS idx_planning_assessments_mode ON planning_assessments(session_id, mode);
CREATE INDEX IF NOT EXISTS idx_roadmap_nodes_knowledge_card_id ON roadmap_nodes(knowledge_card_id);
