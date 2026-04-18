// Mirrors sensitive env keys from .env.local into a single AWS Secrets Manager
// secret `triaggent/production`. Per Triaggent.md L569: "Secrets Manager for API keys".
// Lambdas can optionally fetch at cold start (deferred); for the hackathon demo
// the secret's presence + IAM restrictions are what matters for Vanta posture.

import "dotenv/config";
import { SecretsManagerClient, CreateSecretCommand, UpdateSecretCommand, DescribeSecretCommand } from "@aws-sdk/client-secrets-manager";

const REGION = process.env.AWS_REGION ?? "us-east-1";
const client = new SecretsManagerClient({ region: REGION });

const KEYS = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "ANTHROPIC_API_KEY",
  "ELEVENLABS_API_KEY",
  "ELEVENLABS_VOICE_ID",
  "TINYFISH_API_KEY",
  "RETELL_API_KEY",
  "RETELL_AGENT_ID",
  "RETELL_FROM_NUMBER",
  "RETELL_WEBHOOK_SECRET",
  "OSRM_BASE_URL",
  "NOAA_METAR_BASE",
  "TURNSTILE_SECRET_KEY",
];

const SECRET_NAME = "triaggent/production";

async function main() {
  const payload: Record<string, string> = {};
  for (const k of KEYS) {
    const v = process.env[k];
    if (v) payload[k] = v;
  }
  const body = JSON.stringify(payload);

  try {
    await client.send(new DescribeSecretCommand({ SecretId: SECRET_NAME }));
    await client.send(new UpdateSecretCommand({ SecretId: SECRET_NAME, SecretString: body }));
    console.log(`✓ updated ${SECRET_NAME} (${Object.keys(payload).length} keys)`);
  } catch (e: any) {
    if (e.name === "ResourceNotFoundException") {
      await client.send(new CreateSecretCommand({
        Name: SECRET_NAME,
        Description: "Triaggent production API keys (Supabase, Anthropic, ElevenLabs, Retell, TinyFish, OSRM).",
        SecretString: body,
      }));
      console.log(`✓ created ${SECRET_NAME} (${Object.keys(payload).length} keys)`);
    } else {
      throw e;
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
