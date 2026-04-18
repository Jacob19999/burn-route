import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { randomUUID } from "node:crypto";
import { createRoutingEngine } from "@triaggent/routing-engine";
import { burnPack } from "@triaggent/criteria-pack-burn";
import { supabaseCapabilityRegistry, edgeCacheProvider } from "@triaggent/capability-registry";
import { ok } from "../lib/response.js";

// Tier D endpoint — Cloudflare-cacheable static fallback.
// Served when the full pipeline is unreachable. No DB calls — the edge cache
// ships as a JSON file bundled in the Lambda artifact.
// Per Triaggent.md L629-632.

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  const state = event.queryStringParameters?.state;
  const engine = createRoutingEngine({
    pack: burnPack,
    registry: supabaseCapabilityRegistry(),
    edgeCache: edgeCacheProvider({ stateHint: state }),
  });
  const rec = await engine.fallback("explicit_request", randomUUID());
  return ok(rec);
};
