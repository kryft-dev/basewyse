import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { createContext, use, useEffect, useRef } from "react";
import type { ReactNode } from "react";

import { authClient } from "#/lib/auth-client.ts";
import { useLive } from "#/lib/live.ts";
import type { LiveState } from "#/lib/live.ts";
import { orpc } from "#/lib/orpc.ts";

import { Icon } from "./icons.tsx";
import { Logo } from "./logo.tsx";

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? ""))
  ).toUpperCase();
}

export const LiveContext = createContext<LiveState>("connecting");

/**
 * Says so when the realtime socket is down, in a page's header. Nothing shows while it is up or
 * still connecting: a permanent "Live" pill told people nothing (usability session 1).
 */
export function LiveBadge() {
  const state = use(LiveContext);
  if (state !== "offline") {
    return null;
  }
  return (
    <span
      className="ml-auto inline-flex items-center gap-2 text-[13px] font-medium text-muted"
      role="status"
    >
      <span aria-hidden="true" className="size-2 rounded-full bg-[rgb(var(--bw-wait-rgb))]" />
      Reconnecting
    </span>
  );
}

export function AppShell({
  workspaceName,
  userName,
  permissions,
  children,
}: {
  workspaceName: string;
  userName: string;
  /** What the member may do: each page shows only to those whose roles reach it. */
  permissions: ReadonlyArray<string>;
  children: ReactNode;
}) {
  const has = (...wanted: Array<string>) => wanted.some((one) => permissions.includes(one));
  const pages = {
    projects: has("project.view.project"),
    production: has("production.view.project"),
    sales: has("deal.view.own", "lead.view.own"),
    finance: has(
      "invoice.view.project",
      "reports.financial.view",
      "ledger.view",
      "expense.submit.own",
      "expense.view.own",
    ),
    documents: has("document.view.own", "proposal.create"),
    // Policies are for everyone to read and acknowledge; the rest of Records needs records.view.
    records: true,
    people: has("people.view", "people.invite.staff", "people.invite.client"),
    // Everyone sees the roles; the page says who may change them.
    settings: true,
  };
  const navigate = useNavigate();
  const live = useLive();
  const inbox = useQuery(orpc.inbox.list.queryOptions());
  const inboxCount = inbox.data
    ? inbox.data.items.length +
      inbox.data.deals.length +
      inbox.data.mentions.length +
      inbox.data.invoices.length +
      inbox.data.reviews.length +
      inbox.data.briefs.length +
      inbox.data.approvals.length
    : undefined;
  const channels = useQuery(orpc.channel.list.queryOptions());
  const unread = (channels.data?.channels ?? []).reduce((sum, one) => sum + one.unreadCount, 0);
  // The compact nav scrolls sideways: keep the page it is on in view.
  const compactNav = useRef<HTMLElement>(null);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  useEffect(() => {
    compactNav.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);
  const signOut = async () => {
    await authClient.signOut();
    await navigate({ to: "/sign-in" });
  };

  return (
    <div className="flex min-h-dvh flex-col gap-4 p-4 md:flex-row">
      <CompactBar workspaceName={workspaceName} userName={userName} onSignOut={signOut} />
      <nav
        ref={compactNav}
        aria-label="Main"
        className="glass flex max-w-full gap-1 self-start overflow-x-auto rounded-[14px] p-1 [scrollbar-width:none] md:hidden"
      >
        {(
          [
            { to: "/inbox", label: "Inbox", show: true },
            { to: "/my-work", label: "My work", show: true },
            { to: "/projects", label: "Projects", show: pages.projects },
            { to: "/production", label: "Production", show: pages.production },
            { to: "/sales", label: "Sales", show: pages.sales },
            { to: "/channels", label: "Channels", show: true },
            { to: "/finance", label: "Finance", show: pages.finance },
            { to: "/documents", label: "Documents", show: pages.documents },
            { to: "/records", label: "Records", show: pages.records },
            { to: "/people", label: "People", show: pages.people },
            { to: "/settings", label: "Settings", show: pages.settings },
          ] as const
        ).map(
          (item) =>
            item.show && (
              <Link
                key={item.to}
                to={item.to}
                className="nav-link !h-9 flex-none !px-3.5 whitespace-nowrap"
                activeProps={{ "aria-current": "page" }}
              >
                {item.label}
              </Link>
            ),
        )}
      </nav>
      <nav
        aria-label="Main"
        className="glass glass-panel sticky top-4 hidden h-[calc(100dvh-2rem)] w-[248px] flex-none flex-col gap-1 px-3 py-[18px] md:flex"
      >
        <div className="px-3 pt-1 pb-[18px]">
          <Logo width={118} />
        </div>
        <div className="btn-glass mb-2.5 flex items-center gap-2.5 rounded-[16px] border px-2.5 py-2">
          <span className="grid size-[30px] place-items-center rounded-full bg-ink text-xs font-semibold text-on-ink">
            {initials(workspaceName)}
          </span>
          <span className="truncate text-sm font-semibold">{workspaceName}</span>
        </div>
        <Link to="/inbox" className="nav-link" activeProps={{ "aria-current": "page" }}>
          <Icon name="inbox" />
          <span className="flex-1">Inbox</span>
          {inboxCount !== undefined && <span className="text-xs text-muted">{inboxCount}</span>}
        </Link>
        <Link to="/my-work" className="nav-link" activeProps={{ "aria-current": "page" }}>
          <Icon name="check" />
          <span className="flex-1">My work</span>
        </Link>
        {pages.projects && (
          <Link to="/projects" className="nav-link" activeProps={{ "aria-current": "page" }}>
            <Icon name="projects" />
            <span className="flex-1">Projects</span>
          </Link>
        )}
        {pages.production && (
          <Link to="/production" className="nav-link" activeProps={{ "aria-current": "page" }}>
            <Icon name="film" />
            <span className="flex-1">Production</span>
          </Link>
        )}
        {pages.sales && (
          <Link
            to="/sales"
            className="nav-link"
            activeProps={{ "aria-current": "page" }}
            activeOptions={{ includeSearch: false }}
          >
            <Icon name="pipeline" />
            <span className="flex-1">Sales</span>
          </Link>
        )}
        <Link to="/channels" className="nav-link" activeProps={{ "aria-current": "page" }}>
          <Icon name="channels" />
          <span className="flex-1">Channels</span>
          {unread > 0 && (
            <span
              className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-[var(--bw-on-accent)] tabular-nums"
              aria-label={`${unread} unread`}
            >
              {unread}
            </span>
          )}
        </Link>
        {pages.finance && (
          <Link to="/finance" className="nav-link" activeProps={{ "aria-current": "page" }}>
            <Icon name="money" />
            <span className="flex-1">Finance</span>
          </Link>
        )}
        {pages.documents && (
          <Link to="/documents" className="nav-link" activeProps={{ "aria-current": "page" }}>
            <Icon name="document" />
            <span className="flex-1">Documents</span>
          </Link>
        )}
        {pages.records && (
          <Link to="/records" className="nav-link" activeProps={{ "aria-current": "page" }}>
            <Icon name="records" />
            <span className="flex-1">Records</span>
          </Link>
        )}
        {pages.people && (
          <Link to="/people" className="nav-link" activeProps={{ "aria-current": "page" }}>
            <Icon name="people" />
            <span className="flex-1">People</span>
          </Link>
        )}
        {pages.settings && (
          <Link to="/settings" className="nav-link" activeProps={{ "aria-current": "page" }}>
            <Icon name="settings" />
            <span className="flex-1">Settings</span>
          </Link>
        )}
        <div className="mt-auto pt-4">
          <ProfileMenu userName={userName} workspaceName={workspaceName} onSignOut={signOut} />
        </div>
      </nav>
      <main className="flex min-w-0 flex-1 flex-col gap-5 px-1 pt-1 md:px-2 md:pt-2">
        <LiveContext value={live}>{children}</LiveContext>
      </main>
    </div>
  );
}

/** Below 768 px the sidebar gives way to this bar: the logo, and a menu with the workspace and sign-out. */
function CompactBar({
  workspaceName,
  userName,
  onSignOut,
}: {
  workspaceName: string;
  userName: string;
  onSignOut: () => Promise<void>;
}) {
  return (
    <header className="glass sticky top-4 z-10 flex items-center justify-between rounded-[20px] py-2 pr-2 pl-4 md:hidden">
      <Logo width={104} />
      <Menu>
        <MenuTrigger
          className="btn btn-glass btn-small max-w-[60vw] gap-2 pr-3 pl-1.5"
          aria-label={`${workspaceName}: workspace menu`}
        >
          <span className="grid size-7 flex-none place-items-center rounded-full bg-ink text-[11px] font-semibold text-on-ink">
            {initials(workspaceName)}
          </span>
          <span className="truncate">{workspaceName}</span>
          <Icon name="more" size={18} />
        </MenuTrigger>
        <MenuContent
          side="bottom"
          align="end"
          sideOffset={8}
          collisionPadding={16}
          className="glass glass-card z-20 min-w-[220px] !bg-[var(--bw-glass-solid)] p-1.5"
        >
          <MenuGroup>
            <MenuGroupLabel className="px-3 pt-2 pb-1.5">
              <span className="block truncate text-sm font-semibold">{workspaceName}</span>
              <span className="block truncate text-[13px] text-muted">{userName}</span>
            </MenuGroupLabel>
            <MenuItem className="menu-item" value="sign-out" onSelect={onSignOut}>
              <Icon name="signOut" size={16} />
              Sign out
            </MenuItem>
          </MenuGroup>
        </MenuContent>
      </Menu>
    </header>
  );
}

/** The member's own menu at the foot of the sidebar: who is signed in, and signing out. */
function ProfileMenu({
  userName,
  workspaceName,
  onSignOut,
}: {
  userName: string;
  workspaceName: string;
  onSignOut: () => Promise<void>;
}) {
  return (
    <Menu>
      <MenuTrigger
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-[12px] border-0 bg-transparent p-2 text-left font-[inherit] text-ink hover:bg-[rgb(var(--bw-fg-rgb)/0.06)] focus-visible:shadow-[var(--bw-focus)] focus-visible:outline-none"
        aria-label={`${userName}: profile menu`}
      >
        <span className="grid size-8 flex-none place-items-center rounded-full bg-ink text-[11px] font-semibold text-on-ink">
          {initials(userName)}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{userName}</span>
        <Icon name="more" size={16} />
      </MenuTrigger>
      <MenuContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={16}
        className="glass glass-card z-20 min-w-[228px] !bg-[var(--bw-glass-solid)] p-1.5"
      >
        <MenuGroup>
          <MenuGroupLabel className="px-3 pt-2 pb-1.5">
            <span className="block truncate text-sm font-semibold">{userName}</span>
            <span className="block truncate text-[13px] text-muted">{workspaceName}</span>
          </MenuGroupLabel>
          <MenuItem className="menu-item" value="sign-out" onSelect={onSignOut}>
            <Icon name="signOut" size={16} />
            Sign out
          </MenuItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
