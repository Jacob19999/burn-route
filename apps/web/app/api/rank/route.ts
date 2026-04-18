import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { CaseInputSchema } from "@burnroute/shared";
import { createRoutingEngine } from "@burnroute/routing-engine";
import { burnPack } from "@burnroute/criteria-pack-burn";
import { supabaseCapabilityRegistry } from "@burnroute/capability-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Mirror of services/api/src/handlers/rank.ts — same engine, same packages.
// Lives here so the intake form can call it during dev without the AWS deploy.
// Production path swaps this out for api.burnroute.io once Cloudflare + Lambda are up.
const engine = createRoutingEngine({
  pack: burnPack,
  registry: supabaseCapabilityRegistry(),
});

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const parsed = CaseInputSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation failed", details: parsed.error.flatten() }, { status: 422 });
  }
  try {
    const recommendation = await engine.rank({ ...parsed.data, caseId: randomUUID() });
    return NextResponse.json(recommendation);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "rank pipeline failed", message }, { status: 500 });
  }
}
