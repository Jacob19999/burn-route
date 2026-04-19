import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { LocationInputSchema, resolveLocation, splitZipEntry } from "@triaggent/shared";
import { createRoutingEngine } from "@triaggent/routing-engine";
import { burnPack } from "@triaggent/criteria-pack-burn";
import { supabaseCapabilityRegistry } from "@triaggent/capability-registry";
import { edgeCacheProvider } from "@triaggent/capability-registry";
import { ok, bad } from "../lib/response.js";
import { logger } from "../lib/logger.js";

// Tier C endpoint — physician has a location, nothing clinical yet.
// Returns nearest capable centers annotated with capability tags.
// Per Triaggent.md L620-628.

const engine = createRoutingEngine({
  pack: burnPack,
  registry: supabaseCapabilityRegistry(),
  edgeCache: edgeCacheProvider(),
});

const InputSchema = z.object({ patientLocation: LocationInputSchema });

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  if (!event.body) return bad(400, "missing body");
  let payload: unknown;
  try { payload = JSON.parse(event.body); } catch { return bad(400, "invalid JSON"); }
  const parsed = InputSchema.safeParse(payload);
  if (!parsed.success) return bad(422, "validation failed", parsed.error.flatten());

  const loc = parsed.data.patientLocation;
  if ("zip" in loc && !("lat" in loc)) {
    const split = splitZipEntry(loc.zip);
    if (split) {
      return bad(422, "ambiguous ZIP — disambiguation required", {
        needsDisambiguation: true,
        zip: loc.zip,
        splitZip: split,
      });
    }
  }

  const resolved = await resolveLocation(parsed.data.patientLocation);
  if (!resolved) return bad(422, "could not resolve patient location");

  const caseId = randomUUID();
  logger.appendKeys({ caseId, handler: "nearest" });
  try {
    const rec = await engine.nearest({ lat: resolved.lat, lng: resolved.lng }, caseId);
    logger.info("nearest_response", { tier: rec.tier, candidates: rec.candidates.length });
    return ok(rec);
  } catch (err) {
    logger.error("nearest_failed", { err: err instanceof Error ? err.message : String(err) });
    const rec = await engine.fallback("registry_failure", caseId);
    return ok(rec);
  }
};
