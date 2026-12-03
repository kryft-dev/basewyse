import { Button } from "@ui-sdk/react/button";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { authClient } from "#/lib/auth-client.ts";

import { Icon } from "./icons.tsx";
import type { IconName } from "./icons.tsx";
import { Logo } from "./logo.tsx";

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? ""))
  ).toUpperCase();
}

// Parts of the app that are not built yet. Shown so the shape of the app is clear, but inert.
const comingSoon: Array<{ label: string; icon: IconName }> = [
  { label: "My work", icon: "check" },
  { label: "Pipeline", icon: "pipeline" },
  { label: "Projects", icon: "projects" },
  { label: "Channels", icon: "channels" },
  { label: "Money", icon: "money" },
];

export function AppShell({
  workspaceName,
  userName,
  inboxCount,
  children,
}: {
  workspaceName: string;
  userName: string;
  inboxCount: number | undefined;
  children: ReactNode;
}) {
  const navigate = useNavigate();

  return (
    <div className="flex min-h-dvh gap-4 p-4">
      <nav
        aria-label="Main"
        className="glass glass-panel sticky top-4 hidden h-[calc(100dvh-2rem)] w-[248px] flex-none flex-col gap-1 px-3 py-[18px] md:flex"
      >
        <div className="px-3 pt-1 pb-[18px]">
          <Logo width={118} />
        </div>
        <div className="btn-glass mb-2.5 flex items-center gap-2.5 rounded-[20px] border px-2.5 py-2">
          <span className="grid size-[30px] place-items-center rounded-full bg-ink text-xs font-semibold text-white">
            {initials(workspaceName)}
          </span>
          <span className="truncate text-sm font-semibold">{workspaceName}</span>
        </div>
        <Link to="/inbox" className="nav-link" activeProps={{ "aria-current": "page" }}>
          <Icon name="inbox" color="var(--bw-accent)" />
          <span className="flex-1">Inbox</span>
          {inboxCount !== undefined && <span className="text-xs text-muted">{inboxCount}</span>}
        </Link>
        {comingSoon.map((item) => (
          <span key={item.label} className="nav-link" aria-disabled="true" title="Coming soon">
            <Icon name={item.icon} />
            <span className="flex-1">{item.label}</span>
            <span className="text-[11px] font-medium">Soon</span>
          </span>
        ))}
        <div className="mt-auto flex items-center gap-2 px-3 pt-4">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{userName}</span>
          <Button
            className="btn btn-glass btn-small btn-round !size-9"
            aria-label="Sign out"
            onClick={async () => {
              await authClient.signOut();
              await navigate({ to: "/sign-in" });
            }}
          >
            <Icon name="signOut" size={16} />
          </Button>
        </div>
      </nav>
      <main className="flex min-w-0 flex-1 flex-col gap-5 px-2 pt-2">{children}</main>
    </div>
  );
}
