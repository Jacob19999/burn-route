import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Triaggent",
  description: "Autonomous burn care referral agent",
};

// Clerk shell lives in a sibling module (./clerk-shell.tsx) that is imported
// dynamically — this keeps @clerk/nextjs out of the bundle entirely when
// NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY is absent (demo mode per MD L600 scope-cut).
// The previous attempt top-level-imported Clerk and Next 404'd at runtime
// because Clerk v7 throws on missing keys even before its components render.
const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  if (!CLERK_ENABLED) {
    return (
      <html lang="en">
        <body>{children}</body>
      </html>
    );
  }
  const { ClerkShell } = await import("./clerk-shell");
  return <ClerkShell>{children}</ClerkShell>;
}
