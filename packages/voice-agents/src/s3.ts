import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Thin S3 uploader for voice briefings + transfer docs. SSE-KMS enforced at
// bucket policy level (see infra/aws/lib/storage-stack.ts), so we just point
// at the bucket and let CDK-provisioned encryption do the work.

let _client: S3Client | null = null;
function client() {
  if (_client) return _client;
  _client = new S3Client({ region: process.env.AWS_REGION ?? "us-east-1" });
  return _client;
}

export interface PutResult {
  bucket: string;
  key: string;
  etag: string | undefined;
  presignedUrl: string;
}

export async function putObject(opts: {
  bucket: string;
  key: string;
  body: Uint8Array | Buffer | string;
  contentType: string;
  metadata?: Record<string, string>;
  presignExpiresSec?: number;
}): Promise<PutResult> {
  const s3 = client();
  const cmd = new PutObjectCommand({
    Bucket: opts.bucket,
    Key: opts.key,
    Body: opts.body,
    ContentType: opts.contentType,
    Metadata: opts.metadata,
    ServerSideEncryption: "aws:kms",  // backstop; bucket policy enforces this
  });
  const resp = await s3.send(cmd);

  const presignedUrl = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: opts.bucket, Key: opts.key }),
    { expiresIn: opts.presignExpiresSec ?? 3600 },
  );

  return { bucket: opts.bucket, key: opts.key, etag: resp.ETag, presignedUrl };
}
