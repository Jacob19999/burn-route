# Triaggent Clinical Corpus Chunking Audit

- **Corpus Version:** `triaggent-clinical-corpus/v2`
- **Child Passages:** 4,616 (Parent Section Blocks: 2,095)
- **Child Word Distribution:** min=1, p5=28, p25=71, median=104, p75=139, p90=154, p95=159, p99=196, max=801
- **Est. WordPiece tokens (1.4x):** median=180, p90=239, p99=407, max=1222
- **MiniLM 256-Token Overflow:** 147/4616 (3.2%)
- **512-Token Overflow:** 15/4616 (0.3%)
- **Tiny (<40w):** 371 | **>200w:** 44 | **>350w:** 14
- **Docling PDF/DOCX Headings Recovered:** 917 across 23 docs
- **Flat `section_path` (no `>`):** 1727/4616 (37.4%)
- **Table Chunks:** 810 (with repeated `table_header`: 560)
- **HTML `<!-- PAGE -->` Leakage:** 0 | **Image Placeholders:** 0

## By Collection

| Collection | Passages | Median (w) | p90 (w) | Max (w) | Tiny (<40w) | >256 tok | Tables |
|---|---:|---:|---:|---:|---:|---:|---:|
| `chemical_and_toxicology` | 194 | 87 | 153 | 433 | 43 | 1 | 6 |
| `clinical_reference` | 825 | 111 | 154 | 281 | 23 | 11 | 0 |
| `peer_reviewed_guidelines` | 1766 | 112 | 155 | 538 | 63 | 43 | 229 |
| `product_specs` | 36 | 86 | 153 | 168 | 3 | 1 | 21 |
| `referral_criteria` | 51 | 60 | 147 | 175 | 18 | 2 | 4 |
| `regional_surge_and_orders` | 502 | 85 | 151 | 801 | 85 | 34 | 247 |
| `stabilization_cpg` | 975 | 98 | 154 | 391 | 105 | 51 | 302 |
| `transfer_regulations_and_forms` | 267 | 112 | 154 | 189 | 31 | 4 | 1 |
