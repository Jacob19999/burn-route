import { Stack, type StackProps, RemovalPolicy } from "aws-cdk-lib";
import { Bucket, BucketEncryption, BlockPublicAccess } from "aws-cdk-lib/aws-s3";
import { Key } from "aws-cdk-lib/aws-kms";
import type { Construct } from "constructs";

export class StorageStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const kmsKey = new Key(this, "BurnRouteKmsKey", {
      alias: "alias/burnroute",
      enableKeyRotation: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    new Bucket(this, "VoiceBriefingsBucket", {
      bucketName: `burnroute-voice-${this.account}-${this.region}`,
      encryption: BucketEncryption.KMS,
      encryptionKey: kmsKey,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      versioned: true,
      enforceSSL: true,
    });

    new Bucket(this, "TransferDocsBucket", {
      bucketName: `burnroute-docs-${this.account}-${this.region}`,
      encryption: BucketEncryption.KMS,
      encryptionKey: kmsKey,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      versioned: true,
      enforceSSL: true,
    });
  }
}
