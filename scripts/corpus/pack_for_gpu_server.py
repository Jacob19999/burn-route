"""Bundle passages, manifest, and the 3x GV100 GPU builder kit into triaggent_gpu_kit.tar.gz."""

from __future__ import annotations

import hashlib
import tarfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
CORPUS_ROOT = REPO_ROOT / "data" / "clinical-corpus"
KIT_SRC = Path(__file__).resolve().parent / "gpu_graph_builder"
OUT_TAR = CORPUS_ROOT / "triaggent_gpu_kit.tar.gz"


def main() -> None:
    passages = CORPUS_ROOT / "processed" / "passages.jsonl"
    parents = CORPUS_ROOT / "processed" / "parents.jsonl"
    manifest = CORPUS_ROOT / "manifest.json"
    if not passages.exists() or not manifest.exists():
        raise FileNotFoundError("Run parse_and_chunk.py before packing for the GPU server.")

    with tarfile.open(OUT_TAR, "w:gz") as tf:
        tf.add(passages, arcname="processed/passages.jsonl")
        if parents.exists():
            tf.add(parents, arcname="processed/parents.jsonl")
        tf.add(manifest, arcname="manifest.json")
        for f in sorted(KIT_SRC.iterdir()):
            if f.name == "__pycache__":
                continue
            tf.add(f, arcname=f"gpu_graph_builder/{f.name}")

    sha = hashlib.sha256(OUT_TAR.read_bytes()).hexdigest()
    size_mb = OUT_TAR.stat().st_size / (1024 * 1024)
    print(f"Packed {OUT_TAR} ({size_mb:.2f} MB) sha256={sha}")


if __name__ == "__main__":
    main()
