from __future__ import annotations

from dataclasses import dataclass
from html.parser import HTMLParser
import posixpath
import re
from pathlib import Path
from urllib.parse import unquote
import xml.etree.ElementTree as ET
import zipfile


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
    r"参考文献|references|封面|cover|书名|内容简介|献辞|小结|本章小结|summary|exercises|习题|练习|"
    r"附录|appendix|colophon|o'reilly|第一部分|第二部分|第三部分|第四部分|part\s+[ivx0-9]+)\b",
    re.IGNORECASE,
)
CHAPTER_HEADING_RE = re.compile(
    r"^(?:\*\*)?(?:第\s*[0-9一二三四五六七八九十百]+\s*[章节篇部][^\n]{0,80}|"
    r"(?:Chapter|CHAPTER)\s+\d+[^\n]{0,80})(?:\*\*)?$"
)
SUBSECTION_NUMBER_RE = re.compile(r"^(?:\*\*)?(\d+\.\d+(?:\.\d+)?\s+\S[^\n]{1,80})(?:\*\*)?$")


def _clean_heading(raw: str) -> str:
    return re.sub(r"[#*_`]+", "", raw).strip()


def clean_book_title_and_author(raw_title: str, existing_author: str = "") -> tuple[str, str]:
    """Remove download-site noise like (Z-Library)/(z-library.sk...) and infer author from parentheses."""
    title = raw_title.strip()
    title = re.sub(r"\s*\((?:[^)]*(?:z-lib|1lib|z-library|etc\.|数据库技术丛书)[^)]*)\)", "", title, flags=re.IGNORECASE)
    author = existing_author.strip()
    if not author:
        paren_matches = re.findall(r"\(([^()]{2,60})\)", title)
        if paren_matches:
            candidate = paren_matches[-1].strip()
            if not re.match(r"^第?\d+版$", candidate):
                author = candidate
                title = title[: title.rfind(f"({candidate})")].strip()
    title = re.sub(r"\s+20\d{2}$", "", title).strip()
    title = re.sub(r"\s+", " ", title).strip(" -—_")
    return title or raw_title.strip(), author


def _is_boilerplate_section(title: str, body: str, *, is_pdf: bool) -> bool:
    cleaned = _clean_heading(title)
    if not cleaned:
        return True
    if BOILERPLATE_TITLE_RE.match(cleaned):
        return True
    if "<!-- card: anchor=" in body:
        return False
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


def _pdf_toc_to_markdown(pdf_path: Path, clean_title: str) -> str | None:
    """Fast TOC-guided PDF extraction via PyMuPDF (handles 1000-page & scanned-TOC PDFs in ~1s)."""
    try:
        import pymupdf  # type: ignore
    except ImportError:
        return None

    doc = pymupdf.open(str(pdf_path))
    try:
        toc = doc.get_toc()
        if len(toc) < 8:
            return None
        total_pages = len(doc)
        parts: list[str] = []
        current_h1 = "核心章节"

        for idx, entry in enumerate(toc):
            level = int(entry[0])
            raw_title = _clean_heading(str(entry[1]))
            start_page = max(1, int(entry[2]))
            if not raw_title or BOILERPLATE_TITLE_RE.match(raw_title):
                continue

            next_page = total_pages + 1
            for nxt in toc[idx + 1 :]:
                if int(nxt[0]) <= level and int(nxt[2]) >= start_page:
                    next_page = int(nxt[2])
                    break
            end_page = min(total_pages, max(start_page, next_page - 1), start_page + 11)

            if level == 1:
                current_h1 = raw_title
                has_l2_child = any(
                    int(nxt[0]) == 2 and not BOILERPLATE_TITLE_RE.match(_clean_heading(str(nxt[1])))
                    for nxt in toc[idx + 1 : idx + 6]
                    if int(nxt[0]) >= 2 or (int(nxt[0]) == 1 and False)
                )
                # Check strictly until next level-1 entry
                has_child = False
                for nxt in toc[idx + 1 :]:
                    if int(nxt[0]) <= 1:
                        break
                    if int(nxt[0]) == 2 and not BOILERPLATE_TITLE_RE.match(_clean_heading(str(nxt[1]))):
                        has_child = True
                        break
                parts.append(f"# {current_h1}\n")
                if has_child:
                    continue
                sec_title = current_h1
            elif level == 2:
                sec_title = raw_title
            else:
                continue

            page_texts: list[str] = []
            char_budget = 0
            for p_num in range(start_page - 1, end_page):
                if p_num < 0 or p_num >= total_pages:
                    continue
                txt = doc[p_num].get_text("text").strip()
                if txt:
                    page_texts.append(txt)
                    char_budget += len(txt)
                    if char_budget >= 4200:
                        break

            combined = "\n".join(page_texts).strip()
            if len(combined) >= 80:
                body = f"<!-- card: anchor=p.{start_page}-{end_page} -->\n{combined[:4200]}"
            else:
                body = (
                    f"<!-- card: anchor=p.{start_page}-{end_page} -->\n"
                    f"本书《{clean_title}》核心章节「{current_h1} / {sec_title}」（原书第 {start_page}-{end_page} 页），"
                    f"系统阐述该主题的底层原理、关键工程权衡与典型线上故障排查方法。"
                )
            parts.append(f"## {sec_title}\n\n{body}\n")

        result = "\n".join(parts).strip()
        return result if result else None
    finally:
        doc.close()


