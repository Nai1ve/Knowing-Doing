# 权威书籍知识卡离线拆解与导入管线（`scripts/knowledge-extract`）

借鉴 `HKUDS/DeepTutor`（Apache 2.0）的知识抽取管线，结合 `kamranahmedse/developer-roadmap`（roadmap.sh）前置依赖骨架，将技术书籍（**EPUB / PDF / Markdown**）拆解为符合 [`docs/v2/01-CONTRACTS.md`](../../docs/v2/01-CONTRACTS.md) §4.1 的标准 `KnowledgeCard` 并幂等导入 SQLite（`066_knowledge_cards.sql` + FTS5 `trigram` 索引）。

## 目录结构

- `schemas.py`：Pydantic v2 校验模型与 FTS 扁平化规则（与 TypeScript 仓储逐字对齐）
- `roadmap_skeleton.json`：Python / MySQL / Linux Shell / Redis 4 大方向主干依赖骨架
- `parse_source.py`：Markdown 章节切分、纯标准库 EPUB 2/3 解析（自动读取 `dc:title`/`dc:creator`/Spine 章节与目录）与 PDF 转 Markdown（支持 `PyMuPDF4LLM` 或 `Docling`）
- `extract_cards.py`：支持 `--mode heuristic`（结构化文档离线零 Key 抽取）与 `--mode llm`（DeepSeek / OpenAI 兼容抽取）
- `validate_roadmap.py`：校验重复 ID、循环依赖、前置倒置及骨架覆盖率
- `import_sqlite.py`：幂等写入 `knowledge_books` / `knowledge_cards`（触发器自动同步 `knowledge_cards_fts`）
- `run_pipeline.py`：一键串联 `parse -> extract -> validate -> import`
- `samples/`：首轮 4 大方向（MySQL / Redis / Python / Linux Shell）48 张高质量权威技术章节样板

## 快速使用

1. 先在 `backend/` 下执行数据库迁移（确保 `066_knowledge_cards.sql` 已建表）：
   ```bash
   cd backend && npm run db:migrate
   ```
2. 将 `samples/` 下 4 份核心方向技术文档一键拆解、校验并导入本地 SQLite：
   ```bash
   python scripts/knowledge-extract/run_pipeline.py scripts/knowledge-extract/samples --mode heuristic --db backend/data/zhixing-product.db
   ```
3. 拆解单个或多个 **EPUB / PDF / Markdown** 书籍（支持直接传入整个书库目录，EPUB 零额外依赖）：
   ```bash
   # 一键批量导入整个书库目录（自动识别 .epub / .pdf / .md）
   ./scripts/knowledge-extract/ingest_pdf.sh /path/to/books_dir

   # 或单本 EPUB 离线启发式极速拆解（免调 LLM）
   ./scripts/knowledge-extract/.venv/bin/python scripts/knowledge-extract/run_pipeline.py /path/to/book.epub --mode heuristic --db backend/data/zhixing-product.db
   ```
