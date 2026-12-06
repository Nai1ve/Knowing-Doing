from __future__ import annotations

import sqlite3
import zipfile
from pathlib import Path

from extract_cards import extract_bundle
from import_sqlite import import_bundles_to_sqlite
from run_pipeline import collect_sources

REPO_ROOT = Path(__file__).resolve().parents[2]
MIGRATION_066 = REPO_ROOT / "backend" / "migrations" / "product" / "066_knowledge_cards.sql"


def _build_sample_epub(dest: Path) -> Path:
    container_xml = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>"""

    content_opf = """<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>深入理解 Redis 与高并发缓存</dc:title>
    <dc:creator>测试作者</dc:creator>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>"""

    ch1_xhtml = """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>第1章</title></head>
<body>
  <h1>第 1 章 缓存击穿与 Singleflight</h1>
  <h2>1.1 热点 Key 过期时的惊群效应</h2>
  <p>高并发热点商品缓存过期瞬间，大量并发协程同时判定 cache miss 并回源数据库，造成数据库瞬时过载。使用进程内 inflight Task 合并请求，并在 finally 中释放异常槽位，可将 50 次并发回源压降为 1 次。</p>
  <pre><code>async def get(self, key):
    return await self._inflight[key]</code></pre>
</body>
</html>"""

    ch2_xhtml = """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>第2章</title></head>
<body>
  <h1>第 2 章 Redis 大 Key 阻塞治理</h1>
  <h2>2.1 UNLINK 异步惰性删除</h2>
  <p>在 Redis 单线程事件循环模型下，同步执行 DEL 释放含数万元素的 Hash 会阻塞主线程数百毫秒，导致全站普通 GET 延迟飙升。改用 UNLINK 将内存释放交给后台 BIO 线程，或通过 HSCAN 渐进式删除。</p>
</body>
</html>"""

    with zipfile.ZipFile(dest, "w") as zf:
        zf.writestr("mimetype", "application/epub+zip")
        zf.writestr("META-INF/container.xml", container_xml)
        zf.writestr("OEBPS/content.opf", content_opf)
        zf.writestr("OEBPS/ch1.xhtml", ch1_xhtml)
        zf.writestr("OEBPS/ch2.xhtml", ch2_xhtml)
    return dest


def test_epub_extract_and_sqlite_import(tmp_path: Path) -> None:
    epub_file = _build_sample_epub(tmp_path / "redis-high-concurrency.epub")
    assert collect_sources([tmp_path]) == [epub_file]

    bundle = extract_bundle(epub_file, mode="heuristic")
    assert bundle.book.sourceType == "epub"
    assert bundle.book.title == "深入理解 Redis 与高并发缓存"
    assert bundle.book.author == "测试作者"
    assert bundle.book.domain == "redis"
    assert len(bundle.cards) >= 2

    db_path = tmp_path / "test-product.db"
    conn = sqlite3.connect(db_path)
    conn.executescript(MIGRATION_066.read_text(encoding="utf-8"))
    conn.close()

    res = import_bundles_to_sqlite(db_path, [bundle])
    assert res

    conn = sqlite3.connect(db_path)
    books_count = conn.execute("SELECT COUNT(*) FROM knowledge_books").fetchone()[0]
    cards_count = conn.execute("SELECT COUNT(*) FROM knowledge_cards").fetchone()[0]
    fts_hits = conn.execute(
        "SELECT COUNT(*) FROM knowledge_cards_fts WHERE knowledge_cards_fts MATCH 'UNLINK'"
    ).fetchone()[0]
    conn.close()
    assert books_count == 1
    assert cards_count >= 2
    assert fts_hits >= 1
