import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "csv-parse/sync";
import "dotenv/config";
import { supabaseService } from "@burnroute/shared";

const CSV_PATH = resolve(process.cwd(), "../data/nird-seed/nird_hospitals.csv");

type Row = Record<string, string>;

function num(v: string | undefined): number | null {
  if (!v || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: string | undefined): string | null {
  return v && v.trim() !== "" ? v.trim() : null;
}

async function main() {
  const raw = readFileSync(CSV_PATH, "utf8");
  const rows: Row[] = parse(raw, { columns: true, skip_empty_lines: true, trim: true });
  console.log(`[nird] parsed ${rows.length} rows from ${CSV_PATH}`);

  const client = supabaseService();
  const BATCH = 500;
  let inserted = 0;

  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH).map((r) => {
      const lat = num(r.latitude ?? r.lat);
      const lng = num(r.longitude ?? r.lng);
      const location = lat !== null && lng !== null ? `SRID=4326;POINT(${lng} ${lat})` : null;
      return {
        nird_id: str(r.nird_id ?? r.provider_id ?? r.id),
        name: str(r.name ?? r.hospital_name) ?? "Unknown",
        address: str(r.address),
        city: str(r.city),
        state: str(r.state),
        zip: str(r.zip ?? r.zipcode),
        phone: str(r.phone),
        location,
        beds_total: num(r.beds_total),
        beds_burn: num(r.beds_burn),
        verified_source: "nird",
      };
    });

    const { error } = await client
      .from("hospitals")
      .upsert(chunk, { onConflict: "nird_id", ignoreDuplicates: false });

    if (error) {
      console.error(`[nird] batch ${i}-${i + chunk.length} failed:`, error.message);
      process.exit(1);
    }
    inserted += chunk.length;
    console.log(`[nird] upserted ${inserted}/${rows.length}`);
  }

  console.log(`[nird] done — ${inserted} rows`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
