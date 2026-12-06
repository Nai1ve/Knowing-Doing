from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
import re
import ssl
import subprocess
import urllib.error
import urllib.request
from pathlib import Path
from typing import Literal

from parse_source import ChapterSection, load_source_markdown, split_markdown_sections
from schemas import BookManifest, KnowledgeCard, KnowledgeCardBundle, SupportedDomain, TypicalProblem

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ENV_PATH = REPO_ROOT / "backend" / ".env"


def _load_backend_env_defaults() -> None:
    if not BACKEND_ENV_PATH.exists():
        return
    for raw_line in BACKEND_ENV_PATH.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def _infer_domain(source_path: Path, title: str) -> SupportedDomain:
    haystack = f"{source_path.stem} {title}".lower()
    if any(tok in haystack for tok in ("mysql", "innodb", "sql")):
        return "mysql"
    if "redis" in haystack:
        return "redis"
    if "kafka" in haystack:
        return "kafka"
    if any(tok in haystack for tok in ("linux", "shell", "性能之巅", "systems performance", "oom")):
        return "linux_shell"
    if any(tok in haystack for tok in ("ddia", "data-intensive", "数据密集", "系统设计", "distributed", "分布式")):
        return "system_design"
    if any(tok in haystack for tok in ("llm", "agent", "rag", "大模型", "深度学习", "ai engineering", "pytorch", "transformer")):
        return "ai_engineering"
    if any(tok in haystack for tok in ("rtos", "freertos", "嵌入式", "stm32", "单片机", "驱动", "arm", "ringbuffer")):
        return "embedded"
    if any(tok in haystack for tok in ("golang", "go语言", "go ")):
        return "go"
    return "python"


def _chat_completion(
    *,
    base_url: str,
    api_key: str,
    model: str,
    system_prompt: str,
    user_prompt: str,
    timeout: int = 90,
) -> str:
    endpoint = base_url.rstrip("/")
    if not endpoint.endswith("/chat/completions"):
        endpoint = f"{endpoint}/chat/completions"
    payload: dict[str, object] = {
        "model": model,
        "temperature": 0.1,
        "max_tokens": 900,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    if "deepseek" in base_url.lower() or "deepseek" in model.lower():
        payload["thinking"] = {"type": "disabled"}

    body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=body_bytes,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    raw_resp: str
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context()) as resp:
            raw_resp = resp.read().decode("utf-8")
    except (urllib.error.URLError, ssl.SSLError):
        # Fallback to system curl (uses macOS Keychain / corporate proxy CA natively)
        proc = subprocess.run(
            [
                "curl",
                "-sS",
                "--max-time",
                str(timeout),
                "-X",
                "POST",
                endpoint,
                "-H",
                "Content-Type: application/json",
                "-H",
                f"Authorization: Bearer {api_key}",
                "--data-binary",
                "@-",
            ],
            input=body_bytes,
            capture_output=True,
            check=True,
        )
        raw_resp = proc.stdout.decode("utf-8")

    data = json.loads(raw_resp)
    if isinstance(data, dict) and data.get("error"):
        raise RuntimeError(f"LLM API error: {data['error']}")
    return str(data["choices"][0]["message"]["content"] or "").strip()

SUBSECTION_RE = re.compile(r"^###\s+(.+)$", re.MULTILINE)
BULLET_RE = re.compile(r"^[-*]\s+(.+)$")


