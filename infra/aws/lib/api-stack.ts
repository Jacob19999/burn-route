import { Stack, type StackProps, Duration, CfnOutput } from "aws-cdk-lib";
import { NodejsFunction, OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";
import { Runtime, Architecture } from "aws-cdk-lib/aws-lambda";
import { HttpApi, HttpMethod, CorsHttpMethod, DomainName, ApiMapping } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { Certificate } from "aws-cdk-lib/aws-certificatemanager";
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
      RETELL_WEBHOOK_SECRET: process.env.RETELL_WEBHOOK_SECRET ?? "",
      TINYFISH_API_KEY: process.env.TINYFISH_API_KEY ?? "",
      ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY ?? "",
      ELEVENLABS_VOICE_ID: process.env.ELEVENLABS_VOICE_ID ?? "",
      SERVICE_VERSION: "0.4.0",
    };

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
      path: "/webhooks/retell",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration("RetellWebhookInt", retellWebhookFn),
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
