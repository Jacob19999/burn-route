import type { NextRequest, NextFetchEvent } from "next/server";
import { NextResponse } from "next/server";

// Demo-mode pass-through by default. When NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
// is set, dynamically load @clerk/nextjs/server's clerkMiddleware so Clerk
// never touches the bundle in demo mode (see app/layout.tsx for the matching
// pattern on the RSC side).
//
// When Clerk is enabled we gate the entire app behind a signed-in session.
// Unauthenticated visits to any route — including the intake form at / —
// redirect to the Clerk-hosted sign-in page, which bounces back to the
// original URL after sign-in. Lambda endpoints at api.triaggent.com are
// outside Clerk's purview (separate AWS deploy, different origin) so the
// rank / capacity-refresh / render-documents APIs keep their own posture.
const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export default async function middleware(req: NextRequest, ev: NextFetchEvent) {
  if (!CLERK_ENABLED) return NextResponse.next();
  const { clerkMiddleware, createRouteMatcher } = await import("@clerk/nextjs/server");

  // Anything matching isPublic bypasses the auth gate. The marketing
  // homepage at "/" is public; intake form, admin, and APIs stay gated.
  const isPublic = createRouteMatcher([
    "/",
    "/sign-in(.*)",
    "/sign-up(.*)",
    "/clerk-(.*)",
  ]);

  return clerkMiddleware(async (auth, request) => {
    if (!isPublic(request)) await auth.protect();
  })(req, ev);
}

export const config = {
  matcher: ["/((?!.*\\..*|_next).*)", "/", "/(api|trpc)(.*)"],
};
