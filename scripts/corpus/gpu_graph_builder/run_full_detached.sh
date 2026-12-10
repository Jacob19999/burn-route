#!/usr/bin/env bash
set -euo pipefail

# Autonomous detached GV100 graph extraction + FP16 dual-embedding pipeline.
# Assumes 3x llama-server instances are already healthy on 127.0.0.1:8095-8097
# with PIDs recorded in ../server_pids.txt.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PARENTS="${PARENTS:-../processed/parents.jsonl}"
PASSAGES="${PASSAGES:-../processed/passages.jsonl}"
OUT_DIR="${OUT_DIR:-../graph_out}"
PID_FILE="${PID_FILE:-../server_pids.txt}"
HOSTS="${HOSTS:-http://127.0.0.1:8095,http://127.0.0.1:8096,http://127.0.0.1:8097}"
MODEL="${MODEL:-qwen4-35b-a3b-q4km}"
WORKERS="${WORKERS:-24}"
EMBED_PY="${EMBED_PY:-$HOME/work/cis634/.venv/bin/python}"
EMBED_MODELS="${EMBED_MODELS:-Qwen/Qwen3-Embedding-8B,sentence-transformers/all-MiniLM-L6-v2}"
BATCH_SIZE="${BATCH_SIZE:-32}"

mkdir -p "$OUT_DIR"

echo "[pipeline] Starting graph extraction at $(date -u +%Y-%m-%dT%H:%M:%SZ) with workers=$WORKERS"

set +e
python3 extract_clinical_graph.py \
  --passages "$PARENTS" \
  --child-passages "$PASSAGES" \
  --out "$OUT_DIR/graph_raw.jsonl" \
  --rejected "$OUT_DIR/graph_rejected.jsonl" \
  --model "$MODEL" \
  --hosts "$HOSTS" \
  --api-mode openai \
  --workers "$WORKERS"
EXT_RC=$?
set -e

if [[ "$EXT_RC" -ne 0 ]]; then
  echo "[pipeline] Initial extraction exited $EXT_RC; retrying gaps once after 5s..."
  sleep 5
  python3 extract_clinical_graph.py \
    --passages "$PARENTS" \
    --child-passages "$PASSAGES" \
    --out "$OUT_DIR/graph_raw.jsonl" \
    --rejected "$OUT_DIR/graph_rejected.jsonl" \
    --model "$MODEL" \
    --hosts "$HOSTS" \
    --api-mode openai \
    --workers "$WORKERS"
fi

echo "[pipeline] Extraction finished at $(date -u +%Y-%m-%dT%H:%M:%SZ). Stopping llama-server PIDs..."
if [[ -f "$PID_FILE" ]]; then
  while read -r pid; do
    [[ -n "$pid" ]] || continue
    if [[ -r "/proc/${pid}/cmdline" ]] && tr '\0' ' ' < "/proc/${pid}/cmdline" | grep -q "llama-server"; then
      echo "[pipeline] Killing llama-server PID $pid"
      kill "$pid" 2>/dev/null || true
    fi
  done < "$PID_FILE"
fi

sleep 4

echo "[pipeline] Building clinical graph + FP16 embeddings ($EMBED_MODELS) on GPU 0..."
LD_LIBRARY_PATH="${HOME}/.conda/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
CUDA_VISIBLE_DEVICES=0 \
"$EMBED_PY" build_graph_and_embeddings.py \
  --passages "$PASSAGES" \
  --graph-raw "$OUT_DIR/graph_raw.jsonl" \
  --out-dir "$OUT_DIR" \
  --embed \
  --embed-models "$EMBED_MODELS" \
  --batch-size "$BATCH_SIZE"

python3 - "$OUT_DIR" <<'PYEOF'
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

out_dir = Path(sys.argv[1])
stats_path = out_dir / "graph_stats.json"
stats = json.loads(stats_path.read_text(encoding="utf-8")) if stats_path.exists() else {}
payload = {
    "status": "complete",
    "completed_at_utc": datetime.now(timezone.utc).isoformat(),
    "out_dir": str(out_dir.resolve()),
    "graph_stats": stats,
}
(out_dir / "PIPELINE_COMPLETE.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")
print("[pipeline] Wrote PIPELINE_COMPLETE.json:", json.dumps(payload))
PYEOF
