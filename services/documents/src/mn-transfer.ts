import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { supabaseService } from "@triaggent/shared";

// MN Patient Transfer form filler.
// Flow: user clicks "Begin transfer paperwork" on a Minnesota candidate →
// client POSTs {caseId, hospitalId, fields} → we fetch the MHA template
// from S3, fill it via docxtemplater, upload the filled .docx to the
// transfer_documents S3 bucket, and return a presigned URL.
//
// Template origin: MN_Patient_transfer.doc (Minnesota Hospital Association,
// © 2011). Built into a clean docx by scripts/build-mn-template.mjs.

const __dirname = dirname(fileURLToPath(import.meta.url));

const TEMPLATE_S3_KEY = process.env.MN_TEMPLATE_S3_KEY ?? "templates/MN_Patient_transfer_template.docx";

// Keep the template body in memory across warm invocations.
let cachedTemplate: Buffer | null = null;

const FieldsSchema = z.record(z.string(), z.string()).default({});

const InputSchema = z.object({
  caseId: z.string().uuid(),
  hospitalId: z.string().uuid(),
  hospitalName: z.string().optional(),
  // All form fields as flat string map — the template uses {placeholder} tags.
  fields: FieldsSchema,
});

function bucket(kind: "docs"): string {
  const account = process.env.AWS_ACCOUNT_ID ?? "504018231158";
  const region = process.env.AWS_REGION ?? "us-east-1";
  return `triaggent-${kind}-${account}-${region}`;
}

async function loadTemplate(s3: S3Client): Promise<Buffer> {
  if (cachedTemplate) return cachedTemplate;
  // Try S3 first (production path). Fall back to bundled copy if S3 fails
  // (local dev / first deploy before upload ran).
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket("docs"), Key: TEMPLATE_S3_KEY }));
    const bytes = await res.Body!.transformToByteArray();
    cachedTemplate = Buffer.from(bytes);
    return cachedTemplate;
  } catch (err) {
    // CDK bundling copies `templates/` next to the bundled handler (see
    // infra/aws/lib/api-stack.ts MnTransferFn commandHooks); local dev keeps
    // it one dir up from src/. Try both, deterministic order.
    const candidates = [
      resolve(__dirname, "./templates/MN_Patient_transfer_template.docx"),
      resolve(__dirname, "../templates/MN_Patient_transfer_template.docx"),
    ];
    for (const p of candidates) {
      try {
        cachedTemplate = readFileSync(p);
        return cachedTemplate;
      } catch { /* try next */ }
    }
    throw new Error(`mn-transfer: template missing in S3 (${TEMPLATE_S3_KEY}) and bundle paths (${candidates.join(", ")}): ${err instanceof Error ? err.message : String(err)}`);
  }
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  let payload: unknown;
  try { payload = JSON.parse(event.body ?? "{}"); } catch { return bad(400, "invalid JSON"); }
  const parsed = InputSchema.safeParse(payload);
  if (!parsed.success) return bad(422, "validation failed", parsed.error.flatten());

  const { caseId, hospitalId, hospitalName, fields } = parsed.data;

  // Guard: only fill this template when the destination is in Minnesota.
  // The frontend should already gate on state, but verify server-side so
  // the template isn't silently used for an out-of-state hospital.
  const db = supabaseService();
  const { data: hospital, error: hErr } = await db
    .from("hospitals")
    .select("id, name, city, state")
    .eq("id", hospitalId)
    .single();
  if (hErr || !hospital) return bad(404, "hospital not found");
  if ((hospital.state ?? "").toUpperCase() !== "MN") {
    return bad(422, "MN transfer template only applies to Minnesota destinations", { state: hospital.state });
  }

  // Build the sanitized value map: every placeholder defaults to a visible
  // blank ("____") so docxtemplater doesn't leave literal {tag} strings in
  // the output for unanswered questions.
  const rendered: Record<string, string> = {
    receivingFacility: fields.receivingFacility || hospital.name || hospitalName || "",
    ...fields,
  };

  const s3 = new S3Client({ region: process.env.AWS_REGION ?? "us-east-1" });
  const templateBuf = await loadTemplate(s3);

  const zip = new PizZip(templateBuf);
  const templater = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    // Return "____" for any placeholder the caller did not provide.
    nullGetter() { return "____"; },
  });
  try {
    templater.render(rendered);
  } catch (err) {
    return bad(500, "template render failed", { err: err instanceof Error ? err.message : String(err) });
  }
  const filled = templater.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" });

  const key = `${caseId}/mn_patient_transfer.docx`;
  await s3.send(new PutObjectCommand({
    Bucket: bucket("docs"),
    Key: key,
    Body: filled,
    ContentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    Metadata: { case_id: caseId, hospital_id: hospitalId, template: "mn_patient_transfer_v1" },
  }));

  await db.from("transfer_documents").insert({
    case_id: caseId,
    document_type: "clinical_summary", // closest match in existing enum; see migration 0007
    s3_bucket: bucket("docs"),
    s3_key: key,
  });

  const presignedUrl = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: bucket("docs"), Key: key }),
    { expiresIn: 3600 },
  );

  return ok({ caseId, hospitalId, hospitalName: hospital.name, key, presignedUrl });
};

function ok(body: unknown) {
  return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}
function bad(status: number, message: string, details?: unknown) {
  return { statusCode: status, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: message, details }) };
}
