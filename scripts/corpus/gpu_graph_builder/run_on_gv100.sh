#!/usr/bin/env bash
set -euo pipefail

# Turnkey launcher for 3x NVIDIA Quadro GV100 32GB (Volta SM 70).
# Usage:
#   ./run_on_gv100.sh llamacpp  # Default: 3x llama.cpp CUDA 12 servers (ports 8080-8082)
#   ./run_on_gv100.sh ollama    # Alternative: 3x Ollama CUDA workers (ports 11434-11436)
#   ./run_on_gv100.sh vllm      # Alternative: 3x vLLM OpenAI servers (FP16 + XFORMERS)

MODE="${1:-llamacpp}"
MODEL="${MODEL:-qwen4-35b-a3b-q4km}"
GGUF_PATH="${GGUF_PATH:-$HOME/work/models/qwen4-35b-a3b-gguf/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf}"
LLAMACPP_DIR="${LLAMACPP_DIR:-$HOME/work/llamacpp_src/llama.cpp-b13000/build/bin}"
EMBED_MODELS="${EMBED_MODELS:-Qwen/Qwen3-Embedding-8B,sentence-transformers/all-MiniLM-L6-v2}"
EMBED_PY="${EMBED_PY:-$HOME/work/cis634/.venv/bin/python}"
PASSAGES="${PASSAGES:-../processed/passages.jsonl}"
OUT_DIR="${OUT_DIR:-../graph_out}"
PID_FILE="${PID_FILE:-../server_pids.txt}"

mkdir -p "$OUT_DIR"

cleanup() {
  if [[ -f "$PID_FILE" ]]; then
    while read -r pid; do
      [[ -n "$pid" ]] || continue
      if [[ -r "/proc/${pid}/cmdline" ]] && tr '\0' ' ' < "/proc/${pid}/cmdline" | grep -qE "llama-server|ollama|vllm"; then
        kill "$pid" 2>/dev/null || true
      fi
    done < "$PID_FILE"
  fi
}
trap cleanup EXIT

: > "$PID_FILE"

if [[ "$MODE" == "llamacpp" ]]; then
  echo "[GV100] Starting 3x llama-server (b13000, ports 8095-8097) with $GGUF_PATH..."
  for gpu in 0 1 2; do
    port=$((8095 + gpu))
    (
      cd "$LLAMACPP_DIR"
      CUDA_VISIBLE_DEVICES="$gpu" \
      setsid nohup ./llama-server \
        -m "$GGUF_PATH" \
        -ngl 99 -c 16384 -np 4 -fa on --jinja --no-reasoning-preserve \
        --host 127.0.0.1 --port "$port" \
        > "$OUT_DIR/srv${gpu}.log" 2>&1 < /dev/null &
      echo $! >> "$PID_FILE"
    )
  done

  echo "Waiting for llama-server health checks..."
  for port in 8095 8096 8097; do
    until curl -sf "http://127.0.0.1:${port}/health" >/dev/null; do sleep 3; done
  done

  python3 extract_clinical_graph.py \
    --passages "$PASSAGES" \
    --out "$OUT_DIR/graph_raw.jsonl" \
    --rejected "$OUT_DIR/graph_rejected.jsonl" \
    --model "$MODEL" \
    --hosts "http://127.0.0.1:8095,http://127.0.0.1:8096,http://127.0.0.1:8097" \
    --api-mode openai \
    --workers 12

elif [[ "$MODE" == "ollama" ]]; then
  echo "[GV100] Starting 3x data-parallel Ollama instances (CUDA_VISIBLE_DEVICES=0,1,2)..."
  for gpu in 0 1 2; do
    port=$((11434 + gpu))
    CUDA_VISIBLE_DEVICES="$gpu" \
    OLLAMA_HOST="127.0.0.1:${port}" \
    OLLAMA_NUM_PARALLEL=4 \
    OLLAMA_KEEP_ALIVE="30m" \
    setsid nohup ollama serve > "$OUT_DIR/ollama_gpu${gpu}.log" 2>&1 < /dev/null &
    echo $! >> "$PID_FILE"
  done

  sleep 4
  for gpu in 0 1 2; do
    OLLAMA_HOST="127.0.0.1:$((11434 + gpu))" ollama pull "$MODEL"
  done

  python3 extract_clinical_graph.py \
    --passages "$PASSAGES" \
    --out "$OUT_DIR/graph_raw.jsonl" \
    --rejected "$OUT_DIR/graph_rejected.jsonl" \
    --model "$MODEL" \
    --hosts "http://127.0.0.1:11434,http://127.0.0.1:11435,http://127.0.0.1:11436" \
    --api-mode ollama \
    --workers 12

elif [[ "$MODE" == "vllm" ]]; then
  echo "[GV100] Starting 3x data-parallel vLLM instances (Volta SM 70 safe: FP16 + XFORMERS + --enforce-eager)..."
  for gpu in 0 1 2; do
    port=$((8001 + gpu))
    CUDA_VISIBLE_DEVICES="$gpu" \
    VLLM_ATTENTION_BACKEND=XFORMERS \
    setsid nohup python3 -m vllm.entrypoints.openai.api_server \
      --model "$MODEL" \
      --port "$port" \
      --dtype half \
      --enforce-eager \
      --max-model-len 4096 \
      --gpu-memory-utilization 0.90 > "$OUT_DIR/vllm_gpu${gpu}.log" 2>&1 < /dev/null &
    echo $! >> "$PID_FILE"
  done

  for port in 8001 8002 8003; do
    until curl -sf "http://127.0.0.1:${port}/health" >/dev/null; do sleep 3; done
  done

  python3 extract_clinical_graph.py \
    --passages "$PASSAGES" \
    --out "$OUT_DIR/graph_raw.jsonl" \
    --rejected "$OUT_DIR/graph_rejected.jsonl" \
    --model "$MODEL" \
    --hosts "http://127.0.0.1:8001,http://127.0.0.1:8002,http://127.0.0.1:8003" \
    --api-mode openai \
    --workers 24
else
  echo "Unknown mode '$MODE'. Use 'llamacpp', 'ollama', or 'vllm'."
  exit 1
fi

cleanup
echo "[GV100] Merging verified graph + computing Volta FP16 embeddings ($EMBED_MODELS)..."
LD_LIBRARY_PATH="$HOME/.conda/lib:${LD_LIBRARY_PATH:-}" CUDA_VISIBLE_DEVICES=0 \
"$EMBED_PY" build_graph_and_embeddings.py \
  --passages "$PASSAGES" \
  --graph-raw "$OUT_DIR/graph_raw.jsonl" \
  --out-dir "$OUT_DIR" \
  --embed \
  --embed-models "$EMBED_MODELS" \
  --batch-size 64
