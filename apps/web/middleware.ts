import type { NextRequest, NextFetchEvent } from "next/server";
import { NextResponse } from "next/server";
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// When NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY is unset we short-circuit to a
// pass-through (demo mode). clerkMiddleware must be statically imported so
// Next.js can detect it during middleware compilation; guarding its *call*
// at runtime is enough to keep demo mode working.
const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

// Anything matching isPublic bypasses the auth gate. The marketing
// homepage at "/" is public; intake form, admin, and APIs stay gated.
const isPublic = createRouteMatcher([
  "/",
  "/methodology",
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/clerk-(.*)",
]);

const withClerk = clerkMiddleware(async (auth, request) => {
  if (!isPublic(request)) await auth.protect();
});

export default function middleware(req: NextRequest, ev: NextFetchEvent) {
  if (!CLERK_ENABLED) return NextResponse.next();
  return withClerk(req, ev);
}

export const config = {
  // Standard Clerk matcher: exclude _next internals and common static asset
  // extensions, but still run middleware for paths with dots like
  // /.well-known/* (otherwise auth() in the root layout errors because
  // Clerk can't detect clerkMiddleware ran).
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/",
    "/(api|trpc)(.*)",
  ],
};
