from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
from pathlib import Path
from typing import Literal

from parse_source import ChapterSection, load_source_markdown, split_markdown_sections
from schemas import BookManifest, KnowledgeCard, KnowledgeCardBundle, SupportedDomain, TypicalProblem

SUBSECTION_RE = re.compile(r"^###\s+(.+)$", re.MULTILINE)
BULLET_RE = re.compile(r"^[-*]\s+(.+)$")


def slugify_id(domain: str, raw_title: str) -> str:
    ascii_part = re.sub(r"[^a-z0-9]+", "-", raw_title.lower()).strip("-")
    if len(ascii_part) >= 4:
        return f"{domain}.{ascii_part[:60]}"
    digest = hashlib.sha1(raw_title.encode("utf-8")).hexdigest()[:10]
    return f"{domain}.topic-{digest}"


def _extract_subsections(body: str) -> dict[str, str]:
    matches = list(SUBSECTION_RE.finditer(body))
    if not matches:
        return {"__intro__": body.strip()}
    result: dict[str, str] = {"__intro__": body[: matches[0].start()].strip()}
    for idx, match in enumerate(matches):
        name = match.group(1).strip()
        start = match.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(body)
        result[name] = body[start:end].strip()
    return result


def _clean_intro(text: str) -> str:
    lines = [
        line.strip()
        for line in text.splitlines()
        if line.strip() and not line.strip().startswith("<!--")
    ]
    return " ".join(lines).strip()


def _parse_list_items(text: str) -> list[str]:
    items: list[str] = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        bullet = BULLET_RE.match(stripped)
        content = bullet.group(1).strip() if bullet else stripped
        # Allow comma-separated tags/concepts on a single line
        if not bullet and any(sep in content for sep in ("、", ",", "，")):
            items.extend(part.strip() for part in re.split(r"[、,，]+", content) if part.strip())
        else:
            items.append(content)
    return items


def _parse_typical_problems(text: str, fallback_title: str) -> list[TypicalProblem]:
    problems: list[TypicalProblem] = []
    blocks = re.split(r"(?m)^####\s+", text)
    for raw_block in blocks:
        block = raw_block.strip()
        if not block:
            continue
        lines = block.splitlines()
        title = lines[0].strip()
        symptom = ""
        root_cause = ""
        for line in lines[1:]:
            stripped = line.strip().lstrip("-* ").strip()
            if stripped.startswith("现象：") or stripped.startswith("现象:"):
                symptom = re.sub(r"^现象[:：]\s*", "", stripped).strip()
            elif stripped.startswith("根因：") or stripped.startswith("根因:"):
                root_cause = re.sub(r"^根因[:：]\s*", "", stripped).strip()
        if title and symptom and root_cause:
            problems.append(TypicalProblem(title=title, symptom=symptom, rootCause=root_cause))

    if not problems:
        # Fallback: parse inline "- 标题 | 现象：... | 根因：..." bullets
        for line in text.splitlines():
            stripped = line.strip().lstrip("-* ").strip()
            if "现象" in stripped and "根因" in stripped:
                parts = [part.strip() for part in stripped.split("|")]
                if len(parts) >= 3:
                    problems.append(
                        TypicalProblem(
                            title=parts[0],
                            symptom=re.sub(r"^现象[:：]\s*", "", parts[1]),
                            rootCause=re.sub(r"^根因[:：]\s*", "", parts[2]),
                        )
                    )

    if not problems:
        problems.append(
            TypicalProblem(
                title=f"{fallback_title} 典型工程故障",
                symptom=f"在生产负载下出现与「{fallback_title}」相关的性能退化或异常错误。",
                rootCause=f"未正确理解或配置「{fallback_title}」背后的底层机制与边界条件。",
            )
        )
    return problems


def extract_card_heuristic(
    section: ChapterSection,
    book: BookManifest,
) -> KnowledgeCard:
    subs = _extract_subsections(section.body)
    summary = _clean_intro(subs.get("摘要") or subs.get("__intro__") or section.body[:400])
    if len(summary) < 10:
        summary = f"围绕「{section.section_title}」展开的核心机制、工程实践与排障方法。"

    concepts = _parse_list_items(subs.get("核心概念", ""))
    if not concepts:
        concepts = [section.section_title]

    prereqs = _parse_list_items(subs.get("前置知识", ""))
    tags = _parse_list_items(subs.get("标签", ""))
    if not tags:
        tags = [book.domain, *concepts[:3]]

    problems = _parse_typical_problems(subs.get("典型工程问题", ""), section.section_title)
    card_id = section.metadata.get("id") or slugify_id(book.domain, section.section_title)

    return KnowledgeCard(
        id=card_id,
        bookId=book.id,
        bookTitle=book.title,
        domain=book.domain,
        chapterPath=section.chapter_path,
        title=section.section_title,
        summary=summary[:1500],
        keyConcepts=concepts[:16],
        prerequisites=prereqs[:12],
        typicalProblems=problems[:6],
        sourceAnchor=section.source_anchor,
        tags=tags[:16],
    )


