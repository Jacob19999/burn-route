import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { z } from "zod";
import { supabaseService } from "@triaggent/shared";
import { resolveCapacity } from "@triaggent/voice-agents";
import { ok, bad } from "../lib/response.js";
import { logger } from "../lib/logger.js";

// Case 2 demo path: after /rank returns, the client calls this for any
// hospitals marked callToConfirm. For each, we run the full cascade
// (cache → Retell → call-to-confirm) via resolveCapacity(). Returns
// immediately — Retell calls land in capacity_signals async via webhook.

const InputSchema = z.object({
  caseId: z.string().uuid(),
  hospitalIds: z.array(z.string().uuid()).min(1).max(10),
});

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  if (!event.body) return bad(400, "missing body");
  let payload: unknown;
  try { payload = JSON.parse(event.body); } catch { return bad(400, "invalid JSON"); }
  const parsed = InputSchema.safeParse(payload);
  if (!parsed.success) return bad(422, "validation failed", parsed.error.flatten());

  const { caseId, hospitalIds } = parsed.data;
  logger.appendKeys({ caseId, handler: "capacity-refresh" });
  logger.info("capacity_refresh_start", { hospitals: hospitalIds.length });

  const db = supabaseService();
  const { data: hospitals } = await db
    .from("hospitals")
    .select("id, name, phone")
    .in("id", hospitalIds);
  if (!hospitals || hospitals.length === 0) return bad(404, "no hospitals found");

  const agentId = process.env.RETELL_AGENT_ID ?? null;
  const fromNumber = process.env.RETELL_FROM_NUMBER ?? null;
  // DEV-ONLY: route every hospital dial to a test cell so coordinators aren't
  // rung during demo/dev. REMOVE THIS FALLBACK BEFORE MERGING TO MAIN.
  const demoOverride = process.env.RETELL_DEMO_OVERRIDE_TO ?? "+15073516545";

  const results = await Promise.all(
    hospitals.map(async (h) => {
      const decision = await resolveCapacity(h.id as string, {
        caseId,
        hospitalName: h.name as string,
        hospitalPhone: (h.phone as string | null) ?? null,
        agentId,
        fromNumber,
        demoOverrideToNumber: demoOverride,
      });
      return {
        hospitalId: h.id,
        name: h.name,
        availability: decision.availability,
        source: decision.source,
        callQueued: decision.callQueued,
        callToConfirm: decision.callToConfirm,
        rationale: decision.rationale,
      };
    })
  );

  logger.info("capacity_refresh_done", {
    queued: results.filter((r) => r.callQueued).length,
    cacheHits: results.filter((r) => r.source === "cache").length,
  });
  return ok({ caseId, results });
};
