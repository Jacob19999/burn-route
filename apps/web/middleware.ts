import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

// Demo-mode pass-through. When Clerk is provisioned post-demo, swap this
// file to re-export `clerkMiddleware` from @clerk/nextjs/server. Keeping
// the import out of this module entirely avoids Clerk v7's hard check
// for NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY at middleware load time.
export default function middleware(_req: NextRequest) {
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!.*\\..*|_next).*)", "/", "/(api|trpc)(.*)"],
};
