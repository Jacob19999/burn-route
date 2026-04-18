"use client";

import { useEffect, useRef } from "react";

// Thin wrapper around Cloudflare Turnstile's managed widget. Loads the
// script once, renders into a container ref, and pushes each one-time
// token back to the parent via onToken. Invisible when Cloudflare deems
// the request low-risk; an interactive challenge otherwise.
// Per Triaggent.md L568 ("Turnstile on public intake").
//
// resetKey: bump this value after a successful submit to force the
// widget to issue a fresh token — Turnstile tokens are single-use and
// Cloudflare rejects reused ones with "timeout-or-duplicate".

interface Props {
  siteKey: string;
  onToken(token: string): void;
  resetKey?: number;
}

declare global {
  interface Window {
    turnstile?: {
      render(el: HTMLElement, opts: {
        sitekey: string;
        callback: (token: string) => void;
        "error-callback"?: (err: string) => void;
        "expired-callback"?: () => void;
        theme?: string;
        size?: string;
      }): string;
      remove(widgetId: string): void;
      reset(widgetId?: string): void;
    };
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

function loadScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.turnstile) return resolve();
    const existing = document.querySelector(`script[src="${SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("turnstile script failed")));
      return;
    }
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("turnstile script failed"));
    document.head.appendChild(s);
  });
}

export function TurnstileWidget({ siteKey, onToken, resetKey = 0 }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);

  // Mount widget once. The callback re-fires whenever Cloudflare issues a
  // new token (including after explicit reset or automatic expiration).
  useEffect(() => {
    let cancelled = false;
    loadScript().then(() => {
      if (cancelled || !containerRef.current || !window.turnstile) return;
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        callback: (token) => onToken(token),
        "error-callback": () => { /* swallowed — server rejects on missing token */ },
        "expired-callback": () => {
          if (widgetIdRef.current && window.turnstile) {
            try { window.turnstile.reset(widgetIdRef.current); } catch { /* ignore */ }
          }
        },
        theme: "light",
      });
    }).catch(() => {
      // Script blocked by an ad-blocker or offline; fall through.
    });
    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try { window.turnstile.remove(widgetIdRef.current); } catch { /* ignore */ }
      }
    };
  }, [siteKey, onToken]);

  // Reset the widget when the parent bumps resetKey — each submit burns
  // its token, so the next submit needs a fresh one.
  useEffect(() => {
    if (resetKey > 0 && widgetIdRef.current && window.turnstile) {
      try { window.turnstile.reset(widgetIdRef.current); } catch { /* ignore */ }
    }
  }, [resetKey]);

  return <div ref={containerRef} className="min-h-[65px]" />;
}