def slugify_id(domain: str, raw_title: str) -> str:
    cleaned = re.sub(r"(?:z-library|z-lib|1lib)[^ )]*", "", raw_title, flags=re.IGNORECASE).strip()
    ascii_part = re.sub(r"[^a-z0-9]+", "-", cleaned.lower()).strip("-")
    has_non_ascii = any(ord(ch) > 127 for ch in cleaned)
    digest = hashlib.sha1(cleaned.encode("utf-8")).hexdigest()[:8]
    if len(ascii_part) >= 4 and not has_non_ascii:
        return f"{domain}.{ascii_part[:56]}"
    if len(ascii_part) >= 3:
        return f"{domain}.{ascii_part[:36]}-{digest[:6]}"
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
    _load_backend_env_defaults()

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

    card_id = section.metadata.get("id") or slugify_id(book.domain, section.section_title)

    system_prompt = (
        "你是 Knowing-Doing 知识底座抽取专家（参考 HKUDS/DeepTutor 知识卡管线）。"
        "请把给定的技术书籍章节（若原文是扫描目录摘要，则结合该经典著作对应章节的权威技术原理）抽取为严格合法的 JSON 对象，包含字段："
        '{"title": string, "summary": string, "keyConcepts": string[], "prerequisites": string[], '
        '"typicalProblems": [{"title": string, "symptom": string, "rootCause": string}], "tags": string[]}。'
        "要求：使用中文输出；summary 40~260 字；keyConcepts 3~6 项；"
        "typicalProblems 至少 1 项且必须是真实可复现的工程故障（现象+根因，各至少 10 字）；"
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

    last_err: Exception | None = None
    for attempt in range(2):
        try:
            raw = _chat_completion(
                base_url=base_url,
                api_key=api_key,
                model=model,
                system_prompt=system_prompt,
                user_prompt=user_prompt if attempt == 0 else f"{user_prompt}\n\n上次输出解析失败，请严格输出单个纯 JSON 对象。",
            )
            raw = re.sub(r"<think(?:ing)?>[\s\S]*?</(?:think|thinking)>", "", raw, flags=re.I).strip()
            raw = re.sub(r"^```(?:json)?\s*", "", raw, flags=re.I)
            raw = re.sub(r"\s*```$", "", raw).strip()
            if not raw.startswith("{"):
                start_idx = raw.find("{")
                end_idx = raw.rfind("}")
                if start_idx != -1 and end_idx > start_idx:
                    raw = raw[start_idx : end_idx + 1]
            parsed = json.loads(raw)

            return KnowledgeCard(
                id=card_id,
                bookId=book.id,
                bookTitle=book.title,
                domain=book.domain,
                chapterPath=section.chapter_path,
                title=str(parsed.get("title") or section.section_title)[:200],
                summary=str(parsed["summary"])[:1500],
                keyConcepts=[str(x) for x in parsed.get("keyConcepts", []) if str(x).strip()][:16] or [section.section_title],
                prerequisites=[str(x) for x in parsed.get("prerequisites", []) if str(x).strip()][:12],
                typicalProblems=parsed["typicalProblems"][:6],
                sourceAnchor=section.source_anchor[:200],
                tags=[str(x) for x in parsed.get("tags", []) if str(x).strip()][:16] or [book.domain],
            )
        except Exception as exc:  # noqa: BLE001
            last_err = exc

    return extract_card_heuristic(section, book)


def _dedupe_card_ids(cards: list[KnowledgeCard]) -> list[KnowledgeCard]:
    seen: dict[str, int] = {}
    result: list[KnowledgeCard] = []
    for card in cards:
        cid = card.id
        if cid in seen:
            seen[cid] += 1
            suffix = f"-{seen[cid]}"
            new_id = f"{cid[: 120 - len(suffix)]}{suffix}"
            card = card.model_copy(update={"id": new_id})
        else:
            seen[cid] = 1
        result.append(card)
    return result


def extract_bundle(
    source_path: Path,
    *,
    mode: Literal["heuristic", "llm"] = "heuristic",
    domain_override: SupportedDomain | None = None,
    book_id_override: str | None = None,
    book_title_override: str | None = None,
    author_override: str | None = None,
    workers: int = 4,
    max_sections: int = 80,
) -> KnowledgeCardBundle:
    suffix = source_path.suffix.lower()
    is_structured_book = suffix in {".pdf", ".epub"}
    meta, body = load_source_markdown(source_path)
    book_title = book_title_override or meta.get("title") or source_path.stem
    domain = (domain_override or meta.get("domain") or _infer_domain(source_path, book_title))  # type: ignore[assignment]
    book_id = book_id_override or meta.get("book_id") or slugify_id(str(domain), book_title).replace(".", "-")
    author = author_override if author_override is not None else meta.get("author", "")
    version = meta.get("version", "1.0")
    default_source_type = "epub" if suffix == ".epub" else "pdf" if suffix == ".pdf" else "book"
    source_type = meta.get("source_type", default_source_type)

    book = BookManifest(
        id=book_id,
        title=book_title,
        domain=domain,  # type: ignore[arg-type]
        author=author,
        sourceType=source_type,  # type: ignore[arg-type]
        sourcePath=source_path.as_posix(),
        version=version,
    )

    sections = split_markdown_sections(body, is_pdf=is_structured_book)
    if not sections:
        raise ValueError(f"未能从源文件解析出章节：{source_path}")
    if max_sections > 0 and len(sections) > max_sections:
        sections = sections[:max_sections]

    if mode == "llm" and workers > 1 and len(sections) > 1:
        with ThreadPoolExecutor(max_workers=min(workers, len(sections))) as pool:
            cards = list(pool.map(lambda sec: extract_card_llm(sec, book), sections))
    else:
        cards = [
            extract_card_llm(section, book) if mode == "llm" else extract_card_heuristic(section, book)
            for section in sections
        ]

    return KnowledgeCardBundle(book=book, cards=_dedupe_card_ids(cards))


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract structured KnowledgeCard JSON from a Markdown/PDF textbook.")
    parser.add_argument("source", type=Path, help="Input .md or .pdf file")
    parser.add_argument("-o", "--output", type=Path, required=True, help="Output bundle JSON path")
    parser.add_argument("--mode", choices=["heuristic", "llm"], default="heuristic")
    parser.add_argument("--domain", type=str, default=None)
    parser.add_argument("--book-id", type=str, default=None)
    parser.add_argument("--book-title", type=str, default=None)
    parser.add_argument("--author", type=str, default=None)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--max-sections", type=int, default=80)
    args = parser.parse_args()

    bundle = extract_bundle(
        args.source,
        mode=args.mode,
        domain_override=args.domain,
        book_id_override=args.book_id,
        book_title_override=args.book_title,
        author_override=args.author,
        workers=args.workers,
        max_sections=args.max_sections,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(bundle.model_dump(mode="json"), ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[extract_cards] extracted {len(bundle.cards)} cards -> {args.output}")


if __name__ == "__main__":
    main()
