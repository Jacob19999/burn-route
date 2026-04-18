import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { LocationInputSchema, resolveLocation } from "@triaggent/shared";
import { createRoutingEngine } from "@triaggent/routing-engine";
import { burnPack } from "@triaggent/criteria-pack-burn";
import { supabaseCapabilityRegistry, edgeCacheProvider } from "@triaggent/capability-registry";
import { putObject } from "@triaggent/voice-agents";
import { renderTierCPdfBuffer } from "./pdf.js";

// Tier C documents endpoint — location-only handoff template.
// Per Triaggent.md L646: voice briefing skipped, minimal PDF with
// patient location + nearest center contact info pre-filled.

const engine = createRoutingEngine({
  pack: burnPack,
  registry: supabaseCapabilityRegistry(),
  edgeCache: edgeCacheProvider(),
});

const InputSchema = z.object({ patientLocation: LocationInputSchema });

function bucket(kind: "docs"): string {
  const account = process.env.AWS_ACCOUNT_ID ?? "504018231158";
  const region = process.env.AWS_REGION ?? "us-east-1";
  return `triaggent-${kind}-${account}-${region}`;
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  let payload: unknown;
  try { payload = JSON.parse(event.body ?? "{}"); } catch { return bad(400, "invalid JSON"); }
  const parsed = InputSchema.safeParse(payload);
  if (!parsed.success) return bad(422, "validation failed", parsed.error.flatten());

  const resolved = await resolveLocation(parsed.data.patientLocation);
  if (!resolved) return bad(422, "could not resolve location");

  const caseId = randomUUID();
  const rec = await engine.nearest({ lat: resolved.lat, lng: resolved.lng }, caseId);

  const pdfBuf = await renderTierCPdfBuffer({
    caseId,
    patientLocation: { lat: resolved.lat, lng: resolved.lng },
    candidates: rec.candidates,
    generatedAt: rec.generatedAt,
  });
  const put = await putObject({
    bucket: bucket("docs"),
    key: `${caseId}/handoff_template.pdf`,
    body: pdfBuf,
    contentType: "application/pdf",
    metadata: { case_id: caseId, tier: rec.tier },
  });

  return ok({ caseId, tier: rec.tier, candidates: rec.candidates, pdf: put });
};

function ok(body: unknown) {
  return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}
function bad(status: number, message: string, details?: unknown) {
  return { statusCode: status, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: message, details }) };
}
