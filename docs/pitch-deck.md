# Triaggent — O1 Summit 2026 HealthTech Pitch Deck

*5-minute demo slot. Target: judges + ABA / state-trauma-office representatives.*

---

## Slide 1 — Problem

**Burn patients die waiting for a phone call.**

- **128** ABA-verified burn centers in the US *(NIRD Seed Database, 2023)*
- Average transfer decision takes **45+ minutes** of back-channel phoning between EMS, ER attending, and referral coordinators
- Rural ER physicians make fewer than **1 burn transfer / year** — the expertise to match a 25% TBSA flame burn to the right receiving center lives in muscle memory at Level 1 centers, not at the sending facility
- The ABA referral criteria exist as a PDF. No one has wrapped tooling around them.

**→ Every minute of delay on a severe burn compounds mortality.**

---

## Slide 2 — What Triaggent does

**EMT / sending-ER physician enters 6 fields. 90 seconds later: ranked receiving centers with transport time, bed capacity, and transfer packet ready to send.**

- Reads patient location (ZIP / city / address)
- Applies ABA referral criteria pack (TBSA, mechanism, inhalation, pediatric)
- Ranks centers by capability × transport time × capacity
- Generates a voice briefing + transfer PDF
- Pre-confirms bed capacity via state dashboards + autonomous Retell AI calls

---

## Slide 3 — Live demo (3 cases)

**Case 1 — Rural severe**   Montana 59101 · 42yo · 25% TBSA flame
→ EIRMC (Idaho), 110 min air · University of Utah Burn Center, 166 min air

**Case 2 — Pediatric urgent**   Mississippi 39201 · age 3 · 15% TBSA scald
→ Grossman Burn Center at Our Lady of Lourdes, 91 min air

**Case 3 — Chemical exposure**   Maine 04101 · 38yo · 8% TBSA chemical
→ Maine Medical Center Burn Unit (4 min ground!) · Shriners Boston · Mass General

---

## Slide 4 — What makes this different

| Incumbent | Triaggent |
|---|---|
| Published PDF criteria | Executable criteria pack |
| Manual phone triage | Autonomous capacity cascade |
| No visibility into bed status | Capacity cache + Retell AI voice-call fallback (public state-dashboard scraping layer scaffolded, disabled for the demo pending post-COVID data-landscape survey) |
| Transfer packet handwritten | Claude-composed clinical narrative → React-PDF → S3 |
| Silent failure on outage | **4-tier degradation — always gives the physician something actionable** |

**Degradation is the moat.** Every existing tool fails to a blank screen. Triaggent falls back through capability match → partial match → location-only → edge-cached national reference list. The physician never stares at a spinner during an emergency.

---

## Slide 5 — Market

- **128** ABA-verified burn centers × **5,000+** Level 1/2 trauma centers nationally that receive burn transfers
- **~40,000** burn hospitalizations / year in the US *(ABA 2023 National Burn Repository)*
- **First customer is not a hospital.** First customer is a **state trauma office** — they coordinate transfer protocols and buy tools that help their member hospitals make faster decisions.
- Pilot target: 1 state trauma office · 6-month trial · $50K · exclusivity in-state

---

## Slide 6 — Business model

1. **State trauma office SaaS** — $50K–$150K / state / year (18 state trauma offices in scope for pilot)
2. **Hospital system add-on** — $15K / facility / year once state contracts land
3. **Transfer-decision co-pilot for receiving burn centers** — they already pay hundreds of thousands for transfer-coordination staff; Triaggent augments them

**Year 1 target:** 3 state trauma offices signed · $300K ARR

---

## Slide 7 — Ask

- **ABA endorsement** — validate the criteria pack and lend credibility
- **Pilot site** — any state trauma office willing to let us run their burn-transfer workflow end-to-end for 6 months
- **Clinical advisory board** — burn surgeon + EMS medical director + rural ER physician
- **$500K seed** — 18 months runway to sign first 3 states and publish a retrospective validation study

---

## Q&A anticipate

**Q: Is this FDA regulated?**
A: No — clinical decision support under 21st Century Cures Act Section 3060 exemption. We surface ABA criteria, we do not introduce novel clinical reasoning. Same legal posture as MDCalc, UpToDate, and every clinical calculator in production today.

**Q: How do hospitals buy this?**
A: They don't — not initially. State trauma offices buy it. They coordinate transfer protocols across member hospitals and they have budget. Once trauma offices standardize on Triaggent, member hospitals follow.

**Q: What stops ABA from building this themselves?**
A: The ABA has had 48 years to build this. They haven't. We have. We also offer to partner with them rather than compete — their criteria, our execution.

**Q: How do you handle HIPAA / PHI?**
A: Patient names and identifiers are not collected — only age, TBSA, mechanism, location. The case record contains no PHI by current definition. Production deployment gets a signed BAA with our infra providers. See docs/security-posture.md.

**Q: What's the moat?**
A: (1) Capacity cascade + autonomous calling — nobody else pairs scraping + voice AI to get real bed data. (2) 4-tier degradation — nobody else has thought about what happens when the system fails in an ER. (3) State trauma office relationships — hard to replicate from a cold start.

**Q: What if Anthropic / ElevenLabs / Retell goes down?**
A: Tier D kicks in. Edge-cached top 10 ABA burn centers with phone numbers, served from Cloudflare, works even if our origin is unreachable. Live demo of Tier D is part of the pitch.

---

## One-liner

> Triaggent: the autonomous burn-care referral agent state trauma offices will wish had always existed.
