"""Idempotent, polite, provenance-verified clinical burn & transfer corpus fetcher.

Downloads authoritative guidelines, CPGs, state burn surge plans/orders,
chemical decontamination/toxicology guidance, EMS/transfer regulations,
StatPearls clinical reference chapters, and PubMed Central Open Access
full-text guidelines into ``data/clinical-corpus/raw/<collection>/`` and
records full provenance in ``data/clinical-corpus/raw_manifest.json``.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import time
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlencode
from xml.etree import ElementTree as ET

import httpx
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

CORPUS_ROOT = Path(__file__).resolve().parents[2] / "data" / "clinical-corpus"
REPO_ROOT = Path(__file__).resolve().parents[2]
RAW_DIR = CORPUS_ROOT / "raw"
RAW_MANIFEST_PATH = CORPUS_ROOT / "raw_manifest.json"

USER_AGENT = "TriaggentClinicalCorpus/1.0 (https://github.com/eatingcereal/BurnRoute.ai)"

# NCBI requires <=3 req/sec without API key; keep >=0.5s between any NCBI hits.
_last_ncbi_call = 0.0


@dataclass
class SourceSpec:
    doc_id: str
    collection: str
    authority_tier: str
    title: str
    publisher: str
    source_url: str
    fmt: str  # pdf | html | xml | md | docx
    edition_or_date: str
    license_note: str
    optional: bool = False


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def polite_ncbi_wait(min_interval: float = 0.55) -> None:
    global _last_ncbi_call
    now = time.monotonic()
    elapsed = now - _last_ncbi_call
    if elapsed < min_interval:
        time.sleep(min_interval - elapsed)
    _last_ncbi_call = time.monotonic()


class RetryableHttpError(RuntimeError):
    pass


@retry(
    retry=retry_if_exception_type((RetryableHttpError, httpx.TransportError, httpx.TimeoutException)),
    wait=wait_exponential(multiplier=1.5, min=2, max=30),
    stop=stop_after_attempt(4),
    reraise=True,
)
def http_get(client: httpx.Client, url: str, *, is_ncbi: bool = False) -> httpx.Response:
    if is_ncbi:
        polite_ncbi_wait()
    resp = client.get(url, follow_redirects=True, timeout=45.0)
    if resp.status_code in (429, 500, 502, 503, 504):
        raise RetryableHttpError(f"HTTP {resp.status_code} for {url}")
    resp.raise_for_status()
    return resp


def validate_payload(spec: SourceSpec, resp: httpx.Response) -> None:
    final_url = str(resp.url)
    data = resp.content
    if not data or len(data) < 200:
        raise ValueError(f"Empty or tiny payload ({len(data)} B) for {spec.doc_id}")

    ct = resp.headers.get("content-type", "").lower()
    if spec.fmt == "pdf":
        if not data.startswith(b"%PDF") and "pdf" not in ct:
            raise ValueError(f"Expected PDF for {spec.doc_id}, got content-type={ct!r}, head={data[:32]!r}")
        if not data.startswith(b"%PDF"):
            raise ValueError(f"Missing %PDF header for {spec.doc_id} (final_url={final_url})")
    elif spec.fmt == "html":
        if "unavailable.aspx" in final_url.lower():
            raise ValueError(f"Redirected to unavailable.aspx for {spec.doc_id}")
        head = data[:4096].decode("utf-8", "ignore").lower()
        if "page not found" in head and "<title>404" in head:
            raise ValueError(f"404 HTML page for {spec.doc_id}")
    elif spec.fmt == "xml":
        head = data[:1024].decode("utf-8", "ignore").lstrip()
        if not head.startswith("<"):
            raise ValueError(f"Invalid XML payload for {spec.doc_id}")


def static_sources() -> list[SourceSpec]:
    jts_base = "https://jts.health.mil"
    jts_items = [
        ("jts_burn_care_cpg", "JTS Burn Care Clinical Practice Guideline (ID 12)", "/assets/docs/cpgs/Burn_Care_CPG_10_June_2025_ID12_v1.3.pdf", "2025-06-10"),
        ("jts_burn_pfc_cpg", "JTS Burn Management in Prolonged Field Care (ID 57)", "/assets/docs/cpgs/Burn_Management_PFC_13_Jan_2017_ID57.pdf", "2017-01-13"),
        ("jts_inhalation_chemical_cpg", "JTS Inhalation Injury and Toxic Industrial Chemical Exposure (ID 25)", "/assets/docs/cpgs/Inhalation_Injury_Toxic_and_Industrial_Chemical_Exposure_26_Jul_2016_ID25.pdf", "2016-07-26"),
        ("jts_airway_trauma_cpg", "JTS Airway Management in Trauma (ID 39)", "/assets/docs/cpgs/Airway_Management_in_Trauma_28_Jan_2026_ID39.pdf", "2026-01-28"),
        ("jts_pain_anxiety_delirium_cpg", "JTS Analgesia and Sedation / Pain Anxiety Delirium (ID 29)", "/assets/docs/cpgs/Pain_Anxiety_Delirium_26_Apr_2021_ID29_v1.2.pdf", "2021-04-26"),
        ("jts_frostbite_cpg", "JTS Frostbite and Immersion Foot Care (ID 59)", "/assets/docs/cpgs/Frostbite_and_Immersion_Foot_Care_26_Jan_2017_ID_59.pdf", "2017-01-26"),
        ("jts_crush_syndrome_cpg", "JTS Crush Syndrome Prolonged Field Care (ID 58)", "/assets/docs/cpgs/Crush_Syndrome_PFC_28_Dec_2016_ID58.pdf", "2016-12-28"),
        ("jts_dcr_cpg", "JTS Damage Control Resuscitation (ID 18)", "/assets/docs/cpgs/Damage_Control_Resuscitation_12_Jul_2019_ID18.pdf", "2019-07-12"),
        ("jts_dcr_pfc_cpg", "JTS Damage Control Resuscitation in PFC (ID 73)", "/assets/docs/cpgs/Damage_Control_Resuscitation_PFC_01_Oct_2018_ID73.pdf", "2018-10-01"),
        ("jts_prolonged_casualty_care_cpg", "JTS Prolonged Casualty Care Guidelines (ID 91)", "/assets/docs/cpgs/Prolonged_Casualty_Care_Guidelines_21_Dec_2021_ID91v1.1.pdf", "2021-12-21"),
        ("jts_burn_resuscitation_flowchart", "JTS Burn Resuscitation Flowchart", "/assets/docs/forms/JTS_Burn_Resuscitation_Flowchart.pdf", "2025"),
        ("jts_burn_resuscitation_worksheet", "JTS Burn Resuscitation Worksheet", "/assets/docs/forms/JTS_Burn_Resuscitation_Worksheet.pdf", "2025"),
        ("jts_adult_lund_browder", "JTS Adult Lund-Browder Burn Estimate Diagram", "/assets/docs/forms/ADULT_LUND_BROWDER_BURN_ESTIMATE_DIAGRAM.pdf", "2025"),
        ("jts_pediatric_lund_browder", "JTS Pediatric Lund-Browder Burn Estimate Diagram", "/assets/docs/forms/PEDIATRIC_LUND_BROWDER_BURN_ESTIMATE_DIAGRAM.pdf", "2025"),
        ("jts_infant_burn_diagram", "JTS Infant Burn Estimate Diagram", "/assets/docs/forms/Infant_Burn_Estimate_Diagram.pdf", "2025"),
    ]

    sources: list[SourceSpec] = [
        # Collection 1: referral_criteria
        SourceSpec(
            doc_id="aba_referral_guidelines_pdf",
            collection="referral_criteria",
            authority_tier="1_mandatory_standard",
            title="American Burn Association Guidelines for Burn Patient Referral (One-Page Guide)",
            publisher="American Burn Association",
            source_url="https://www.ameriburn.org/storyblok-asset/x/b7f8f5d4e8/one-page-guidelines-for-burn-patient-referral-1.pdf",
            fmt="pdf",
            edition_or_date="2022/2024",
            license_note="Public clinical guideline reference PDF",
        ),
        SourceSpec(
            doc_id="aba_referral_guidelines_web",
            collection="referral_criteria",
            authority_tier="1_mandatory_standard",
            title="American Burn Association Burn Patient Referral Guidelines (Web)",
            publisher="American Burn Association",
            source_url="https://www.ameriburn.org/burn-care-team/resources/guidelines-for-burn-patient-referral",
            fmt="html",
            edition_or_date="2024",
            license_note="Public guideline webpage",
        ),
        SourceSpec(
            doc_id="aba_burn_first_aid",
            collection="referral_criteria",
            authority_tier="2_clinical_practice_guideline",
            title="American Burn Association Burn First Aid Guidance",
            publisher="American Burn Association",
            source_url="https://www.ameriburn.org/patients/burn-first-aid",
            fmt="html",
            edition_or_date="2024",
            license_note="Public clinical education guidance",
        ),
        SourceSpec(
            doc_id="aba_burn_incidence",
            collection="referral_criteria",
            authority_tier="4_peer_reviewed_reference",
            title="Burn Incidence and Treatment in the United States",
            publisher="American Burn Association",
            source_url="https://www.ameriburn.org/prevention/burn-incidence-and-treatment-in-the-united-states",
            fmt="html",
            edition_or_date="2024",
            license_note="Public ABA statistical summary",
        ),
        SourceSpec(
            doc_id="who_burns_factsheet",
            collection="referral_criteria",
            authority_tier="2_clinical_practice_guideline",
            title="World Health Organization Burns Fact Sheet and First Aid",
            publisher="World Health Organization",
            source_url="https://www.who.int/news-room/fact-sheets/detail/burns",
            fmt="html",
            edition_or_date="2023",
            license_note="WHO public fact sheet",
        ),
    ]

    # Collection 2: stabilization_cpg
    for doc_id, title, path, ed in jts_items:
        sources.append(
            SourceSpec(
                doc_id=doc_id,
                collection="stabilization_cpg",
                authority_tier="2_clinical_practice_guideline",
                title=title,
                publisher="U.S. DoD Joint Trauma System",
                source_url=f"{jts_base}{path}",
                fmt="pdf",
                edition_or_date=ed,
                license_note="U.S. Federal Government Public Domain (17 U.S.C. 105)",
            )
        )

    # Collection 3: regional_surge_and_orders
    sources.extend([
        SourceSpec(
            doc_id="mdh_burn_surge_plan",
            collection="regional_surge_and_orders",
            authority_tier="3_regional_protocol_order_set",
            title="Minnesota Burn Surge Plan",
            publisher="Minnesota Department of Health",
            source_url="https://www.health.state.mn.us/communities/ep/surge/burn/burnsurgeplan.pdf",
            fmt="pdf",
            edition_or_date="MDH Current",
            license_note="State public health preparedness document",
        ),
        SourceSpec(
            doc_id="mdh_adult_burn_orders",
            collection="regional_surge_and_orders",
            authority_tier="3_regional_protocol_order_set",
            title="Minnesota Burn Surge Adult Care Orders",
            publisher="Minnesota Department of Health",
            source_url="https://www.health.state.mn.us/communities/ep/surge/burn/adultorders.pdf",
            fmt="pdf",
            edition_or_date="MDH Current",
            license_note="State public health order set",
        ),
        SourceSpec(
            doc_id="mdh_peds_burn_orders",
            collection="regional_surge_and_orders",
            authority_tier="3_regional_protocol_order_set",
            title="Minnesota Burn Surge Pediatric Care Orders",
            publisher="Minnesota Department of Health",
            source_url="https://www.health.state.mn.us/communities/ep/surge/burn/pedsorders.pdf",
            fmt="pdf",
            edition_or_date="MDH Current",
            license_note="State public health order set",
        ),
        SourceSpec(
            doc_id="mdh_crisis_standards",
            collection="regional_surge_and_orders",
            authority_tier="3_regional_protocol_order_set",
            title="MDH Patient Care Strategies for Scarce Resource Situations (Crisis Standards)",
            publisher="Minnesota Department of Health",
            source_url="https://www.health.state.mn.us/communities/ep/surge/crisis/standards.pdf",
            fmt="pdf",
            edition_or_date="MDH Current",
            license_note="State public health guidance",
        ),
        SourceSpec(
            doc_id="aspr_tracie_burn_mci",
            collection="regional_surge_and_orders",
            authority_tier="2_clinical_practice_guideline",
            title="ASPR TRACIE Burn Mass Casualty Incidents: Triage, Assessment, and Treatment",
            publisher="U.S. HHS ASPR TRACIE",
            source_url="https://asprtracie.hhs.gov/documents/burn-mass-casualty-incidents--triage-assessment-and-treatment-considerations.pdf",
            fmt="pdf",
            edition_or_date="ASPR TRACIE",
            license_note="U.S. Federal Government Public Domain",
        ),
        SourceSpec(
            doc_id="regions_burn_transfers",
            collection="regional_surge_and_orders",
            authority_tier="3_regional_protocol_order_set",
            title="Regions Hospital Burn Center Patient Transfers",
            publisher="HealthPartners / Regions Hospital",
            source_url="https://www.healthpartners.com/care/hospitals/regions/burn-center-patient-transfers/",
            fmt="html",
            edition_or_date="2026",
            license_note="Public hospital referral webpage",
        ),
        SourceSpec(
            doc_id="regions_burn_center",
            collection="regional_surge_and_orders",
            authority_tier="3_regional_protocol_order_set",
            title="Regions Hospital Burn Center Overview",
            publisher="HealthPartners / Regions Hospital",
            source_url="https://www.healthpartners.com/care/hospitals/regions/specialties/burn-center/",
            fmt="html",
            edition_or_date="2026",
            license_note="Public hospital center webpage",
        ),
        SourceSpec(
            doc_id="regions_burn_types",
            collection="regional_surge_and_orders",
            authority_tier="3_regional_protocol_order_set",
            title="Regions Hospital Burn Center Types of Burns",
            publisher="HealthPartners / Regions Hospital",
            source_url="https://www.healthpartners.com/care/hospitals/regions/specialties/burn-center/types-of-burns/",
            fmt="html",
            edition_or_date="2026",
            license_note="Public hospital clinical webpage",
        ),
    ])

    # Collection 4: transfer_regulations_and_forms
    sources.extend([
        SourceSpec(
            doc_id="cms_emtala_appendix_v",
            collection="transfer_regulations_and_forms",
            authority_tier="1_mandatory_standard",
            title="CMS State Operations Manual Appendix V — Interpretive Guidelines for EMTALA",
            publisher="Centers for Medicare & Medicaid Services",
            source_url="https://www.cms.gov/Regulations-and-Guidance/Guidance/Manuals/downloads/som107ap_V_emerg.pdf",
            fmt="pdf",
            edition_or_date="CMS SOM Appendix V",
            license_note="U.S. Federal Government Public Domain",
        ),
        SourceSpec(
            doc_id="mn_statute_144_606",
            collection="transfer_regulations_and_forms",
            authority_tier="1_mandatory_standard",
            title="Minnesota Statutes 144.606 — Interhospital Transfers",
            publisher="Minnesota Office of the Revisor of Statutes",
            source_url="https://www.revisor.mn.gov/statutes/cite/144.606",
            fmt="html",
            edition_or_date="Current MN Statute",
            license_note="State statutory public record",
        ),
        SourceSpec(
            doc_id="mn_statute_144_604",
            collection="transfer_regulations_and_forms",
            authority_tier="1_mandatory_standard",
            title="Minnesota Statutes 144.604 — Trauma Triage and Transportation",
            publisher="Minnesota Office of the Revisor of Statutes",
            source_url="https://www.revisor.mn.gov/statutes/cite/144.604",
            fmt="html",
            edition_or_date="Current MN Statute",
            license_note="State statutory public record",
        ),
    ])

    # Collection 5: chemical_and_toxicology
    chemm_pages = [
        ("chemm_decontamination", "CHEMM Incident Primer: Patient Decontamination", "https://chemm.hhs.gov/incident-primer/decontamination"),
        ("chemm_decon_prism", "CHEMM PRISM Decontamination Guidance", "https://chemm.hhs.gov/incident-primer/decontamination/prism"),
        ("chemm_decon_aspire", "CHEMM ASPIRE Chemical Exposure Triage & Decontamination", "https://chemm.hhs.gov/incident-primer/decontamination/aspire"),
        ("chemm_triage_overview", "CHEMM Incident Primer: Chemical Triage", "https://chemm.hhs.gov/incident-primer/triage"),
        ("chemm_salt_triage", "CHEMM SALT Mass Casualty Triage", "https://chemm.hhs.gov/incident-primer/triage/salt-triage"),
        ("chemm_start_triage", "CHEMM START Adult Triage", "https://chemm.hhs.gov/incident-primer/triage/start-triage"),
        ("chemm_jumpstart_triage", "CHEMM JumpSTART Pediatric Triage", "https://chemm.hhs.gov/incident-primer/triage/jumpstart-triage"),
        ("chemm_chempack", "CHEMM CHEMPACK Antidote Program", "https://chemm.hhs.gov/plan/chempack"),
    ]
    for doc_id, title, url in chemm_pages:
        sources.append(
            SourceSpec(
                doc_id=doc_id,
                collection="chemical_and_toxicology",
                authority_tier="2_clinical_practice_guideline",
                title=title,
                publisher="U.S. HHS CHEMM",
                source_url=url,
                fmt="html",
                edition_or_date="HHS CHEMM",
                license_note="U.S. Federal Government Public Domain",
            )
        )

    atsdr_probes = [
        ("atsdr_mmg_ammonia", "ATSDR Medical Management Guidelines: Ammonia", "https://wwwn.cdc.gov/TSP/MMG/MMGDetails.aspx?mmgid=9&toxid=2"),
        ("atsdr_mmg_chlorine", "ATSDR Medical Management Guidelines: Chlorine", "https://wwwn.cdc.gov/TSP/MMG/MMGDetails.aspx?mmgid=197&toxid=36"),
        ("atsdr_mmg_cyanide", "ATSDR Medical Management Guidelines: Hydrogen Cyanide", "https://wwwn.cdc.gov/TSP/MMG/MMGDetails.aspx?mmgid=383&toxid=67"),
        ("atsdr_mmg_phenol", "ATSDR Medical Management Guidelines: Phenol", "https://wwwn.cdc.gov/TSP/MMG/MMGDetails.aspx?mmgid=127&toxid=27"),
        ("atsdr_mmg_naoh", "ATSDR Medical Management Guidelines: Sodium Hydroxide", "https://wwwn.cdc.gov/TSP/MMG/MMGDetails.aspx?mmgid=246&toxid=45"),
        ("atsdr_mmg_hf", "ATSDR Medical Management Guidelines: Fluorides / Hydrogen Fluoride", "https://wwwn.cdc.gov/TSP/MMG/MMGDetails.aspx?mmgid=359&toxid=63"),
    ]
    for doc_id, title, url in atsdr_probes:
        sources.append(
            SourceSpec(
                doc_id=doc_id,
                collection="chemical_and_toxicology",
                authority_tier="2_clinical_practice_guideline",
                title=title,
                publisher="CDC / ATSDR",
                source_url=url,
                fmt="html",
                edition_or_date="ATSDR MMG",
                license_note="U.S. Federal Government Public Domain",
                optional=True,
            )
        )

    # Collection 6: clinical_reference (StatPearls core chapters)
    statpearls_seed = [
        ("NBK430730", "StatPearls: Acute and Chronic Thermal Burn Evaluation and Management"),
        ("NBK534227", "StatPearls: Burn Fluid Resuscitation"),
        ("NBK513287", "StatPearls: Rule of Nines"),
        ("NBK513261", "StatPearls: Inhalation Injury"),
        ("NBK499888", "StatPearls: Chemical Burns"),
        ("NBK441829", "StatPearls: Hydrofluoric Acid Toxicity"),
        ("NBK448087", "StatPearls: Electrical Injuries"),
        ("NBK441920", "StatPearls: Lightning Injuries"),
        ("NBK482120", "StatPearls: Escharotomy"),
        ("NBK559290", "StatPearls: Facial Burns"),
        ("NBK459221", "StatPearls: Ocular Burns"),
        ("NBK557888", "StatPearls: Carbon Monoxide Poisoning"),
        ("NBK507796", "StatPearls: Cyanide Toxicity"),
        ("NBK536914", "StatPearls: Frostbite"),
        ("NBK442021", "StatPearls: First Degree Burn"),
        ("NBK555935", "StatPearls: Cobra Laws and EMTALA"),
        ("NBK572117", "StatPearls: Anesthesia for Patients With Burns"),
        ("NBK551717", "StatPearls: Burn Debridement, Grafting, and Reconstruction"),
        ("NBK459323", "StatPearls: Stevens-Johnson Syndrome and Toxic Epidermal Necrolysis"),
        ("NBK556153", "StatPearls: Acute Compartment Syndrome and Fasciotomy"),
        ("NBK430932", "StatPearls: Abdominal Compartment Syndrome"),
        ("NBK557583", "StatPearls: Emergency Department Triage"),
        ("NBK537075", "StatPearls: EMS Evacuation Triage"),
    ]
    for nbk, title in statpearls_seed:
        sources.append(
            SourceSpec(
                doc_id=f"statpearls_{nbk.lower()}",
                collection="clinical_reference",
                authority_tier="4_peer_reviewed_reference",
                title=title,
                publisher="NCBI Bookshelf / StatPearls",
                source_url=f"https://www.ncbi.nlm.nih.gov/books/{nbk}/",
                fmt="html",
                edition_or_date="StatPearls Living Reference",
                license_note="CC BY-NC-ND 4.0 (NCBI Bookshelf)",
            )
        )

    return sources


def discover_extra_statpearls(client: httpx.Client, existing_nbks: set[str]) -> list[SourceSpec]:
    term = 'StatPearls[Book] AND ("pediatric burn"[Title] OR "scald"[Title] OR "burn wound"[Title] OR "burn shock"[Title] OR "Parkland"[Title] OR "thermal burn"[Title])'
    q = urlencode({"db": "books", "term": term, "retmode": "json", "retmax": 25})
    url = f"https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?{q}"
    out: list[SourceSpec] = []
    try:
        r = http_get(client, url, is_ncbi=True)
        ids = r.json().get("esearchresult", {}).get("idlist", [])
        if not ids:
            return out
        q2 = urlencode({"db": "books", "id": ",".join(ids), "retmode": "json"})
        r2 = http_get(client, f"https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?{q2}", is_ncbi=True)
        res = r2.json().get("result", {})
        for uid in ids:
            item = res.get(uid, {})
            rid = str(item.get("rid", "")).strip()
            title = str(item.get("title", "")).strip()
            if not rid or "/" in rid or not rid.startswith("NBK") or rid in existing_nbks:
                continue
            existing_nbks.add(rid)
            out.append(
                SourceSpec(
                    doc_id=f"statpearls_{rid.lower()}",
                    collection="clinical_reference",
                    authority_tier="4_peer_reviewed_reference",
                    title=f"StatPearls: {title}",
                    publisher="NCBI Bookshelf / StatPearls",
                    source_url=f"https://www.ncbi.nlm.nih.gov/books/{rid}/",
                    fmt="html",
                    edition_or_date="StatPearls Living Reference",
                    license_note="CC BY-NC-ND 4.0 (NCBI Bookshelf)",
                    optional=True,
                )
            )
    except Exception as exc:
        print(f"[warn] Extra StatPearls discovery skipped: {exc}")
    return out


def discover_pmc_ids(client: httpx.Client, max_total: int = 45) -> list[str]:
    seeds = [
        "13298258", "12641842", "10990325", "10858447", "9840763",
        "9045063", "8291991", "13206584", "11023088",
    ]
    queries = [
        '("American Burn Association"[Text Word] OR "burn center referral"[Title/Abstract] OR "burn transfer"[Title] OR "burn resuscitation"[Title] OR "burn triage"[Title]) AND ("guideline"[Title] OR "guidelines"[Title] OR "consensus"[Title] OR "review"[Title]) AND open access[filter]',
        '("prehospital burn"[Title] OR "initial management of burn"[Title] OR "inhalation injury"[Title] OR "chemical burn"[Title] OR "electrical burn"[Title] OR "pediatric burn"[Title] OR "escharotomy"[Title]) AND ("management"[Title] OR "guideline"[Title] OR "protocol"[Title] OR "review"[Title]) AND open access[filter]',
    ]
    ordered: list[str] = []
    seen: set[str] = set()
    for pid in seeds:
        if pid not in seen:
            seen.add(pid)
            ordered.append(pid)

    for term in queries:
        try:
            q = urlencode({"db": "pmc", "term": term, "retmode": "json", "retmax": 30})
            r = http_get(client, f"https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?{q}", is_ncbi=True)
            for pid in r.json().get("esearchresult", {}).get("idlist", []):
                pid = str(pid).removeprefix("PMC")
                if pid and pid not in seen:
                    seen.add(pid)
                    ordered.append(pid)
        except Exception as exc:
            print(f"[warn] PMC search failed: {exc}")
    return ordered[:max_total]


def fetch_pmc_batches(
    client: httpx.Client,
    pmc_ids: list[str],
    records: list[dict[str, Any]],
    failed: list[dict[str, Any]],
    *,
    force: bool = False,
) -> None:
    out_dir = RAW_DIR / "peer_reviewed_guidelines"
    out_dir.mkdir(parents=True, exist_ok=True)

    missing: list[str] = []
    for pid in pmc_ids:
        xml_path = out_dir / f"PMC{pid}.xml"
        if xml_path.exists() and xml_path.stat().st_size > 2000 and not force:
            # Parse existing metadata for manifest
            try:
                root = ET.fromstring(xml_path.read_text(encoding="utf-8", errors="ignore"))
                title = "".join(root.itertext())[:120]
                title_el = root.find(".//article-meta/title-group/article-title")
                if title_el is not None:
                    title = " ".join("".join(title_el.itertext()).split())
                records.append({
                    "doc_id": f"pmc_{pid}",
                    "collection": "peer_reviewed_guidelines",
                    "authority_tier": "2_clinical_practice_guideline" if "guideline" in title.lower() or "consensus" in title.lower() else "4_peer_reviewed_reference",
                    "title": title,
                    "publisher": "PubMed Central Open Access",
                    "source_url": f"https://pmc.ncbi.nlm.nih.gov/articles/PMC{pid}/",
                    "final_url": f"https://pmc.ncbi.nlm.nih.gov/articles/PMC{pid}/",
                    "fmt": "xml",
                    "edition_or_date": "PMC OA",
                    "license_note": "PubMed Central Open Access Subset",
                    "local_path": str(xml_path.relative_to(CORPUS_ROOT)).replace("\\", "/"),
                    "bytes": xml_path.stat().st_size,
                    "sha256": sha256_file(xml_path),
                    "downloaded_at": datetime.now(timezone.utc).isoformat(),
                    "status": "cached",
                })
                continue
            except Exception:
                pass
        missing.append(pid)

    for idx in range(0, len(missing), 10):
        batch = missing[idx : idx + 10]
        q = urlencode({"db": "pmc", "id": ",".join(batch), "retmode": "xml"})
        url = f"https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?{q}"
        try:
            resp = http_get(client, url, is_ncbi=True)
            root = ET.fromstring(resp.content)
            articles = root.findall(".//article")
            for art in articles:
                pmc_el = (
                    art.find(".//article-meta/article-id[@pub-id-type='pmcid']")
                    or art.find(".//article-meta/article-id[@pub-id-type='pmc']")
                    or art.find(".//article-meta/article-id[@pub-id-type='pmcaid']")
                )
                if pmc_el is None or not pmc_el.text:
                    continue
                pmcid = pmc_el.text.strip().removeprefix("PMC")
                title_el = art.find(".//article-meta/title-group/article-title")
                title = " ".join("".join(title_el.itertext()).split()) if title_el is not None else f"PMC{pmcid}"
                body_el = art.find(".//body")
                if body_el is None:
                    continue
                body_words = len(" ".join(body_el.itertext()).split())
                sec_count = len(body_el.findall(".//sec"))
                # Filter out short conference abstracts / meeting supplements.
                if body_words < 1000 or sec_count < 2:
                    continue
                xml_bytes = ET.tostring(art, encoding="utf-8", xml_declaration=True)
                dest = out_dir / f"PMC{pmcid}.xml"
                dest.write_bytes(xml_bytes)
                tier = (
                    "2_clinical_practice_guideline"
                    if re.search(r"guideline|consensus|recommendation", title, re.I)
                    else "4_peer_reviewed_reference"
                )
                records.append({
                    "doc_id": f"pmc_{pmcid}",
                    "collection": "peer_reviewed_guidelines",
                    "authority_tier": tier,
                    "title": title,
                    "publisher": "PubMed Central Open Access",
                    "source_url": f"https://pmc.ncbi.nlm.nih.gov/articles/PMC{pmcid}/",
                    "final_url": url,
                    "fmt": "xml",
                    "edition_or_date": "PMC OA",
                    "license_note": "PubMed Central Open Access Subset",
                    "local_path": str(dest.relative_to(CORPUS_ROOT)).replace("\\", "/"),
                    "bytes": len(xml_bytes),
                    "sha256": sha256_bytes(xml_bytes),
                    "downloaded_at": datetime.now(timezone.utc).isoformat(),
                    "status": "downloaded",
                })
                print(f"  [pmc] PMC{pmcid} ({body_words} words) -> {title[:70]}")
        except Exception as exc:
            failed.append({"doc_id": f"pmc_batch_{batch[0]}", "url": url, "error": str(exc), "optional": True})
            print(f"  [warn] PMC batch failed ({batch}): {exc}")


def copy_local_specs(records: list[dict[str, Any]]) -> None:
    local_items = [
        (
            "local_aba_referral_md",
            "product_specs",
            "5_product_rule",
            "Triaggent ABA Referral Criteria Summary",
            "Triaggent Repo",
            REPO_ROOT / "data" / "aba-criteria" / "aba_referral_criteria.md",
            "md",
        ),
        (
            "local_burn_decision_table",
            "product_specs",
            "5_product_rule",
            "Triaggent Burn Transfer Decision Table",
            "Triaggent Repo",
            REPO_ROOT / "docs" / "burn-transfer-decision-table.md",
            "md",
        ),
        (
            "mn_mha_transfer_form",
            "transfer_regulations_and_forms",
            "1_mandatory_standard",
            "Minnesota Hospital Association Patient Transfer Form Template",
            "Minnesota Hospital Association (Triaggent Template)",
            REPO_ROOT / "services" / "documents" / "templates" / "MN_Patient_transfer_template.docx",
            "docx",
        ),
    ]
    for doc_id, collection, tier, title, pub, src, fmt in local_items:
        if not src.exists():
            continue
        dest_dir = RAW_DIR / collection
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest = dest_dir / f"{doc_id}.{fmt}"
        shutil.copy2(src, dest)
        records.append({
            "doc_id": doc_id,
            "collection": collection,
            "authority_tier": tier,
            "title": title,
            "publisher": pub,
            "source_url": f"repo://{src.relative_to(REPO_ROOT).as_posix()}",
            "final_url": f"repo://{src.relative_to(REPO_ROOT).as_posix()}",
            "fmt": fmt,
            "edition_or_date": "2026",
            "license_note": "Project local template / specification",
            "local_path": str(dest.relative_to(CORPUS_ROOT)).replace("\\", "/"),
            "bytes": dest.stat().st_size,
            "sha256": sha256_file(dest),
            "downloaded_at": datetime.now(timezone.utc).isoformat(),
            "status": "copied_local",
        })


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="Re-download files already present locally")
    ap.add_argument("--max-pmc", type=int, default=45, help="Max PubMed Central OA papers to check")
    args = ap.parse_args()

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    records: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []

    copy_local_specs(records)
    specs = static_sources()
    existing_nbks = {
        s.doc_id.removeprefix("statpearls_").upper()
        for s in specs
        if s.doc_id.startswith("statpearls_")
    }

    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/pdf,application/xml;q=0.9,*/*;q=0.8",
    }
    with httpx.Client(headers=headers, http2=False) as client:
        print("[1/3] Discovering extra StatPearls & PMC Open Access articles...")
        specs.extend(discover_extra_statpearls(client, existing_nbks))
        pmc_ids = discover_pmc_ids(client, max_total=args.max_pmc)

        print(f"[2/3] Fetching {len(specs)} curated guidelines, CPGs, orders, regulations, and StatPearls...")
        for spec in specs:
            col_dir = RAW_DIR / spec.collection
            col_dir.mkdir(parents=True, exist_ok=True)
            dest = col_dir / f"{spec.doc_id}.{spec.fmt}"

            if dest.exists() and dest.stat().st_size > 200 and not args.force:
                records.append({
                    **asdict(spec),
                    "final_url": spec.source_url,
                    "local_path": str(dest.relative_to(CORPUS_ROOT)).replace("\\", "/"),
                    "bytes": dest.stat().st_size,
                    "sha256": sha256_file(dest),
                    "downloaded_at": datetime.now(timezone.utc).isoformat(),
                    "status": "cached",
                })
                continue

            is_ncbi = "ncbi.nlm.nih.gov" in spec.source_url
            try:
                resp = http_get(client, spec.source_url, is_ncbi=is_ncbi)
                validate_payload(spec, resp)
                dest.write_bytes(resp.content)
                records.append({
                    **asdict(spec),
                    "final_url": str(resp.url),
                    "local_path": str(dest.relative_to(CORPUS_ROOT)).replace("\\", "/"),
                    "bytes": len(resp.content),
                    "sha256": sha256_bytes(resp.content),
                    "downloaded_at": datetime.now(timezone.utc).isoformat(),
                    "status": "downloaded",
                })
                print(f"  [ok] {spec.collection}/{spec.doc_id}.{spec.fmt} ({len(resp.content) // 1024} KB)")
            except Exception as exc:
                failed.append({
                    "doc_id": spec.doc_id,
                    "collection": spec.collection,
                    "url": spec.source_url,
                    "optional": spec.optional,
                    "error": str(exc)[:300],
                })
                tag = "skip" if spec.optional else "WARN"
                print(f"  [{tag}] {spec.doc_id}: {exc}")

        print(f"[3/3] Fetching up to {len(pmc_ids)} PMC Open Access JATS XML full-text articles...")
        fetch_pmc_batches(client, pmc_ids, records, failed, force=args.force)

    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total_downloaded_or_cached": len(records),
        "total_failed": len(failed),
        "documents": records,
        "failed": failed,
    }
    RAW_MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nDone: {len(records)} raw documents ready, {len(failed)} failed -> {RAW_MANIFEST_PATH}")


if __name__ == "__main__":
    main()
