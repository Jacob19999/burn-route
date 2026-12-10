"""Parse raw clinical documents using IBM Docling (AST-aware), lxml JATS XML,
and BeautifulSoup, and emit corpus-optimized dual-granularity passages
(child retrieval passages calibrated for <=256 WordPiece tokens + parent section
blocks) with 100% exact character-offset provenance.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

from bs4 import BeautifulSoup, Tag
from docx import Document as DocxDocument
from pypdf import PdfReader

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

CORPUS_ROOT = Path(__file__).resolve().parents[2] / "data" / "clinical-corpus"
RAW_MANIFEST_PATH = CORPUS_ROOT / "raw_manifest.json"
PROCESSED_DIR = CORPUS_ROOT / "processed"
DOCS_DIR = PROCESSED_DIR / "docs"
PASSAGES_PATH = PROCESSED_DIR / "passages.jsonl"
PARENTS_PATH = PROCESSED_DIR / "parents.jsonl"
MANIFEST_PATH = CORPUS_ROOT / "manifest.json"
REPORT_PATH = CORPUS_ROOT / "CORPUS_REPORT.md"

# Child passage calibration for all-MiniLM-L6-v2 (256 WordPiece tokens)
# and clinical precision: ~1.40 WordPiece tokens per clinical word + ~25 token header.
CHILD_MIN_WORDS = 45
CHILD_TARGET_MIN = 100
CHILD_TARGET_MAX = 145
CHILD_HARD_MAX = 160
PARENT_TARGET_MAX = 650

_CONVERTER = None

TAG_PATTERNS: dict[str, re.Pattern[str]] = {
    "aba_referral": re.compile(r"\b(referral|burn center|aba\b|verified burn|transfer criteria|consult(?:ation)?)\b", re.I),
    "tbsa_assessment": re.compile(r"\b(tbsa|total body surface area|rule of nines|lund[- ]browder|palmar|partial[- ]thickness|full[- ]thickness)\b", re.I),
    "fluid_resuscitation": re.compile(r"\b(parkland|brooke|rule of 10|resuscitation|lactated ringer|crystalloid|urine output|ml/kg|ml/hr|fluid creep)\b", re.I),
    "airway_inhalation": re.compile(r"\b(inhalation|intubat\w*|airway|stridor|hoarseness|carbonaceous|soot|bronchoscopy|edema|carboxyhemoglobin)\b", re.I),
    "chemical_burn": re.compile(r"\b(chemical|alkali|acid|corrosive|decontaminat\w*|irrigat\w*|prism|brush off|dry powder|ocular|eye)\b", re.I),
    "hydrofluoric_acid": re.compile(r"\b(hydrofluoric|fluoride|calcium gluconate|hypocalcemia)\b", re.I),
    "electrical_burn": re.compile(r"\b(electrical|high[- ]voltage|low[- ]voltage|1,?000\s*v|rhabdomyolysis|myoglobinuria|arrhythmia|ecg|ekg)\b", re.I),
    "lightning": re.compile(r"\b(lightning|keraunoparalysis|lichtenberg)\b", re.I),
    "pediatric": re.compile(r"\b(pediatric|child|children|infant|neonate|toddler|d5lr|glycogen|non[- ]accidental)\b", re.I),
    "escharotomy_compartment": re.compile(r"\b(escharotomy|fasciotomy|compartment syndrome|circumferential|doppler|5\s*p'?s|abdominal compartment)\b", re.I),
    "wound_hypothermia": re.compile(r"\b(hypothermia|warm|clean dry|sterile sheet|ointment|ice|cold water|frostbite|rewarming|dressing)\b", re.I),
    "pain_analgesia": re.compile(r"\b(pain|analges\w*|morphine|fentanyl|ketamine|opioid|sedation|delirium)\b", re.I),
    "trauma_coexisting": re.compile(r"\b(concomitant trauma|trauma center|atls|hemorrhage|fracture|blast|crush)\b", re.I),
    "frostbite_cold": re.compile(r"\b(frostbite|cold injury|immersion foot|rewarm)\b", re.I),
    "carbon_monoxide_cyanide": re.compile(r"\b(carbon monoxide|cyanide|hydroxocobalamin|cyanokit|hyperbaric|cohb)\b", re.I),
    "emtala_transfer": re.compile(r"\b(emtala|stabiliz\w*|medical screening|receiving hospital|transferring|consent|memorandum|144\.606|144\.604|mha)\b", re.I),
    "mass_casualty_surge": re.compile(r"\b(mass casualty|surge|bmci|scarce resource|crisis standards|salt triage|start triage|jumpstart)\b", re.I),
    "contraindication_warning": re.compile(r"\b(do not|avoid|contraindicat\w*|never|caution|warning|harmful|delay)\b", re.I),
    "facility_protocol": re.compile(r"\b(regions hospital|hennepin|burn surge facility|burn unit|transfer line|24/7)\b", re.I),
}

_SKIP_DOCLING_LABELS = {"page_header", "page_footer", "document_index", "picture", "reference"}
_IMG_COMMENT_RE = re.compile(r"<!--[^>]*?(?:image|Image not available)[^>]*?-->", re.I)
_TOC_DOTS_RE = re.compile(r"\.{5,}")


def get_docling_converter():
    global _CONVERTER
    if _CONVERTER is not None:
        return _CONVERTER
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption

    pdf_opts = PdfPipelineOptions(do_ocr=False, do_table_structure=True)
    _CONVERTER = DocumentConverter(
        format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=pdf_opts)}
    )
    return _CONVERTER


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def normalize_markdown(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = _IMG_COMMENT_RE.sub("", text)
    lines = [line.rstrip() for line in text.split("\n")]
    out = "\n".join(lines)
    out = re.sub(r"\n{3,}", "\n\n", out)
    return out.strip() + "\n"


def _format_md_table(rows: list[list[str]]) -> str:
    if not rows:
        return ""
    width = max(len(r) for r in rows)
    norm = [r + [""] * (width - len(r)) for r in rows]
    header = "| " + " | ".join(c.replace("|", "\\|") for c in norm[0]) + " |"
    sep = "| " + " | ".join("---" for _ in range(width)) + " |"
    body = ["| " + " | ".join(c.replace("|", "\\|") for c in r) + " |" for r in norm[1:]]
    return "\n".join([header, sep, *body])


def compact_md_table(md_table: str) -> str:
    """Compact excessive Docling column whitespace and filter TOC dotted-leader tables."""
    raw_lines = [ln.strip() for ln in md_table.strip().splitlines() if ln.strip()]
    if not raw_lines:
        return ""
    parsed_rows: list[list[str]] = []
    sep_indices: set[int] = set()
    for idx, ln in enumerate(raw_lines):
        if not ln.startswith("|"):
            continue
        cells = [re.sub(r"\s+", " ", c.strip()) for c in ln.strip("|").split("|")]
        if all(re.fullmatch(r"[:\-\s]*", c) and "-" in c for c in cells):
            sep_indices.add(idx)
            parsed_rows.append(cells)
        else:
            parsed_rows.append(cells)

    if len(parsed_rows) < 2:
        return ""

    data_rows = [r for i, r in enumerate(parsed_rows) if i not in sep_indices]
    if data_rows:
        toc_hits = sum(1 for r in data_rows if any(_TOC_DOTS_RE.search(c) for c in r))
        if toc_hits / len(data_rows) >= 0.35:
            return ""

    width = max(len(r) for r in parsed_rows)
    out_lines: list[str] = []
    for i, r in enumerate(parsed_rows):
        padded = r + [""] * (width - len(r))
        if i in sep_indices:
            out_lines.append("| " + " | ".join("---" for _ in padded) + " |")
        else:
            out_lines.append("| " + " | ".join(padded) + " |")
    # Ensure separator row exists at index 1
    if 1 not in sep_indices and len(out_lines) >= 1:
        out_lines.insert(1, "| " + " | ".join("---" for _ in range(width)) + " |")
    return "\n".join(out_lines)


def _strip_trailing_references(md: str) -> str:
    """Remove trailing References/Bibliography section if it begins in the final 45% of doc."""
    matches = list(re.finditer(r"(?m)^#{1,4}\s+(?:REFERENCES|BIBLIOGRAPHY|LITERATURE CITED)\b.*$", md, re.I))
    if not matches:
        return md
    last = matches[-1]
    if last.start() >= len(md) * 0.55:
        return md[: last.start()].rstrip() + "\n"
    return md


def _strip_blank_pages_and_toc(text: str) -> str:
    lines: list[str] = []
    for ln in text.splitlines():
        s = ln.strip()
        if not s:
            lines.append("")
            continue
        if re.fullmatch(r"This page (?:is )?(?:intentionally )?left (?:intentionally )?blank\.?", s, re.I):
            continue
        if _IMG_COMMENT_RE.fullmatch(s):
            continue
        if _TOC_DOTS_RE.search(s) and re.search(r"\b\d{1,3}\s*$", s):
            continue
        lines.append(ln)
    return "\n".join(lines)


def _docling_page_blocks(doc: Any) -> list[tuple[int, str]]:
    """AST-aware Docling extractor preserving headings, checkboxes, lists, and compact tables."""
    by_page: dict[int, list[str]] = {}
    try:
        for item, _level in doc.iterate_items():
            raw_lbl = getattr(item, "label", "")
            label = (raw_lbl.value if hasattr(raw_lbl, "value") else str(raw_lbl)).lower().strip()
            if label in _SKIP_DOCLING_LABELS:
                continue

            page_no = 1
            prov = getattr(item, "prov", None)
            if prov and len(prov) > 0:
                page_no = int(getattr(prov[0], "page_no", 1) or 1)

            if label == "table":
                md_tbl = ""
                if hasattr(item, "export_to_markdown"):
                    try:
                        md_tbl = item.export_to_markdown(doc)
                    except TypeError:
                        md_tbl = item.export_to_markdown()
                md_tbl = compact_md_table(md_tbl)
                if md_tbl:
                    by_page.setdefault(page_no, []).append(md_tbl)
                continue

            txt = ""
            if hasattr(item, "text") and isinstance(item.text, str):
                txt = item.text
            elif hasattr(item, "export_to_markdown"):
                try:
                    txt = item.export_to_markdown(doc)
                except TypeError:
                    txt = item.export_to_markdown()
            txt = _IMG_COMMENT_RE.sub("", txt or "").strip()
            if not txt:
                continue

            if label == "title":
                block = f"# {re.sub(r'^#+\s*', '', txt)}"
            elif label == "section_header":
                lvl = int(getattr(item, "level", 2) or 2)
                lvl = max(2, min(4, lvl))
                clean_h = re.sub(r"^#+\s*", "", txt)
                # Promote ALL-CAPS short headings if level missing
                block = f"{'#' * lvl} {clean_h}"
            elif label == "checkbox_selected":
                block = f"- [x] {txt}"
            elif label == "checkbox_unselected":
                block = f"- [ ] {txt}"
            elif label == "list_item":
                if re.match(r"^(?:[-*•]|\d+[.)])\s+", txt):
                    block = txt
                else:
                    block = f"- {txt}"
            else:
                block = txt

            cleaned = _strip_blank_pages_and_toc(block).strip()
            if cleaned:
                by_page.setdefault(page_no, []).append(cleaned)
    except Exception:
        pass

    if not by_page:
        fallback = _strip_blank_pages_and_toc(doc.export_to_markdown())
        return [(1, fallback)]
    return [(p, "\n\n".join(parts)) for p, parts in sorted(by_page.items())]


def _assemble_paged_markdown(pages: list[tuple[int, str]]) -> tuple[str, list[tuple[int, int, int]]]:
    """Build clean normalized Markdown without <!-- PAGE --> comments, returning exact page spans."""
    chunks: list[str] = []
    raw_spans: list[tuple[int, int, int]] = []
    cursor = 0
    for pno, body in pages:
        cleaned = normalize_markdown(body).strip()
        if not cleaned:
            continue
        piece = cleaned + "\n\n"
        chunks.append(piece)
        raw_spans.append((pno, cursor, cursor + len(cleaned)))
        cursor += len(piece)

    joined = normalize_markdown("".join(chunks))
    stripped = _strip_trailing_references(joined)
    max_len = len(stripped)
    final_spans = [(pno, min(s, max_len), min(e, max_len)) for pno, s, e in raw_spans if s < max_len]
    return stripped, final_spans or [(1, 0, max_len)]


def parse_pdf(path: Path) -> tuple[str, str, list[tuple[int, int, int]]]:
    try:
        converter = get_docling_converter()
        res = converter.convert(str(path))
        pages = _docling_page_blocks(res.document)
        full, spans = _assemble_paged_markdown(pages)
        if len(re.findall(r"[A-Za-z]", full)) >= 120:
            return full, "docling", spans
    except Exception as exc:
        print(f"  [docling-fallback] {path.name}: {exc}")

    reader = PdfReader(str(path))
    pages: list[tuple[int, str]] = []
    for idx, page in enumerate(reader.pages, 1):
        txt = _strip_blank_pages_and_toc((page.extract_text() or "").strip())
        if txt:
            pages.append((idx, txt))
    if not pages:
        pages = [(1, f"# {path.stem}\n\nClinical diagram reference (no embedded text layer).")]
    full, spans = _assemble_paged_markdown(pages)
    return full, "pypdf_fallback", spans


def parse_docx(path: Path) -> tuple[str, str, list[tuple[int, int, int]]]:
    try:
        converter = get_docling_converter()
        res = converter.convert(str(path))
        pages = _docling_page_blocks(res.document)
        full, spans = _assemble_paged_markdown(pages)
        if len(full) > 80:
            return full, "docling", spans
    except Exception:
        pass
    doc = DocxDocument(str(path))
    lines: list[str] = []
    for p in doc.paragraphs:
        t = p.text.strip()
        if not t:
            continue
        style = (p.style.name or "").lower() if p.style else ""
        if "heading 1" in style:
            lines.append(f"# {t}")
        elif "heading 2" in style:
            lines.append(f"## {t}")
        elif "heading 3" in style:
            lines.append(f"### {t}")
        else:
            lines.append(t)
    for tbl in doc.tables:
        rows = [[c.text.strip().replace("\n", " ") for c in r.cells] for r in tbl.rows]
        if rows:
            lines.append(_format_md_table(rows))
    md = normalize_markdown("\n\n".join(lines))
    return md, "python_docx_fallback", [(1, 0, len(md))]


def parse_pmc_xml(path: Path) -> tuple[str, str, list[tuple[int, int, int]]]:
    root = ET.fromstring(path.read_text(encoding="utf-8", errors="ignore"))
    parts: list[str] = []
    title_el = root.find(".//article-meta/title-group/article-title")
    if title_el is not None:
        title = " ".join("".join(title_el.itertext()).split())
        parts.append(f"# {title}")

    abstract_el = root.find(".//article-meta/abstract")
    if abstract_el is not None:
        ab_text = " ".join("".join(abstract_el.itertext()).split())
        if ab_text:
            parts.append("## Abstract\n\n" + ab_text)

    def render_sec(sec: ET.Element, depth: int) -> None:
        heading = sec.find("title")
        if heading is not None:
            htxt = " ".join("".join(heading.itertext()).split())
            if htxt and htxt.lower() not in ("references", "acknowledgments", "acknowledgements", "conflict of interest", "funding"):
                parts.append(f"{'#' * min(depth, 4)} {htxt}")
            elif htxt.lower() in ("references", "acknowledgments", "acknowledgements"):
                return
        for child in sec:
            tag = child.tag.split("}")[-1]
            if tag == "p":
                txt = " ".join("".join(child.itertext()).split())
                if txt:
                    parts.append(txt)
            elif tag == "table-wrap":
                cap = child.find("caption")
                if cap is not None:
                    ctxt = " ".join("".join(cap.itertext()).split())
                    if ctxt:
                        parts.append(f"**{ctxt}**")
                tbl = child.find(".//table")
                if tbl is not None:
                    rows: list[list[str]] = []
                    for tr in tbl.findall(".//tr"):
                        row = [" ".join("".join(cell.itertext()).split()) for cell in tr if cell.tag.split("}")[-1] in ("th", "td")]
                        if row:
                            rows.append(row)
                    if rows:
                        compacted = compact_md_table(_format_md_table(rows))
                        if compacted:
                            parts.append(compacted)
            elif tag == "sec":
                render_sec(child, depth + 1)

    body = root.find(".//body")
    if body is not None:
        for child in body:
            tag = child.tag.split("}")[-1]
            if tag == "sec":
                render_sec(child, 2)
            elif tag == "p":
                txt = " ".join("".join(child.itertext()).split())
                if txt:
                    parts.append(txt)

    md = normalize_markdown("\n\n".join(parts))
    return md, "lxml_jats", [(1, 0, len(md))]


def _html_table_to_md(table: Tag) -> str:
    rows: list[list[str]] = []
    for tr in table.find_all("tr"):
        cells = [" ".join(c.get_text(" ", strip=True).split()) for c in tr.find_all(["th", "td"])]
        if any(cells):
            rows.append(cells)
    return compact_md_table(_format_md_table(rows))


def parse_html(path: Path, source_url: str) -> tuple[str, str, list[tuple[int, int, int]]]:
    soup = BeautifulSoup(path.read_text(encoding="utf-8", errors="ignore"), "lxml")
    for bad in soup.select("script, style, nav, header, footer, noscript, aside, .usa-banner, .site-header, .site-footer"):
        bad.decompose()

    is_statpearls = "ncbi.nlm.nih.gov/books" in source_url
    container: Tag | None = None
    if is_statpearls:
        container = (
            soup.select_one("div.body-content")
            or soup.select_one("div#maincontent")
            or soup.select_one("main")
        )
        if container:
            for ref in container.select("div[id*='ref'], div[id*='review-questions'], div[id*='disclosure'], .ref-list, .bk_ref"):
                ref.decompose()
    else:
        container = (
            soup.select_one("main")
            or soup.select_one("article")
            or soup.select_one("[role='main']")
            or soup.select_one("div.syndicate")
            or soup.select_one("div#content")
            or soup.body
        )

    if container is None:
        container = soup

    lines: list[str] = []
    title_tag = soup.title.get_text(" ", strip=True) if soup.title else path.stem
    seen_blocks: set[str] = set()
    stop_at_refs = False
    skip_ce_section = False

    for el in container.find_all(["h1", "h2", "h3", "h4", "p", "li", "table"]):
        if stop_at_refs:
            break
        if el.name != "table" and el.find_parent("table") is not None:
            continue
        if el.name == "table":
            if skip_ce_section:
                continue
            md_tbl = _html_table_to_md(el)
            if md_tbl and md_tbl not in seen_blocks:
                seen_blocks.add(md_tbl)
                lines.append(md_tbl)
            continue

        txt = " ".join(el.get_text(" ", strip=True).split())
        if not txt:
            continue
        if is_statpearls and ("access free multiple choice questions" in txt.lower() or "this book is distributed under the terms" in txt.lower()):
            continue
        if el.name in ("h1", "h2", "h3", "h4"):
            low = txt.lower().strip(":")
            if low in ("references", "review questions", "acknowledgments", "bibliography"):
                stop_at_refs = True
                continue
            if is_statpearls and low == "continuing education activity":
                skip_ce_section = True
                continue
            skip_ce_section = False
            level = int(el.name[1])
            block = f"{'#' * level} {txt}"
        elif skip_ce_section:
            continue
        elif el.name == "li":
            if el.find_parent("li") is not None:
                continue
            block = f"- {txt}"
        else:
            block = txt

        if block not in seen_blocks:
            seen_blocks.add(block)
            lines.append(block)

    if not any(l.startswith("# ") for l in lines):
        lines.insert(0, f"# {title_tag}")

    md = normalize_markdown("\n\n".join(lines))
    return md, "beautifulsoup_html", [(1, 0, len(md))]


def split_sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\[(])", text.strip())
    return [p.strip() for p in parts if p.strip()]


def page_for_span(spans: list[tuple[int, int, int]], start: int, end: int) -> tuple[int, int]:
    pages = [p for p, s, e in spans if s < end and e > start]
    if not pages:
        return 1, 1
    return min(pages), max(pages)


def detect_tags(text: str) -> list[str]:
    return [tag for tag, pat in TAG_PATTERNS.items() if pat.search(text)]


def _is_table_block(block: str) -> bool:
    lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
    return len(lines) >= 2 and lines[0].startswith("|") and lines[1].startswith("|") and "-" in lines[1]


def _is_list_block(block: str) -> bool:
    lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
    return bool(lines) and all(re.match(r"^(?:[-*•]|\d+[.)])\s+", ln) for ln in lines)


def _compact_embed_text(doc_title: str, section_path: str, text: str, table_header: str = "") -> str:
    short_title = doc_title[:62].rstrip()
    sec_parts = [s.strip() for s in section_path.split(">") if s.strip()]
    leaf_sec = " > ".join(sec_parts[-2:])[:62].rstrip() if sec_parts else short_title
    header = f"{short_title} | {leaf_sec}"
    if table_header:
        return f"{header}\n{table_header}\n{text}"
    return f"{header}\n{text}"


def chunk_document(
    doc_meta: dict[str, Any],
    doc_text: str,
    page_spans: list[tuple[int, int, int]],
    parser_used: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Emit calibrated child retrieval passages (<=160w target) + parent section blocks."""
    heading_stack: list[tuple[int, str]] = []
    sections: list[tuple[str, int, int]] = []

    lines = doc_text.splitlines(keepends=True)
    cursor = 0
    current_path = doc_meta["title"]
    sec_start = 0

    for line in lines:
        stripped = line.strip()
        m_head = re.match(r"^(#{1,4})\s+(.+)$", stripped)
        if m_head:
            if cursor > sec_start:
                sections.append((current_path, sec_start, cursor))
            level = len(m_head.group(1))
            title = m_head.group(2).strip()
            heading_stack = [(lvl, t) for lvl, t in heading_stack if lvl < level]
            heading_stack.append((level, title))
            current_path = " > ".join(t for _, t in heading_stack)
            sec_start = cursor
        cursor += len(line)
    if cursor > sec_start:
        sections.append((current_path, sec_start, cursor))

    # Each raw chunk is (section_path, abs_start, abs_end, table_header)
    raw_chunks: list[tuple[str, int, int, str]] = []

    def split_line_items_span(sec_path: str, abs_s: int, abs_e: int, max_words: int = CHILD_TARGET_MAX) -> None:
        """Split oversized bullet list or multi-line prose block at line boundaries."""
        block_str = doc_text[abs_s:abs_e]
        rel_lines = list(re.finditer(r"[^\n]+", block_str))
        if not rel_lines:
            return
        cur_s: int | None = None
        cur_e = abs_s
        cur_w = 0
        for lm in rel_lines:
            ls = abs_s + lm.start()
            le = abs_s + lm.end()
            lw = len(lm.group(0).split())
            if cur_s is not None and cur_w + lw > max_words:
                raw_chunks.append((sec_path, cur_s, cur_e, ""))
                cur_s = ls
                cur_e = le
                cur_w = lw
            else:
                if cur_s is None:
                    cur_s = ls
                cur_e = le
                cur_w += lw
        if cur_s is not None:
            raw_chunks.append((sec_path, cur_s, cur_e, ""))

    def split_table_span(sec_path: str, abs_s: int, abs_e: int) -> None:
        """Split large Markdown tables by row groups, preserving exact slice offsets + repeating header."""
        tbl_str = doc_text[abs_s:abs_e]
        line_matches = list(re.finditer(r"[^\n]+", tbl_str))
        if len(line_matches) <= 3:
            raw_chunks.append((sec_path, abs_s, abs_e, ""))
            return
        header_line = line_matches[0].group(0)
        sep_line = line_matches[1].group(0)
        hdr_prefix = f"{header_line}\n{sep_line}"
        hdr_words = len(hdr_prefix.split())

        # First group starts at table header; subsequent groups start at row_k with table_header metadata.
        row_budget = max(60, CHILD_TARGET_MAX - hdr_words)
        idx = 2
        first_group = True
        while idx < len(line_matches):
            g_start = abs_s + (line_matches[0].start() if first_group else line_matches[idx].start())
            g_end = abs_s + line_matches[idx].end()
            w_acc = len(line_matches[idx].group(0).split())
            j = idx + 1
            while j < len(line_matches):
                rw = len(line_matches[j].group(0).split())
                if w_acc + rw > row_budget:
                    break
                w_acc += rw
                g_end = abs_s + line_matches[j].end()
                j += 1
            raw_chunks.append((sec_path, g_start, g_end, "" if first_group else hdr_prefix))
            first_group = False
            idx = j

    def split_prose_span(sec_path: str, abs_s: int, abs_e: int) -> None:
        sents = split_sentences(doc_text[abs_s:abs_e])
        sent_spans: list[tuple[int, int, int]] = []
        search_pos = abs_s
        for sent in sents:
            idx = doc_text.find(sent, search_pos, abs_e)
            if idx == -1:
                continue
            sent_spans.append((idx, idx + len(sent), len(sent.split())))
            search_pos = idx + len(sent)

        if len(sent_spans) <= 1:
            # Single giant block with no sentence boundaries (e.g. unpunctuated checklist/flow)
            if "\n" in doc_text[abs_s:abs_e]:
                split_line_items_span(sec_path, abs_s, abs_e, CHILD_TARGET_MAX)
            else:
                # Word-window fallback so nothing ever exceeds CHILD_HARD_MAX
                w_matches = list(re.finditer(r"\S+", doc_text[abs_s:abs_e]))
                k = 0
                while k < len(w_matches):
                    end_k = min(len(w_matches), k + CHILD_TARGET_MAX)
                    raw_chunks.append((sec_path, abs_s + w_matches[k].start(), abs_s + w_matches[end_k - 1].end(), ""))
                    if end_k >= len(w_matches):
                        break
                    k = max(k + 1, end_k - 20)
            return

        i = 0
        while i < len(sent_spans):
            j = i
            wc = 0
            while j < len(sent_spans):
                sw = sent_spans[j][2]
                if wc + sw > CHILD_HARD_MAX and j > i:
                    break
                wc += sw
                j += 1
                if wc >= CHILD_TARGET_MAX:
                    break
            c_start = sent_spans[i][0]
            c_end = sent_spans[j - 1][1]
            # Handle rare single sentence > CHILD_HARD_MAX
            if wc > CHILD_HARD_MAX and "\n" in doc_text[c_start:c_end]:
                split_line_items_span(sec_path, c_start, c_end, CHILD_TARGET_MAX)
            else:
                raw_chunks.append((sec_path, c_start, c_end, ""))
            if j >= len(sent_spans):
                break
            # 1-sentence overlap when safe
            i = max(i + 1, j - 1) if sent_spans[j - 1][2] <= 55 else j

    for sec_path, s_start, s_end in sections:
        sec_text = doc_text[s_start:s_end]
        para_matches = list(re.finditer(r"(?:(?!\n\n)[\s\S])+", sec_text))

        # Collect clean paragraphs in this section
        paras: list[tuple[int, int, int, bool]] = []  # (abs_s, abs_e, words, is_table)
        for pm in para_matches:
            abs_s = s_start + pm.start()
            abs_e = s_start + pm.end()
            while abs_s < abs_e and doc_text[abs_s].isspace():
                abs_s += 1
            while abs_e > abs_s and doc_text[abs_e - 1].isspace():
                abs_e -= 1
            if abs_s >= abs_e:
                continue
            p_txt = doc_text[abs_s:abs_e]
            pw = len(p_txt.split())
            if pw == 0:
                continue
            paras.append((abs_s, abs_e, pw, _is_table_block(p_txt)))

        win_s: int | None = None
        win_e = 0
        win_w = 0

        def flush_win() -> None:
            nonlocal win_s, win_e, win_w
            if win_s is None:
                return
            raw_chunks.append((sec_path, win_s, win_e, ""))
            win_s = None
            win_e = 0
            win_w = 0

        for idx, (abs_s, abs_e, pw, is_tbl) in enumerate(paras):
            p_txt = doc_text[abs_s:abs_e]
            if is_tbl:
                flush_win()
                if pw <= CHILD_HARD_MAX:
                    raw_chunks.append((sec_path, abs_s, abs_e, ""))
                else:
                    split_table_span(sec_path, abs_s, abs_e)
                continue

            if pw > CHILD_HARD_MAX:
                flush_win()
                if _is_list_block(p_txt):
                    split_line_items_span(sec_path, abs_s, abs_e, CHILD_TARGET_MAX)
                else:
                    split_prose_span(sec_path, abs_s, abs_e)
                continue

            # Keep short heading + lead paragraph + checklist together up to CHILD_HARD_MAX
            if win_s is not None and win_w + pw > CHILD_HARD_MAX:
                flush_win()

            if win_s is None:
                win_s = abs_s
                win_e = abs_e
                win_w = pw
            else:
                win_e = abs_e
                win_w += pw

            # Flush once we hit target band, unless next paragraph is a short list/continuation that fits
            next_pw = paras[idx + 1][2] if idx + 1 < len(paras) and not paras[idx + 1][3] else 9999
            if win_w >= CHILD_TARGET_MIN and (win_w >= CHILD_TARGET_MAX or win_w + next_pw > CHILD_HARD_MAX):
                flush_win()

        flush_win()

    # Post-pass: merge tiny trailing/adjacent fragments (< CHILD_MIN_WORDS) within same section if safe
    merged: list[tuple[str, int, int, str]] = []
    for sec_path, c_start, c_end, tbl_hdr in raw_chunks:
        wc = len(doc_text[c_start:c_end].split())
        if (
            merged
            and not tbl_hdr
            and not merged[-1][3]
            and merged[-1][0] == sec_path
            and (wc < CHILD_MIN_WORDS or len(doc_text[merged[-1][1] : merged[-1][2]].split()) < CHILD_MIN_WORDS)
        ):
            combined_wc = len(doc_text[merged[-1][1] : c_end].split())
            if combined_wc <= CHILD_HARD_MAX + 15:
                prev_sec, prev_s, _, _ = merged.pop()
                merged.append((prev_sec, prev_s, c_end, ""))
                continue
        merged.append((sec_path, c_start, c_end, tbl_hdr))

    # Build child passages
    child_passages: list[dict[str, Any]] = []
    for sec_path, c_start, c_end, tbl_hdr in merged:
        exact_text = doc_text[c_start:c_end]
        wc = len(exact_text.split())
        # Skip pure empty/tiny heading stubs when other chunks exist
        if wc < 18 and len(merged) > 1 and re.fullmatch(r"(?:#{1,4}\s+[^\n]+(?:\n+)?)+", exact_text.strip()):
            continue
        idx = len(child_passages) + 1
        p_start, p_end = page_for_span(page_spans, c_start, c_end)
        pid = f"{doc_meta['doc_id']}::p{idx:04d}"
        child_passages.append({
            "passage_id": pid,
            "parent_id": "",  # populated below
            "doc_id": doc_meta["doc_id"],
            "doc_title": doc_meta["title"],
            "publisher": doc_meta["publisher"],
            "collection": doc_meta["collection"],
            "authority_tier": doc_meta["authority_tier"],
            "source_url": doc_meta["source_url"],
            "edition_or_date": doc_meta["edition_or_date"],
            "parser_used": parser_used,
            "page_start": p_start,
            "page_end": p_end,
            "section_path": sec_path,
            "table_header": tbl_hdr,
            "char_start": c_start,
            "char_end": c_end,
            "word_count": wc,
            "clinical_tags": detect_tags((tbl_hdr + "\n" if tbl_hdr else "") + exact_text),
            "embed_text": _compact_embed_text(doc_meta["title"], sec_path, exact_text, tbl_hdr),
            "text": exact_text,
        })

    # Build parent section blocks (350-650w) referencing child passage IDs
    parents: list[dict[str, Any]] = []
    grp: list[dict[str, Any]] = []

    def flush_parent() -> None:
        if not grp:
            return
        par_idx = len(parents) + 1
        par_id = f"{doc_meta['doc_id']}::s{par_idx:04d}"
        p_s = grp[0]["char_start"]
        p_e = grp[-1]["char_end"]
        par_text = doc_text[p_s:p_e]
        for ch in grp:
            ch["parent_id"] = par_id
        parents.append({
            "parent_id": par_id,
            "doc_id": doc_meta["doc_id"],
            "doc_title": doc_meta["title"],
            "collection": doc_meta["collection"],
            "authority_tier": doc_meta["authority_tier"],
            "section_path": grp[0]["section_path"],
            "page_start": min(c["page_start"] for c in grp),
            "page_end": max(c["page_end"] for c in grp),
            "char_start": p_s,
            "char_end": p_e,
            "word_count": len(par_text.split()),
            "child_passage_ids": [c["passage_id"] for c in grp],
            "text": par_text,
        })
        grp.clear()

    for ch in child_passages:
        if grp:
            same_sec = grp[0]["section_path"] == ch["section_path"]
            span_words = len(doc_text[grp[0]["char_start"] : ch["char_end"]].split())
            if not same_sec or span_words > PARENT_TARGET_MAX:
                flush_parent()
        grp.append(ch)
    flush_parent()

    return child_passages, parents


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only-doc", default=None, help="Optional single doc_id to reprocess")
    args = ap.parse_args()

    if not RAW_MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Missing {RAW_MANIFEST_PATH}; run fetch_corpus.py first.")

    raw_manifest = json.loads(RAW_MANIFEST_PATH.read_text(encoding="utf-8"))
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

    all_passages: list[dict[str, Any]] = []
    all_parents: list[dict[str, Any]] = []
    doc_records: list[dict[str, Any]] = []
    parse_errors: list[dict[str, str]] = []

    docs = raw_manifest.get("documents", [])
    if args.only_doc:
        docs = [d for d in docs if d["doc_id"] == args.only_doc]

    print(f"Parsing {len(docs)} documents (corpus-optimized v2) into {PROCESSED_DIR}...")
    for i, doc in enumerate(docs, 1):
        raw_path = CORPUS_ROOT / doc["local_path"]
        fmt = doc["fmt"]
        doc_id = doc["doc_id"]
        out_md = DOCS_DIR / f"{doc_id}.md"
        try:
            if fmt == "pdf":
                md_text, parser_used, page_spans = parse_pdf(raw_path)
            elif fmt == "docx":
                md_text, parser_used, page_spans = parse_docx(raw_path)
            elif fmt == "xml":
                md_text, parser_used, page_spans = parse_pmc_xml(raw_path)
            elif fmt == "html":
                md_text, parser_used, page_spans = parse_html(raw_path, doc["source_url"])
            elif fmt == "md":
                md_text = normalize_markdown(raw_path.read_text(encoding="utf-8", errors="ignore"))
                parser_used = "markdown_direct"
                page_spans = [(1, 0, len(md_text))]
            else:
                raise ValueError(f"Unsupported format: {fmt}")

            out_md.write_text(md_text, encoding="utf-8")
            passages, parents = chunk_document(doc, md_text, page_spans, parser_used)
            all_passages.extend(passages)
            all_parents.extend(parents)

            doc_records.append({
                "doc_id": doc_id,
                "title": doc["title"],
                "publisher": doc["publisher"],
                "collection": doc["collection"],
                "authority_tier": doc["authority_tier"],
                "source_url": doc["source_url"],
                "edition_or_date": doc["edition_or_date"],
                "raw_path": doc["local_path"],
                "raw_sha256": doc["sha256"],
                "processed_path": str(out_md.relative_to(CORPUS_ROOT)).replace("\\", "/"),
                "processed_sha256": sha256_text(md_text),
                "parser_used": parser_used,
                "passage_count": len(passages),
                "parent_count": len(parents),
                "word_count": sum(p["word_count"] for p in passages),
            })
            print(f"  [{i}/{len(docs)}] {doc_id} ({parser_used}) -> {len(passages)} child / {len(parents)} parent")
        except Exception as exc:
            parse_errors.append({"doc_id": doc_id, "error": str(exc)[:300]})
            print(f"  [ERR] {doc_id}: {exc}")

    with PASSAGES_PATH.open("w", encoding="utf-8", newline="\n") as f:
        for p in all_passages:
            f.write(json.dumps(p, ensure_ascii=False) + "\n")

    with PARENTS_PATH.open("w", encoding="utf-8", newline="\n") as f:
        for par in all_parents:
            f.write(json.dumps(par, ensure_ascii=False) + "\n")

    passages_sha = hashlib.sha256(PASSAGES_PATH.read_bytes()).hexdigest()
    parents_sha = hashlib.sha256(PARENTS_PATH.read_bytes()).hexdigest()

    by_collection: dict[str, dict[str, int]] = {}
    by_parser: dict[str, int] = {}
    tag_counts: dict[str, int] = {}
    for d in doc_records:
        c = by_collection.setdefault(d["collection"], {"docs": 0, "passages": 0, "parents": 0, "words": 0})
        c["docs"] += 1
        c["passages"] += d["passage_count"]
        c["parents"] += d["parent_count"]
        c["words"] += d["word_count"]
        by_parser[d["parser_used"]] = by_parser.get(d["parser_used"], 0) + 1
    for p in all_passages:
        for t in p["clinical_tags"]:
            tag_counts[t] = tag_counts.get(t, 0) + 1

    manifest = {
        "corpus_version": "triaggent-clinical-corpus/v2",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "passages_path": "processed/passages.jsonl",
        "passages_sha256": passages_sha,
        "parents_path": "processed/parents.jsonl",
        "parents_sha256": parents_sha,
        "chunking_config": {
            "child_min_words": CHILD_MIN_WORDS,
            "child_target_min": CHILD_TARGET_MIN,
            "child_target_max": CHILD_TARGET_MAX,
            "child_hard_max": CHILD_HARD_MAX,
            "parent_target_max": PARENT_TARGET_MAX,
        },
        "document_count": len(doc_records),
        "passage_count": len(all_passages),
        "parent_count": len(all_parents),
        "total_words": sum(p["word_count"] for p in all_passages),
        "collections": by_collection,
        "parsers": by_parser,
        "clinical_tag_counts": dict(sorted(tag_counts.items(), key=lambda kv: -kv[1])),
        "documents": doc_records,
        "fetch_failed": raw_manifest.get("failed", []),
        "parse_errors": parse_errors,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    lines = [
        "# Triaggent Clinical Burn & Transfer Corpus Report",
        "",
        f"- **Generated:** {manifest['generated_at']}",
        f"- **Corpus Version:** `{manifest['corpus_version']}`",
        f"- **Documents Parsed:** {manifest['document_count']}",
        f"- **Child Retrieval Passages:** {manifest['passage_count']:,}",
        f"- **Parent Section Blocks:** {manifest['parent_count']:,}",
        f"- **Total Words (Child Passages):** {manifest['total_words']:,}",
        f"- **`passages.jsonl` SHA-256:** `{passages_sha}`",
        f"- **`parents.jsonl` SHA-256:** `{parents_sha}`",
        "",
        "## Collections",
        "",
        "| Collection | Docs | Child Passages | Parent Blocks | Words |",
        "|---|---:|---:|---:|---:|",
    ]
    for col, stats in sorted(by_collection.items()):
        lines.append(f"| `{col}` | {stats['docs']} | {stats['passages']:,} | {stats['parents']:,} | {stats['words']:,} |")

    lines.extend(["", "## Parsers Used", "", "| Parser | Documents |", "|---|---:|"])
    for pname, cnt in sorted(by_parser.items()):
        lines.append(f"| `{pname}` | {cnt} |")

    lines.extend(["", "## Clinical Domain Coverage (Passages Tagged)", "", "| Tag | Passages |", "|---|---:|"])
    for tag, cnt in sorted(tag_counts.items(), key=lambda kv: -kv[1]):
        lines.append(f"| `{tag}` | {cnt:,} |")

    REPORT_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"\nParsed {len(doc_records)} docs -> {len(all_passages)} child passages / {len(all_parents)} parent blocks ({manifest['total_words']:,} words)")
    print(f"Manifest: {MANIFEST_PATH}\nReport:   {REPORT_PATH}")


if __name__ == "__main__":
    main()