def extract_card_llm(
    section: ChapterSection,
    book: BookManifest,
) -> KnowledgeCard:
    """
    DeepTutor-inspired LLM extraction: transforms a parsed book chapter into a strict
    KnowledgeCard JSON (concepts, prerequisites, real engineering typicalProblems).
    """
    from openai import OpenAI

    api_key = os.getenv("PLANNER_MODEL_API_KEY") or os.getenv("MODEL_API_KEY") or os.getenv("ZHIXING_MODEL_API_KEY")
    base_url = (
        os.getenv("PLANNER_MODEL_BASE_URL")
        or os.getenv("MODEL_BASE_URL")
        or os.getenv("ZHIXING_MODEL_BASE_URL")
        or "https://api.deepseek.com"
    )
    model = (
        os.getenv("PLANNER_MODEL_NAME")
        or os.getenv("MODEL_NAME")
        or os.getenv("ZHIXING_MODEL_NAME")
        or "deepseek-chat"
    )
    if not api_key:
        raise RuntimeError("LLM 模式需要设置 MODEL_API_KEY（或 PLANNER_MODEL_API_KEY / ZHIXING_MODEL_API_KEY）。")

    client = OpenAI(api_key=api_key, base_url=base_url)
    card_id = section.metadata.get("id") or slugify_id(book.domain, section.section_title)

    system_prompt = (
        "你是 Knowing-Doing 知识底座抽取专家（参考 HKUDS/DeepTutor 知识卡管线）。"
        "请把给定的技术书籍章节抽取为严格合法的 JSON 对象，包含字段："
        '{"title": string, "summary": string, "keyConcepts": string[], "prerequisites": string[], '
        '"typicalProblems": [{"title": string, "symptom": string, "rootCause": string}], "tags": string[]}。'
        "要求：忠实于原文技术事实；typicalProblems 必须是真实可复现的工程故障（现象+根因）；"
        "只输出合法 JSON，不要附带 Markdown 代码围栏或多余文字。"
    )
    user_prompt = json.dumps(
        {
            "bookTitle": book.title,
            "domain": book.domain,
            "chapterPath": section.chapter_path,
            "sectionTitle": section.section_title,
            "content": section.body[:6000],
        },
        ensure_ascii=False,
    )

    extra_body = {"thinking": {"type": "disabled"}} if "deepseek.com" in base_url.lower() else None
    response = client.chat.completions.create(
        model=model,
        temperature=0.1,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        **(dict(extra_body=extra_body) if extra_body else {}),
    )
    raw = (response.choices[0].message.content or "").strip()
    raw = re.sub(r"<think(?:ing)?>[\s\S]*?</(?:think|thinking)>", "", raw, flags=re.I).strip()
    raw = re.sub(r"^```(?:json)?\s*", "", raw, flags=re.I)
    raw = re.sub(r"\s*```$", "", raw).strip()
    parsed = json.loads(raw)

    return KnowledgeCard(
        id=card_id,
        bookId=book.id,
        bookTitle=book.title,
        domain=book.domain,
        chapterPath=section.chapter_path,
        title=parsed.get("title") or section.section_title,
        summary=parsed["summary"],
        keyConcepts=parsed["keyConcepts"],
        prerequisites=parsed.get("prerequisites", []),
        typicalProblems=parsed["typicalProblems"],
        sourceAnchor=section.source_anchor,
        tags=parsed.get("tags") or [book.domain],
    )


def extract_bundle(
    source_path: Path,
    *,
    mode: Literal["heuristic", "llm"] = "heuristic",
    domain_override: SupportedDomain | None = None,
    book_id_override: str | None = None,
    book_title_override: str | None = None,
) -> KnowledgeCardBundle:
    meta, body = load_source_markdown(source_path)
    domain = (domain_override or meta.get("domain") or "python")  # type: ignore[assignment]
    book_id = book_id_override or meta.get("book_id") or slugify_id(str(domain), source_path.stem).replace(".", "-")
    book_title = book_title_override or meta.get("title") or source_path.stem
    author = meta.get("author", "")
    version = meta.get("version", "1.0")
    source_type = meta.get("source_type", "book")

    book = BookManifest(
        id=book_id,
        title=book_title,
        domain=domain,  # type: ignore[arg-type]
        author=author,
        sourceType=source_type,  # type: ignore[arg-type]
        sourcePath=source_path.as_posix(),
        version=version,
    )

    sections = split_markdown_sections(body)
    if not sections:
        raise ValueError(f"未能从源文件解析出章节：{source_path}")

    cards: list[KnowledgeCard] = []
    for section in sections:
        card = extract_card_llm(section, book) if mode == "llm" else extract_card_heuristic(section, book)
        cards.append(card)

    return KnowledgeCardBundle(book=book, cards=cards)


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract structured KnowledgeCard JSON from a Markdown/PDF textbook.")
    parser.add_argument("source", type=Path, help="Input .md or .pdf file")
    parser.add_argument("-o", "--output", type=Path, required=True, help="Output bundle JSON path")
    parser.add_argument("--mode", choices=["heuristic", "llm"], default="heuristic")
    parser.add_argument("--domain", type=str, default=None)
    parser.add_argument("--book-id", type=str, default=None)
    parser.add_argument("--book-title", type=str, default=None)
    args = parser.parse_args()

    bundle = extract_bundle(
        args.source,
        mode=args.mode,
        domain_override=args.domain,
        book_id_override=args.book_id,
        book_title_override=args.book_title,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(bundle.model_dump(mode="json"), ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[extract_cards] extracted {len(bundle.cards)} cards -> {args.output}")


if __name__ == "__main__":
    main()
