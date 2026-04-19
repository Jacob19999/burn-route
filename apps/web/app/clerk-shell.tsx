import { ClerkProvider, SignInButton, UserButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";

// Server component wrapper that only renders when Clerk env vars are configured.
// Imported lazily from app/layout.tsx so the Clerk module never loads in demo mode.
// Per Triaggent.md L568 ("cases log under physician account").
//
// The header rendered here is the single source of truth for the top bar
// when Clerk is enabled. It intentionally mirrors the visual language of
// <TopBar> (same logo placement, same "System ready" + "Audit active"
// pills on the right) so pages render identically whether Clerk is on
// or off — individual pages must NOT render their own <TopBar> when
// CLERK_ENABLED is true (that produces a double-stacked header).

export async function ClerkShell({
  children,
  htmlClassName,
  bodyClassName,
}: {
  children: React.ReactNode;
  htmlClassName?: string;
  bodyClassName?: string;
}) {
  const { userId } = await auth();
  return (
    <ClerkProvider>
      <html lang="en" className={htmlClassName}>
        <body className={bodyClassName}>
          <header className="sticky top-0 z-30 border-b border-ink-100/80 bg-white/85 backdrop-blur-md">
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 md:px-8">
              <a href="/" className="flex items-center gap-2 hover:opacity-80">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/triaggent-logo-and-name.svg"
                  alt="Triaggent"
                  className="h-7 w-auto md:h-8"
                />
              </a>
              <div className="flex items-center gap-2 md:gap-3">
                <span className="hidden items-center gap-1.5 rounded-full border border-go-100 bg-go-50 px-2.5 py-1 text-[11px] font-semibold text-go-700 sm:inline-flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-go-500" />
                  System ready
                </span>
                {userId ? (
                  <>
                    <span className="hidden items-center gap-1.5 rounded-full border border-ink-100 bg-white px-2.5 py-1 text-[11px] font-semibold text-ink-500 md:inline-flex">
                      <span className="h-1.5 w-1.5 rounded-full bg-ink-400" />
                      Audit active
                    </span>
                    <a
                      href="/admin"
                      className="hidden rounded-full border border-ink-100 bg-white px-3 py-1 text-[11px] font-semibold text-ink-500 hover:border-ink-200 hover:text-ink-900 md:inline-block"
                    >
                      Admin
                    </a>
                    <UserButton />
                  </>
                ) : (
                  <>
                    <span className="hidden items-center gap-1.5 rounded-full bg-ink-50 px-2.5 py-1 text-[11px] font-semibold text-ink-500 sm:inline-flex">
                      Demo session
                    </span>
                    <SignInButton mode="modal">
                      <button className="rounded-full bg-ink-900 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700">
                        Sign in
                      </button>
                    </SignInButton>
                  </>
                )}
              </div>
            </div>
          </header>
          {children}
        </body>
      </html>
    </ClerkProvider>
  );
}
