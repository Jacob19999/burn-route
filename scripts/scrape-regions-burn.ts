import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });

import { supabaseService } from "@triaggent/shared";
import { runAgent } from "@triaggent/voice-agents";

// One-shot scrape of the public Regions Hospital Burn Center page via
// TinyFish. Extracts the transfer acceptance criteria and the clinical
// handoff fields the center asks referring facilities to relay, then
// upserts both into hospitals.metadata.transfer_protocol for nird_id
// "mn-regions-burn". The /prenotify handler reads that blob and reads
// it back in the pre-notification call.
//
// Phone number on the page is intentionally ignored — per O1 demo plan
// the dial target is whatever the rest of the demo uses (hospitals.phone
// or RETELL_DEMO_OVERRIDE_TO_DEV), not the real Regions transfer line.
//
// Run with: pnpm --filter @triaggent/scripts scrape:regions-burn
// (TinyFish is enabled at module level for WI as of 2026-04-19; if it gets
// re-disabled, set TINYFISH_FORCE_ENABLE=1 to bypass for this one-shot run.)

const REGIONS_URL =
  "https://www.healthpartners.com/care/hospitals/regions/specialties/burn-center/";
const REGIONS_NIRD = "mn-regions-burn";

interface RegionsProtocol {
  accepts_criteria?: string;
  required_fields?: string[];
}

function coerceProtocol(raw: unknown): RegionsProtocol | null {
  // Same defensive parsing pattern as scripts/run-tinyfish-sweep.ts: the
  // agent may return the object directly, wrapped, or embedded in a
  // fenced JSON string.
  const tryObject = (x: unknown): RegionsProtocol | null => {
    if (!x || typeof x !== "object") return null;
    const obj = x as Record<string, unknown>;
    const accepts =
      typeof obj.accepts_criteria === "string"
        ? obj.accepts_criteria
        : typeof obj.acceptsCriteria === "string"
          ? obj.acceptsCriteria
          : undefined;
    const fieldsRaw =
      (Array.isArray(obj.required_fields) && obj.required_fields) ||
      (Array.isArray(obj.requiredFields) && obj.requiredFields) ||
      null;
    const fields = fieldsRaw ? fieldsRaw.filter((v): v is string => typeof v === "string") : undefined;
    if (!accepts && (!fields || fields.length === 0)) return null;
    return { accepts_criteria: accepts, required_fields: fields };
  };

  const direct = tryObject(raw);
  if (direct) return direct;

  if (typeof raw === "string") {
    const stripped = raw.replace(/```(?:json)?\s*|\s*```/g, "");
    const match = stripped.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return tryObject(JSON.parse(match[0]));
      } catch {
        /* fall through */
      }
    }
  }

  if (raw && typeof raw === "object") {
    const any = raw as Record<string, unknown>;
    for (const key of ["protocol", "transfer_protocol", "data", "result"]) {
      const nested = tryObject(any[key]);
      if (nested) return nested;
    }
  }
  return null;
}

async function main() {
  if (!process.env.TINYFISH_API_KEY) {
    console.error("[scrape-regions-burn] TINYFISH_API_KEY is required.");
    process.exit(1);
  }

  console.log(`[scrape-regions-burn] → ${REGIONS_URL}`);
  const goal = [
    "Read the Regions Hospital Burn Center page and any linked pages about transferring patients to the burn center.",
    "Extract two things:",
    "1. accepts_criteria: one sentence or two summarizing which burn patients Regions accepts for transfer (e.g. TBSA thresholds, depth, location, mechanism, age, concomitant conditions).",
    "2. required_fields: an array of short strings naming the clinical fields a referring physician is expected to relay when calling to transfer a patient (e.g. age, weight, mechanism, TBSA estimate, airway status, vitals, IV access, fluids started, tetanus status, analgesia given).",
    "Ignore phone numbers — do not include them in either field.",
    "Return a single JSON object with exactly those two keys, no prose, no markdown fences.",
  ].join(" ");

  let result;
  try {
    result = await runAgent<unknown>({
      url: REGIONS_URL,
      goal,
      timeoutMs: 600_000,
    });
  } catch (err) {
    console.error("[scrape-regions-burn] agent error:", err instanceof Error ? err.message : err);
    process.exit(1);
  }

  if (result.status !== "completed" || !result.data) {
    console.error(
      `[scrape-regions-burn] non-completed status: ${result.status}${result.error ? " — " + result.error : ""}`,
    );
    process.exit(1);
  }

  const protocol = coerceProtocol(result.data);
  if (!protocol) {
    const preview =
      typeof result.data === "string"
        ? result.data.slice(0, 400)
        : JSON.stringify(result.data).slice(0, 400);
    console.error("[scrape-regions-burn] agent returned unparseable payload. preview:", preview);
    process.exit(1);
  }

  console.log("[scrape-regions-burn] parsed protocol:");
  console.log("  accepts_criteria:", protocol.accepts_criteria ?? "(none)");
  console.log(
    "  required_fields:",
    protocol.required_fields?.length ? protocol.required_fields.join(", ") : "(none)",
  );

  const db = supabaseService();
  const { data: existing, error: selErr } = await db
    .from("hospitals")
    .select("id, metadata")
    .eq("nird_id", REGIONS_NIRD)
    .single();
  if (selErr || !existing) {
    console.error(
      `[scrape-regions-burn] could not find hospital nird_id=${REGIONS_NIRD}. Run seed:mn-demo first. err=${selErr?.message}`,
    );
    process.exit(1);
  }

  const mergedMetadata = {
    ...((existing.metadata as Record<string, unknown> | null) ?? {}),
    transfer_protocol: {
      accepts_criteria: protocol.accepts_criteria,
      required_fields: protocol.required_fields,
      source_url: REGIONS_URL,
      scraped_at: new Date().toISOString(),
      scraped_run_id: result.run_id,
    },
  };

  const { error: updErr } = await db
    .from("hospitals")
    .update({ metadata: mergedMetadata })
    .eq("id", existing.id as string);
  if (updErr) {
    console.error("[scrape-regions-burn] update failed:", updErr.message);
    process.exit(1);
  }
  console.log(`[scrape-regions-burn] done. hospital_id=${existing.id} run_id=${result.run_id}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
