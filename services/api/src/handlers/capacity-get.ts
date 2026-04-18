import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { z } from "zod";
import { supabaseService } from "@triaggent/shared";
import { ok, bad } from "../lib/response.js";

// Polled by IntakeForm while a Retell call is in flight. Returns the
// current non-expired capacity signals for the given hospital IDs.
// No auth / Turnstile — signals aren't sensitive and the request is
// tiny; we lean on the Cloudflare rate limiter for abuse protection.

const QuerySchema = z.object({
  hospitalIds: z.string().transform((s) => s.split(",").filter(Boolean)),
});

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  const q = event.queryStringParameters ?? {};
  const parsed = QuerySchema.safeParse(q);
  if (!parsed.success) return bad(422, "validation failed", parsed.error.flatten());
  const ids = parsed.data.hospitalIds;
  if (ids.length === 0) return ok({ signals: [] });

  const { data } = await supabaseService()
    .from("capacity_signals")
    .select("hospital_id, available, confidence, beds_available, source, observed_at, expires_at")
    .in("hospital_id", ids)
    .gt("expires_at", new Date().toISOString())
    .order("observed_at", { ascending: false });

  // Return the freshest row per hospital.
  const byHid = new Map<string, Record<string, unknown>>();
  for (const row of data ?? []) {
    const hid = row.hospital_id as string;
    if (!byHid.has(hid)) byHid.set(hid, row);
  }
  return ok({
    signals: ids.map((hid) => byHid.get(hid) ?? { hospital_id: hid, available: null, source: null }),
  });
};
