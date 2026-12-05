// The portal's frame (CONTEXT.md, Portal): simpler than the agency's shell. The workspace's name,
// logo and accent colour across the top, the client's company, and nothing of the agency's own
// pages. The same realtime socket keeps it live.
import { Button } from "@ui-sdk/react/button";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { authClient } from "#/lib/auth-client.ts";
import { accentStyle } from "#/lib/brand.ts";
import { useLive } from "#/lib/live.ts";

import { LiveContext } from "./app-shell.tsx";
import { Icon } from "./icons.tsx";

export interface Brand {
  name: string;
  logo: string | null;
  accentColor: string | null;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? ""))
  ).toUpperCase();
}

/** The workspace's logo, or its initials on ink when it has none. */
export function BrandMark({ brand, size = 40 }: { brand: Brand; size?: number }) {
  if (brand.logo) {
    return (
      <img
        src={brand.logo}
        alt=""
        width={size}
        height={size}
        className="block flex-none rounded-[12px] bg-surface object-contain"
        style={{ width: size, height: size }}
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="grid flex-none place-items-center rounded-[12px] bg-ink text-sm font-semibold text-on-ink"
      style={{ width: size, height: size }}
    >
      {initials(brand.name)}
    </span>
  );
}

export function PortalShell({
  brand,
  companyName,
  userName,
  children,
}: {
  brand: Brand;
  companyName: string | null;
  userName: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const live = useLive();
  const signOut = async () => {
    await authClient.signOut();
    await navigate({ to: "/sign-in" });
  };
  return (
    <div
      className="min-h-dvh bg-[var(--bw-field)] [background-attachment:fixed] [background-image:var(--bw-field-image)]"
      style={accentStyle(brand.accentColor)}
    >
      <div className="mx-auto flex max-w-[1040px] flex-col gap-6 p-4 pb-12 md:p-6">
        <header className="glass sticky top-4 z-10 flex items-center gap-3 rounded-[20px] py-2.5 pr-2.5 pl-3">
          <Link
            to="/portal"
            className="mr-auto flex min-w-0 items-center gap-3 rounded-[12px] text-ink no-underline"
          >
            <BrandMark brand={brand} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[16px] font-bold tracking-[-0.01em]">
                {brand.name}
              </span>
              {companyName && (
                <span className="truncate text-[13px] text-muted">For {companyName}</span>
              )}
            </span>
          </Link>
          <span className="hidden max-w-[220px] truncate text-sm font-medium sm:block">
            {userName}
          </span>
          <Button
            className="btn btn-glass btn-small btn-round !size-9 flex-none"
            aria-label="Sign out"
            onClick={signOut}
          >
            <Icon name="signOut" size={16} />
          </Button>
        </header>
        <main className="flex min-w-0 flex-col gap-6">
          <LiveContext value={live}>{children}</LiveContext>
        </main>
        <footer className="text-center text-[12px] text-muted">Powered by Basewyse</footer>
      </div>
    </div>
  );
}
