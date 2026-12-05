from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path


@dataclass
class ChapterSection:
    chapter_title: str
    section_title: str
    chapter_path: str
    source_anchor: str
    body: str
    metadata: dict[str, str]


FRONTMATTER_RE = re.compile(r"^---\s*\n([\s\S]*?)\n---\s*\n")
CARD_META_COMMENT_RE = re.compile(r"<!--\s*card:\s*([^>]+?)\s*-->")
BOILERPLATE_TITLE_RE = re.compile(
    r"^(?:目录|目\s*录|contents|table of contents|前言|序言|自序|译者序|推荐序|preface|foreword|"
    r"致谢|acknowledgments?|索引|index|版权(?:声明|信息)?|copyright|作者简介|about the author|"
    r"参考文献|references|封面|cover)\b",
    re.IGNORECASE,
)
CHAPTER_HEADING_RE = re.compile(
    r"^(?:\*\*)?(?:第\s*[0-9一二三四五六七八九十百]+\s*[章节篇部][^\n]{0,80}|"
    r"(?:Chapter|CHAPTER)\s+\d+[^\n]{0,80})(?:\*\*)?$"
)
SUBSECTION_NUMBER_RE = re.compile(r"^(?:\*\*)?(\d+\.\d+(?:\.\d+)?\s+\S[^\n]{1,80})(?:\*\*)?$")


def _clean_heading(raw: str) -> str:
    return re.sub(r"[#*_`]+", "", raw).strip()


def _is_boilerplate_section(title: str, body: str, *, is_pdf: bool) -> bool:
    cleaned = _clean_heading(title)
    if not cleaned:
        return True
    if BOILERPLATE_TITLE_RE.match(cleaned):
        return True
    if is_pdf and len(body.strip()) < 120:
        return True
    return False


def parse_frontmatter(markdown: str) -> tuple[dict[str, str], str]:
    match = FRONTMATTER_RE.match(markdown)
    if not match:
        return {}, markdown
    meta: dict[str, str] = {}
    for line in match.group(1).splitlines():
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        meta[key.strip()] = value.strip().strip('"').strip("'")
    return meta, markdown[match.end() :]


def pdf_to_markdown(pdf_path: Path) -> str:
    """Convert PDF to structured Markdown using PyMuPDF4LLM or Docling."""
    try:
        import pymupdf4llm  # type: ignore

        return str(pymupdf4llm.to_markdown(str(pdf_path)))
    except ImportError:
        pass

    try:
        from docling.document_converter import DocumentConverter  # type: ignore

        converter = DocumentConverter()
        result = converter.convert(str(pdf_path))
        return str(result.document.export_to_markdown())
    except ImportError as exc:
        raise RuntimeError(
            "解析 PDF 需要安装开源库 PyMuPDF4LLM 或 Docling：\n"
            "  pip install pymupdf4llm\n"
            "或：\n"
            "  pip install docling"
        ) from exc


def load_source_markdown(source_path: Path) -> tuple[dict[str, str], str]:
    suffix = source_path.suffix.lower()
    if suffix == ".pdf":
        markdown = pdf_to_markdown(source_path)
        return {"title": source_path.stem, "source_type": "pdf"}, markdown
    raw = source_path.read_text(encoding="utf-8")
    meta, body = parse_frontmatter(raw)
    meta.setdefault("source_type", "markdown")
    return meta, body


def _parse_inline_card_meta(block: str) -> dict[str, str]:
    match = CARD_META_COMMENT_RE.search(block)
    if not match:
        return {}
    result: dict[str, str] = {}
    for token in match.group(1).split(";"):
        if "=" not in token:
            continue
        key, val = token.split("=", 1)
        result[key.strip()] = val.strip()
    return result


