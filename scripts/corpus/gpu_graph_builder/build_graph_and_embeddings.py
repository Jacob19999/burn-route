"""Merge verified clinical graph extractions into clinical_graph.v1.json (+ GraphML)
and optionally compute float16 Volta-safe dense passage embeddings.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

TIER_ORDER = {
    "1_mandatory_standard": 1,
    "2_clinical_practice_guideline": 2,
    "3_regional_protocol_order_set": 3,
    "4_peer_reviewed_reference": 4,
    "5_product_rule": 5,
}

SYNONYMS = {
    "total body surface area": "tbsa",
    "%tbsa": "tbsa",
    "% tbsa": "tbsa",
    "lactated ringer's": "lactated ringers",
    "lactated ringer": "lactated ringers",
    "lr": "lactated ringers",
    "aba verified burn center": "aba_verified_burn",
    "verified burn center": "aba_verified_burn",
    "american burn association": "aba",
    "hydrofluoric acid": "hydrofluoric acid",
    "hf": "hydrofluoric acid",
    "carbon monoxide": "carbon monoxide",
    "co poisoning": "carbon monoxide",
    "inhalation injury": "inhalation injury",
    "smoke inhalation": "inhalation injury",
}


def canonicalize(text: str) -> str:
    norm = re.sub(r"\s+", " ", text.strip().lower())
    return SYNONYMS.get(norm, norm)


def best_tier(a: str | None, b: str) -> str:
    if not a:
        return b
    return a if TIER_ORDER.get(a, 99) <= TIER_ORDER.get(b, 99) else b


def build_graph(passages_path: Path, graph_raw_path: Path) -> dict[str, Any]:
    passages: dict[str, dict[str, Any]] = {}
    with passages_path.open(encoding="utf-8") as f:
        for line in f:
            if line.strip():
                p = json.loads(line)
                passages[p["passage_id"]] = p

    parents_path = passages_path.parent / "parents.jsonl"
    if parents_path.exists():
        with parents_path.open(encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    par = json.loads(line)
                    passages[par["parent_id"]] = par

    nodes: dict[str, dict[str, Any]] = {}
    edges: dict[tuple[str, str, str], dict[str, Any]] = {}
    total_verified = 0
    total_rejected = 0

    with graph_raw_path.open(encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            rec = json.loads(line)
            if "graph" not in rec:
                continue
            unit_id = rec["passage_id"]
            p = passages.get(unit_id)
            if not p:
                continue
            total_rejected += int(rec.get("rejected_triple_count", 0))
            tier = p["authority_tier"]
            col = p["collection"]

            for tri in rec["graph"].get("triples", []):
                total_verified += 1
                s_label = canonicalize(tri["s"])
                o_label = canonicalize(tri["o"])
                rel = tri["r"]
                if not s_label or not o_label or s_label == o_label:
                    continue
                ev_pid = tri.get("passage_id") or unit_id
                ev_p = passages.get(ev_pid) or p

                for label, etype in ((s_label, tri.get("s_type", "clinical_finding")), (o_label, tri.get("o_type", "stabilization_procedure"))):
                    if label not in nodes:
                        nodes[label] = {
                            "id": label,
                            "label": label,
                            "type": etype,
                            "mention_count": 0,
                            "collections": [],
                            "best_authority_tier": tier,
                            "sample_passages": [],
                        }
                    nd = nodes[label]
                    nd["mention_count"] += 1
                    nd["best_authority_tier"] = best_tier(nd["best_authority_tier"], tier)
                    if col not in nd["collections"]:
                        nd["collections"].append(col)
                    if ev_pid not in nd["sample_passages"] and len(nd["sample_passages"]) < 8:
                        nd["sample_passages"].append(ev_pid)

                key = (s_label, rel, o_label)
                if key not in edges:
                    edges[key] = {
                        "source": s_label,
                        "relation": rel,
                        "target": o_label,
                        "conditions": [],
                        "support_count": 0,
                        "best_authority_tier": tier,
                        "evidence": [],
                    }
                ed = edges[key]
                ed["support_count"] += 1
                ed["best_authority_tier"] = best_tier(ed["best_authority_tier"], tier)
                cond = tri.get("condition", "").strip()
                if cond and cond not in ed["conditions"]:
                    ed["conditions"].append(cond)
                if len(ed["evidence"]) < 12:
                    ed["evidence"].append({
                        "passage_id": ev_pid,
                        "doc_id": ev_p["doc_id"],
                        "doc_title": ev_p["doc_title"],
                        "authority_tier": ev_p["authority_tier"],
                        "page_start": ev_p["page_start"],
                        "section_path": ev_p["section_path"],
                        "quote": tri["quote"],
                        "doc_char_start": tri["doc_char_start"],
                        "doc_char_end": tri["doc_char_end"],
                    })

    sorted_nodes = sorted(nodes.values(), key=lambda n: (-n["mention_count"], n["label"]))
    sorted_edges = sorted(edges.values(), key=lambda e: (TIER_ORDER.get(e["best_authority_tier"], 99), -e["support_count"]))

    return {
        "schema": "triaggent-clinical-graph/v1",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "passages_sha256": hashlib.sha256(passages_path.read_bytes()).hexdigest(),
        "stats": {
            "node_count": len(sorted_nodes),
            "edge_count": len(sorted_edges),
            "verified_triple_mentions": total_verified,
            "rejected_ungrounded_triples": total_rejected,
        },
        "nodes": sorted_nodes,
        "edges": sorted_edges,
    }


def write_graphml(graph: dict[str, Any], out_path: Path) -> None:
    root = ET.Element("graphml", xmlns="http://graphml.graphdrawing.org/xmlns")
    for kid, name, attr_for in [
        ("d0", "type", "node"),
        ("d1", "mention_count", "node"),
        ("d2", "best_authority_tier", "node"),
        ("d3", "relation", "edge"),
        ("d4", "support_count", "edge"),
        ("d5", "best_authority_tier", "edge"),
    ]:
        ET.SubElement(root, "key", id=kid, **{"for": attr_for, "attr.name": name, "attr.type": "int" if "count" in name else "string"})

    g = ET.SubElement(root, "graph", id="triaggent_clinical_graph", edgedefault="directed")
    for n in graph["nodes"]:
        nel = ET.SubElement(g, "node", id=n["id"])
        ET.SubElement(nel, "data", key="d0").text = n["type"]
        ET.SubElement(nel, "data", key="d1").text = str(n["mention_count"])
        ET.SubElement(nel, "data", key="d2").text = n["best_authority_tier"]

    for i, e in enumerate(graph["edges"]):
        eel = ET.SubElement(g, "edge", id=f"e{i}", source=e["source"], target=e["target"])
        ET.SubElement(eel, "data", key="d3").text = e["relation"]
        ET.SubElement(eel, "data", key="d4").text = str(e["support_count"])
        ET.SubElement(eel, "data", key="d5").text = e["best_authority_tier"]

    out_path.write_bytes(ET.tostring(root, encoding="utf-8", xml_declaration=True))


def _model_slug(model_name: str) -> str:
    low = model_name.lower()
    if "qwen3-embedding-8b" in low:
        return "qwen3_8b"
    if "qwen3-embedding-4b" in low:
        return "qwen3_4b"
    if "qwen3-embedding-0.6b" in low:
        return "qwen3_0.6b"
    if "minilm" in low:
        return "minilm"
    return re.sub(r"[^a-z0-9._-]+", "_", low.split("/")[-1])


def compute_embeddings(passages_path: Path, out_dir: Path, model_names: list[str], batch_size: int) -> None:
    import numpy as np
    import torch
    from sentence_transformers import SentenceTransformer

    passages = [json.loads(line) for line in passages_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    texts = [p.get("embed_text") or f"{p['doc_title']} | {p['section_path']}\n{p['text']}" for p in passages]
    ids = [p["passage_id"] for p in passages]

    # GV100 (Volta SM 70) supports FP16 natively, NOT bfloat16.
    device = "cuda" if torch.cuda.is_available() else "cpu"
    neighbor_source_vecs = None
    neighbor_source_model = None

    for model_name in model_names:
        slug = _model_slug(model_name)
        kwargs = {"torch_dtype": torch.float16} if device == "cuda" else {}
        try:
            model = SentenceTransformer(model_name, device=device, model_kwargs=kwargs, local_files_only=True)
        except Exception:
            model = SentenceTransformer(model_name, device=device, model_kwargs=kwargs)

        vecs = model.encode(
            texts,
            batch_size=batch_size,
            normalize_embeddings=True,
            show_progress_bar=True,
            convert_to_numpy=True,
        ).astype(np.float16)

        npy_path = out_dir / f"passage_embeddings_{slug}.f16.npy"
        np.save(npy_path, vecs)
        meta = {
            "model": model_name,
            "slug": slug,
            "dtype": "float16",
            "shape": list(vecs.shape),
            "passage_ids": ids,
            "embeddings_sha256": hashlib.sha256(npy_path.read_bytes()).hexdigest(),
        }
        (out_dir / f"embedding_meta_{slug}.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        print(f"Saved embeddings {vecs.shape} -> {npy_path}")

        if (
            neighbor_source_vecs is None
            or slug == "qwen3_8b"
            or (slug == "qwen3_0.6b" and _model_slug(neighbor_source_model or "") != "qwen3_8b")
        ):
            neighbor_source_vecs = vecs
            neighbor_source_model = model_name

        del model
        if device == "cuda":
            torch.cuda.empty_cache()

    if neighbor_source_vecs is not None:
        v32 = neighbor_source_vecs.astype(np.float32)
        sim = v32 @ v32.T
        neighbors: dict[str, list[dict[str, Any]]] = {}
        doc_ids = [p["doc_id"] for p in passages]
        for i, pid in enumerate(ids):
            order = np.argsort(-sim[i])
            picks: list[dict[str, Any]] = []
            for j in order:
                j_int = int(j)
                if j_int == i or doc_ids[j_int] == doc_ids[i]:
                    continue
                picks.append({
                    "passage_id": ids[j_int],
                    "doc_id": doc_ids[j_int],
                    "score": round(float(sim[i, j_int]), 4),
                })
                if len(picks) >= 8:
                    break
            neighbors[pid] = picks
        nb_path = out_dir / "passage_neighbors.v1.json"
        nb_path.write_text(
            json.dumps(
                {
                    "schema": "triaggent-passage-neighbors/v1",
                    "model": neighbor_source_model,
                    "top_k_cross_doc": 8,
                    "neighbors": neighbors,
                },
                separators=(",", ":"),
            ),
            encoding="utf-8",
        )
        print(f"Saved cross-document passage neighbors ({len(neighbors)} passages) -> {nb_path}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--passages", type=Path, required=True)
    ap.add_argument("--graph-raw", type=Path, required=True)
    ap.add_argument("--out-dir", type=Path, default=Path("graph_out"))
    ap.add_argument("--embed", action="store_true")
    ap.add_argument(
        "--embed-models",
        default="Qwen/Qwen3-Embedding-8B,sentence-transformers/all-MiniLM-L6-v2",
        help="Comma-separated embedding models to encode in float16 on GPU 0",
    )
    ap.add_argument("--batch-size", type=int, default=32)
    args = ap.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    graph = build_graph(args.passages, args.graph_raw)

    json_path = args.out_dir / "clinical_graph.v1.json"
    json_path.write_text(json.dumps(graph, indent=2, ensure_ascii=False), encoding="utf-8")
    write_graphml(graph, args.out_dir / "clinical_graph.graphml")
    print(
        f"Built clinical graph: {graph['stats']['node_count']} nodes, "
        f"{graph['stats']['edge_count']} verified edges "
        f"(rejected ungrounded triples: {graph['stats']['rejected_ungrounded_triples']})"
    )

    if args.embed:
        models = [m.strip() for m in args.embed_models.split(",") if m.strip()]
        compute_embeddings(args.passages, args.out_dir, models, args.batch_size)


if __name__ == "__main__":
    main()
