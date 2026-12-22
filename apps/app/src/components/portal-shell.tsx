// The portal's frame (CONTEXT.md, Portal): simpler than the agency's shell. The workspace's name,
// logo and accent colour across the top, the client's company, and nothing of the agency's own
// pages. The same realtime socket keeps it live.
import { Button } from "@ui-sdk/react/button";
import { Link, useLocation } from "@tanstack/react-router";
import type { Permission } from "@basewyse/db/permissions";
import type { ReactNode } from "react";

import { authClient } from "#/lib/auth-client.ts";
import { accentStyle } from "#/lib/brand.ts";
import { useLive } from "#/lib/live.ts";

import { LiveContext } from "./app-shell.tsx";
import { Icon } from "./icons.tsx";
import type { IconName } from "./icons.tsx";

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
        className="block flex-none rounded-[14px] bg-white object-contain"
        style={{ width: size, height: size }}
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="grid flex-none place-items-center rounded-[14px] bg-ink text-sm font-semibold text-white"
      style={{ width: size, height: size }}
    >
      {initials(brand.name)}
    </span>
  );
}

async function signOut() {
  await authClient.signOut();
  window.location.replace("/sign-in");
}

const destinations = [
  { to: "/portal", label: "Home", icon: "inbox", detail: null },
  { to: "/portal/projects", label: "Projects", icon: "projects", detail: "/portal/projects/" },
  { to: "/portal/reviews", label: "Reviews", icon: "check", detail: "/portal/approvals/" },
  { to: "/portal/invoices", label: "Invoices", icon: "receipt", detail: "/portal/invoices/" },
  { to: "/portal/files", label: "Files", icon: "document", detail: "/portal/documents/" },
  { to: "/portal/messages", label: "Messages", icon: "channels", detail: "/portal/channels/" },
] as const satisfies ReadonlyArray<{
  to: string;
  label: string;
  icon: IconName;
  detail: string | null;
}>;

type PortalDestination = (typeof destinations)[number]["to"];

const tabPermissions: Partial<Record<PortalDestination, Permission>> = {
  "/portal/projects": "portal.projects",
  "/portal/reviews": "portal.approvals",
  "/portal/invoices": "portal.invoices.view",
  "/portal/messages": "portal.channel",
};

export function PortalShell({
  brand,
  companyName,
  userName,
  permits,
  reviewCount,
  children,
}: {
  brand: Brand;
  companyName: string | null;
  userName: string;
  permits: (permission: Permission) => boolean;
  reviewCount: number;
  children: ReactNode;
}) {
  const live = useLive();
  const pathname = useLocation({ select: (location) => location.pathname });
  const path = pathname.replace(/\/$/, "");
  const tabs = destinations.filter(({ to }) => {
    if (to === "/portal/files") {
      return (
        permits("portal.documents.view") ||
        (permits("portal.files.view") && permits("portal.projects"))
      );
    }
    const permission = tabPermissions[to];
    return !permission || permits(permission);
  });

  return (
    <div
      className="min-h-dvh bg-[var(--bw-field)] [background-attachment:fixed] [background-image:var(--bw-field-image)]"
      style={accentStyle(brand.accentColor)}
    >
      <div className="mx-auto flex max-w-[1200px] flex-col gap-6 p-4 pb-12 md:p-6">
        <header className="glass sticky top-3 z-10 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 rounded-[26px] px-3 py-2.5 xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <Link
            to="/portal"
            className="flex min-w-0 items-center gap-2.5 rounded-2xl text-ink no-underline"
          >
            <BrandMark brand={brand} size={36} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-bold">{brand.name}</span>
              {companyName && (
                <span className="block truncate text-xs text-muted">For {companyName}</span>
              )}
            </span>
          </Link>
          <nav
            aria-label="Portal"
            className="order-last col-span-2 flex min-w-0 gap-1 overflow-x-auto pb-0.5 xl:order-none xl:col-span-1 xl:pb-0"
          >
            {tabs.map(({ to, icon, label, detail }) => {
              const active = path === to || Boolean(detail && path.startsWith(detail));
              const count = label === "Reviews" ? reviewCount : 0;
              return (
                <Link
                  key={to}
                  to={to}
                  aria-current={active ? "page" : undefined}
                  aria-label={count ? `Reviews, ${count} pending` : undefined}
                  activeOptions={{ exact: true }}
                  activeProps={{ "aria-current": "page" }}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold no-underline sm:px-3 sm:text-sm ${active ? "bg-ink text-surface" : "text-muted hover:bg-hover hover:text-ink"}`}
                >
                  <Icon name={icon} size={14} />
                  {label}
                  {count > 0 && (
                    <span
                      aria-hidden="true"
                      className={`rounded-full px-1.5 text-xs tabular-nums ${active ? "bg-white/20" : "bg-hover text-ink"}`}
                    >
                      {count}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
          <div className="flex min-w-0 items-center justify-end gap-2">
            <span className="max-w-[115px] truncate text-xs font-medium sm:max-w-[190px] sm:text-sm">
              {userName}
            </span>
            <Button
              className="btn btn-glass btn-small btn-round !size-9 flex-none"
              aria-label="Sign out"
              onClick={signOut}
            >
              <Icon name="signOut" size={16} />
            </Button>
          </div>
        </header>
        <main className="flex min-w-0 flex-col gap-6">
          <LiveContext value={live}>{children}</LiveContext>
        </main>
        <footer className="text-center text-[12px] text-muted">Powered by Basewyse</footer>
      </div>
    </div>
  );
}
