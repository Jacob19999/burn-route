#!/usr/bin/env tsx
import { App } from "aws-cdk-lib";
import { ApiStack } from "../lib/api-stack.js";
import { StorageStack } from "../lib/storage-stack.js";
import { OsrmStack } from "../lib/osrm-stack.js";
import { CapacityWorkerStack } from "../lib/capacity-worker-stack.js";

const app = new App();
const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT ?? "504018231158",
  region: process.env.CDK_DEFAULT_REGION ?? "us-east-1",
};

new StorageStack(app, "TriaggentStorage", { env });
new ApiStack(app, "TriaggentApi", { env });
new OsrmStack(app, "TriaggentOsrm", { env });
new CapacityWorkerStack(app, "TriaggentCapacityWorker", { env });
