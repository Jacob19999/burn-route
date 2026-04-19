// Replaces real hospital phone numbers with deterministic fake +1555XXXXXXX
// numbers across every source that holds them: the NIRD seed CSVs, the
// edge-cache fallback JSON, and (with --apply-db) the dev Supabase
// hospitals table.
//
// Fake scheme: area code 555 (unassigned in NANP, guaranteed non-routable),
// with the last 7 digits carried from the original phone's last 7 digits so
// the mapping is stable and unique-ish across rows.
//
// Usage:
//   pnpm -F @triaggent/scripts scrub:phones              (CSV + edge-cache only)
//   SCRUB_TARGET=dev pnpm -F @triaggent/scripts scrub:phones -- --apply-db

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { config } from "dotenv";

config({ path: resolve(process.cwd(), "../.env.local") });

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const CSV_PATHS = [
  resolve(ROOT, "data/nird-seed/nird_hospitals.csv"),
  resolve(ROOT, "data/nird-seed/nird_hospitals_raw.csv"),
];
const EDGE_CACHE_PATH = resolve(ROOT, "packages/shared/src/edge-cache.json");

const applyDb = process.argv.includes("--apply-db");

function fakeFromDigits(digits: string): string {
  // Carry last 7 digits; pad with zeros if short.
  const last7 = digits.replace(/\D/g, "").slice(-7).padStart(7, "0");
  return `555${last7}`; // 10-digit NSN, always 555 area code
}

function fakeHuman(rawPhone: string | undefined): string {
  if (!rawPhone || !rawPhone.trim()) return "";
  const nsn = fakeFromDigits(rawPhone);
  return `(${nsn.slice(0, 3)}) ${nsn.slice(3, 6)}-${nsn.slice(6)}`;
}

function fakeE164(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, "");
  if (!digits) return null;
  return `+1${fakeFromDigits(digits)}`;
}

function scrubCsv(path: string) {
  if (!existsSync(path)) {
    console.log(`[scrub] skip ${path} (not found)`);
    return;
  }
  const raw = readFileSync(path, "utf8");
  const rows = parse(raw, { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  let changed = 0;
  for (const r of rows) {
    if (r.PHONE && r.PHONE.trim()) {
      const fake = fakeHuman(r.PHONE);
      if (fake !== r.PHONE) {
        r.PHONE = fake;
        changed++;
      }
    }
  }
  const out = stringify(rows, { header: true, columns: Object.keys(rows[0] ?? {}) });
  writeFileSync(path, out);
  console.log(`[scrub] csv ${path}: ${changed} phones replaced`);
}

function scrubEdgeCache(path: string) {
  if (!existsSync(path)) {
    console.log(`[scrub] skip ${path} (not found)`);
    return;
  }
  const raw = readFileSync(path, "utf8");
  const json = JSON.parse(raw);
  let changed = 0;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node && typeof node === "object") {
      const o = node as Record<string, unknown>;
      for (const [k, v] of Object.entries(o)) {
        if (k === "phone" && typeof v === "string" && v.startsWith("+1")) {
          const fake = fakeE164(v);
          if (fake && fake !== v) {
            o[k] = fake;
            changed++;
          }
        } else {
          walk(v);
        }
      }
    }
  };
  walk(json);
  writeFileSync(path, JSON.stringify(json, null, 2) + "\n");
  console.log(`[scrub] edge-cache ${path}: ${changed} phones replaced`);
}

async function scrubDb() {
  if (process.env.SCRUB_TARGET !== "dev") {
    console.error("[scrub] refusing DB update without SCRUB_TARGET=dev");
    process.exit(1);
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (!url) {
    console.error("[scrub] NEXT_PUBLIC_SUPABASE_URL is empty");
    process.exit(1);
  }
  console.log(`[scrub] DB target: ${url}`);
  const { supabaseService } = await import("@triaggent/shared");
  const sb = supabaseService();

  const { data, error } = await sb
    .from("hospitals")
    .select("id, phone")
    .not("phone", "is", null);
  if (error) {
    console.error("[scrub] select failed:", error.message);
    process.exit(1);
  }
  const rows = data ?? [];
  console.log(`[scrub] ${rows.length} hospital rows have phones`);

  let updated = 0;
  for (const r of rows as Array<{ id: string; phone: string }>) {
    if (r.phone.startsWith("+1555")) continue; // already scrubbed
    const fake = fakeE164(r.phone);
    if (!fake) continue;
    const { error: upErr } = await sb.from("hospitals").update({ phone: fake }).eq("id", r.id);
    if (upErr) {
      console.error(`[scrub] update ${r.id} failed: ${upErr.message}`);
      process.exit(1);
    }
    updated++;
    if (updated % 50 === 0) console.log(`[scrub]   updated ${updated}/${rows.length}`);
  }
  console.log(`[scrub] db done — ${updated} rows updated`);
}

async function main() {
  for (const p of CSV_PATHS) scrubCsv(p);
  scrubEdgeCache(EDGE_CACHE_PATH);
  if (applyDb) {
    await scrubDb();
  } else {
    console.log("[scrub] skipped DB update (pass --apply-db with SCRUB_TARGET=dev to apply)");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
