# Triaggent Clinical Knowledge Graph Builder (3× NVIDIA GV100 32GB — Volta SM 70)

This directory builds the verbatim-quote-verified clinical burn/stabilization/transfer knowledge graph and `float16` embeddings on the **3× Quadro GV100 32GB (96 GB total HBM2)** server (`cis-neuron.mnsu.edu`).

## Hardware & Server Rules for Volta (GV100, SM 7.0)

1. **Use `llama-server` (CUDA 12) for LLM extraction:** Ollama's CUDA 13 build lacks `sm_70` kernels; `~/work/llamacpp_v12/llama-server` with `LD_LIBRARY_PATH=$HOME/work/llamacpp_v12` runs `Qwen3.5-27B-Q6_K.gguf` cleanly across all 3 GPUs (ports `8080`, `8081`, `8082`).
2. **No `bfloat16`, no FlashAttention-2:** PyTorch embedding runs use `torch.float16` on `CUDA_VISIBLE_DEVICES=0` with `LD_LIBRARY_PATH=$HOME/.conda/lib` (required for conda SciPy/sklearn C++ ABI).
3. **Never write `JUPYTERHUB_TOKEN` to files:** Pass it via environment variable only when calling `../jupyter_gv100.py`.

## Outputs (`graph_out/`)

- `clinical_graph.v1.json` — canonicalized nodes, directed relation edges, applicability conditions, authority tiers, and verbatim `doc_char_start..doc_char_end` quotes.
- `clinical_graph.graphml` — GraphML export.
- `passage_neighbors.v1.json` — top-8 cross-document semantic neighbors per passage.
- `passage_embeddings_qwen3_0.6b.f16.npy` + `embedding_meta_qwen3_0.6b.json` — `Qwen/Qwen3-Embedding-0.6B` FP16 vectors.
- `passage_embeddings_minilm.f16.npy` + `embedding_meta_minilm.json` — `sentence-transformers/all-MiniLM-L6-v2` FP16 vectors.
- `graph_rejected.jsonl` — auditable log of every LLM triple rejected by Flightline's `exact_span()` verifier.
