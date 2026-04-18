import type { Metadata } from "next";
import { ClerkProvider, SignInButton, UserButton } from "@clerk/nextjs";
import { currentUser } from "@clerk/nextjs/server";
import "./globals.css";

export const metadata: Metadata = {
  title: "Triaggent",
  description: "Autonomous burn care referral agent",
};

// Clerk is opt-in: if NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY is absent (single-session
// demo mode per MD scope-cut L657), the app still renders without auth.
const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  if (!CLERK_ENABLED) {
    return (
      <html lang="en">
        <body>{children}</body>
      </html>
    );
  }
  const user = await currentUser();
  return (
    <ClerkProvider>
      <html lang="en">
        <body>
          <header className="flex items-center justify-end gap-4 border-b border-slate-100 bg-white px-6 py-3 text-sm">
            {user ? (
              <UserButton />
            ) : (
              <SignInButton mode="modal">
                <button className="rounded-md bg-burn-700 px-3 py-1.5 text-white hover:bg-burn-900">
                  Sign in
                </button>
              </SignInButton>
            )}
          </header>
          {children}
        </body>
      </html>
    </ClerkProvider>
  );
}
