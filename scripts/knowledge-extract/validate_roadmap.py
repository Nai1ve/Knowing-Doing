from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass, field
from pathlib import Path

from schemas import KnowledgeCardBundle

DEFAULT_SKELETON_PATH = Path(__file__).resolve().parent / "roadmap_skeleton.json"


@dataclass
class ValidationReport:
    ok: bool = True
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    total_cards: int = 0
    roadmap_coverage: dict[str, dict[str, int]] = field(default_factory=dict)


def detect_cycles(edges: dict[str, list[str]]) -> list[list[str]]:
    visited: set[str] = set()
    in_stack: set[str] = set()
    path: list[str] = []
    cycles: list[list[str]] = []

    def dfs(node: str) -> None:
        visited.add(node)
        in_stack.add(node)
        path.append(node)
        for nxt in edges.get(node, []):
            if nxt not in edges:
                continue
            if nxt not in visited:
                dfs(nxt)
            elif nxt in in_stack:
                idx = path.index(nxt)
                cycles.append([*path[idx:], nxt])
        path.pop()
        in_stack.remove(node)

    for node in edges:
        if node not in visited:
            dfs(node)
    return cycles


def validate_bundles(
    bundles: list[KnowledgeCardBundle],
    skeleton_path: Path = DEFAULT_SKELETON_PATH,
) -> ValidationReport:
    report = ValidationReport()
    skeleton = json.loads(skeleton_path.read_text(encoding="utf-8"))
    domains_skeleton: dict[str, dict[str, object]] = skeleton.get("domains", {})

    all_ids: set[str] = set()
    edges: dict[str, list[str]] = {}
    cards_by_domain: dict[str, set[str]] = {}
    domain_order_index: dict[str, dict[str, int]] = {}

    for domain, cfg in domains_skeleton.items():
        ordered = cfg.get("orderedTopics", [])
        if isinstance(ordered, list):
            domain_order_index[domain] = {str(topic): idx for idx, topic in enumerate(ordered)}

    for bundle in bundles:
        for card in bundle.cards:
            report.total_cards += 1
            if card.id in all_ids:
                report.errors.append(f"重复的知识卡 ID：{card.id}")
                report.ok = False
            all_ids.add(card.id)
            edges[card.id] = list(card.prerequisites)
            cards_by_domain.setdefault(card.domain, set()).add(card.id)

            if not card.typicalProblems:
                report.errors.append(f"知识卡 {card.id} 缺少典型工程问题 typicalProblems")
                report.ok = False

            # Check prerequisite ordering consistency against roadmap.sh skeleton
            order_map = domain_order_index.get(card.domain, {})
            if card.id in order_map:
                card_pos = order_map[card.id]
                for prereq in card.prerequisites:
                    if prereq in order_map and order_map[prereq] > card_pos:
                        report.errors.append(
                            f"前置依赖倒置：{card.id}(#{card_pos}) 依赖了后续主题 {prereq}(#{order_map[prereq]})"
                        )
                        report.ok = False

    cycles = detect_cycles(edges)
    for cycle in cycles:
        report.errors.append(f"检测到循环依赖：{' -> '.join(cycle)}")
        report.ok = False

    for card_id, prereqs in edges.items():
        for prereq in prereqs:
            if "." in prereq and prereq not in all_ids:
                report.warnings.append(f"知识卡 {card_id} 引用的前置 ID {prereq} 尚未在当前批次中入库")

    for domain, cfg in domains_skeleton.items():
        ordered = cfg.get("orderedTopics", [])
        if not isinstance(ordered, list):
            continue
        present = cards_by_domain.get(domain, set())
        matched = sum(1 for topic in ordered if topic in present)
        report.roadmap_coverage[domain] = {
            "cards": len(present),
            "skeletonTotal": len(ordered),
            "skeletonCovered": matched,
        }

    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate KnowledgeCard JSON bundles against roadmap.sh skeleton.")
    parser.add_argument("bundles", nargs="+", type=Path, help="KnowledgeCard bundle JSON files")
    parser.add_argument("--skeleton", type=Path, default=DEFAULT_SKELETON_PATH)
    args = parser.parse_args()

    loaded: list[KnowledgeCardBundle] = []
    for path in args.bundles:
        data = json.loads(path.read_text(encoding="utf-8"))
        loaded.append(KnowledgeCardBundle.model_validate(data))

    report = validate_bundles(loaded, args.skeleton)
    print(
        json.dumps(
            {
                "ok": report.ok,
                "totalCards": report.total_cards,
                "roadmapCoverage": report.roadmap_coverage,
                "errors": report.errors,
                "warnings": report.warnings,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    if not report.ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
