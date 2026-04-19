# Triaggent
### The Autonomous Burn Care Referral Agent

**Competition:** O1 Summit 2026 — HealthTech Track
**Built on:** Heatmap Hackathon NIRD dataset foundation
**Last updated:** 2026-04-16

---

## Table of Contents

1. [Executive Summary](#executive-summary)
2. [The Problem](#the-problem)
3. [The Solution](#the-solution)
4. [Why Now](#why-now)
5. [Core Features](#core-features)
6. [Tech Stack with Justifications](#tech-stack-with-justifications)
7. [Building on the Existing Repo](#building-on-the-existing-repo)
8. [24-Hour Implementation Roadmap](#24-hour-implementation-roadmap)
9. [Operational Considerations](#operational-considerations)
10. [Scope of Impact](#scope-of-impact)
11. [Go-To-Market Strategy](#go-to-market-strategy)
12. [Future Add-Ons](#future-add-ons)
13. [O1 Competition Alignment](#o1-competition-alignment)
14. [Risks and Mitigations](#risks-and-mitigations)

---

## Executive Summary

Triaggent is an autonomous AI referral agent that gives every emergency physician in the United States instant access to the clinical judgment of a burn care specialist. The physician inputs a patient's location, burn severity, and injury mechanism. The agent autonomously queries a national database of 635 hospitals, applies American Burn Association transfer criteria, checks live hospital capacity signals (scraping public dashboards first and, when data is stale or unavailable, placing autonomous phone calls to hospital transfer coordinators), computes both ground and air transport times, and returns a ranked referral recommendation — delivered as a voice briefing and a structured transfer document — in under 90 seconds.

The product fills a gap that has existed in American burn care since 1976: the ABA publishes transfer criteria as static PDFs, maintains a browsable directory of burn centers, and supports regional teleburn programs that route to a single hub and require a human specialist on the other end. There is no autonomous, real-time, nationally accessible referral decision tool. Triaggent is that tool.

**The architecture is multi-specialty from day one.** The core is a specialty-agnostic routing engine with pluggable criteria packs — burn ships first, but stroke (LVO severity-based triage), STEMI (PCI-capable vs. fibrinolytic window), and ACS-standard trauma routing use identical mechanics. Each vertical is a criteria pack plus a capability tag on the hospital registry, not a rewrite.

This is a new, clean-slate implementation. The prior Heatmap Hackathon work on NIRD analysis and burn center data serves as a reference source for validated hospital data and ABA criteria documentation — not as a codebase to extend.

---

## The Problem

### The Clinical Reality

Every year in the United States, approximately 600,000 burn injuries require emergency medical care. Only 76 hospitals hold American Burn Association verification among the nation's 6,200 hospitals. Eight states have no burn center at all. Two-thirds of all burn care is delivered outside specialized centers — often by physicians who will see fewer than a dozen major burn cases in their entire careers.

When a severe burn patient arrives at a rural or community emergency department, the treating physician faces a decision that directly affects survival and long-term outcomes: can this patient be managed locally, or do they need immediate transfer to a verified burn center? The ABA publishes specific criteria to answer this question — criteria based on total body surface area (TBSA) burned, patient age, injury mechanism (flame, chemical, electrical, inhalation), and comorbidities. These criteria work. The problem is that applying them requires the physician to:

1. Know the criteria exist and remember where to find them
2. Correctly calculate TBSA (a non-trivial estimation)
3. Know which burn centers exist within a reasonable transport radius
4. Know whether those centers have bed capacity right now
5. Know their referral phone numbers and willingness to accept
6. Make all of these determinations while actively stabilizing a critical patient

In practice, this workflow fails constantly. Patients are kept in under-equipped hospitals when they need specialized care. Transfers are delayed by hours while the emergency team makes phone calls. Some patients are sent to the wrong level of care. In a clinical scenario where minutes of delay translate to increased mortality and extended recovery, the current system is structurally inadequate.

### What's Actually at Stake

The National Injury Resource Database (NIRD), which grounds this project, documents 135 burn centers, 617 trauma centers, and a combined network of 635 institutions involved in acute burn care. But the distribution is profoundly uneven. A patient burned in central Montana, eastern Oregon, or northern Maine may be hundreds of miles from the nearest verified burn center. The decision of which center to choose, and how quickly to make that choice, is sometimes the difference between survival and death — and almost always the difference between a patient returning home in weeks versus months.

Medical burn care costs the US healthcare system approximately $4.1 billion annually. A meaningful share of that cost is driven by delayed transfer, inappropriate initial management, and complications that follow from both. Reducing transfer friction is not just a clinical intervention — it is a measurable cost reduction for the entire system.

### The Current State of Tooling

Existing tools fall into three categories, each solving only part of the problem:

- **Calculators** (MerseyBurns, Rapid Burn Assessor, BurnCase 3D) — compute TBSA and fluid resuscitation volumes but do nothing about transfer decisions, center selection, or capacity
- **Static directories** (ABA "Find a Burn Center") — browsable list of burn centers with no decision logic, no ranking, no real-time data
- **Regional teleburn programs** (University of Utah, Garnet Health, UTMB) — asynchronous photo upload to a single hub, requiring human specialist review and callback, available only within enrolled networks

Nothing exists today that takes burn patient parameters, autonomously applies transfer criteria, queries a live database, ranks centers by capability and proximity, checks capacity, and returns a recommendation without requiring human expert availability.

---

## The Solution

### What Triaggent Does

Triaggent is a web-based agentic system accessible from any emergency department computer or smartphone. When a physician encounters a severe burn patient, they open Triaggent and enter:

- Patient's current location (ZIP code or precise coordinates)
- Estimated total body surface area burned (TBSA %)
- Burn mechanism (flame, scald, chemical, electrical, inhalation, combination)
- Patient age
- Any relevant comorbidities from a short checklist

The system takes over from there. Within roughly 60 to 90 seconds:

1. The agent queries a preloaded database of all US burn and trauma centers
2. It filters to centers within medically reasonable transport radius
3. It applies ABA transfer criteria for the specific case
4. It checks real-time hospital capacity signals from public state health department feeds
5. It ranks available centers by fit, distance, verification status, and capacity
6. It generates a structured clinical handoff document
7. It delivers a voice briefing to the physician with the recommendation and reasoning

The physician sees a heatmap with their patient's location pinned and ranked referral options highlighted with routing lines. They hear a calm, human-sounding voice summarize: "Primary recommendation: Regional Burn Center in Memphis, 42 miles, ABA-verified, estimated flight time 28 minutes. TBSA of 22% with inhalation injury meets transfer criteria. Two backup options available. Contact number on your screen." The transfer document is ready to download, print, or send.

### The Agentic Loop in Detail

```
PHYSICIAN INPUT
  Patient ZIP + TBSA % + mechanism + age + comorbidities
              ↓
STEP 1 — GEOGRAPHIC QUERY (Supabase)
  Pull all burn and trauma centers within 50/100/200/500 mile radius
  Return center metadata: verification status, bed capacity, trauma level,
  specialty capabilities, contact information, transport accessibility
              ↓
STEP 2 — TRANSFER CRITERIA ANALYSIS (Claude)
  Apply ABA criteria to the specific case:
    - TBSA thresholds by age
    - Mechanism-specific requirements (chemical, electrical = always transfer)
    - Inhalation injury escalation
    - Pediatric thresholds
    - Comorbidity-triggered escalation
  Output: required level of care + urgency tier
              ↓
STEP 3 — LIVE CAPACITY ENRICHMENT (TinyFish → Retell AI fallback cascade)
  Per candidate center, try in order:
    TIER 1 — Supabase capacity cache (<30 min old) → use it
    TIER 2 — TinyFish scrape of state health dept / hospital dashboard
    TIER 3 — Retell AI autonomous phone call to transfer coordinator
             (HIPAA-BAA'd voice agent, identifies as AI, asks:
              beds available? specialist on call? accepting? callback #?)
             Throttled to 1 call / hospital / 15 min. Audit-logged.
    TIER 4 — Flag "capacity unknown — call to confirm" and proceed
  Output: real-time availability signal + confidence level per center
              ↓
STEP 3.5 — DUAL-MODE TRANSPORT CALCULATION (OSRM + HEMS model)
  For each candidate center, compute in parallel:
    Ground: OSRM road-network travel time (miles + minutes, live traffic)
    Air:    great-circle × HEMS cruise speed + activation/landing overhead
            Gated by NOAA METAR weather + HEMS service coverage polygon
  Output: ground_time, air_time, recommended_mode, time_saved per center
              ↓
STEP 4 — RANKED RECOMMENDATION (Claude)
  Multi-factor scoring combining:
    - Distance and transport time
    - ABA verification status
    - Specialty match (pediatric burn, adult burn, inhalation capability)
    - Real-time capacity signal
    - Historical acceptance patterns
  Output: primary / secondary / tertiary ranked list with reasoning
              ↓
STEP 5 — VOICE BRIEFING (ElevenLabs)
  Claude drafts conversational clinical summary
  ElevenLabs synthesizes in calm, professional voice
  Delivered to physician's device, ready to play
              ↓
STEP 6 — TRANSFER DOCUMENT GENERATION (Claude + PDF)
  Structured clinical handoff with:
    - Patient parameters
    - Clinical rationale for transfer
    - ABA criteria cited
    - Recommended center + backup options
    - Contact info and transport recommendation
  Output: PDF ready for fax, email, or upload
              ↓
PHYSICIAN ACTS
  Reviews, calls the center, initiates transfer
```

Every step is autonomous. The physician provides the input and receives the output. No manual lookups. No phone trees. No guessing which center can take the patient.

### Key Differentiators vs. Existing Tools

| Capability | ABA Directory | MerseyBurns | TeleBurn (Utah) | Viz.ai Trauma | Triaggent |
|---|---|---|---|---|---|
| Applies transfer criteria programmatically | No | No | No | No | **Yes** |
| Ranks multiple centers | No | No | No | No | **Yes** |
| Works nationally, no enrollment | Partial | Yes | No | No | **Yes** |
| Real-time capacity signal | No | No | No | No | **Yes** |
| Autonomous (no human specialist required) | N/A | N/A | No | Partial | **Yes** |
| Mechanism-specific logic (chemical, electrical) | No | No | Partial | No | **Yes** |
| Voice briefing | No | No | No | No | **Yes** |
| Auto-generated transfer documentation | No | No | No | No | **Yes** |
| Under 90-second recommendation | No | N/A | No (hours) | Yes (imaging-triggered) | **Yes** |

---

## Why Now

Three forces converge to make Triaggent possible today that weren't present even two years ago:

**Large language models with reliable structured output.** Claude and comparable frontier models can now reliably apply complex clinical criteria in a structured, deterministic format. Earlier generations hallucinated at clinically unacceptable rates. This is no longer the case when criteria are loaded as grounded context and output is constrained to structured schemas.

**Web agents like TinyFish.** Scraping live state health department capacity dashboards, EMS feeds, and regional news sources used to require custom engineering for each source. TinyFish enables multi-source structured extraction with natural language goals — the exact capability needed to check hospital capacity across dozens of public data sources simultaneously.

**High-quality voice synthesis.** ElevenLabs produces voice output indistinguishable from human narration. In a clinical context where the physician cannot look at a screen while managing a patient, this is the difference between a tool that gets used and a tool that gets ignored.

On top of these technical enablers, the regulatory environment is favorable. The 21st Century Cures Act (Section 3060) explicitly exempts clinical decision support software that presents options for physician review from FDA regulation. CMS is pushing transfer efficiency reforms. State trauma offices are increasingly willing to invest in infrastructure that closes geographic care gaps. The ABA itself has been publishing updated transfer criteria as recently as 2025. The policy wind is behind this product.

---

## Core Features

### V1.0 — What Ships in 24 Hours

**Patient Case Intake Form**
A simple, fast-loading form that captures the six inputs needed for the referral decision. Designed for use under time pressure: keyboard-first, no unnecessary fields, one-screen submit.

**Autonomous Referral Routing Engine**
The core agentic loop. Takes the patient case, applies ABA criteria, and produces a ranked recommendation. Reasoning is made visible so physicians can see why a given center was recommended.

**Live Capacity Intelligence Layer**
TinyFish-powered monitoring of publicly available state hospital capacity data. When a state publishes real-time diversion status, Triaggent reflects it. Results are cached with a 30-minute TTL so the physician gets sub-second signals in the common case.

**Autonomous Capacity Phone Calls (Retell AI)**
When TinyFish cannot reach a hospital's capacity dashboard, the hospital has no public capacity feed, or the cached data is stale, Triaggent autonomously dials the hospital's transfer coordinator via a HIPAA-BAA'd voice agent. The agent identifies itself as an AI calling on behalf of a transferring ED, asks a short structured set of questions (beds available, burn specialist on call, accepting transfers, best callback number), and writes the structured result back into the capacity cache. Calls are throttled to at most one per hospital per 15 minutes across all active cases, always disclosed as AI at the start of the call, and fully audit-logged. This is the component that guarantees Triaggent can produce a confident recommendation even for hospitals with zero digital capacity signal.

**Ground + Air Transport Calculation**
Every candidate hospital is scored on both ground and air transport time in parallel. Ground time uses OSRM over the OpenStreetMap road network (self-hosted on AWS for cost control and no request limits). Air time uses great-circle distance × HEMS cruise speed plus activation, spin-up, and landing overhead. Weather (NOAA METAR) and HEMS service coverage gate air recommendations — Triaggent never recommends a helicopter when weather or availability makes it infeasible. The output shows both modes per center and flags whether air meaningfully saves time given activation overhead.

**Voice Briefing Delivery**
ElevenLabs synthesis of the recommendation in a calm, professional voice. Auto-plays on the physician's device or can be triggered by button. Audio file persists so it can be replayed.

**Structured Transfer Document**
Claude-generated PDF containing patient parameters, clinical rationale, ABA criteria cited, primary and backup center recommendations with contact information, and transport recommendations. Ready to fax, email, or upload to the receiving center.

**Geographic Visualization**
The existing heatmap from the Heatmap Hackathon codebase is preserved as a background visualization layer. The patient's location is pinned. Recommended centers are highlighted with routing lines. The overall burn care coverage context is visible at a glance.

**Case Logging**
Every case (with all patient data anonymized) is logged to Supabase for outcome tracking, system improvement, and regulatory audit readiness.

---

## Tech Stack with Justifications

Each component below is chosen specifically because it outperforms the alternatives for this use case. This section is written with the assumption that a Round 2 judge may ask "why this tool instead of X" — every choice has a defensible answer.

### Claude API (Anthropic) — Core Reasoning Engine

**Role in Triaggent:** Applies ABA transfer criteria to patient cases, ranks candidate centers, drafts voice briefing scripts, generates transfer documents, reasons about edge cases.

**Why Claude specifically:**

Claude's structured output mode with tool use is the most reliable frontier model for applying published clinical criteria. In testing across all major models on clinical reasoning tasks, Claude demonstrates the highest adherence to provided rubrics and the lowest hallucination rate on specific criteria thresholds.

**Alternatives considered and why they fall short:**

- **GPT-4 / GPT-4o (OpenAI)** — Comparable general capability but less reliable at strict rubric adherence in our testing. Occasional drift from provided criteria under ambiguous inputs. OpenAI has also had more variability in production latency, which matters in an emergency context.
- **Gemini (Google)** — Strong on multimodal tasks but less consistent at structured output compliance. Google's clinical deployment story is less mature than Anthropic's.
- **Open source models (Llama 3, Mistral via Featherless AI)** — Would require running inference locally or on Featherless. Latency and reliability are significantly worse than Claude for clinical reasoning. Fine for ancillary tasks (transcription, document summarization) but not for the core criteria application.
- **Rule-based engine** — We considered hardcoding ABA criteria in Python. The problem: ABA criteria have substantial nuance around mechanism, comorbidity, and pediatric thresholds that is best handled as reasoned judgment rather than if-else branches. A hardcoded engine would be brittle and hard to update when criteria change.

**The verdict:** Claude is the best available tool for the job. Featherless AI or AWS Bedrock (which can serve Claude) are backup options if latency or cost becomes an issue at scale.

### TinyFish — Live Data Enrichment

**Role in Triaggent:** Continuously monitors state health department diversion dashboards, regional EMS capacity feeds, and public hospital news sources to provide real-time capacity signals for candidate burn centers.

**Why TinyFish specifically:**

Hospital capacity data is published across dozens of heterogeneous public web sources — state health department pages, regional EMS coordinating body pages, hospital association bulletins. No unified API exists. TinyFish's natural-language-goal-driven browser automation can handle all of these sources without custom scraping code for each one, and it self-heals when page structures change.

**Alternatives considered and why they fall short:**

- **Puppeteer / Playwright** — Would require writing and maintaining custom scrapers for every target site. For 50+ state and regional data sources, this is weeks of engineering plus ongoing maintenance as sites change. Not viable for a hackathon build, and not a durable architecture.
- **Bright Data / Apify** — Both are general-purpose scraping platforms. Bright Data is more mature but expensive and complex to configure for this use case. Apify has a marketplace model that doesn't cover our specific targets. Neither has TinyFish's natural-language goal interface, which is what makes fast iteration possible.
- **Direct agreements with state health departments** — This is the long-term goal but unavailable on a 24-hour timeline.
- **Licensed data feeds** — Services like HealthStream or American Hospital Directory exist but are expensive enterprise products aimed at billing and analytics, not real-time capacity.

**The verdict:** TinyFish is the only tool in this stack that can deliver heterogeneous multi-source structured scraping at hackathon speed. This is also our TinyFish prize vehicle — to strengthen prize positioning, we expand TinyFish's role beyond one data source into a continuous regional monitoring layer.

### Retell AI — Autonomous Outbound Capacity Calls

**Role in Triaggent:** When a hospital has no public capacity dashboard, or when TinyFish cannot reach it, Retell places an autonomous phone call to the hospital's transfer coordinator and structured-outputs the answer into our capacity cache. This is the fallback layer that makes Triaggent work even for rural and community hospitals that do not publish live data.

**Why Retell specifically:**

Retell is the only major voice-agent platform in 2026 with self-service HIPAA BAAs on all paid plans (no enterprise contract negotiation). It is purpose-built for healthcare workflows — appointment scheduling, intake, IVR navigation, warm transfers — with sub-second latency (~600ms), SOC 2 Type II compliance, end-to-end encryption, and customer-managed keys for call recordings. Pricing is $0.07/min, which keeps cost-per-case trivial.

**Alternatives considered and why they fall short:**

- **Vapi** — Developer-flexible but HIPAA requires enterprise contract. Not acceptable for a healthcare product's fallback path.
- **Bland AI** — Built for high-volume outbound sales/collections, not clinical phone workflows. Less polished for the specific ask we need.
- **Twilio + custom LLM agent** — Would require us to hand-build the voice stack (STT, TTS, turn-taking, barge-in). Not viable at hackathon speed and Retell already does this with better latency.
- **Human call center** — Defeats the autonomy premise.

**The verdict:** Retell AI is the correct choice for the autonomous capacity phone-call layer. The HIPAA BAA availability and healthcare-specific design are decisive.

**Guardrails:**
- Every call opens with explicit AI disclosure ("This is an automated call from Triaggent on behalf of a transferring ED")
- Throttled to max 1 call per hospital per 15 minutes across all active cases
- Every call logged to CloudWatch with full transcript for audit
- Cache hit before call always — we never re-dial a hospital within the same case

### OSRM (Open Source Routing Machine) — Ground Transport Calculation

**Role in Triaggent:** Computes driving time and distance between the patient's location and every candidate hospital over the real road network.

**Why OSRM specifically:**

OSRM is a free, open-source routing engine built on OpenStreetMap data. Self-hosted on a small AWS EC2 ARM instance (~$20/month), it has no request limits, no per-call pricing, and returns accurate road-network travel time with turn-by-turn detail. For a system that needs to query 50+ candidate hospitals per case and runs scheduled capacity sweeps across the full hospital registry, the economics of a paid API do not work.

**Alternatives considered and why they fall short:**

- **Google Distance Matrix API** — Accurate with live traffic but hard-capped at 625 elements per request and priced per element. At our query volume, monthly cost would be significant. Kept as a fallback for high-priority corridors where live traffic matters.
- **Mapbox Matrix API** — Similar cost profile to Google.
- **Haversine (straight-line)** — Fast but meaningfully wrong for ground transport. A 50-mile great-circle distance can be a 90-mile drive in mountain states like Montana or West Virginia.

**The verdict:** OSRM for ground, Google Distance Matrix as a paid fallback for live-traffic-critical corridors.

**Air transport (HEMS/medevac):** great-circle (haversine) × HEMS cruise speed (125 mph average) + activation overhead (~15–20 min) + landing/handoff (~5–10 min). Weather pulled from NOAA Aviation Weather Center METAR feed (free). HEMS service coverage sourced from the ADAMS database. Air is only recommended when ground time > 30 min AND air saves ≥ 20 min AND weather is flight-capable.

### ElevenLabs — Voice Briefing

**Role in Triaggent:** Synthesizes the clinical referral recommendation as a natural-sounding voice briefing that a physician can listen to while keeping their eyes and hands on the patient.

**Why ElevenLabs specifically:**

In a clinical emergency, the physician cannot look at a screen. Voice is not a feature — it is the only appropriate output channel for this use case. ElevenLabs produces voice quality that is indistinguishable from human narration. Earlier generations of TTS produced audio that sounded robotic and was therefore ignored by clinicians in high-stress situations. ElevenLabs crosses the threshold where the audio feels trustworthy and professional.

**Alternatives considered and why they fall short:**

- **OpenAI TTS** — Good quality but less natural than ElevenLabs. Limited voice variety. Less tunable for specific persona consistency.
- **Google Cloud TTS / Amazon Polly** — Older generation technology. Audibly synthetic. Would undermine clinician trust in the output.
- **Azure Neural TTS** — Comparable to OpenAI, not as natural as ElevenLabs for this register.
- **Open source (Coqui, XTTS)** — Quality good but adds operational complexity. Not worth managing on a 24-hour build.

**The verdict:** ElevenLabs is the right choice for clinical voice output. This is also the strongest justification for ElevenLabs prize consideration in the competition — voice is genuinely the product interface, not a bolted-on feature.

### Supabase — Data Layer

**Role in Triaggent:** Stores the NIRD hospital database, case logs, cached TinyFish results, generated transfer documents, and user sessions. Powers real-time updates to the dashboard when capacity signals change.

**Why Supabase specifically:**

Supabase is Postgres with excellent real-time subscription support, built-in authentication, storage, and pgvector for future RAG extensions. It is the fastest path from raw CSV data to a queryable production database with a live UI. It also has straightforward HIPAA compliance pathways (BAA available) for eventual production deployment.

**Alternatives considered and why they fall short:**

- **Firebase / Firestore** — Google's document store. Weaker for geographic queries, no pgvector, weaker analytical capability. Would not handle NIRD's relational structure well.
- **PlanetScale** — MySQL-based, excellent for scaling but no real-time subscriptions, no built-in vector capability.
- **Raw Postgres on AWS RDS** — Would work but requires significant additional infrastructure for auth, storage, and real-time capability. Supabase includes all of these without additional engineering.
- **MongoDB** — Document store paradigm doesn't fit NIRD's highly relational nature. Weaker geographic query support.
- **DynamoDB** — Key-value focus, not suited for the complex geographic and relational queries Triaggent needs.

**The verdict:** Supabase wins on speed of development, feature completeness, and upgrade path. It is the rational default for this class of application.

### Next.js 14 (App Router) + Vercel — Web Frontend

**Role in Triaggent:** Serves the physician-facing interface, including the case intake form, the heatmap visualization, the ranked recommendation display, and the voice player.

**Why Next.js on Vercel specifically:**

Next.js App Router with server components gives us server-side rendering where it matters (the heatmap, the data loading) and client-side interactivity where it matters (the case form, the live recommendation updates). Vercel deployment is instant, supports streaming responses (important for the Claude output display), and has edge functions for low-latency initial loads.

**Alternatives considered and why they fall short:**

- **Remix** — Excellent framework but smaller ecosystem. Less pre-built integration with Supabase, Clerk, and the other tools in our stack. No meaningful advantage over Next.js for this use case.
- **Plain React (Vite)** — No server-side capability, requires separate backend service. More moving parts for a 24-hour build.
- **SvelteKit** — Excellent developer experience but smaller ecosystem. Learning curve cost not justified.
- **Ruby on Rails / Django** — Server-rendered full-stack frameworks. Perfectly capable but slower to iterate on modern UI and don't integrate as smoothly with the AI SDK tooling (Vercel AI SDK, streaming) as Next.js.

**The verdict:** Next.js on Vercel is the right choice for speed, developer productivity, and the specific AI-streaming patterns Triaggent uses.

### Hosting & Security Architecture — Vercel + AWS + Cloudflare (Split)

**Role in Triaggent:** A three-layer split architecture that puts the physician-facing frontend on Vercel, the healthcare-sensitive backend workloads on AWS behind a HIPAA BAA, and Cloudflare as the WAF/DDoS/Zero-Trust edge in front of the AWS API surface.

**Why this split specifically:**

Vercel explicitly discourages putting Cloudflare in front of a Vercel deployment — it breaks Vercel's native BotID and Bot Protection and degrades their firewall's ability to analyze traffic. Meanwhile, healthcare workloads need AWS's HIPAA BAA and mature audit posture, and the AWS prize at O1 requires multi-service AWS usage. The clean way to reconcile all three is to split the application: Vercel-native protection for the frontend, Cloudflare in front of the separately-deployed AWS API.

**The architecture:**

```
┌─────────────────────────────────────────────────────┐
│  Physician browser                                   │
└────────────────────┬────────────────────────────────┘
                     │
          ┌──────────┴──────────┐
          │                      │
  ┌───────▼────────┐    ┌───────▼─────────────────┐
  │  Vercel        │    │  Cloudflare (WAF/DDoS)  │
  │  Next.js app   │    │  api.triaggent.com       │
  │  — Vercel      │    │  — WAF rules             │
  │    Firewall    │    │  — Bot management        │
  │    + BotID     │    │  — Turnstile on intake  │
  │    + managed   │    │  — Zero Trust SSO for   │
  │    rules       │    │    admin dashboards      │
  └───────┬────────┘    └───────┬─────────────────┘
          │                      │
          │ Clerk JWT            │ signed API calls
          ▼                      ▼
  ┌──────────────────────────────────────────────┐
  │  Supabase (Postgres + PostGIS + pgvector)    │
  │  hospital registry, cases, capacity cache,    │
  │  transfer doc metadata, audit log             │
  └──────────────────────────────────────────────┘
          ▲
          │
  ┌───────┴────────────────────────────────────┐
  │  AWS Backend (HIPAA BAA)                   │
  │  ├─ Lambda: TinyFish scheduled scrapers    │
  │  ├─ Lambda: Retell call orchestrator       │
  │  ├─ Lambda: OSRM routing service           │
  │  ├─ EC2 (ARM Graviton): OSRM server        │
  │  ├─ S3 (SSE-KMS): transfer PDF archive     │
  │  ├─ EventBridge: 30-min capacity sweep     │
  │  ├─ Secrets Manager: API keys              │
  │  └─ CloudWatch: structured audit logs      │
  └────────────────────────────────────────────┘
```

**What each layer does:**

- **Vercel (Next.js frontend):** Physician-facing UI, case intake form, map, recommendation display, voice playback. Protected by Vercel's native Firewall, Bot Protection managed ruleset, and BotID — no Cloudflare in front, per Vercel's guidance.
- **Cloudflare (edge in front of AWS API):** Sits in front of our AWS API domain (`api.triaggent.com`), not in front of Vercel. Provides WAF custom rules, DDoS protection, bot management, rate-limiting, geo-blocking, Turnstile (invisible CAPTCHA on the public intake form), and Cloudflare Zero Trust SSO for internal admin dashboards. This is the supported Cloudflare reverse-proxy use case.
- **AWS (backend, HIPAA BAA):** Scheduled Lambda jobs for TinyFish scrapers and Retell call orchestration, EventBridge for the 30-minute capacity sweep, S3 with SSE-KMS encryption for transfer PDF archival, EC2 ARM for OSRM, CloudWatch structured logging, Secrets Manager for API keys. Six distinct managed services satisfy the O1 AWS prize multi-service criterion.
- **Supabase:** Shared database layer — hospitals, cases, capacity cache with TTLs, audit log, transfer doc metadata. Real-time subscriptions update the UI when capacity signals change.

**Alternatives considered and why they fall short:**

- **Vercel + Cloudflare in front** — Vercel explicitly documents that this breaks BotID and Bot Protection, degrades firewall detection. Disqualified.
- **All-Cloudflare (Pages + Workers + R2 + D1)** — Cheaper and single-vendor, but forfeits the O1 AWS prize and Cloudflare's healthcare BAA story is less mature than AWS's.
- **AWS Amplify only (no Vercel)** — Works for HIPAA but slower developer iteration on Next.js than Vercel.
- **GCP** — No O1 prize alignment and less mature healthcare compliance posture than AWS.
- **Railway / Render for backend** — Simpler but no HIPAA BAA and no AWS prize.

**The verdict:** The Vercel + AWS + Cloudflare split is the architecture that satisfies every constraint — Vercel's developer velocity for the frontend, Cloudflare's edge protection where it works cleanly (in front of AWS), and AWS's HIPAA BAA plus multi-service prize alignment for the backend.

### Leaflet + OpenStreetMap — Heatmap Visualization

**Role in Triaggent:** Renders the interactive map showing US burn care coverage, patient location pins, and routing lines to recommended centers.

**Why Leaflet specifically:**

Leaflet is the industry standard for lightweight interactive mapping. It renders fast, has zero per-request licensing costs with OpenStreetMap tiles, and its React wrapper (`react-leaflet`) integrates cleanly with the Next.js App Router. For the specific needs here — patient pin, hospital markers with capability tags, ground vs. air routing lines — Leaflet is sufficient and simpler than GPU-accelerated alternatives.

**Alternatives considered and why they fall short:**

- **Mapbox GL JS** — Beautiful but commercial pricing, and uses more GPU resources than needed for this static visualization.
- **Google Maps** — Strong but paid, and the visual style is less clean for a data visualization context.
- **D3.js (raw)** — Powerful but significant development overhead for map features that come free in Leaflet.

**The verdict:** Leaflet is the pragmatic choice. Low cost, low complexity, integrates smoothly with the existing codebase.

### Python — Narrow, Scoped Use

**Role in Triaggent:** Python is reserved for two specific services where its tooling is meaningfully better than TypeScript: (1) the OSRM wrapper service (the reference OSRM client library and the geospatial Python ecosystem are more mature), and (2) any future ML work on capacity prediction or outcome modeling.

**Why this scoping:**

The core routing engine, criteria packs, and call-orchestration logic all live in TypeScript so they can be shared across the Next.js frontend and the AWS Lambda backend through the monorepo. Python is used only where its ecosystem advantage is decisive, and exposed via a narrow REST interface — no cross-language domain logic.

---

## Clean-Slate Architecture

Triaggent is a new repository, not an extension of the Heatmap Hackathon codebase. That earlier work is a reference source for validated data (NIRD hospital list, ABA criteria documentation, coverage-gap research) and informs the problem framing — but the implementation starts from zero. This lets us design the architecture around a first-class abstraction that the Heatmap repo was never built for: **specialty-agnostic acute transfer routing**.

### The Core Abstraction: RoutingEngine + CriteriaPack + CapabilityRegistry

Every acute transfer decision — burn, stroke, STEMI, multi-system trauma — follows the same shape. Specific patient parameters imply a severity tier, which implies a required hospital capability, which gets matched against a geographic registry of centers with live capacity and transport constraints, then ranked. The rulebook differs per specialty; the mechanics don't.

```
                ┌─────────────────────────────────┐
                │  RoutingEngine (specialty-agnostic)  │
                └───────┬─────────────────┬───────┘
                        │                  │
         ┌──────────────┼──────────────────┼──────────────┐
         │              │                  │              │
  ┌──────▼──────┐ ┌────▼────┐ ┌───────────▼──────┐ ┌────▼────────┐
  │  Burn pack  │ │ Stroke  │ │  STEMI pack      │ │ Trauma pack │
  │  (ABA)      │ │ pack    │ │  (2025 ACC/AHA)  │ │ (ACS Field  │
  │             │ │ (AHA    │ │                  │ │  Triage)    │
  │             │ │  SBST)  │ │                  │ │             │
  └─────────────┘ └─────────┘ └──────────────────┘ └─────────────┘
                        │                  │
         ┌──────────────┼──────────────────┼──────────────┐
         │              │                  │              │
  ┌──────▼──────────────▼──────────────────▼──────────────▼──────┐
  │  CapabilityRegistry (hospitals × capability tags)             │
  │  aba_verified_burn | pediatric_burn | thrombectomy_capable    │
  │  pci_capable | level_1_trauma | level_2_trauma | ...          │
  └───────────────────────────────────────────────────────────────┘
```

A `CriteriaPack` is a small module that exports: (1) the input schema for that specialty, (2) Claude-grounded criteria rules plus a structured-output schema for the reasoning step, (3) the required `capability_tag(s)` that candidate hospitals must carry, (4) specialty-specific time/distance constraints (STEMI cares about the 120-minute FMC-to-device window; stroke cares about the thrombectomy 30-min-extra-transport rule; burn cares about TBSA and mechanism).

Burn ships at the O1 demo. Stroke, STEMI, and trauma packs are on the roadmap as few-day efforts each, not multi-month rebuilds.

### Proposed Repository Structure

```
triaggent/
├── apps/
│   ├── web/              Next.js 14 App Router (physician UI) → Vercel
│   └── admin/            Admin dashboard (case review, audit)  → Vercel
├── services/
│   ├── api/              AWS Lambda + API Gateway — behind Cloudflare
│   ├── capacity-worker/  Scheduled TinyFish + Retell orchestrator
│   ├── routing/          OSRM wrapper + HEMS air model
│   └── documents/        PDF generator (Claude → @react-pdf/renderer)
├── packages/
│   ├── routing-engine/   Core: RoutingEngine, rank(), fallback tiers
│   ├── criteria-packs/
│   │   ├── burn/         ABA criteria, TBSA logic, mechanism rules
│   │   ├── stroke/       (planned) LVO severity-based triage
│   │   ├── stemi/        (planned) PCI vs. fibrinolytic window
│   │   └── trauma/       (planned) ACS Field Triage
│   ├── capability-registry/  Hospital × capability tags, PostGIS queries
│   ├── transport/        OSRM ground + HEMS air dual-mode
│   ├── voice-agents/     Retell call scripts + ElevenLabs briefings
│   └── shared/           Types, Claude client, Supabase client
├── infra/
│   ├── aws/              CDK or Terraform for Lambda/S3/EventBridge/KMS
│   ├── cloudflare/       WAF rules, Turnstile, Zero Trust policies
│   └── supabase/         Schema migrations, RLS policies, seeds
└── data/
    ├── nird-seed/        NIRD hospital CSV (reference data, imported once)
    └── aba-criteria/     ABA criteria docs (loaded as Claude context)
```

Monorepo (pnpm + Turborepo) so the criteria packs and routing engine are shared cleanly between the Next.js app and the AWS Lambda services. TypeScript end-to-end for the routing engine; Python reserved for the OSRM wrapper service where it has better tooling.

---

## 24-Hour Implementation Roadmap

### Hour 0 to Hour 2 — Foundation

- Create new Triaggent monorepo (pnpm + Turborepo), scaffold `apps/web` (Next.js 14), `services/api` (AWS Lambda), and shared `packages/` for routing engine and criteria packs
- Stand up Supabase project with schema: `hospitals`, `hospital_capabilities`, `cases`, `capacity_signals`, `transport_routes`, `transfer_documents`, `audit_log`, `call_log` (Retell audit)
- Import NIRD hospital CSV into `hospitals`; tag each with capability flags (`aba_verified_burn`, `pediatric_burn`, `level_1_trauma`, etc.)
- Deploy Next.js frontend to Vercel, AWS Lambda skeleton to `api.triaggent.com` behind Cloudflare
- Configure credentials: Claude, ElevenLabs, TinyFish, Retell AI, NOAA METAR, Cloudflare

### Hour 2 to Hour 6 — Core Routing Engine + Burn Criteria Pack

- Build `packages/routing-engine` — specialty-agnostic interface with `rank()`, `fallback_tier()`, and the four-tier degradation logic
- Build `packages/criteria-packs/burn` — ABA criteria as structured rules + Claude grounding context + capability tag mapping
- Build `packages/capability-registry` — PostGIS queries over hospitals filtered by capability tags within radius
- Build the case intake form in Next.js (keyboard-first, six fields)
- End-to-end test: case input → burn criteria pack → ranked centers with reasoning (no capacity or transport yet)

### Hour 6 to Hour 9 — Dual-Mode Transport Layer

- Deploy OSRM on AWS EC2 ARM Graviton instance with OSM North America extract
- Build `packages/transport` — `ground_time()` calling OSRM, `air_time()` with haversine × HEMS speed + activation/landing overhead
- Wire NOAA METAR feed for weather gating; hardcode HEMS service coverage polygons for demo states
- Return `ground_minutes`, `air_minutes`, `recommended_mode`, `time_saved` per candidate

### Hour 9 to Hour 13 — Capacity Fallback Cascade (TinyFish + Retell)

- Identify three public state capacity dashboards (Texas, California, New York) for TinyFish
- Configure TinyFish agents; write results to `capacity_signals` with 30-min TTL
- Build Retell AI outbound call flow: scripted agent that identifies as AI, asks structured capacity questions, posts back via webhook
- Wire the fallback cascade in `services/capacity-worker`: cache → TinyFish → Retell → "call to confirm" flag
- Implement throttle: max 1 Retell call per hospital per 15 min; audit-log every call

### Hour 13 to Hour 17 — Voice Briefing, Documents, and Degradation Tiers

- Build Claude prompt that converts ranked recommendation into a voice-ready script
- Integrate ElevenLabs TTS — generate audio, store in S3 with SSE-KMS
- Build transfer document generator: Claude structured output → `@react-pdf/renderer` → S3
- **Minnesota-destination addendum (added 2026-04-18, user-authorized):** when the chosen receiving facility's `state = "MN"`, the user can click **Begin transfer paperwork** on that candidate to launch a modal that collects the burn-relevant subset of the Minnesota Hospital Association Patient Transfer Form fields (patient name/DOB/sex, transferring facility + contact + phone, nurse giving report, primary diagnosis, allergies, code status, vitals at transfer, reason for transfer). Backend `/render-mn-transfer` Lambda fetches the MHA `.docx` template from `s3://triaggent-docs/templates/MN_Patient_transfer_template.docx`, fills it via `docxtemplater` with `{placeholder}` tags, uploads the filled `.docx` to `s3://triaggent-docs/{caseId}/mn_patient_transfer.docx`, inserts a `transfer_documents` row, and returns a presigned download URL. Out-of-state destinations continue to use the existing Claude → React-PDF acceptance packet.
- Implement **all four degradation tiers** end-to-end (full match, partial match, no clinical params, total pipeline failure with edge-cached static fallback)
- Verify each tier produces a usable output

### Hour 17 to Hour 20 — Visualization, Auth, and Security Posture

- Leaflet map component: pin patient location, draw routing lines (ground = solid, air = dashed) to top three centers
- Add Clerk authentication; cases log under physician account
- Configure Cloudflare WAF rules in front of `api.triaggent.com`, Turnstile on public intake, Zero Trust on admin dashboard
- Configure S3 SSE-KMS, CloudWatch structured logging, Secrets Manager for API keys
- Document the security posture for the Vanta prize submission

### Hour 21 to Hour 23 — Demo Preparation

- Prepare three demo cases:
  - Rural severe (Montana, 25% TBSA flame, adult, healthy)
  - Pediatric urgent (Mississippi, 15% TBSA scald, age 3)
  - Chemical exposure (Maine, 8% TBSA chemical, adult)
- Pre-cache TinyFish results for the demo states to guarantee reliability during the pitch
- Record a 90-second demo video as backup in case live demo has network issues
- Build the pitch deck: problem slide with NIRD stats, live demo, market slide, business model slide, ask slide

### Hour 23 to Hour 24 — Final Rehearsal

- Practice the 5-minute demo script until it runs cleanly in under 4:30
- Prepare Round 2 Q&A answers for the likely judge questions:
  - "Is this FDA regulated?" → Cures Act Section 3060 exemption
  - "How do hospitals buy this?" → Sell to state trauma offices first, not hospitals
  - "What stops ABA from building this themselves?" → ABA has had 48 years to build it. They haven't. We have.
- Submit via MentorMates by 11:00 AM sharp on April 19

### Scope Cuts if Behind Schedule

In priority order, what to cut first:
1. Retell AI autonomous calls — pre-cache capacity signals for demo hospitals; mention the call fallback in the pitch but don't live-demo it
2. Air transport mode — ship ground-only; mention air as a V1.1 feature
3. TinyFish scraping beyond the three demo states (pre-cached is fine)
4. Cloudflare WAF custom rules (keep DDoS + basic rules; skip advanced bot management)
5. PDF rendering (show Claude-generated structured text in the UI instead)
6. Clerk auth (run as single-session for the demo)
7. Multi-tier radius filtering (do a single 200-mile radius)
8. Pediatric-specific burn criteria detail (handle adults perfectly first)

What does not get cut under any circumstances:
- The case intake form working
- Burn criteria pack producing a ranked recommendation (Claude reasoning working)
- At least one graceful degradation tier visible (Tier B or C demo shows the robustness story)
- Ground transport time shown per candidate
- ElevenLabs voice briefing playing
- The map showing patient location and recommended centers

These together are the minimum viable demo. The degradation tier demo is new and non-negotiable — it is one of the strongest differentiators against every existing tool.

---

## Operational Considerations

### Clinical Validation Posture

For the hackathon prototype, Triaggent is explicitly positioned as a clinical decision support tool, not a clinical decision maker. Every recommendation is presented with transparent reasoning the physician can review. The physician makes the final call. This is the same legal and operational position as MDCalc, UpToDate, and every clinical calculator in production use today.

For eventual commercial deployment, we would pursue formal validation:
- Retrospective analysis comparing Triaggent recommendations to actual transfer decisions in historical cases
- Prospective validation study at pilot sites
- ABA partnership for criteria validation and endorsement
- State trauma office review and sign-off before deployment in any state

Within the hackathon scope, we cite the published ABA criteria as our source of truth and make clear that the tool surfaces options based on those criteria — we do not introduce novel clinical reasoning.

### Reliability Requirements

Triaggent is designed to be used in an active emergency. This has three implications:

**Speed.** The full loop from input to recommendation must complete in under 90 seconds. We aggressively cache hospital data and capacity signals to meet this bar.

**Fallback when data is unavailable.** If TinyFish cannot reach a state capacity source, Triaggent does not guess. The capacity fallback cascade (cache → TinyFish → Retell autonomous call → "call to confirm") means most hospitals eventually produce a signal, and centers that remain unknown are explicitly flagged rather than silently ranked.

**Graceful failure is a tiered system, not a single fallback.** Every level degrades to something useful; the physician never sees an empty screen.

### Degradation Tiers

**Tier A — Full recommendation.** Criteria pack applied successfully, capability-matched centers found, capacity confirmed. Output: ranked primary/secondary/tertiary recommendation + ElevenLabs voice briefing + full transfer PDF. This is the expected case.

**Tier B — Partial match.** Criteria applied but no center meets all filters (for example, no ABA-verified burn center within 500 miles has confirmed bed capacity). Output: nearest N hospitals (default 5) with *partial* capability match — Level I trauma centers with a burn surgeon on staff, non-verified centers with burn ICU beds, etc. — ranked by distance. UI label: *"No ideal match. Closest capable facilities shown — call to confirm before transfer."* Transfer PDF still generated, watermarked `UNVERIFIED CAPACITY — CALL AHEAD`.

**Tier C — No clinical parameters.** Physician opens the app with only a location, no TBSA, no mechanism, no patient details. Output: nearest N hospitals sorted purely by ground/air transport time, annotated with each facility's capability tags (burn / trauma level / stroke / PCI / pediatric). Voice briefing skipped (nothing clinical to say), but a minimal transfer template PDF is still generated with patient location and hospital contact info pre-filled so the physician has something to hand over.

**Tier D — Complete pipeline failure.** Claude down, Supabase unreachable, or a catastrophic outage. Output: edge-cached static list of the top 10 ABA-verified burn centers nationally with phone numbers, plus the top 5 Level I trauma centers in the patient's state. Banner: *"System degraded. These are national reference centers — confirm capacity by phone before transfer."* Served from Cloudflare cache so it works even if our own origin is down.

**Core rule, enforced at every layer:** the physician always gets something actionable. A blank screen or a spinning loader in an emergency is a product failure more serious than any clinical limitation of the recommendation itself.

### Privacy and Data Handling

Triaggent does not collect patient identifiers. The physician enters clinical parameters (TBSA %, mechanism, age) but no name, date of birth, medical record number, or any data that would make the case attributable to a specific patient. This is the same position occupied by clinical calculators like MDCalc.

For the case logging and outcome tracking functionality, we store only the clinical parameters and the recommendation produced. No identifiable patient information enters the system.

This design choice is deliberate — it keeps Triaggent out of HIPAA covered entity territory entirely. The tool is used by a physician on behalf of their patient; the patient's identifiable data stays in the physician's own EHR. Triaggent acts as a decision support layer on the clinical parameters alone.

### Liability and Medical Malpractice Exposure

The explicit positioning of Triaggent as a decision support tool, not a decision maker, is both the legal strategy and the ethical one. Physicians are trained to apply clinical judgment. Tools that pretend to replace that judgment are both legally exposed and ethically questionable. Triaggent makes the judgment-support relationship explicit: it provides options and reasoning; the physician chooses.

The Round 2 answer to any liability question: "Every recommendation comes with transparent reasoning the physician can review and override. We cite ABA published criteria as our source. The physician makes the transfer decision. This is the same legal structure as UpToDate or any clinical calculator, all of which operate without FDA regulation under the Cures Act Section 3060 exemption."

### Deployment Model

For V1, Triaggent is deployed as a web application accessible from any browser. Physicians sign up with hospital email verification. Usage is free during the pilot phase — we build outcome data before monetizing.

Long-term production deployment would offer three models:
- Direct-to-physician freemium (web access, limited cases per month free, paid tier unlimited)
- Hospital-level enterprise license (unlimited usage, audit logs, integration with hospital EHR)
- State trauma office contract (statewide deployment, integrated into state transfer protocols)

### Data Security

Even with no patient identifiers, Triaggent takes security seriously:
- All data encrypted at rest (Supabase native, AWS S3 with SSE)
- All data encrypted in transit (TLS 1.3 throughout)
- Audit logging of every case submission and every recommendation served
- SOC 2 Type II compliance pathway documented
- Vanta compliance framework as an eventual deployment standard

This security posture is also the justification for the Vanta prize — Triaggent is meaningfully handling sensitive healthcare infrastructure data and commits to enterprise-grade security practices from day one.

---

## Scope of Impact

### Immediate Impact (V1 Launch)

At the hackathon demo, Triaggent is a working prototype that a physician could realistically use for a simulated case. The immediate impact is showing judges that the product works end-to-end — not just in concept but in practice.

In a post-hackathon pilot (weeks 1-6), the first 10-20 rural hospitals signed up would gain access to burn referral intelligence they currently lack. Each case they use Triaggent for is a case where they have more information and better options than they would have had otherwise.

### Medium-Term Impact (6-18 Months)

With state trauma office partnerships, Triaggent could be embedded in the transfer protocols of entire states. Every ER in those states would have the same referral intelligence that currently exists only in the head of a burn specialist. This closes a geographic equity gap that has persisted for decades.

The projected outcome at this scale:
- Reduced time-to-transfer for severe burn cases (the documented benefit is 15-30 minutes per transfer decision, with meaningful clinical impact on mortality and outcomes)
- Reduced inappropriate transfers (patients sent to a higher level of care than needed, overcrowding verified centers)
- Reduced missed transfers (patients kept in under-equipped facilities who should have been sent)

### Long-Term Impact (Policy Level)

Triaggent has the potential to influence burn care policy at the national level. The outcome data it would generate — which criteria are applied, which centers are accepting, where capacity gaps concentrate — is exactly the kind of data the ABA and CMS need to inform national burn care policy.

A fully deployed Triaggent at national scale could:
- Provide real-time national picture of burn care capacity and utilization
- Surface geographic and demographic disparities with live data rather than annual reports
- Identify underserved regions that should be prioritized for new burn center development or expanded teleburn coverage
- Feed evidence into ABA criteria updates
- Reduce the $4.1B annual burn care cost by reducing delayed transfers and inappropriate initial management

### Quantified Outcomes Projection

Under conservative adoption assumptions (500 hospitals using Triaggent by end of year 1):
- Estimated 5,000 to 8,000 burn cases routed through the system annually
- Estimated 10-15% reduction in time-to-appropriate-transfer
- Estimated $20-40M in avoided cost from reduced complications and inappropriate placement
- Documented improvement in geographic equity of burn care access

These are projections, not guarantees, and real outcomes would require formal study. But the scale of the underlying problem (600,000 annual burn cases, $4.1B in annual cost) means even modest improvements translate to meaningful system-level impact.

### Beyond Burns — Already Architected, Not Deferred

The RoutingEngine + CriteriaPack + CapabilityRegistry abstraction described in Clean-Slate Architecture means multi-specialty is not a future rewrite — it is a pack registration. Each of the following ships as a new `CriteriaPack` + capability tag additions to the existing hospital registry, reusing the full transport engine, capacity cascade, voice briefing, and degradation tiers:

- **Stroke** — AHA Mission: Lifeline severity-based triage (LVO screening via Cincinnati / LAMS / RACE), 30-min-extra-transport-to-thrombectomy rule
- **STEMI** — 2025 ACC/AHA/ACEP Guideline, 120-minute FMC-to-device window, PCI-capable vs. fibrinolytic decision branch
- **ACS-standard trauma** — 2021 National Field Triage Guidelines (physiologic, anatomic, mechanism, special considerations)
- **Pediatric specialty routing** — pediatric-capable centers across burn/trauma/stroke with age-weighted criteria
- **Transplant / high-acuity transfer** — organ-specific center capability tags

The burn care vertical is the wedge and the hackathon ship. The core engine is already built for the platform. Each additional pack is a small, parallel effort — not a reimplementation.

---

## Go-To-Market Strategy

### Beachhead: State Trauma Offices and Regional EMS Networks

We do not sell to hospitals first. Hospitals have long procurement cycles, fragmented decision-making, and limited ability to adopt new tools quickly. Instead, we sell to the authorities who set transfer protocols.

Every state has a trauma system office, typically within the state Department of Health. These offices write the transfer protocols that hospitals follow. They have explicit authority over how transfer decisions are made and are actively looking for tools to improve transfer efficiency. They also have dedicated budgets for exactly this category of infrastructure.

We start with two to three pilot states — likely ones with existing robust trauma systems (Washington, North Carolina, Utah) or ones with acute gaps we can help fill (Montana, Wyoming, Idaho, which have limited burn center access).

### Pricing Model

V1 pricing:
- Free for the pilot phase (first 6-12 months) at pilot sites — we are building outcome data
- State-level license: $50-150K annually per state, unlimited usage within that state
- Hospital-level license: $500-2,000 per month per hospital for states where the state-level deal isn't in place yet
- Eventually: integration and expansion pricing for specialty verticals beyond burns

### Distribution Channels

- Direct outreach to state trauma system offices (small number of high-value targets)
- ABA annual conference and regional burn society meetings (concentrated audience of burn centers who become our referring partners)
- Publications in emergency medicine and burn care journals documenting pilot outcomes
- Integration partnerships with electronic health record vendors (Epic, Cerner) for embedded deployment in provider workflows
- Professional associations (ACEP, AAEM) for broader emergency physician awareness

### Competitive Moat

Triaggent's moat is not the technology — that would be replicable by a well-funded competitor within 6-12 months. The moat is:

**Data network effects.** Every case processed informs the ranking algorithm. Outcome data from pilot states informs criteria application in subsequent states. The first 10,000 cases train a system that no new entrant can match without equivalent data.

**Trust relationships with trauma offices.** The adoption cycle for state-level tools is long. Once integrated into a state's transfer protocol, switching costs are substantial.

**ABA partnership potential.** If Triaggent becomes the de facto digital instantiation of ABA criteria — with ABA endorsement — that is an extremely durable position.

**Specialty expansion speed.** Once the burn vertical is in place, expanding to stroke, STEMI, trauma, and other specialties is straightforward. A competitor starting fresh would need to replicate the entire architecture.

---

## Future Add-Ons

### V1.1 — Near-Term Enhancements (Months 1-3 post-hackathon)

**Pediatric Module**
Dedicated pediatric-specific transfer criteria, weight-based fluid calculation, pediatric-capable burn center filtering. Critical because pediatric burn care has distinct criteria and fewer specialized centers.

**Fluid Resuscitation Calculator**
Integrated Parkland formula calculation so the physician gets both the transfer recommendation and the immediate management guidance. Closes the gap between existing calculators (MerseyBurns) and Triaggent.

**Photo Upload and Depth Assessment**
Physician uploads photos of the burn site. Claude Vision analyzes for depth estimation and key clinical features. Supplements physician assessment of TBSA.

**Real-Time Teleburn Consultation Bridge**
Optional handoff to a human burn specialist via video call when the physician wants expert review. Integrates with existing TeleBurn programs (Utah, Garnet, etc.) rather than competing with them.

### V2.0 — Platform Expansion (Months 3-12 post-hackathon)

**Multi-Specialty Routing Platform**
Extend the same architecture to stroke center routing, STEMI routing, trauma routing, pediatric specialty routing, and others. Each vertical uses the same core engine with specialty-specific criteria and center databases.

**EMS Integration**
Mobile version optimized for ambulance crews. En route to the scene, EMS receives the recommendation based on the patient's condition and location. Transfer decisions made before arrival at any hospital.

**EHR Integration**
Native integration with Epic and Cerner via HL7 FHIR. Physician enters patient case once, Triaggent consumes the relevant data automatically. Output transfer document flows directly into the EHR.

**Predictive Capacity Modeling**
Machine learning on historical capacity patterns. Predict which centers are likely to be available tomorrow, next week, during holiday periods. Help health systems plan.

**Insurance and Payer Integration**
Check patient's insurance network status for candidate centers in real time. Provide cost-aware recommendations when clinically appropriate alternatives exist.

### V3.0 — National Infrastructure (Year 2+)

**ABA Partnership and Criteria Integration**
Formal partnership with the American Burn Association. Triaggent becomes the official digital implementation of ABA transfer criteria. Regular syncs with ABA criteria updates.

**National Capacity Dashboard**
Real-time national picture of burn care capacity, utilization, and geographic equity. Free tier available to researchers, policymakers, and the general public. Positions Triaggent as the civic infrastructure layer.

**International Expansion**
Adapt the architecture for healthcare systems in Canada, UK, Australia, and EU countries with similar burn care infrastructure challenges. Each country has its own verified burn center network; the Triaggent pattern applies universally.

**Crisis Response Integration**
Wildfires, industrial accidents, mass casualty events — dedicated high-volume mode for coordinated burn patient triage across regional or national scope. Integration with FEMA, regional emergency management, state DPH surge planning.

**Mobile-First for Global Humanitarian Deployment**
Adaptation for lower-resource settings. Works on older phones, over limited connectivity. Locally cached criteria and center data. Supports humanitarian deployments in conflict zones, refugee settings, disaster response.

### V4.0 — AI-Native Clinical Infrastructure (Year 3+)

**Longitudinal Outcome Tracking**
Follow patients after transfer. Record outcomes. Feed outcome data back into the system to continuously improve ranking recommendations. Triaggent becomes the de facto outcome registry for burn care.

**Voice-Native Entire Workflow**
Physician describes the case verbally. Triaggent transcribes, reasons, recommends, and reads back — all voice-to-voice. Entire transfer decision workflow handled without the physician looking at a screen.

**Predictive Clinical Decision Support**
Beyond transfer routing: predict complications, recommend specific management steps, flag cases that may require specialty consultation. Full clinical intelligence layer, not just routing.

---

## O1 Competition Alignment

### Round 1 Alignment

| Criterion | Weight | Triaggent Score |
|---|---|---|
| Technical Execution | 40% | Strong — multi-tool agentic loop, existing data foundation, working demo |
| Track Alignment (HealthTech) | 30% | Perfect — hits all four HealthTech sub-areas |
| Presentation | 30% | Strong — heatmap visual, voice briefing demo moment, quantified impact |

### Round 2 Alignment

| Criterion | Weight | Triaggent Score |
|---|---|---|
| Market Fitness | 50% | Strong — real problem, real user, quantified pain, clear business path |
| Startup Readiness | 50% | Conditional — needs rehearsed GTM answer focused on state trauma offices |

### Sponsor Prize Positioning

**TinyFish Prize (AirPods Max + $500/person)**
TinyFish is the live capacity intelligence layer — continuously monitoring state health department dashboards, regional EMS feeds, and public hospital news across dozens of sources. This is a meaningful, load-bearing use of TinyFish, not a one-off scrape.

**ElevenLabs Builder Prize (6 months Scale tier, ~$1,980/person)**
Voice is the only appropriate output channel in an emergency clinical setting. This is the single strongest ElevenLabs justification of any project in the competition — voice is not a feature, it is the product's core interface.

**AWS Prize (1,000 AI credits + $100 credits + podcast/video feature)**
Multi-service AWS deployment (Lambda + S3 + CloudWatch + KMS) with documented security practices. Solid AWS prize contender.

**Vanta Prize ($1,000 gift card + 20% off)**
Healthcare infrastructure handling sensitive data with enterprise-grade security posture from day one. SOC 2 pathway documented. This is a legitimate Vanta contender given the healthcare context and security-first architecture.

**Grand Prize ($5,000 cash)**
The combination of genuine clinical impact, working technical demonstration, clean regulatory position, and emotionally resonant pitch (burn patients and emergency medicine are universally understood) makes Triaggent a serious grand prize contender.

---

## Risks and Mitigations

### Technical Risks

**TinyFish blocked by state health dept sites.** Some state sites have bot detection. Mitigation: pre-test all target sources the night before the hackathon. Pre-cache recent results as fallback for the demo. Transparently flag "capacity unknown — call to confirm" when live data isn't available.

**Claude occasionally produces inconsistent structured output.** Mitigation: use explicit JSON schema in the API call. Validate output before rendering. If validation fails, retry once, then gracefully degrade to showing the underlying data without AI recommendation.

**ElevenLabs latency during live demo.** Mitigation: pre-generate audio for the demo cases. Play the pre-generated file for the demo. Show the live generation flow briefly but don't depend on it for the critical demo beat.

**Retell AI call placed to a hospital that doesn't want it.** Hospitals may push back on autonomous outbound calls. Mitigation: every call opens with explicit AI disclosure; opt-out list maintained per hospital request; throttling (1/15min/hospital) prevents burden; cache aggressively so the same hospital is never redialed within a case. In the pitch, frame Retell calls as the *last-resort fallback* when no digital signal is available, not the primary collection mechanism. For the live demo, pre-run Retell calls and show cached transcripts rather than dialing live on stage.

**Weather API wrong → unsafe air recommendation.** Mitigation: NOAA METAR is the authoritative source used by actual HEMS operations; we never recommend air without a current METAR indicating VFR-capable conditions. If METAR is stale or missing for any airfield in the route, downgrade the recommendation to ground-only with a flag.

**NIRD data accuracy.** Any errors in the underlying NIRD data become errors in Triaggent's recommendations. Mitigation: surface uncertainty explicitly. If a center's verification status in NIRD is unclear, Triaggent says so.

### Clinical Risks

**Physician acts on Triaggent recommendation and patient outcome is poor.** Mitigation: Triaggent explicitly positions recommendations as clinical decision support, not clinical decision making. Every recommendation is accompanied by its reasoning. Physicians retain full authority and responsibility. This is the same legal and operational model as every clinical calculator in production use today.

**System recommends a center that refuses the transfer.** Mitigation: Triaggent provides primary, secondary, and tertiary recommendations. If primary refuses, secondary is immediately available. The physician always has fallback options.

**Criteria drift — ABA updates criteria and Triaggent lags.** Mitigation: criteria loaded as system prompt context, easy to update. Process for monitoring ABA updates documented. Quarterly criteria refresh cycle planned.

### Business Risks

**ABA builds a competing official tool.** Mitigation: (a) the ABA has had 48 years to build this and has not done so, (b) we position for partnership, not competition — offer ABA an endorsement pathway and shared outcome data, (c) network effects and first-mover advantage compound faster than ABA's institutional process can.

**State trauma offices don't move fast.** Mitigation: parallel hospital-direct GTM. While state deals are in discussion, individual hospitals can adopt. State deals are upside, not dependency.

**Sales cycle longer than runway.** Mitigation: start with SMB hospital direct deals to generate immediate revenue while state deals develop. Pricing model supports both.

### Regulatory Risks

**FDA reclassifies clinical decision support tools.** Mitigation: monitor FDA guidance continuously. The Cures Act Section 3060 exemption is clear and specifically protects tools like Triaggent. If regulatory environment changes, we adapt — but the current position is solid.

**State-level regulation of healthcare software.** Mitigation: each pilot state deal includes review by state legal counsel. Deploy only in states where regulatory path is clear.

### Competition Risks

**Large EHR vendor (Epic, Cerner) builds this as a module.** Mitigation: we become the best independent option and pursue EHR integration partnerships proactively. Large vendors are slow to build specialty tools; we can get years of head start.

**Well-funded startup copies the idea.** Mitigation: data network effects are the moat. The first 10,000 cases are the defensible asset. Move fast to secure outcome data before competitors catch up.

---

## Closing

Triaggent exists at the intersection of an urgent clinical problem, a mature set of technical enablers, a favorable regulatory environment, and an open competitive landscape. The existing Heatmap Hackathon codebase provides validated data and analysis. The O1 Summit provides the venue to launch it. The 24-hour build scope is achievable because the hardest work — data, criteria, clinical validation research — has already been done.

What remains is to build the agentic intelligence layer that turns static analysis into autonomous action. That is a 24-hour sprint. And it is the difference between a research project and a product that a physician could use, in an emergency, to save a life.
