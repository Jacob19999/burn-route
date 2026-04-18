import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BurnRoute",
  description: "Autonomous burn care referral agent",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
