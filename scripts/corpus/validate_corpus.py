"""Automated integrity, exact-offset, and clinical-domain coverage validator."""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

CORPUS_ROOT = Path(__file__).resolve().parents[2] / "data" / "clinical-corpus"
MANIFEST_PATH = CORPUS_ROOT / "manifest.json"
PASSAGES_PATH = CORPUS_ROOT / "processed" / "passages.jsonl"

REQUIRED_TAGS = [
    "aba_referral",
    "tbsa_assessment",
    "fluid_resuscitation",
    "airway_inhalation",
    "chemical_burn",
    "hydrofluoric_acid",
    "electrical_burn",
    "pediatric",
    "escharotomy_compartment",
    "wound_hypothermia",
    "emtala_transfer",
    "contraindication_warning",
]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    if not MANIFEST_PATH.exists() or not PASSAGES_PATH.exists():
        print("FAIL: manifest.json or passages.jsonl missing")
        return 1

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    actual_passages_sha = sha256_file(PASSAGES_PATH)
    if actual_passages_sha != manifest["passages_sha256"]:
        print("FAIL: passages.jsonl SHA-256 mismatch")
        return 1

    docs_cache: dict[str, str] = {}
    for d in manifest["documents"]:
        raw_path = CORPUS_ROOT / d["raw_path"]
        proc_path = CORPUS_ROOT / d["processed_path"]
        if not raw_path.exists() or sha256_file(raw_path) != d["raw_sha256"]:
            print(f"FAIL: raw file SHA-256 mismatch for {d['doc_id']}")
            return 1
        if not proc_path.exists():
            print(f"FAIL: missing processed file for {d['doc_id']}")
            return 1
        text = proc_path.read_text(encoding="utf-8")
        if hashlib.sha256(text.encode("utf-8")).hexdigest() != d["processed_sha256"]:
            print(f"FAIL: processed SHA-256 mismatch for {d['doc_id']}")
            return 1
        docs_cache[d["doc_id"]] = text

    passage_count = 0
    tag_hits = {t: 0 for t in REQUIRED_TAGS}
    seen_ids: set[str] = set()

    with PASSAGES_PATH.open(encoding="utf-8") as f:
        for line_no, line in enumerate(f, 1):
            p = json.loads(line)
            passage_count += 1
            pid = p["passage_id"]
            if pid in seen_ids:
                print(f"FAIL: duplicate passage_id {pid}")
                return 1
            seen_ids.add(pid)
            doc_text = docs_cache.get(p["doc_id"])
            if doc_text is None:
                print(f"FAIL: passage {pid} references unknown doc_id {p['doc_id']}")
                return 1
            sliced = doc_text[p["char_start"] : p["char_end"]]
            if sliced != p["text"]:
                print(
                    f"FAIL: offset mismatch on {pid} (line {line_no}): "
                    f"expected len={len(p['text'])}, got len={len(sliced)}"
                )
                return 1
            for t in p.get("clinical_tags", []):
                if t in tag_hits:
                    tag_hits[t] += 1

    if passage_count != manifest["passage_count"]:
        print(f"FAIL: passage count mismatch ({passage_count} vs {manifest['passage_count']})")
        return 1

    missing_tags = [t for t, c in tag_hits.items() if c == 0]
    if missing_tags:
        print(f"FAIL: zero passages matched required clinical tags: {missing_tags}")
        return 1

    print(f"PASS: {len(docs_cache)} docs SHA-256 verified")
    print(f"PASS: {passage_count} passages exact-offset verified (100% doc_text[char_start:char_end] == text)")
    print("PASS: Clinical domain coverage:")
    for t, c in tag_hits.items():
        print(f"  - {t}: {c} passages")
    return 0


if __name__ == "__main__":
    sys.exit(main())
