import type { ReactNode } from "react";

import { Logo } from "./logo.tsx";

/** The frame for sign-in and onboarding: one glass panel in the middle of the field. */
export function CenteredCard({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <div className="glass glass-panel w-full max-w-[420px] px-8 pt-9 pb-8 sm:px-10">
        <div className="mb-8">
          <Logo width={132} />
        </div>
        {children}
      </div>
    </main>
  );
}
