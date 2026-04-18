import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { randomUUID } from "node:crypto";
import { CaseInputSchema } from "@burnroute/shared";
import { createRoutingEngine } from "@burnroute/routing-engine";
import { burnPack } from "@burnroute/criteria-pack-burn";
import { supabaseCapabilityRegistry } from "@burnroute/capability-registry";
import { ok, bad } from "../lib/response.js";

const engine = createRoutingEngine({
  pack: burnPack,
  registry: supabaseCapabilityRegistry(),
});

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  if (!event.body) return bad(400, "missing body");
  let payload: unknown;
  try {
    payload = JSON.parse(event.body);
  } catch {
    return bad(400, "invalid JSON");
  }

  const parsed = CaseInputSchema.safeParse(payload);
  if (!parsed.success) return bad(422, "validation failed", parsed.error.flatten());

  const caseId = randomUUID();
  try {
    const recommendation = await engine.rank({ ...parsed.data, caseId });
    return ok(recommendation);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return bad(500, "rank pipeline failed", { message });
  }
};
