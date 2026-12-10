"""Multi-GPU Clinical Knowledge Graph Extractor for 3x NVIDIA GV100 (Volta SM 70).

Modeled on triaggent_consulting/asrs-graph/llm_graph.py and hardened with
Flightline's _exact_span() verbatim quote-offset verification so ungrounded
triples are rejected and logged separately before graph assembly.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

PROMPT_VERSION = "clinical_v1"

ENTITY_TYPES = [
    "clinical_finding",
    "burn_mechanism",
    "anatomic_site",
    "threshold_or_formula",
    "red_flag",
    "referral_criterion",
    "stabilization_procedure",
    "contraindication",
    "antidote_or_agent",
    "hospital_capability",
    "transfer_requirement",
    "population",
]

RELATIONS = [
    "triggers_referral",
    "indicates_stabilization",
    "contraindicated_in",
    "do_not_do",
    "warns_red_flag",
    "requires_capability",
    "requires_input",
    "calculated_by",
    "antidote_for",
    "staged_before",
    "documented_on",
    "applies_to_population",
    "differentiates_from",
]

_STR = {"type": "string", "maxLength": 80}
_STR_ARR = {"type": "array", "items": _STR, "maxItems": 4}
_QUOTE = {"type": "string", "maxLength": 360}

SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "triples": {
            "type": "array",
            "maxItems": 10,
            "items": {
                "type": "object",
                "properties": {
                    "s": _STR,
                    "s_type": {"type": "string", "enum": ENTITY_TYPES},
                    "r": {"type": "string", "enum": RELATIONS},
                    "o": _STR,
                    "o_type": {"type": "string", "enum": ENTITY_TYPES},
                    "condition": {"type": "string", "maxLength": 120},
                    "quote": _QUOTE,
                },
                "required": ["s", "s_type", "r", "o", "o_type", "condition", "quote"],
            },
        },
        "clinical_findings": _STR_ARR,
        "burn_mechanisms": _STR_ARR,
        "anatomic_sites": _STR_ARR,
        "thresholds_and_formulas": _STR_ARR,
        "red_flags": _STR_ARR,
        "referral_criteria": _STR_ARR,
        "stabilization_procedures": _STR_ARR,
        "contraindications": _STR_ARR,
        "antidotes_and_agents": _STR_ARR,
        "hospital_capabilities": _STR_ARR,
        "transfer_requirements": _STR_ARR,
        "populations": _STR_ARR,
    },
    "required": [
        "triples",
        "clinical_findings",
        "burn_mechanisms",
        "anatomic_sites",
        "thresholds_and_formulas",
        "red_flags",
        "referral_criteria",
        "stabilization_procedures",
        "contraindications",
        "antidotes_and_agents",
        "hospital_capabilities",
        "transfer_requirements",
        "populations",
    ],
}

SYSTEM_PROMPT = f"""You extract a structured clinical knowledge graph from burn care, prehospital stabilization, toxicology, and interfacility transfer documents.
Return JSON only matching the schema. Use concise canonical clinical phrases (lowercase except proper acronyms like TBSA, ABA, EMTALA, HEMS, LR, D5LR).
Every triple MUST be directly supported by a VERBATIM contiguous quote copied from the supplied passage text (no paraphrasing inside "quote").
Allowed relations: {RELATIONS}.
Allowed entity types: {ENTITY_TYPES}.
Rules:
- Put any applicability condition (e.g. "partial-thickness >=10% TBSA", "adult >=18y", "hydrofluoric acid", "weight >=40 kg", "trauma dominant") in "condition" (or "" if unconditional).
- Never invent thresholds, drug doses, or rules not explicitly written in the passage.
- If a passage is purely background/epidemiology with no actionable clinical or transfer links, return empty lists and triples: []."""


def exact_span(text: str, quote: str) -> dict[str, Any] | None:
    """Flightline exact-span verifier: maps whitespace-normalized quote back to exact passage offsets."""
    if not isinstance(quote, str) or not quote.strip() or len(quote) > 4000:
        return None
    tokens = quote.split()
    if len(tokens) < 3 and len(quote.strip()) < 15:
        return None
    pattern = r"\s+".join(re.escape(t) for t in tokens)
    match = re.search(pattern, text)
    if not match:
        return None
    if match.start() and text[match.start() - 1].isalnum() and match.group(0)[0].isalnum():
        return None
    if match.end() < len(text) and text[match.end()].isalnum() and match.group(0)[-1].isalnum():
        return None
    return {"quote": match.group(0), "start": match.start(), "end": match.end()}


def _resolve_child_passage_id(
    unit_id: str,
    doc_char_start: int,
    doc_char_end: int,
    children_by_parent: dict[str, list[dict[str, Any]]] | None,
) -> str:
    if not children_by_parent:
        return unit_id
    kids = children_by_parent.get(unit_id)
    if not kids:
        return unit_id
    best_id = kids[0]["passage_id"]
    best_overlap = -1
    for c in kids:
        ov = min(doc_char_end, int(c["char_end"])) - max(doc_char_start, int(c["char_start"]))
        if ov > best_overlap:
            best_overlap = ov
            best_id = c["passage_id"]
    return best_id


def verify_extraction(
    passage: dict[str, Any],
    raw_graph: dict[str, Any],
    children_by_parent: dict[str, list[dict[str, Any]]] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Keep only triples whose verbatim quote verifies inside passage['text']."""
    text = passage["text"]
    unit_id = passage.get("passage_id") or passage.get("parent_id", "")
    base_char = int(passage.get("char_start", 0))
    verified_triples: list[dict[str, Any]] = []
    rejected_triples: list[dict[str, Any]] = []

    for tri in raw_graph.get("triples", []):
        if not isinstance(tri, dict):
            continue
        s = str(tri.get("s", "")).strip()
        r = str(tri.get("r", "")).strip()
        o = str(tri.get("o", "")).strip()
        quote = str(tri.get("quote", "")).strip()
        if not s or not o or r not in RELATIONS:
            rejected_triples.append({**tri, "reject_reason": "invalid_triple_fields"})
            continue
        span = exact_span(text, quote)
        if span is None:
            rejected_triples.append({**tri, "reject_reason": "quote_not_found_verbatim"})
            continue
        d_start = base_char + span["start"]
        d_end = base_char + span["end"]
        child_pid = _resolve_child_passage_id(unit_id, d_start, d_end, children_by_parent)
        verified_triples.append({
            "s": s,
            "s_type": tri.get("s_type", "clinical_finding"),
            "r": r,
            "o": o,
            "o_type": tri.get("o_type", "stabilization_procedure"),
            "condition": str(tri.get("condition", "")).strip(),
            "quote": span["quote"],
            "passage_id": child_pid,
            "passage_char_start": span["start"],
            "passage_char_end": span["end"],
            "doc_char_start": d_start,
            "doc_char_end": d_end,
        })

    cleaned = {k: raw_graph.get(k, []) for k in SCHEMA["properties"] if k != "triples"}
    cleaned["triples"] = verified_triples
    return cleaned, rejected_triples


