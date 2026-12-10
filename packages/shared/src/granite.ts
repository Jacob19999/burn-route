import { claudeClient, CLAUDE_MODEL_FAST } from "./claude.js";

/** IBM Bob Inference API model aliases supported by the challenge runtime. */
export const GRANITE_MODELS = {
  primary: "premium",
  fast: "fast",
  wxo: "wxO-model",
  code: "granite-8b-code-instruct",
} as const;

export interface GraniteChatOptions {
  system: string;
  user: string;
  model?: string;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface GraniteChatResult {
  text: string;
  model: string;
  provider: "ibm-bob-granite" | "anthropic-fallback";
}

function resolveBobApiKey(): string | null {
  const key =
    process.env.IBM_BOB_API_KEY ??
    process.env.BOB_API_KEY ??
    process.env.GRANITE_API_KEY ??
    "";
  return key.trim() ? key.trim() : null;
}

function resolveBobBaseUrl(): string {
  const raw = process.env.IBM_BOB_API_BASE ?? "https://api.us-east.bob.ibm.com/inference/v1";
  return raw.replace(/\/+$/, "");
}

/** Returns true if either an IBM Bob Granite key or fallback Anthropic key is configured. */
export function hasGraniteKey(): boolean {
  return Boolean(resolveBobApiKey() || process.env.ANTHROPIC_API_KEY?.trim());
}

/**
 * Call IBM Granite via the Bob OpenAI-compatible inference API.
 * Falls back to Anthropic Claude only when no Bob key is present and ANTHROPIC_API_KEY is set.
 * Returns null cleanly on missing credentials, network errors, or timeouts so callers stay fail-safe.
 */
export async function graniteChat(opts: GraniteChatOptions): Promise<GraniteChatResult | null> {
  const bobKey = resolveBobApiKey();
  const requestedModel = opts.model ?? process.env.IBM_BOB_MODEL ?? GRANITE_MODELS.fast;

  if (bobKey) {
    const base = resolveBobBaseUrl();
    const url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bobKey}`,
        },
        body: JSON.stringify({
          model: requestedModel,
          temperature: opts.temperature ?? 0,
          max_tokens: opts.maxTokens ?? 1024,
          messages: [
            { role: "system", content: opts.system },
            { role: "user", content: opts.user },
          ],
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      });

      if (!res.ok) {
        return null;
      }

      const data = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim() ?? "";
      if (!text) return null;
      return {
        text,
        model: data.model ?? requestedModel,
        provider: "ibm-bob-granite",
      };
    } catch {
      return null;
    }
  }

  if (process.env.ANTHROPIC_API_KEY?.trim()) {
    try {
      const resp = await claudeClient().messages.create({
        model: CLAUDE_MODEL_FAST,
        max_tokens: opts.maxTokens ?? 1024,
        system: opts.system,
        messages: [{ role: "user", content: opts.user }],
      });
      const text = resp.content
        .map((b) => (b.type === "text" ? b.text : ""))
        .join("")
        .trim();
      if (!text) return null;
      return {
        text,
        model: CLAUDE_MODEL_FAST,
        provider: "anthropic-fallback",
      };
    } catch {
      return null;
    }
  }

  return null;
}
