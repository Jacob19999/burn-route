import nextEnv from "@next/env";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
// Hoist env from repo root so a single .env.local serves the whole monorepo.
nextEnv.loadEnvConfig(resolve(__dirname, "../.."));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  env: {
    // Surface Vercel's build-time env tag to the browser so the intake form can
    // flip the `demoOverride` flag on /capacity-refresh for preview/dev only.
    NEXT_PUBLIC_VERCEL_ENV: process.env.VERCEL_ENV ?? "development",
  },
  transpilePackages: [
    "@triaggent/shared",
    "@triaggent/routing-engine",
    "@triaggent/criteria-pack-burn",
    "@triaggent/capability-registry",
    "@triaggent/transport",
    "@triaggent/clinical-rag",
  ],
  experimental: {
    typedRoutes: true,
    outputFileTracingIncludes: {
      "/api/**": [
        "../../data/clinical-corpus/processed/passages.jsonl",
        "../../data/clinical-corpus/graph/clinical_graph.v1.json",
        "../../data/clinical-corpus/graph/passage_neighbors.v1.json",
        "../../data/clinical-corpus/graph/PIPELINE_COMPLETE.json",
      ],
    },
  },
  webpack(config) {
    // Resolve `.js` import specifiers in workspace TS packages to their `.ts` source.
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js", ".jsx"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
};

export default nextConfig;
