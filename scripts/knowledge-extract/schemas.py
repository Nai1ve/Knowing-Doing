from __future__ import annotations

import hashlib
import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

SupportedDomain = Literal[
    "python",
    "mysql",
    "linux_shell",
    "redis",
    "kafka",
    "system_design",
    "nginx",
    "go",
    "postgresql",
    "ai_engineering",
    "embedded",
]


class TypicalProblem(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    title: str = Field(min_length=2, max_length=200)
    symptom: str = Field(min_length=4, max_length=1000)
    rootCause: str = Field(min_length=4, max_length=1000)


class KnowledgeCard(BaseModel):
    """Authoritative knowledge card schema aligned with docs/v2/01-CONTRACTS.md §4.1."""

    model_config = ConfigDict(populate_by_name=True)

    id: str = Field(min_length=3, max_length=120, pattern=r"^[a-z0-9][a-z0-9._-]{2,119}$")
    bookId: str = Field(min_length=2, max_length=120)
    bookTitle: str = Field(min_length=2, max_length=200)
    domain: SupportedDomain
    chapterPath: str = Field(min_length=2, max_length=300)
    title: str = Field(min_length=2, max_length=200)
    summary: str = Field(min_length=10, max_length=1500)
    keyConcepts: list[str] = Field(min_length=1, max_length=16)
    prerequisites: list[str] = Field(default_factory=list, max_length=12)
    typicalProblems: list[TypicalProblem] = Field(min_length=1, max_length=6)
    sourceAnchor: str = Field(min_length=1, max_length=200)
    tags: list[str] = Field(min_length=1, max_length=16)

    @field_validator("keyConcepts", "prerequisites", "tags")
    @classmethod
    def strip_and_dedupe(cls, values: list[str]) -> list[str]:
        seen: set[str] = set()
        result: list[str] = []
        for raw in values:
            item = raw.strip()
            if item and item not in seen:
                seen.add(item)
                result.append(item)
        return result


class BookManifest(BaseModel):
    id: str = Field(min_length=2, max_length=120)
    title: str = Field(min_length=2, max_length=200)
    domain: SupportedDomain
    author: str = Field(default="")
    sourceType: Literal["book", "official_docs", "handbook", "markdown", "pdf", "epub"] = "book"
    sourcePath: str = Field(default="")
    version: str = Field(default="1.0")


class KnowledgeCardBundle(BaseModel):
    book: BookManifest
    cards: list[KnowledgeCard] = Field(min_length=1)


def build_search_text(card: KnowledgeCard) -> str:
    parts: list[str] = [
        card.domain,
        card.bookTitle,
        card.chapterPath,
        card.title,
        card.summary,
        *card.keyConcepts,
        *card.prerequisites,
        *card.tags,
    ]
    for problem in card.typicalProblems:
        parts.extend([problem.title, problem.symptom, problem.rootCause])
    return " ".join(part.strip() for part in parts if part and part.strip())


def compute_content_hash(card: KnowledgeCard) -> str:
    canonical = json.dumps(card.model_dump(mode="json"), ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
