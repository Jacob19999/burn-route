import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });

import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { handler as rankHandler } from "../services/api/src/handlers/rank.js";

// Three demo cases straight from BurnRoute.md L575-578.
const CASES = [
  {
    label: "Rural severe — Montana, 25% TBSA flame, adult, healthy",
    body: {
      patientLocation: { lat: 46.0, lng: -107.0 }, // south-central Montana
      ageYears: 42,
      tbsaPercent: 25,
      mechanism: "flame",
      inhalationInjury: false,
      comorbidities: [],
    },
  },
  {
    label: "Pediatric urgent — Mississippi, 15% TBSA scald, age 3",
    body: {
      patientLocation: { lat: 32.3, lng: -89.5 }, // central Mississippi
      ageYears: 3,
      weightKg: 14.5,
      tbsaPercent: 15,
      mechanism: "scald",
      inhalationInjury: false,
      comorbidities: [],
    },
  },
  {
    label: "Chemical exposure — Maine, 8% TBSA chemical, adult",
    body: {
      patientLocation: { lat: 44.3, lng: -69.7 }, // central Maine
      ageYears: 38,
      tbsaPercent: 8,
      mechanism: "chemical",
      inhalationInjury: false,
      comorbidities: [],
    },
  },
];

function mockEvent(body: unknown): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: "POST /rank",
    rawPath: "/rank",
    rawQueryString: "",
    headers: { "content-type": "application/json" },
    requestContext: {
      accountId: "local",
      apiId: "local",
      domainName: "local",
      domainPrefix: "local",
      http: { method: "POST", path: "/rank", protocol: "HTTP/1.1", sourceIp: "127.0.0.1", userAgent: "local" },
      requestId: "local",
      routeKey: "POST /rank",
      stage: "$default",
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    body: JSON.stringify(body),
    isBase64Encoded: false,
  };
}

async function run() {
  for (const c of CASES) {
    console.log("\n" + "=".repeat(80));
    console.log(`CASE: ${c.label}`);
    console.log("=".repeat(80));
    const result = await rankHandler(mockEvent(c.body), {} as never, () => undefined);
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      console.log("unexpected handler return:", result);
      continue;
    }
    const statusCode = (result as { statusCode?: number }).statusCode;
    const body = (result as { body?: string }).body;
    console.log(`status: ${statusCode}`);
    if (!body) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      console.log(body);
      continue;
    }
    const rec = parsed as {
      tier?: string;
      candidates?: Array<{ name: string; capabilityScore: number; transportMinutes: number; reasoning: string }>;
      error?: string;
    };
    if (rec.error) {
      console.log("ERROR:", rec.error, parsed);
      continue;
    }
    console.log(`tier: ${rec.tier}`);
    console.log(`candidates (${rec.candidates?.length ?? 0}):`);
    for (const cand of rec.candidates ?? []) {
      console.log(`\n  • ${cand.name} — score ${cand.capabilityScore}, ~${cand.transportMinutes} mi`);
      console.log(`    ${cand.reasoning.replace(/\n/g, "\n    ")}`);
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
