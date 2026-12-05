from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from extract_cards import extract_bundle
from import_sqlite import import_bundles_to_sqlite
from schemas import KnowledgeCardBundle
from validate_roadmap import DEFAULT_SKELETON_PATH, validate_bundles


def collect_sources(inputs: list[Path]) -> list[Path]:
    files: list[Path] = []
    for item in inputs:
        if item.is_dir():
            files.extend(sorted(p for p in item.iterdir() if p.suffix.lower() in {".md", ".pdf"}))
        elif item.is_file():
            files.append(item)
        else:
            raise FileNotFoundError(f"输入路径不存在：{item}")
    return files


def main() -> None:
    parser = argparse.ArgumentParser(
        description="End-to-end DeepTutor-inspired textbook -> KnowledgeCard -> roadmap validation -> SQLite pipeline."
    )
    parser.add_argument("inputs", nargs="+", type=Path, help="Input Markdown/PDF files or directories")
    parser.add_argument("--mode", choices=["heuristic", "llm"], default="heuristic")
    parser.add_argument("--out-dir", type=Path, default=None, help="Optional directory to write extracted JSON bundles")
    parser.add_argument("--db", type=Path, default=None, help="Optional SQLite DB path to import directly")
    parser.add_argument("--skeleton", type=Path, default=DEFAULT_SKELETON_PATH)
    args = parser.parse_args()

    sources = collect_sources(args.inputs)
    if not sources:
        raise RuntimeError("未找到任何 .md 或 .pdf 输入文件。")

    bundles: list[KnowledgeCardBundle] = []
    for source in sources:
        bundle = extract_bundle(source, mode=args.mode)
        bundles.append(bundle)
        if args.out_dir is not None:
            args.out_dir.mkdir(parents=True, exist_ok=True)
            out_file = args.out_dir / f"{bundle.book.id}.json"
            out_file.write_text(
                json.dumps(bundle.model_dump(mode="json"), ensure_ascii=False, indent=2),
                encoding="utf-8",
            )

    report = validate_bundles(bundles, args.skeleton)
    summary: dict[str, object] = {
        "sourcesProcessed": len(sources),
        "totalCards": report.total_cards,
        "validationOk": report.ok,
        "roadmapCoverage": report.roadmap_coverage,
        "errors": report.errors,
        "warnings": report.warnings,
    }
    if not report.ok:
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        sys.exit(1)

    if args.db is not None:
        import_result = import_bundles_to_sqlite(args.db, bundles)
        summary["sqliteImport"] = import_result

    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[run_pipeline] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
