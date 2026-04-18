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
          <header className="flex items-center justify-between border-b border-slate-100 bg-white px-4 py-2.5 text-sm md:px-6 md:py-3">
            <a href="/" className="flex items-baseline gap-2 font-semibold text-burn-700 hover:text-burn-800">
              Triaggent
              <span className="text-xs font-normal text-slate-400">autonomous burn referral agent</span>
            </a>
            <div className="flex items-center gap-3">
              {userId ? (
                <>
                  <span className="hidden items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs text-emerald-700 sm:inline-flex">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Signed in · audit trail active
                  </span>
                  <a href="/admin" className="hidden text-xs text-slate-600 underline-offset-2 hover:text-burn-700 hover:underline md:inline">
                    admin
                  </a>
                  <UserButton />
                </>
              ) : (
                <>
                  <span className="hidden items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600 sm:inline-flex">
                    single-session
                  </span>
                  <SignInButton mode="modal">
                    <button className="rounded-md bg-burn-700 px-3 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-burn-900">
                      Sign in
                    </button>
                  </SignInButton>
                </>
              )}
            </div>
          </header>
          {children}
        </body>
      </html>
    </ClerkProvider>
  );
}
