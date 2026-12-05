import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import type { ApiClient } from "@basewyse/api/client";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { createContext, use, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { authClient } from "#/lib/auth-client.ts";
import { dashboardForPath, dashboardsFor, isCurrent } from "#/lib/dashboards.ts";
import type { Dashboard, DashboardPage } from "#/lib/dashboards.ts";
import { useLive } from "#/lib/live.ts";
import type { LiveState } from "#/lib/live.ts";
import { orpc } from "#/lib/orpc.ts";

type InboxData = Awaited<ReturnType<ApiClient["inbox"]["list"]>>;

import { Icon } from "./icons.tsx";
import { Toaster } from "./toaster.tsx";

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
  const navigate = useNavigate();
  const router = useRouter();
  const live = useLive();
  const inbox = useQuery(orpc.inbox.list.queryOptions());
  const channels = useQuery(orpc.channel.list.queryOptions());
  const unread = (channels.data?.channels ?? []).reduce((sum, one) => sum + one.unreadCount, 0);
  const counts = { inbox: inbox.data ? inboxCount(inbox.data) : undefined, unread };

  const { pathname, tab } = useRouterState({
    select: (state) => ({
      pathname: state.location.pathname,
      tab: (state.location.search as { tab?: string }).tab,
    }),
  });
  const dashboards = useMemo(() => dashboardsFor(permissions), [permissions]);
  // The dashboard the member last chose, kept on this device. Read after the first render, so the
  // server's page and the browser's first render agree.
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    setChosen(localStorage.getItem(DASHBOARD_KEY));
  }, []);
  const dashboard = dashboardForPath(dashboards, chosen, pathname, tab);
  const choose = (key: string) => {
    const next = dashboards.find((one) => one.key === key);
    if (!next) {
      return;
    }
    localStorage.setItem(DASHBOARD_KEY, key);
    setChosen(key);
    const first = next.pages[0];
    if (!next.pages.some((page) => isCurrent(page, pathname, tab)) && first) {
      router.history.push(hrefOf(first));
    }
  };

  // The compact nav scrolls sideways: keep the page it is on in view.
  const compactNav = useRef<HTMLElement>(null);
  useEffect(() => {
    compactNav.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname, tab]);
  const signOut = async () => {
    await authClient.signOut();
    await navigate({ to: "/sign-in" });
  };

  return (
    <div className="flex min-h-dvh flex-col gap-4 p-4 md:flex-row">
      <CompactBar workspaceName={workspaceName} userName={userName} onSignOut={signOut} />
      <div className="flex items-center gap-2 md:hidden">
        {dashboard && (
          <DashboardSwitcher dashboards={dashboards} current={dashboard} onChoose={choose} />
        )}
        <nav
          ref={compactNav}
          aria-label={dashboard ? `${dashboard.name} dashboard` : "Main"}
          className="glass flex min-w-0 flex-1 gap-1 overflow-x-auto rounded-[14px] p-1 [scrollbar-width:none]"
        >
          {dashboard?.pages.map((page) => (
            <NavItem
              key={hrefOf(page)}
              page={page}
              current={isCurrent(page, pathname, tab)}
              count={page.count ? counts[page.count] : undefined}
              compact
            />
          ))}
        </nav>
      </div>
      <nav
        aria-label={dashboard ? `${dashboard.name} dashboard` : "Main"}
        className="glass glass-panel sticky top-4 hidden h-[calc(100dvh-2rem)] w-[252px] flex-none flex-col gap-0.5 px-2.5 py-3 md:flex"
      >
        <div className="flex items-center gap-2.5 px-2 pt-1.5 pb-3">
          <span className="grid size-[30px] flex-none place-items-center rounded-[10px] bg-accent text-xs font-bold text-on-accent">
            {initials(workspaceName)}
          </span>
          <span className="truncate text-[15px] font-semibold tracking-[-0.01em]">
            {workspaceName}
          </span>
        </div>
        {dashboard && (
          <DashboardSwitcher dashboards={dashboards} current={dashboard} onChoose={choose} />
        )}
        <div className="h-2" />
        {dashboard?.pages.map((page) => (
          <NavItem
            key={hrefOf(page)}
            page={page}
            current={isCurrent(page, pathname, tab)}
            count={page.count ? counts[page.count] : undefined}
          />
        ))}
        <div className="mt-auto pt-4">
          <ProfileMenu userName={userName} workspaceName={workspaceName} onSignOut={signOut} />
        </div>
      </nav>
      <main className="flex min-w-0 flex-1 flex-col gap-5 px-1 pt-1 md:px-2 md:pt-2">
        <LiveContext value={live}>{children}</LiveContext>
      </main>
      <Toaster />
    </div>
  );
}

const DASHBOARD_KEY = "basewyse.dashboard";

const hrefOf = (page: DashboardPage) => (page.tab ? `${page.to}?tab=${page.tab}` : page.to);

