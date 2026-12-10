"""Audit chunk length, token budgets, heading hierarchy, table splitting, and noise."""

from __future__ import annotations

import json
import re
from collections import defaultdict
from pathlib import Path

CORPUS_ROOT = Path(__file__).resolve().parents[2] / "data" / "clinical-corpus"
PASSAGES_PATH = CORPUS_ROOT / "processed" / "passages.jsonl"
PARENTS_PATH = CORPUS_ROOT / "processed" / "parents.jsonl"
DOCS_DIR = CORPUS_ROOT / "processed" / "docs"
MANIFEST_PATH = CORPUS_ROOT / "manifest.json"
AUDIT_MD_PATH = CORPUS_ROOT / "CHUNKING_AUDIT.md"


def pct(vals: list[int], p: float) -> int:
    s = sorted(vals)
    return s[min(len(s) - 1, int(len(s) * p))] if s else 0


def main() -> None:
    passages = [json.loads(l) for l in PASSAGES_PATH.read_text(encoding="utf-8").splitlines() if l.strip()]
    parents = [json.loads(l) for l in PARENTS_PATH.read_text(encoding="utf-8").splitlines() if l.strip()] if PARENTS_PATH.exists() else []
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))

    words = [p["word_count"] for p in passages]
    est_toks = [int(len(p.get("embed_text", p["text"]).split()) * 1.4) for p in passages]

    # Exact MiniLM tokenizer check if cached locally in transformers
    exact_toks: list[int] | None = None
    try:
        from transformers import AutoTokenizer
        tok = AutoTokenizer.from_pretrained("sentence-transformers/all-MiniLM-L6-v2", local_files_only=True)
        exact_toks = [len(tok.encode(p.get("embed_text", p["text"]), truncation=False)) for p in passages]
    except Exception:
        pass

    page_comments = sum("<!-- PAGE" in p["text"] for p in passages)
    img_placeholders = sum("Image not available" in p["text"] or "<!-- image -->" in p["text"] for p in passages)
    flat_paths = sum(">" not in p["section_path"] for p in passages)
    tbl_chunks = sum("| ---" in p["text"] or bool(p.get("table_header")) for p in passages)
    tbl_hdr_repeated = sum(bool(p.get("table_header")) for p in passages)
    tiny_40 = sum(w < 40 for w in words)
    over_200 = sum(w > 200 for w in words)
    over_350 = sum(w > 350 for w in words)

    docling_docs = [d["doc_id"] for d in manifest["documents"] if d["parser_used"] == "docling"]
    docling_headings = 0
    for did in docling_docs:
        txt = (DOCS_DIR / f"{did}.md").read_text(encoding="utf-8")
        docling_headings += sum(1 for ln in txt.splitlines() if re.match(r"^#{1,4}\s+", ln))

    tok_vec = exact_toks if exact_toks is not None else est_toks
    tok_label = "Exact MiniLM tokens" if exact_toks is not None else "Est. WordPiece tokens (1.4x)"
    ov_256 = sum(t > 256 for t in tok_vec)
    ov_512 = sum(t > 512 for t in tok_vec)

    lines = [
        "# Triaggent Clinical Corpus Chunking Audit",
        "",
        f"- **Corpus Version:** `{manifest['corpus_version']}`",
        f"- **Child Passages:** {len(passages):,} (Parent Section Blocks: {len(parents):,})",
        f"- **Child Word Distribution:** min={min(words)}, p5={pct(words,0.05)}, p25={pct(words,0.25)}, median={pct(words,0.5)}, p75={pct(words,0.75)}, p90={pct(words,0.9)}, p95={pct(words,0.95)}, p99={pct(words,0.99)}, max={max(words)}",
        f"- **{tok_label}:** median={pct(tok_vec,0.5)}, p90={pct(tok_vec,0.9)}, p99={pct(tok_vec,0.99)}, max={max(tok_vec)}",
        f"- **MiniLM 256-Token Overflow:** {ov_256}/{len(passages)} ({100*ov_256/len(passages):.1f}%)",
        f"- **512-Token Overflow:** {ov_512}/{len(passages)} ({100*ov_512/len(passages):.1f}%)",
        f"- **Tiny (<40w):** {tiny_40} | **>200w:** {over_200} | **>350w:** {over_350}",
        f"- **Docling PDF/DOCX Headings Recovered:** {docling_headings} across {len(docling_docs)} docs",
        f"- **Flat `section_path` (no `>`):** {flat_paths}/{len(passages)} ({100*flat_paths/len(passages):.1f}%)",
        f"- **Table Chunks:** {tbl_chunks} (with repeated `table_header`: {tbl_hdr_repeated})",
        f"- **HTML `<!-- PAGE -->` Leakage:** {page_comments} | **Image Placeholders:** {img_placeholders}",
        "",
        "## By Collection",
        "",
        "| Collection | Passages | Median (w) | p90 (w) | Max (w) | Tiny (<40w) | >256 tok | Tables |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    by_col = defaultdict(list)
    for p, t in zip(passages, tok_vec):
        by_col[p["collection"]].append((p, t))
    for col, items in sorted(by_col.items()):
        ws = [p["word_count"] for p, _ in items]
        ov = sum(1 for _, t in items if t > 256)
        tb = sum(1 for p, _ in items if "| ---" in p["text"] or p.get("table_header"))
        tn = sum(1 for w in ws if w < 40)
        lines.append(f"| `{col}` | {len(items)} | {pct(ws,0.5)} | {pct(ws,0.9)} | {max(ws)} | {tn} | {ov} | {tb} |")

    AUDIT_MD_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
