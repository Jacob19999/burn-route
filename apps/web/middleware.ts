import type { NextRequest, NextFetchEvent } from "next/server";
import { NextResponse } from "next/server";

// Demo-mode pass-through by default. When NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
// is set, dynamically load @clerk/nextjs/server's clerkMiddleware so Clerk
// never touches the bundle in demo mode (see app/layout.tsx for the matching
// pattern on the RSC side).
const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export default async function middleware(req: NextRequest, ev: NextFetchEvent) {
  if (!CLERK_ENABLED) return NextResponse.next();
  const { clerkMiddleware } = await import("@clerk/nextjs/server");
  return clerkMiddleware()(req, ev);
}

export const config = {
  matcher: ["/((?!.*\\..*|_next).*)", "/", "/(api|trpc)(.*)"],
};