/** Everything in the Inbox's "Needs you", for the count beside it. */
function inboxCount(data: InboxData) {
  return (
    data.items.length +
    data.deals.length +
    data.mentions.length +
    data.invoices.length +
    data.reviews.length +
    data.briefs.length +
    data.approvals.length +
    data.signatures.length
  );
}

/** One page in a dashboard's sidebar. A plain link, so it opens in a new tab as links do. */
function NavItem({
  page,
  current,
  count,
  compact,
}: {
  page: DashboardPage;
  current: boolean;
  count: number | undefined;
  compact?: boolean;
}) {
  const router = useRouter();
  const href = hrefOf(page);
  return (
    <a
      href={href}
      aria-current={current ? "page" : undefined}
      className={compact ? "nav-link !h-9 flex-none !px-3.5 whitespace-nowrap" : "nav-link"}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) {
          return;
        }
        event.preventDefault();
        router.history.push(href);
      }}
    >
      {!compact && <Icon name={page.icon} />}
      <span className={compact ? undefined : "flex-1"}>{page.label}</span>
      {count !== undefined &&
        count > 0 &&
        (page.count === "unread" ? (
          <span
            className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-on-accent tabular-nums"
            aria-label={`${count} unread`}
          >
            {count}
          </span>
        ) : (
          <span className="text-xs text-muted tabular-nums">{count}</span>
        ))}
    </a>
  );
}

/** Switches between the dashboards the member may use. Each has its own sidebar. */
function DashboardSwitcher({
  dashboards,
  current,
  onChoose,
}: {
  dashboards: ReadonlyArray<Dashboard>;
  current: Dashboard;
  onChoose: (key: string) => void;
}) {
  return (
    <Menu>
      <MenuTrigger
        className="flex flex-none cursor-pointer items-center gap-2.5 rounded-[12px] border border-[var(--bw-glass-border)] bg-[var(--bw-glass-strong)] p-1.5 pr-2.5 text-left font-[inherit] text-ink shadow-[var(--bw-control-shadow)] focus-visible:shadow-[var(--bw-focus)] focus-visible:outline-none md:w-full"
        aria-label={`Dashboard: ${current.name}. Switch dashboard`}
      >
        <span className="grid size-7 flex-none place-items-center rounded-[8px] bg-accent text-on-accent">
          <Icon name={current.icon} size={15} />
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="hidden text-[11px] text-muted md:block">Dashboard</span>
          <span className="block truncate text-sm font-semibold">{current.name}</span>
        </span>
        <Icon name="chevron" size={14} />
      </MenuTrigger>
      <MenuContent
        side="bottom"
        align="start"
        sideOffset={6}
        collisionPadding={16}
        className="glass glass-card z-20 min-w-[248px] !bg-[var(--bw-glass-solid)] p-1.5"
      >
        <MenuGroup>
          <MenuGroupLabel className="px-3 pt-2 pb-1 text-[11px] font-semibold text-muted">
            Dashboards
          </MenuGroupLabel>
          {dashboards.map((one) => (
            <MenuItem
              key={one.key}
              className="menu-item"
              value={one.key}
              onSelect={() => onChoose(one.key)}
            >
              <Icon name={one.icon} size={16} />
              <span className="flex-1">{one.name}</span>
              {one.key === current.key && <Icon name="check" size={15} />}
            </MenuItem>
          ))}
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

/** Below 768 px the sidebar gives way to this bar: the agency, and the member's own menu. */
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
    <header className="glass sticky top-4 z-10 flex items-center gap-2.5 rounded-[20px] py-2 pr-2 pl-2.5 md:hidden">
      <span className="grid size-8 flex-none place-items-center rounded-[10px] bg-accent text-xs font-bold text-on-accent">
        {initials(workspaceName)}
      </span>
      <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{workspaceName}</span>
      <div className="w-auto">
        <ProfileMenu
          userName={userName}
          workspaceName={workspaceName}
          onSignOut={onSignOut}
          compact
        />
      </div>
    </header>
  );
}

/** The member's own menu at the foot of the sidebar: who is signed in, and signing out. */
function ProfileMenu({
  userName,
  workspaceName,
  onSignOut,
  compact,
}: {
  userName: string;
  workspaceName: string;
  onSignOut: () => Promise<void>;
  /** Just the avatar, for the compact bar. */
  compact?: boolean;
}) {
  return (
    <Menu>
      <MenuTrigger
        className="flex cursor-pointer items-center gap-2.5 [&:not(:only-child)]:w-full rounded-[12px] border-0 bg-transparent p-2 text-left font-[inherit] text-ink hover:bg-[rgb(var(--bw-fg-rgb)/0.06)] focus-visible:shadow-[var(--bw-focus)] focus-visible:outline-none"
        aria-label={`${userName}: profile menu`}
      >
        <span className="grid size-8 flex-none place-items-center rounded-full bg-ink text-[11px] font-semibold text-on-ink">
          {initials(userName)}
        </span>
        {!compact && (
          <>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{userName}</span>
            <Icon name="more" size={16} />
          </>
        )}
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
