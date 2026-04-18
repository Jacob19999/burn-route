import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Triaggent",
  description: "Autonomous burn care referral agent",
};

// Clerk was scaffolded into this layout but caused Next to 404 when the
// publishable key wasn't set (Clerk v7 throws at module load, not at render).
// For the hackathon demo we ship the single-session layout per MD L657
// scope-cut. Clerk imports live in app/(auth-enabled) if/when provisioned.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
