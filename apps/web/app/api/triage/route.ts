import { NextResponse } from "next/server";
import { CaseInputSchema, type RankedCandidate } from "@triaggent/shared";
import { runClinicalTriage } from "@triaggent/clinical-rag";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const obj =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  const rawCase = obj.caseInput ?? obj;
  const parsed = CaseInputSchema.safeParse(rawCase);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "validation failed", details: parsed.error.flatten() },
      { status: 422 },
    );
  }

  const caseId =
    typeof obj.caseId === "string" && obj.caseId.trim()
      ? obj.caseId.trim()
      : undefined;
  const candidates = Array.isArray(obj.candidates)
    ? (obj.candidates as RankedCandidate[])
    : [];

  try {
    const bundle = await runClinicalTriage(parsed.data, {
      caseId,
      candidates,
      runIsolatedGraniteAudit: true,
    });
    return NextResponse.json(bundle);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
