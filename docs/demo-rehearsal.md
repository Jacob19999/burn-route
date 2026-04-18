# Triaggent — 5-Minute Demo Rehearsal

**Target run time: 4:30. Buffer 30 seconds for Q&A transition.**

---

## Pre-flight checklist (run 60 min before pitch)

- [ ] Open https://triaggent.com in Chrome, verify intake form renders
- [ ] Run all 3 demo cases via curl against https://api.triaggent.com/rank — confirm tier A and "available" capacity badges
- [ ] Run `scripts/prep-demo.ts` if last seed was >8 hours ago
- [ ] Open https://api.triaggent.com/fallback-static?state=MT in a browser tab — verify Tier D JSON payload
- [ ] Open a second tab to an S3 pre-signed voice briefing URL from a prior /render-documents run, confirm audio plays
- [ ] OSRM: `aws ssm start-session --target $OSRM_INSTANCE_ID` → `curl localhost:5000/health` confirm 200
- [ ] Phone on silent, notifications off, dock hidden, VPN off
- [ ] Backup 90-second video loaded in a browser tab for network-failure fallback

---

## Script (delivered verbatim — memorize, don't read)

**0:00–0:30   Hook**
> Every year about forty thousand Americans go to the ER with a burn that requires transfer to a specialized center. There are a hundred and twenty-eight ABA-verified burn centers in this country. The current way we match patient to center is: the rural ER calls around for forty-five minutes. Let me show you what forty-five minutes looks like with an AI agent.

**0:30–2:00   Demo Case 1 (Montana rural, severe)**
- Navigate to triaggent.com
- ZIP: 59101 · age 42 · TBSA 25 · mechanism flame · submit
- Point at the map: "patient in Billings, Montana. Two top centers — EIRMC in Idaho Falls, 110 minutes by air. University of Utah, 166 minutes. Both ABA-verified, both have confirmed bed capacity — the green badge comes from our capacity cache. When cache is stale we fall through to Retell AI placing an outbound call to the hospital's transfer coordinator."
- "See the dashed lines — that's air transport. Ground would be solid."
- Pop the reasoning: "Claude generated this — grounded in the ABA criteria pack. It's telling the sending physician *why* EIRMC is the better choice despite Utah being more capable."

**2:00–3:00   Demo Case 2 (Pediatric Mississippi)**
- ZIP 39201 · age 3 · TBSA 15 · mechanism scald · submit
- "Three-year-old with a scald burn in Jackson, Mississippi. Grossman Burn Center at Our Lady of Lourdes, 91 minutes by air — the system knows pediatric burns prefer pediatric-verified centers and weighted the score accordingly."
- Click "Generate transfer packet" (if wired) or reference: "behind this screen, /render-documents is fanning out a Claude voice briefing, an ElevenLabs MP3, and a React-PDF transfer packet — all uploaded to S3 with SSE-KMS — in about 12 seconds end-to-end."

**3:00–4:00   The degradation story (the differentiator)**
- Open fallback-static tab: "every existing tool fails to a blank screen. Triaggent has four tiers. Tier A is what you just saw. Tier B is when we can't find an ABA-verified match and relax to the next capability. Tier C is when the physician has a location but no clinical parameters. Tier D —" *(show JSON)* "— is the edge-cached national list of ten ABA centers with phone numbers, served from Cloudflare even if our origin is down. The physician always gets something actionable."

**4:00–4:30   Close**
- "Three state trauma offices signed in year one is three hundred thousand in ARR. ABA has had forty-eight years to build this — they haven't. We're here to partner with them, and if they won't, to replace the PDF they've been asking hospitals to memorize. Thank you."

---

## Backup moves if something breaks

| Failure | Recovery |
|---|---|
| triaggent.com 5xx | Switch to backup tab with pre-recorded 90s video |
| /rank times out | Switch to local `pnpm --filter @triaggent/web dev` running on laptop |
| Voice MP3 won't play | Skip the audio, verbalize the briefing script yourself |
| Map doesn't load | Point at the candidate list, say "the map's not essential, here are the centers the engine picked" |
| Judge asks about Cloudflare WAF | "Rate-limit rules live in scripts/cloudflare-security.ts. Applied via a scoped API token post-demo." Show the file. |
| Judge asks about Clerk auth | "Scaffolded but gated on the publishable key. Single-session for this demo per our MD scope cuts. Physician audit trail kicks in the moment the key is provisioned." |

---

## Judge questions — rehearsed answers

Already covered in docs/pitch-deck.md. Practice saying each answer in under 45 seconds.

---

## Round 2 follow-ups (if judges advance us)

- Have the Supabase schema diagram open (12 migrations, RLS on every table)
- Have the OSRM EC2 dashboard screenshot showing the 12 GB US PBF loaded
- Have the transfer PDF sample open in Preview
- Have the voice briefing MP3 ready to play on a second laptop

---

*Rehearse 3 times. Hit 4:30 ± 15 seconds before the deadline.*