def _post_json(url: str, payload: dict[str, Any], timeout: float) -> dict[str, Any]:
    last_exc: Exception | None = None
    for attempt in range(3):
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = ""
            try:
                body = exc.read().decode("utf-8", "ignore")[:300]
            except Exception:
                pass
            raise RuntimeError(f"HTTP {exc.code} from {url}: {body}") from exc
        except Exception as exc:
            last_exc = exc
            if attempt < 2:
                time.sleep(2.0)
                continue
            raise
    assert last_exc is not None
    raise last_exc


def _parse_json_content(content: str) -> dict[str, Any]:
    txt = content.strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*|\s*```$", "", txt, flags=re.I | re.S).strip()
    try:
        return json.loads(txt)
    except json.JSONDecodeError:
        m = re.search(r"\{[\s\S]*\}", txt)
        if not m:
            raise
        return json.loads(m.group(0))


def call_llm(passage: dict[str, Any], model: str, host: str, api_mode: str, timeout: float = 240.0) -> dict[str, Any]:
    tbl_hdr = passage.get("table_header", "").strip()
    tbl_ctx = f"\nTable column headers for rows below:\n{tbl_hdr}\n" if tbl_hdr else ""
    user_msg = (
        f"Document: {passage['doc_title']} | Authority: {passage['authority_tier']} | Section: {passage['section_path']}\n"
        f"{tbl_ctx}\n"
        f"Passage text:\n{passage['text']}"
    )
    if api_mode == "ollama":
        resp = _post_json(
            f"{host.rstrip('/')}/api/chat",
            {
                "model": model,
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": user_msg},
                ],
                "format": SCHEMA,
                "think": False,
                "stream": False,
                "keep_alive": "30m",
                "options": {"temperature": 0, "num_ctx": 4096, "num_predict": 1200},
            },
            timeout=timeout,
        )
        content = resp["message"]["content"]
        return {
            "raw_graph": _parse_json_content(content),
            "prompt_tokens": resp.get("prompt_eval_count"),
            "output_tokens": resp.get("eval_count"),
        }
    elif api_mode == "openai":
        resp = _post_json(
            f"{host.rstrip('/')}/v1/chat/completions",
            {
                "model": model,
                "temperature": 0,
                "max_tokens": 2400,
                "chat_template_kwargs": {"enable_thinking": False},
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": user_msg},
                ],
                "response_format": {
                    "type": "json_schema",
                    "json_schema": {"name": "clinical_graph", "strict": True, "schema": SCHEMA},
                },
            },
            timeout=timeout,
        )
        content = resp["choices"][0]["message"]["content"]
        usage = resp.get("usage", {})
        return {
            "raw_graph": _parse_json_content(content),
            "prompt_tokens": usage.get("prompt_tokens"),
            "output_tokens": usage.get("completion_tokens"),
        }
    else:
        raise ValueError(f"Unsupported api_mode: {api_mode}")


def load_done_ids(path: Path) -> set[str]:
    if not path.exists():
        return set()
    done: set[str] = set()
    with path.open(encoding="utf-8") as f:
        for line in f:
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                continue
            if "graph" in rec:
                done.add(rec["passage_id"])
    return done


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--passages", type=Path, required=True, help="passages.jsonl or parents.jsonl")
    ap.add_argument("--child-passages", type=Path, default=None, help="Optional child passages.jsonl when extracting from parents.jsonl")
    ap.add_argument("--out", type=Path, default=Path("graph_raw.jsonl"))
    ap.add_argument("--rejected", type=Path, default=Path("graph_rejected.jsonl"))
    ap.add_argument("--model", default="qwen3:14b")
    ap.add_argument("--hosts", default="http://127.0.0.1:11434,http://127.0.0.1:11435,http://127.0.0.1:11436")
    ap.add_argument("--api-mode", choices=["ollama", "openai"], default="ollama")
    ap.add_argument("--workers", type=int, default=12)
    ap.add_argument("--min-words", type=int, default=25)
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args()

    hosts = [h.strip() for h in args.hosts.split(",") if h.strip()]
    if not hosts:
        raise ValueError("At least one --hosts endpoint is required")

    children_by_parent: dict[str, list[dict[str, Any]]] | None = None
    if args.child_passages and args.child_passages.exists():
        children_by_parent = {}
        for line in args.child_passages.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            ch = json.loads(line)
            par_id = ch.get("parent_id")
            if par_id:
                children_by_parent.setdefault(par_id, []).append(ch)

    passages = [json.loads(line) for line in args.passages.read_text(encoding="utf-8").splitlines() if line.strip()]
    for p in passages:
        if "passage_id" not in p and "parent_id" in p:
            p["passage_id"] = p["parent_id"]
    passages = [p for p in passages if int(p.get("word_count", 0)) >= args.min_words]
    done = load_done_ids(args.out)
    todo = [p for p in passages if p["passage_id"] not in done]
    if args.limit:
        todo = todo[: args.limit]

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.rejected.parent.mkdir(parents=True, exist_ok=True)
    print(f"Units eligible={len(passages)}, done={len(done)}, todo={len(todo)}, hosts={hosts}, workers={args.workers}")

    t0 = time.time()
    n_ok = n_fail = n_verified = n_rejected = 0

    with args.out.open("a", encoding="utf-8") as fout, args.rejected.open("a", encoding="utf-8") as frej:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = {
                pool.submit(call_llm, p, args.model, hosts[i % len(hosts)], args.api_mode): p
                for i, p in enumerate(todo)
            }
            for idx, fut in enumerate(as_completed(futs), 1):
                p = futs[fut]
                meta = {
                    "passage_id": p["passage_id"],
                    "doc_id": p["doc_id"],
                    "collection": p["collection"],
                    "authority_tier": p["authority_tier"],
                    "model": args.model,
                    "prompt_version": PROMPT_VERSION,
                }
                try:
                    res = fut.result()
                    verified_graph, rejected = verify_extraction(p, res["raw_graph"], children_by_parent)
                    n_verified += len(verified_triples := verified_graph["triples"])
                    n_rejected += len(rejected)
                    rec = {
                        **meta,
                        "graph": verified_graph,
                        "verified_triple_count": len(verified_triples),
                        "rejected_triple_count": len(rejected),
                        "prompt_tokens": res.get("prompt_tokens"),
                        "output_tokens": res.get("output_tokens"),
                    }
                    fout.write(json.dumps(rec, ensure_ascii=False) + "\n")
                    if rejected:
                        frej.write(json.dumps({"passage_id": p["passage_id"], "rejected": rejected}, ensure_ascii=False) + "\n")
                    n_ok += 1
                except Exception as exc:
                    fout.write(json.dumps({**meta, "error": f"{type(exc).__name__}: {exc}"[:300]}) + "\n")
                    n_fail += 1

                if idx % 25 == 0 or idx == len(futs):
                    fout.flush()
                    frej.flush()
                    dt = max(time.time() - t0, 0.01)
                    eta_min = ((len(futs) - idx) * dt / idx) / 60.0
                    print(
                        f"[{idx}/{len(futs)}] ok={n_ok} fail={n_fail} verified_triples={n_verified} "
                        f"rejected_triples={n_rejected} ({idx/dt:.2f} pas/s, eta {eta_min:.1f}m)",
                        flush=True,
                    )
    return 1 if n_fail else 0


if __name__ == "__main__":
    sys.exit(main())
