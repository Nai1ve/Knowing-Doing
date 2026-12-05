-- 066_knowledge_cards.sql
-- Authoritative knowledge books & cards base with SQLite FTS5 trigram index
-- Aligned with docs/v2/01-CONTRACTS.md §1 and §4.1

CREATE TABLE IF NOT EXISTS knowledge_books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  domain TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'book',
  source_path TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '1.0',
  card_count INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_knowledge_books_domain ON knowledge_books(domain);

CREATE TABLE IF NOT EXISTS knowledge_cards (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES knowledge_books(id) ON DELETE CASCADE,
  book_title TEXT NOT NULL,
  domain TEXT NOT NULL,
  chapter_path TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  key_concepts_json TEXT NOT NULL DEFAULT '[]',
  prerequisites_json TEXT NOT NULL DEFAULT '[]',
  typical_problems_json TEXT NOT NULL DEFAULT '[]',
  source_anchor TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  search_text TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_knowledge_cards_book_id ON knowledge_cards(book_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_cards_domain ON knowledge_cards(domain);
CREATE INDEX IF NOT EXISTS idx_knowledge_cards_content_hash ON knowledge_cards(content_hash);

CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_cards_fts USING fts5(
  title,
  summary,
  chapter_path,
  search_text,
  content='knowledge_cards',
  content_rowid='rowid',
  tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS trg_knowledge_cards_ai AFTER INSERT ON knowledge_cards BEGIN
  INSERT INTO knowledge_cards_fts(rowid, title, summary, chapter_path, search_text)
  VALUES (new.rowid, new.title, new.summary, new.chapter_path, new.search_text);
END;

CREATE TRIGGER IF NOT EXISTS trg_knowledge_cards_ad AFTER DELETE ON knowledge_cards BEGIN
  INSERT INTO knowledge_cards_fts(knowledge_cards_fts, rowid, title, summary, chapter_path, search_text)
  VALUES ('delete', old.rowid, old.title, old.summary, old.chapter_path, old.search_text);
END;

CREATE TRIGGER IF NOT EXISTS trg_knowledge_cards_au AFTER UPDATE ON knowledge_cards BEGIN
  INSERT INTO knowledge_cards_fts(knowledge_cards_fts, rowid, title, summary, chapter_path, search_text)
  VALUES ('delete', old.rowid, old.title, old.summary, old.chapter_path, old.search_text);
  INSERT INTO knowledge_cards_fts(rowid, title, summary, chapter_path, search_text)
  VALUES (new.rowid, new.title, new.summary, new.chapter_path, new.search_text);
END;
