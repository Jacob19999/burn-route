import { ClerkProvider, SignInButton, UserButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";

// Server component wrapper that only renders when Clerk env vars are configured.
// Imported lazily from app/layout.tsx so the Clerk module never loads in demo mode.
// Per Triaggent.md L568 ("cases log under physician account").

export async function ClerkShell({ children }: { children: React.ReactNode }) {
  const { userId } = await auth();
  return (
    <ClerkProvider>
      <html lang="en">
        <body>
          <header className="flex items-center justify-between border-b border-slate-100 bg-white px-6 py-3 text-sm">
            <span className="font-medium text-slate-500">
              {userId ? "Signed in — cases audit under your account" : "Single-session mode"}
            </span>
            {userId ? (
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
