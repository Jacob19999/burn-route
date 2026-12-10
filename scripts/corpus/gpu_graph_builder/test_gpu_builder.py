"""Offline unit test for the GPU graph builder (no GPU or LLM endpoint required)."""

from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_graph_and_embeddings import build_graph, write_graphml  # noqa: E402
from extract_clinical_graph import verify_extraction  # noqa: E402


def main() -> int:
    passage = {
        "passage_id": "test_doc::p0001",
        "doc_id": "test_doc",
        "doc_title": "Test ABA & Stabilization Protocol",
        "collection": "referral_criteria",
        "authority_tier": "1_mandatory_standard",
        "page_start": 1,
        "section_path": "Criteria",
        "char_start": 100,
        "char_end": 320,
        "word_count": 35,
        "text": (
            "Partial-thickness burns greater than 10% TBSA meet ABA burn center referral criteria. "
            "Do not apply ice directly to a burn wound because it worsens hypothermia and tissue ischemia."
        ),
    }

    mock_llm_output = {
        "triples": [
            {
                "s": "partial-thickness burns >10% tbsa",
                "s_type": "threshold_or_formula",
                "r": "triggers_referral",
                "o": "aba_verified_burn",
                "o_type": "hospital_capability",
                "condition": "partial-thickness >10% TBSA",
                "quote": "Partial-thickness burns greater than 10% TBSA meet ABA burn center referral criteria.",
            },
            {
                "s": "apply ice directly",
                "s_type": "contraindication",
                "r": "do_not_do",
                "o": "burn wound",
                "o_type": "clinical_finding",
                "condition": "acute burn care",
                "quote": "Do not apply ice directly to a burn wound because it worsens hypothermia",
            },
            {
                # Hallucinated quote that must be rejected!
                "s": "start 4 ml/kg parkland",
                "s_type": "threshold_or_formula",
                "r": "calculated_by",
                "o": "parkland formula",
                "o_type": "threshold_or_formula",
                "condition": "all burns",
                "quote": "Always give 4 mL per kg immediately in the field.",
            },
        ],
    }

    verified, rejected = verify_extraction(passage, mock_llm_output)
    assert len(verified["triples"]) == 2, f"Expected 2 verified triples, got {len(verified['triples'])}"
    assert len(rejected) == 1, f"Expected 1 rejected triple, got {len(rejected)}"
    assert rejected[0]["reject_reason"] == "quote_not_found_verbatim"
    assert verified["triples"][0]["doc_char_start"] == 100
    assert verified["triples"][0]["doc_char_end"] == 100 + len(
        "Partial-thickness burns greater than 10% TBSA meet ABA burn center referral criteria."
    )

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        p_path = tmp_dir / "passages.jsonl"
        r_path = tmp_dir / "graph_raw.jsonl"
        p_path.write_text(json.dumps(passage) + "\n", encoding="utf-8")
        r_path.write_text(
            json.dumps({
                "passage_id": passage["passage_id"],
                "doc_id": passage["doc_id"],
                "graph": verified,
                "rejected_triple_count": len(rejected),
            }) + "\n",
            encoding="utf-8",
        )
        merged = build_graph(p_path, r_path)
        assert merged["stats"]["node_count"] == 4
        assert merged["stats"]["edge_count"] == 2
        assert merged["stats"]["rejected_ungrounded_triples"] == 1
        gml_path = tmp_dir / "test.graphml"
        write_graphml(merged, gml_path)
        assert gml_path.exists() and gml_path.stat().st_size > 200

    print("PASS: gpu_graph_builder offline verification & merge test passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
