from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

from schemas import KnowledgeCardBundle, build_search_text, compute_content_hash


def _assert_schema_ready(conn: sqlite3.Connection) -> None:
    rows = conn.execute(
        "SELECT name FROM sqlite_master WHERE name IN ('knowledge_books', 'knowledge_cards', 'knowledge_cards_fts')"
    ).fetchall()
    existing = {row[0] for row in rows}
    required = {"knowledge_books", "knowledge_cards", "knowledge_cards_fts"}
    missing = required - existing
    if missing:
        raise RuntimeError(
            f"目标 SQLite 数据库缺少迁移 066 表结构：{', '.join(sorted(missing))}。"
            "请先在 backend/ 目录运行 npm run db:migrate。"
        )


def import_bundles_to_sqlite(db_path: Path, bundles: list[KnowledgeCardBundle]) -> dict[str, int]:
    now = datetime.now(timezone.utc).isoformat()
    conn = sqlite3.connect(str(db_path))
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")

    try:
        _assert_schema_ready(conn)
        books_upserted = 0
        cards_upserted = 0

        with conn:
            for bundle in bundles:
                book = bundle.book
                conn.execute(
                    """
                    INSERT INTO knowledge_books (
                      id, title, domain, author, source_type, source_path, version, card_count, metadata_json, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                      title = excluded.title,
                      domain = excluded.domain,
                      author = excluded.author,
                      source_type = excluded.source_type,
                      source_path = excluded.source_path,
                      version = excluded.version,
                      card_count = excluded.card_count,
                      updated_at = excluded.updated_at
                    """,
                    (
                        book.id,
                        book.title,
                        book.domain,
                        book.author,
                        book.sourceType,
                        book.sourcePath,
                        book.version,
                        len(bundle.cards),
                        "{}",
                        now,
                        now,
                    ),
                )
                books_upserted += 1

                for card in bundle.cards:
                    search_text = build_search_text(card)
                    content_hash = compute_content_hash(card)
                    conn.execute(
                        """
                        INSERT INTO knowledge_cards (
                          id, book_id, book_title, domain, chapter_path, title, summary,
                          key_concepts_json, prerequisites_json, typical_problems_json,
                          source_anchor, tags_json, search_text, content_hash, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(id) DO UPDATE SET
                          book_id = excluded.book_id,
                          book_title = excluded.book_title,
                          domain = excluded.domain,
                          chapter_path = excluded.chapter_path,
                          title = excluded.title,
                          summary = excluded.summary,
                          key_concepts_json = excluded.key_concepts_json,
                          prerequisites_json = excluded.prerequisites_json,
                          typical_problems_json = excluded.typical_problems_json,
                          source_anchor = excluded.source_anchor,
                          tags_json = excluded.tags_json,
                          search_text = excluded.search_text,
                          content_hash = excluded.content_hash,
                          updated_at = excluded.updated_at
                        """,
                        (
                            card.id,
                            card.bookId,
                            card.bookTitle,
                            card.domain,
                            card.chapterPath,
                            card.title,
                            card.summary,
                            json.dumps(card.keyConcepts, ensure_ascii=False),
                            json.dumps(card.prerequisites, ensure_ascii=False),
                            json.dumps(
                                [p.model_dump(mode="json") for p in card.typicalProblems],
                                ensure_ascii=False,
                            ),
                            card.sourceAnchor,
                            json.dumps(card.tags, ensure_ascii=False),
                            search_text,
                            content_hash,
                            now,
                            now,
                        ),
                    )
                    cards_upserted += 1

        return {"booksUpserted": books_upserted, "cardsUpserted": cards_upserted}
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Idempotently import KnowledgeCard JSON bundles into SQLite.")
    parser.add_argument("--db", type=Path, required=True, help="Target SQLite database path (e.g. backend/data/zhixing-product.db)")
    parser.add_argument("bundles", nargs="+", type=Path, help="Validated KnowledgeCard bundle JSON files")
    args = parser.parse_args()

    loaded: list[KnowledgeCardBundle] = []
    for path in args.bundles:
        data = json.loads(path.read_text(encoding="utf-8"))
        loaded.append(KnowledgeCardBundle.model_validate(data))

    result = import_bundles_to_sqlite(args.db, loaded)
    print(json.dumps({"db": str(args.db), **result}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[import_sqlite] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