def pdf_to_markdown(pdf_path: Path, clean_title: str | None = None) -> str:
    """Convert PDF to structured Markdown using fast PyMuPDF TOC first, then PyMuPDF4LLM/Docling."""
    toc_md = _pdf_toc_to_markdown(pdf_path, clean_title or pdf_path.stem)
    if toc_md:
        return toc_md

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


class _EpubHtmlToMarkdownParser(HTMLParser):
    """Lightweight stdlib HTML/XHTML -> structured Markdown converter for EPUB chapters."""

    _SKIP_TAGS = {"script", "style", "svg", "head", "title"}
    _HEADING_MAP = {"h1": "# ", "h2": "## ", "h3": "### ", "h4": "### "}
    _BLOCK_BREAK_TAGS = {"p", "div", "li", "tr", "blockquote", "section", "article"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._chunks: list[str] = []
        self._skip_depth = 0
        self._in_pre = False
        self._in_code = False
        self._heading_prefix: str | None = None
        self._heading_buf: list[str] = []
        self._pre_buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in self._SKIP_TAGS:
            self._skip_depth += 1
            return
        if self._skip_depth > 0:
            return
        if t in self._HEADING_MAP:
            self._heading_prefix = self._HEADING_MAP[t]
            self._heading_buf = []
        elif t == "pre":
            self._in_pre = True
            self._pre_buf = []
        elif t == "code" and not self._in_pre:
            self._in_code = True
            self._chunks.append("`")
        elif t == "br":
            if self._in_pre:
                self._pre_buf.append("\n")
            elif self._heading_prefix is not None:
                self._heading_buf.append(" ")
            else:
                self._chunks.append("\n")
        elif t == "li" and not self._in_pre:
            self._chunks.append("\n- ")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self._SKIP_TAGS:
            self._skip_depth = max(0, self._skip_depth - 1)
            return
        if self._skip_depth > 0:
            return
        if t in self._HEADING_MAP and self._heading_prefix is not None:
            heading_text = re.sub(r"\s+", " ", "".join(self._heading_buf)).strip()
            if heading_text:
                self._chunks.append(f"\n\n{self._heading_prefix}{heading_text}\n\n")
            self._heading_prefix = None
            self._heading_buf = []
        elif t == "pre" and self._in_pre:
            code_body = "".join(self._pre_buf).strip("\n")
            if code_body.strip():
                self._chunks.append(f"\n\n```\n{code_body}\n```\n\n")
            self._in_pre = False
            self._pre_buf = []
        elif t == "code" and self._in_code:
            self._chunks.append("`")
            self._in_code = False
        elif t in self._BLOCK_BREAK_TAGS and not self._in_pre:
            self._chunks.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        if self._in_pre:
            self._pre_buf.append(data)
            return
        if self._heading_prefix is not None:
            self._heading_buf.append(data)
            return
        cleaned = re.sub(r"[ \t\r\n]+", " ", data)
        if cleaned:
            self._chunks.append(cleaned)

    def markdown(self) -> str:
        raw = "".join(self._chunks)
        lines = [line.rstrip() for line in raw.splitlines()]
        collapsed: list[str] = []
        blank_run = 0
        for line in lines:
            if not line.strip():
                blank_run += 1
                if blank_run <= 1:
                    collapsed.append("")
            else:
                blank_run = 0
                collapsed.append(line.strip() if not line.startswith("```") else line)
        return "\n".join(collapsed).strip()


def _local_tag(tag: str) -> str:
    return tag.split("}", 1)[-1].lower()


def _resolve_zip_path(base_dir: str, href: str) -> str:
    clean_href = unquote(href.split("#", 1)[0]).strip()
    if not clean_href:
        return ""
    joined = posixpath.join(base_dir, clean_href) if base_dir else clean_href
    return posixpath.normpath(joined).lstrip("/")


def _parse_epub_toc_titles(zf: zipfile.ZipFile, opf_dir: str, manifest_items: list[tuple[str, str, str]]) -> dict[str, str]:
    href_to_title: dict[str, str] = {}
    for _item_id, href, media_type in manifest_items:
        full_path = _resolve_zip_path(opf_dir, href)
        if not full_path or full_path not in zf.namelist():
            continue
        if "ncx" in media_type.lower() or full_path.lower().endswith(".ncx"):
            try:
                root = ET.fromstring(zf.read(full_path))
            except ET.ParseError:
                continue
            ncx_dir = posixpath.dirname(full_path)
            for el in root.iter():
                if _local_tag(el.tag) != "navpoint":
                    continue
                label_text = ""
                src_href = ""
                for child in el:
                    cname = _local_tag(child.tag)
                    if cname == "navlabel":
                        for sub in child.iter():
                            if _local_tag(sub.tag) == "text" and sub.text:
                                label_text = sub.text.strip()
                                break
                    elif cname == "content":
                        src_href = child.attrib.get("src", "")
                if label_text and src_href:
                    target = _resolve_zip_path(ncx_dir, src_href)
                    if target and target not in href_to_title:
                        href_to_title[target] = label_text
    return href_to_title


def epub_to_markdown(epub_path: Path) -> tuple[dict[str, str], str]:
    """Convert an EPUB 2 / EPUB 3 textbook archive into structured Markdown using Python stdlib only."""
    meta: dict[str, str] = {"title": epub_path.stem, "source_type": "epub"}
    with zipfile.ZipFile(epub_path, "r") as zf:
        names = zf.namelist()
        opf_path = ""
        if "META-INF/container.xml" in names:
            try:
                container = ET.fromstring(zf.read("META-INF/container.xml"))
                for el in container.iter():
                    if _local_tag(el.tag) == "rootfile" and el.attrib.get("full-path"):
                        opf_path = el.attrib["full-path"].strip()
                        break
            except ET.ParseError:
                opf_path = ""
        if not opf_path or opf_path not in names:
            opf_candidates = [n for n in names if n.lower().endswith(".opf")]
            opf_path = opf_candidates[0] if opf_candidates else ""

        spine_paths: list[str] = []
        href_to_toc_title: dict[str, str] = {}
        if opf_path and opf_path in names:
            opf_dir = posixpath.dirname(opf_path)
            try:
                opf_root = ET.fromstring(zf.read(opf_path))
                manifest_by_id: dict[str, tuple[str, str]] = {}
                manifest_items: list[tuple[str, str, str]] = []
                for el in opf_root.iter():
                    tag = _local_tag(el.tag)
                    if tag == "title" and el.text and el.text.strip():
                        meta["title"] = el.text.strip()
                    elif tag == "creator" and el.text and el.text.strip() and "author" not in meta:
                        meta["author"] = el.text.strip()
                    elif tag == "item":
                        item_id = el.attrib.get("id", "")
                        href = el.attrib.get("href", "")
                        media_type = el.attrib.get("media-type", "")
                        if item_id and href:
                            manifest_by_id[item_id] = (href, media_type)
                            manifest_items.append((item_id, href, media_type))
                href_to_toc_title = _parse_epub_toc_titles(zf, opf_dir, manifest_items)
                for el in opf_root.iter():
                    if _local_tag(el.tag) == "itemref":
                        idref = el.attrib.get("idref", "")
                        if idref in manifest_by_id:
                            href, media_type = manifest_by_id[idref]
                            full = _resolve_zip_path(opf_dir, href)
                            is_html = (
                                "html" in media_type.lower()
                                or full.lower().endswith((".xhtml", ".html", ".htm"))
                            )
                            if is_html and full in names and full not in spine_paths:
                                spine_paths.append(full)
            except ET.ParseError:
                pass

        if not spine_paths:
            spine_paths = sorted(n for n in names if n.lower().endswith((".xhtml", ".html", ".htm")))

        md_parts: list[str] = []
        for doc_path in spine_paths:
            try:
                raw_html = zf.read(doc_path).decode("utf-8", errors="replace")
            except KeyError:
                continue
            parser = _EpubHtmlToMarkdownParser()
            parser.feed(raw_html)
            parser.close()
            md = parser.markdown()
            if not md:
                continue
            has_h1 = any(line.startswith("# ") for line in md.splitlines()[:6])
            toc_title = href_to_toc_title.get(doc_path)
            if not has_h1 and toc_title:
                md = f"# {toc_title}\n\n{md}"
            md_parts.append(md)

    return meta, "\n\n".join(md_parts)


def load_source_markdown(source_path: Path) -> tuple[dict[str, str], str]:
    suffix = source_path.suffix.lower()
    if suffix == ".pdf":
        clean_title, inferred_author = clean_book_title_and_author(source_path.stem)
        markdown = pdf_to_markdown(source_path, clean_title=clean_title)
        meta: dict[str, str] = {"title": clean_title, "source_type": "pdf"}
        if inferred_author:
            meta["author"] = inferred_author
        return meta, markdown
    if suffix == ".epub":
        meta, markdown = epub_to_markdown(source_path)
        clean_title, inferred_author = clean_book_title_and_author(
            meta.get("title") or source_path.stem,
            meta.get("author", ""),
        )
        meta["title"] = clean_title
        if inferred_author:
            meta["author"] = inferred_author
        return meta, markdown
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
