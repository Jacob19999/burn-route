import { Stack, type StackProps, RemovalPolicy } from "aws-cdk-lib";
import { Bucket, BucketEncryption, BlockPublicAccess } from "aws-cdk-lib/aws-s3";
import { Key } from "aws-cdk-lib/aws-kms";
import type { Construct } from "constructs";

export class StorageStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const kmsKey = new Key(this, "TriaggentKmsKey", {
      alias: "alias/triaggent",
      enableKeyRotation: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    new Bucket(this, "VoiceBriefingsBucket", {
      bucketName: `triaggent-voice-${this.account}-${this.region}`,
      encryption: BucketEncryption.KMS,
      encryptionKey: kmsKey,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      versioned: true,
      enforceSSL: true,
    });

    new Bucket(this, "TransferDocsBucket", {
      bucketName: `triaggent-docs-${this.account}-${this.region}`,
      encryption: BucketEncryption.KMS,
      encryptionKey: kmsKey,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      versioned: true,
      enforceSSL: true,
    });
  }
}
