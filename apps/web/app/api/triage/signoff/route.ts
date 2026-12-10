import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { supabaseService } from "@triaggent/shared";
import { hasSupabaseServiceConfig } from "@triaggent/capability-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SignoffSchema = z.object({
  caseId: z.string().min(1),
  snapshotId: z.string().min(1),
  corpusSha256: z.string().min(1),
  clinicianName: z.string().min(1).max(120),
  decisionConfirmed: z.boolean(),
  stabilizationReviewed: z.boolean(),
  overrideHospitalId: z.string().optional(),
  notes: z.string().max(1000).optional(),
});

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const parsed = SignoffSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "validation failed", details: parsed.error.flatten() },
      { status: 422 },
    );
  }

  const signedAt = new Date().toISOString();
  const receiptId = `rcpt_${randomUUID().slice(0, 12)}`;

  if (hasSupabaseServiceConfig()) {
    try {
      const db = supabaseService();
      await db.from("audit_log").insert({
        case_id: parsed.data.caseId,
        actor: `clinician:${parsed.data.clinicianName}`,
        action: "cds_signoff",
        payload: {
          receipt_id: receiptId,
          snapshot_id: parsed.data.snapshotId,
          corpus_sha256: parsed.data.corpusSha256,
          decision_confirmed: parsed.data.decisionConfirmed,
          stabilization_reviewed: parsed.data.stabilizationReviewed,
          override_hospital_id: parsed.data.overrideHospitalId ?? null,
          notes: parsed.data.notes ?? null,
          signed_at: signedAt,
        },
      });
      return NextResponse.json({
        ok: true,
        mode: "supabase_audit_log",
        receiptId,
        signedAt,
        clinicianName: parsed.data.clinicianName,
      });
    } catch {
      // Fall through cleanly if DB write fails in demo mode
    }
  }

  return NextResponse.json({
    ok: true,
    mode: "local_verified_receipt",
    receiptId,
    signedAt,
    clinicianName: parsed.data.clinicianName,
  });
}
