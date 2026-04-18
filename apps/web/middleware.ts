import type { NextRequest, NextFetchEvent } from "next/server";
import { NextResponse } from "next/server";

// Demo-mode pass-through by default. When NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
// is set, dynamically load @clerk/nextjs/server's clerkMiddleware so Clerk
// never touches the bundle in demo mode (see app/layout.tsx for the matching
// pattern on the RSC side).
//
// When Clerk is enabled we protect /admin with auth.protect() — the public
// intake form at / stays accessible without sign-in (physician can triage
// anonymously; cases just log with created_by = null). Admin dashboard
// requires a Clerk session.
const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export default async function middleware(req: NextRequest, ev: NextFetchEvent) {
  if (!CLERK_ENABLED) return NextResponse.next();
  const { clerkMiddleware, createRouteMatcher } = await import("@clerk/nextjs/server");
  const isProtected = createRouteMatcher(["/admin(.*)"]);
  return clerkMiddleware(async (auth, request) => {
    if (isProtected(request)) await auth.protect();
  })(req, ev);
}

export const config = {
  matcher: ["/((?!.*\\..*|_next).*)", "/", "/(api|trpc)(.*)"],
};
