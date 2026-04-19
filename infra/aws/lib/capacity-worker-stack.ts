import { Stack, type StackProps, Duration } from "aws-cdk-lib";
import { NodejsFunction, OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";
import { Runtime, Architecture } from "aws-cdk-lib/aws-lambda";
import { Rule, Schedule } from "aws-cdk-lib/aws-events";
import { LambdaFunction } from "aws-cdk-lib/aws-events-targets";
import type { Construct } from "constructs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Per Triaggent.md L549-L555: services/capacity-worker hosts the fallback
// cascade (cache → TinyFish → Retell → call-to-confirm) and runs the TinyFish
// sweep on schedule.

export class CapacityWorkerStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const workerRoot = resolve(__dirname, "../../../services/capacity-worker/src");

    const runtimeEnv = {
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
      TINYFISH_API_KEY: process.env.TINYFISH_API_KEY ?? "",
      RETELL_API_KEY: process.env.RETELL_API_KEY ?? "",
      RETELL_AGENT_ID: process.env.RETELL_AGENT_ID ?? "",
      RETELL_FROM_NUMBER: process.env.RETELL_FROM_NUMBER ?? "",
      RETELL_DEMO_OVERRIDE_TO: process.env.RETELL_DEMO_OVERRIDE_TO ?? "",
      RETELL_DEMO_OVERRIDE_TO_DEV: process.env.RETELL_DEMO_OVERRIDE_TO_DEV ?? "",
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

    // Scheduled sweep (TinyFish) — handler branches on event payload.
    const workerFn = new NodejsFunction(this, "CapacityWorkerFn", {
      entry: `${workerRoot}/index.ts`,
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 512,
      timeout: Duration.minutes(5),
      bundling,
      environment: runtimeEnv,
    });

    // MD L552 mandates a 30-min TTL on capacity_signals; sweep at the same cadence
    // so every cached signal stays within the freshness budget.
    new Rule(this, "TinyFishSweepRule", {
      schedule: Schedule.rate(Duration.minutes(30)),
      targets: [new LambdaFunction(workerFn)],
      description: "Triaggent TinyFish capacity sweep",
    });
  }
}
