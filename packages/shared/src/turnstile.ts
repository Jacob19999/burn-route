// Cloudflare Turnstile server-side token verification.
// Call from any handler that receives intake traffic from a user-facing form.
// No-op in demo mode: when TURNSTILE_SECRET_KEY is unset, the verifier always
// returns true so the local dev loop keeps working.

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export interface TurnstileVerifyResult {
  success: boolean;
  reason?: string;
}

export async function verifyTurnstileToken(token: string | null | undefined, clientIp?: string | null): Promise<TurnstileVerifyResult> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return { success: true, reason: "turnstile_disabled" };
  if (!token) return { success: false, reason: "missing_token" };
  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", token);
  if (clientIp) form.set("remoteip", clientIp);
  try {
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const json = (await res.json()) as { success: boolean; "error-codes"?: string[] };
    if (json.success) return { success: true };
    return { success: false, reason: (json["error-codes"] ?? []).join(",") || "verification_failed" };
  } catch (err) {
    return { success: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