def split_markdown_sections(markdown: str, *, is_pdf: bool = False) -> list[ChapterSection]:
    """
    Split Markdown into leaf knowledge sections aligned to H1 (chapter) -> H2 (topic) hierarchy.
    Falls back to H1 sections, then numbered Chinese/English chapter headings for PDFs.
    """
    lines = markdown.replace("\r\n", "\n").splitlines()
    current_h1 = "核心章节"
    current_h2: str | None = None
    buffer: list[str] = []
    sections: list[ChapterSection] = []
    h2_found = False

    def flush() -> None:
        nonlocal buffer
        if not current_h2:
            buffer = []
            return
        body = "\n".join(buffer).strip()
        buffer = []
        if not body or _is_boilerplate_section(current_h2, body, is_pdf=is_pdf):
            return
        meta = _parse_inline_card_meta(body)
        chapter_path = f"{current_h1} / {current_h2}"
        source_anchor = meta.get("anchor") or current_h2
        sections.append(
            ChapterSection(
                chapter_title=current_h1,
                section_title=current_h2,
                chapter_path=chapter_path,
                source_anchor=source_anchor,
                body=body,
                metadata=meta,
            )
        )

    for line in lines:
        if line.startswith("# ") and not line.startswith("## "):
            flush()
            current_h1 = _clean_heading(line[2:]) or "核心章节"
            current_h2 = None
            continue
        if line.startswith("## ") and not line.startswith("### "):
            h2_found = True
            flush()
            current_h2 = _clean_heading(line[3:])
            continue
        if current_h2 is not None:
            buffer.append(line)

    flush()

    if not h2_found or (is_pdf and len(sections) < 3):
        # Fallback 1: split by H1 headings
        h1_sections: list[ChapterSection] = []
        current_title: str | None = None
        h1_buf: list[str] = []
        for line in lines:
            if line.startswith("# ") and not line.startswith("## "):
                if current_title and h1_buf:
                    body = "\n".join(h1_buf).strip()
                    if not _is_boilerplate_section(current_title, body, is_pdf=is_pdf):
                        meta = _parse_inline_card_meta(body)
                        h1_sections.append(
                            ChapterSection(
                                chapter_title=current_title,
                                section_title=current_title,
                                chapter_path=current_title,
                                source_anchor=meta.get("anchor") or current_title,
                                body=body,
                                metadata=meta,
                            )
                        )
                current_title = _clean_heading(line[2:])
                h1_buf = []
            elif current_title is not None:
                h1_buf.append(line)
        if current_title and h1_buf:
            body = "\n".join(h1_buf).strip()
            if not _is_boilerplate_section(current_title, body, is_pdf=is_pdf):
                meta = _parse_inline_card_meta(body)
                h1_sections.append(
                    ChapterSection(
                        chapter_title=current_title,
                        section_title=current_title,
                        chapter_path=current_title,
                        source_anchor=meta.get("anchor") or current_title,
                        body=body,
                        metadata=meta,
                    )
                )
        if len(h1_sections) > len(sections):
            sections = h1_sections

    if is_pdf and len(sections) < 3:
        # Fallback 2: detect Chinese/English chapter and numbered section headings in PDF text
        numbered_sections: list[ChapterSection] = []
        chap = "核心章节"
        sec: str | None = None
        nbuf: list[str] = []

        def flush_num() -> None:
            nonlocal nbuf
            if not sec:
                nbuf = []
                return
            body = "\n".join(nbuf).strip()
            nbuf = []
            if not body or _is_boilerplate_section(sec, body, is_pdf=True):
                return
            meta = _parse_inline_card_meta(body)
            numbered_sections.append(
                ChapterSection(
                    chapter_title=chap,
                    section_title=sec,
                    chapter_path=f"{chap} / {sec}" if chap != sec else sec,
                    source_anchor=meta.get("anchor") or sec,
                    body=body,
                    metadata=meta,
                )
            )

        for raw_line in lines:
            stripped = raw_line.strip()
            if CHAPTER_HEADING_RE.match(stripped):
                flush_num()
                chap = _clean_heading(stripped)
                sec = chap
                continue
            sub_match = SUBSECTION_NUMBER_RE.match(stripped)
            if sub_match:
                flush_num()
                sec = _clean_heading(sub_match.group(1))
                continue
            if sec is not None:
                nbuf.append(raw_line)
        flush_num()
        if len(numbered_sections) > len(sections):
            sections = numbered_sections

    return sections
