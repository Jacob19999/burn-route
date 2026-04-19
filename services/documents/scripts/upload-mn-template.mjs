// Uploads the MN Patient Transfer template to the triaggent-docs S3 bucket.
// Run once after build-mn-template.mjs and after any template change.
//
// Usage:
//   AWS_PROFILE=triaggent AWS_REGION=us-east-1 \
//   AWS_ACCOUNT_ID=504018231158 \
//   node services/documents/scripts/upload-mn-template.mjs
//
// Key: templates/MN_Patient_transfer_template.docx (matches MN_TEMPLATE_S3_KEY default).

import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = resolve(__dirname, "../templates/MN_Patient_transfer_template.docx");
const KEY = process.env.MN_TEMPLATE_S3_KEY ?? "templates/MN_Patient_transfer_template.docx";

const account = process.env.AWS_ACCOUNT_ID ?? "504018231158";
const region = process.env.AWS_REGION ?? "us-east-1";
const Bucket = `triaggent-docs-${account}-${region}`;

const body = readFileSync(TEMPLATE);
const s3 = new S3Client({ region });

await s3.send(new PutObjectCommand({
  Bucket,
  Key: KEY,
  Body: body,
  ContentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  Metadata: { template: "mn_patient_transfer_v1" },
}));

console.log(`uploaded ${TEMPLATE} → s3://${Bucket}/${KEY} (${body.length} bytes)`);
