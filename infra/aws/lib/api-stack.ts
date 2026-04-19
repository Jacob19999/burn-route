import { Stack, type StackProps, Duration, CfnOutput } from "aws-cdk-lib";
import { NodejsFunction, OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";
import { Runtime, Architecture } from "aws-cdk-lib/aws-lambda";
import { HttpApi, HttpMethod, CorsHttpMethod, DomainName, ApiMapping } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { Certificate } from "aws-cdk-lib/aws-certificatemanager";
import { PolicyStatement, Effect } from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export class ApiStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const apiRoot = resolve(__dirname, "../../../services/api/src");

    // Env passed to Lambda at deploy time. Secrets Manager migration is Hour 17-20 per MD.
    const runtimeEnv = {
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? "",
      OSRM_BASE_URL: process.env.OSRM_BASE_URL ?? "",
      NOAA_METAR_BASE: process.env.NOAA_METAR_BASE ?? "https://aviationweather.gov/api/data/metar",
      RETELL_API_KEY: process.env.RETELL_API_KEY ?? "",
      RETELL_AGENT_ID: process.env.RETELL_AGENT_ID ?? "",
      RETELL_PRENOTIF_AGENT_ID: process.env.RETELL_PRENOTIF_AGENT_ID ?? "",
      RETELL_FROM_NUMBER: process.env.RETELL_FROM_NUMBER ?? "",
      RETELL_DEMO_OVERRIDE_TO: process.env.RETELL_DEMO_OVERRIDE_TO ?? "",
      RETELL_DEMO_OVERRIDE_TO_DEV: process.env.RETELL_DEMO_OVERRIDE_TO_DEV ?? "",
      RETELL_WEBHOOK_SECRET: process.env.RETELL_WEBHOOK_SECRET ?? "",
      TINYFISH_API_KEY: process.env.TINYFISH_API_KEY ?? "",
      ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY ?? "",
      ELEVENLABS_VOICE_ID: process.env.ELEVENLABS_VOICE_ID ?? "",
      AWS_ACCOUNT_ID: this.account,
      SERVICE_VERSION: "0.7.0",
    };

    const docsRoot = resolve(__dirname, "../../../services/documents/src");

    const bundling = {
      format: OutputFormat.ESM,
      target: "node22",
      minify: true,
      mainFields: ["module", "main"],
      banner:
        "import { createRequire as _createRequire } from 'module';const require=_createRequire(import.meta.url);",
    };

    const healthFn = new NodejsFunction(this, "HealthFn", {
      entry: `${apiRoot}/handlers/health.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(5),
      bundling,
      environment: runtimeEnv,
    });

    const rankFn = new NodejsFunction(this, "RankFn", {
      entry: `${apiRoot}/handlers/rank.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 1024,
      timeout: Duration.seconds(30),
      bundling,
      environment: runtimeEnv,
    });

    const capacityRefreshFn = new NodejsFunction(this, "CapacityRefreshFn", {
      entry: `${apiRoot}/handlers/capacity-refresh.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 512,
      timeout: Duration.seconds(15),
      bundling,
      environment: runtimeEnv,
    });

    // Pre-notification Lambda — renders MP3 via ElevenLabs, uploads to the
    // voice bucket, places the Retell call on the locked-down prenotif agent.
    // 45s timeout because MP3 synthesis + S3 upload + Retell create-call runs
    // sequentially; cold-path can hit ~3s but we give headroom.
    const prenotifyFn = new NodejsFunction(this, "PrenotifyFn", {
      entry: `${apiRoot}/handlers/prenotify.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 1024,
      timeout: Duration.seconds(45),
      bundling,
      environment: runtimeEnv,
    });

    const capacityGetFn = new NodejsFunction(this, "CapacityGetFn", {
      entry: `${apiRoot}/handlers/capacity-get.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(5),
      bundling,
      environment: runtimeEnv,
    });

    const nearestFn = new NodejsFunction(this, "NearestFn", {
      entry: `${apiRoot}/handlers/nearest.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 512,
      timeout: Duration.seconds(15),
      bundling,
      environment: runtimeEnv,
    });

    const fallbackFn = new NodejsFunction(this, "FallbackFn", {
      entry: `${apiRoot}/handlers/fallback-static.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(5),
      bundling,
      environment: runtimeEnv,
    });

    const retellWebhookFn = new NodejsFunction(this, "RetellWebhookFn", {
      entry: `${apiRoot}/handlers/retell-webhook.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 512,
      timeout: Duration.seconds(15),
      bundling,
      environment: runtimeEnv,
    });

    const documentsFn = new NodejsFunction(this, "DocumentsFn", {
      entry: `${docsRoot}/index.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 1536,                 // PDF rendering + TTS round-trip
      timeout: Duration.seconds(60),
      bundling,
      environment: runtimeEnv,
    });

    const documentsTierCFn = new NodejsFunction(this, "DocumentsTierCFn", {
      entry: `${docsRoot}/tierc.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 1024,                 // PDF only, no TTS
      timeout: Duration.seconds(30),
      bundling,
      environment: runtimeEnv,
    });

    // MN Patient Transfer filler — fetches the MHA docx template from S3,
    // fills placeholders, uploads filled doc, returns presigned URL.
    const mnTransferFn = new NodejsFunction(this, "MnTransferFn", {
      entry: `${docsRoot}/mn-transfer.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 1024,
      timeout: Duration.seconds(30),
      bundling: {
        ...bundling,
        // docxtemplater / pizzip ship CJS; keep them out of the ESM bundle.
        commandHooks: {
          beforeBundling: () => [],
          afterBundling: (_inputDir, outputDir) => [
            `cp -R ${docsRoot}/../templates ${outputDir}/`,
          ],
          beforeInstall: () => [],
        },
      },
      environment: runtimeEnv,
    });

    // Secrets Manager read access for all Triaggent Lambdas. Per Triaggent.md
    // L569: API keys live in Secrets Manager. Env vars remain populated at
    // deploy time so existing code paths work; the IAM policy unblocks runtime
    // fetching when we migrate each handler to read from the secret directly.
    const secretArn = `arn:aws:secretsmanager:${this.region}:${this.account}:secret:triaggent/production-*`;
    const secretsRead = new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"],
      resources: [secretArn],
    });
    for (const fn of [healthFn, rankFn, retellWebhookFn, documentsFn, documentsTierCFn, mnTransferFn, nearestFn, fallbackFn, capacityRefreshFn, capacityGetFn, prenotifyFn]) {
      fn.addToRolePolicy(secretsRead);
    }


    // S3 + KMS permissions for writing voice MP3 + transfer PDFs to our
    // SSE-KMS buckets provisioned in StorageStack.
    for (const fn of [documentsFn, documentsTierCFn, mnTransferFn]) {
      fn.addToRolePolicy(new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ["s3:PutObject", "s3:GetObject"],
        resources: [
          `arn:aws:s3:::triaggent-voice-${this.account}-${this.region}/*`,
          `arn:aws:s3:::triaggent-docs-${this.account}-${this.region}/*`,
        ],
      }));
      fn.addToRolePolicy(new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ["kms:Encrypt", "kms:Decrypt", "kms:GenerateDataKey", "kms:DescribeKey"],
        resources: [`arn:aws:kms:${this.region}:${this.account}:alias/triaggent`, `arn:aws:kms:${this.region}:${this.account}:key/*`],
      }));
    }

    const api = new HttpApi(this, "TriaggentHttpApi", {
      apiName: "triaggent-api",
      corsPreflight: {
        allowOrigins: ["*"],
        allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST, CorsHttpMethod.OPTIONS],
        allowHeaders: ["content-type", "authorization"],
      },
    });

    api.addRoutes({
      path: "/health",
      methods: [HttpMethod.GET],
      integration: new HttpLambdaIntegration("HealthInt", healthFn),
    });

    api.addRoutes({
      path: "/rank",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration("RankInt", rankFn),
    });

    api.addRoutes({
      path: "/nearest",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration("NearestInt", nearestFn),
    });

    api.addRoutes({
      path: "/capacity-refresh",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration("CapacityRefreshInt", capacityRefreshFn),
    });

    api.addRoutes({
      path: "/prenotify",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration("PrenotifyInt", prenotifyFn),
    });

    api.addRoutes({
      path: "/capacity",
      methods: [HttpMethod.GET],
      integration: new HttpLambdaIntegration("CapacityGetInt", capacityGetFn),
    });

    api.addRoutes({
      path: "/fallback-static",
      methods: [HttpMethod.GET],
      integration: new HttpLambdaIntegration("FallbackInt", fallbackFn),
    });

    api.addRoutes({
      path: "/webhooks/retell",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration("RetellWebhookInt", retellWebhookFn),
    });

    api.addRoutes({
      path: "/render-documents",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration("DocsInt", documentsFn),
    });

    api.addRoutes({
      path: "/render-documents-tierc",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration("DocsTierCInt", documentsTierCFn),
    });

    api.addRoutes({
      path: "/render-mn-transfer",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration("MnTransferInt", mnTransferFn),
    });

    new CfnOutput(this, "ApiUrl", { value: api.apiEndpoint });

    // Custom domain api.triaggent.com with ACM cert (validated out of band).
    // Cloudflare sits in front; CF CNAME api → regionalDomainName output below.
    const certArn = process.env.TRIAGGENT_API_CERT_ARN;
    if (certArn) {
      const cert = Certificate.fromCertificateArn(this, "ApiCert", certArn);
      const customDomain = new DomainName(this, "ApiCustomDomain", {
        domainName: "api.triaggent.com",
        certificate: cert,
      });
      new ApiMapping(this, "ApiMapping", {
        api,
        domainName: customDomain,
      });
      new CfnOutput(this, "CustomDomainTarget", { value: customDomain.regionalDomainName });
    }
  }
}
