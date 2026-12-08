// The app shell (docs/ux/README.md section 4): a coloured field lit by the current dashboard, a
// clear-glass sidebar (the agency and dashboard switcher, Search and New, Inbox and My work, the
// dashboard's pages, Pinned, the profile menu), and the frosted main pane with the page header.
// On a phone the sidebar becomes a sheet, the header holds the switcher, and a floating tab bar
// shows the dashboard's first pages and More (section 10).
import { useQuery } from "@tanstack/react-query";
import { useMatches, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { createContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

import { authClient } from "#/lib/auth-client.ts";
import { openCommandMenu, shortcutsSheet } from "#/lib/command.ts";
import {
  dashboardsFor,
  goTargets,
  hrefOf,
  otherPagesFor,
  PERSONAL_PAGES,
  placeLocation,
} from "#/lib/dashboards.ts";
import type { Dashboard, DashboardKey, NavPage } from "#/lib/dashboards.ts";
import { deviceValue } from "#/lib/device.ts";
import { installKeyboard, useKeys } from "#/lib/keys/index.ts";
import type { KeyBinding } from "#/lib/keys/index.ts";
import { useLive } from "#/lib/live.ts";
import type { LiveState } from "#/lib/live.ts";
import { useNeedsYouCount } from "#/lib/inbox.ts";
import { orpc } from "#/lib/orpc.ts";
import { isPinned, pinLetters, pins, togglePin } from "#/lib/pins.ts";
import { themeChoice } from "#/lib/theme.ts";
import { IconButton } from "#/ui/button.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { MenuButton, OverlayHost } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { NavItem } from "#/ui/nav-item.tsx";
import { pageHeaders, PaneContext, peeksOpen, Sheet } from "#/ui/pane.tsx";
import { Avatar } from "#/ui/people.tsx";
import { Thread } from "#/ui/thread.tsx";
import type { ThreadStepData } from "#/ui/thread.tsx";
import { toast, ToastHost } from "#/ui/toast.tsx";
import { HrefLink } from "#/ui/href-link.tsx";

import { CommandMenu } from "./command-menu.tsx";
import { ShortcutsSheet } from "./shortcuts-sheet.tsx";

/** The dashboard last chosen on this device. */
const chosenDashboard = deviceValue<DashboardKey | null>(
  "dashboard",
  z.enum(["work", "finance", "sales", "production"]).nullable(),
  null,
);
const sidebarCollapsed = deviceValue("sidebarCollapsed", z.boolean(), false);

function useMedia(query: string) {
  return useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** The current page's title, from <title>, without " · Basewyse". */
function useDocumentTitle(key: string) {
  const [title, setTitle] = useState("");
  useEffect(() => {
    const read = () => setTitle(document.title.replace(/\s*·\s*Basewyse$/, ""));
    read();
    const timer = setTimeout(read, 60);
    return () => clearTimeout(timer);
  }, [key]);
  return title;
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
  const router = useRouter();
  const navigate = useNavigate();
  const live = useLive();
  const phone = useMedia("(max-width: 767px)");
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const href = useRouterState({ select: (state) => state.location.href });
  const tab = useRouterState({
    select: (state): string | undefined => {
      const search: unknown = state.location.search;
      return typeof search === "object" &&
        search !== null &&
        "tab" in search &&
        typeof search.tab === "string"
        ? search.tab
        : undefined;
    },
  });
  const matches = useMatches();
  const staticData = matches.at(-1)?.staticData ?? {};
  const declared = [...matches].reverse().find((match) => match.staticData?.dashboard)
    ?.staticData?.dashboard;
  const bare = staticData.pane === "bare";

  const dashboards = useMemo(() => dashboardsFor(permissions), [permissions]);
  const other = useMemo(() => otherPagesFor(permissions), [permissions]);
  const chosen = chosenDashboard.use();
  const place = placeLocation(
    dashboards,
    chosen,
    pathname,
    typeof tab === "string" ? tab : undefined,
    declared,
  );
  const dashboard = place.dashboard;
  // Opening a page of another dashboard switches the sidebar to it.
  useEffect(() => {
    if (place.field !== "neutral" && dashboard && dashboard.key !== chosen) {
      chosenDashboard.set(dashboard.key);
    }
  }, [place.field, dashboard, chosen]);

  const collapsed = sidebarCollapsed.use();
  // The More sheet belongs to the page it was opened on: navigating away closes it.
  const [moreOpenOn, setMoreOpenOn] = useState<string | null>(null);
  const moreOpen = moreOpenOn === pathname;
  const pinList = pins.use();
  const letters = pinLetters(pinList);
  const title = useDocumentTitle(href);
  const headerCount = pageHeaders.use();
  const peeking = peeksOpen.use() > 0;
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => ({ header, layer }), [header, layer]);

  useEffect(() => installKeyboard(), []);

  // Counts: the Inbox's is bold for what needs you; My work's and Channels' are quiet.
  const inbox = useQuery(orpc.inbox.list.queryOptions());
  // What is done or snoozed on this device is left out, as the Inbox leaves it out.
  const needsYou = useNeedsYouCount(inbox.data);
  const work = useQuery(orpc.myWork.list.queryOptions());
  const myWorkCount = work.data?.groups.reduce((sum, group) => sum + group.tasks.length, 0);
  const channels = useQuery(orpc.channel.list.queryOptions());
  const unread = (channels.data?.channels ?? []).reduce((sum, one) => sum + one.unreadCount, 0);
  const countOf = (page: NavPage) =>
    page.id === "inbox"
      ? needsYou
      : page.id === "my-work"
        ? myWorkCount
        : page.id === "channels"
          ? unread
          : undefined;

  const signOut = async () => {
    await authClient.signOut();
    await navigate({ to: "/sign-in" });
  };

  const switchTo = (next: Dashboard) => {
    chosenDashboard.set(next.key);
    const first = next.pages[0];
    if (first) {
      void router.navigate({ href: hrefOf(first) });
    }
  };

  const currentPin = { href, label: title || place.page?.label || "This page" };
  const pinned = isPinned(pinList, href);

  // ---- Keys that work everywhere ----
  const go = (page: NavPage) => () => void router.navigate({ href: hrefOf(page) });
  const bindings: Array<KeyBinding> = [
    {
      id: "command.open",
      keys: "mod+k",
      title: "Command menu",
      group: "General",
      scope: "global",
      command: false,
      run: () => openCommandMenu("all"),
    },
    {
      id: "search.open",
      keys: "/",
      title: "Search",
      group: "General",
      scope: "global",
      command: false,
      run: () => openCommandMenu("search"),
    },
    {
      id: "create.open",
      keys: "c",
      title: "New…",
      group: "General",
      scope: "global",
      command: false,
      run: () => openCommandMenu("create"),
    },
    {
      id: "shortcuts.open",
      keys: "?",
      title: "Keyboard shortcuts",
      group: "General",
      scope: "global",
      icon: <Glyph name="keyboard" />,
      run: () => shortcutsSheet.set(true),
    },
    {
      id: "sidebar.toggle",
      keys: "[",
      title: collapsed ? "Show sidebar" : "Hide sidebar",
      group: "General",
      scope: "global",
      icon: <Glyph name="sidebar" />,
      run: () => sidebarCollapsed.set((value) => !value),
    },
    {
      id: "pin.toggle",
      keys: "alt+f",
      title: pinned ? "Unpin this page" : "Pin this page to the sidebar",
      group: "General",
      scope: "global",
      icon: <Glyph name="star" />,
      keywords: ["star", "favourite"],
      run: () => {
        const now = togglePin(currentPin);
        toast(now ? `Pinned ${currentPin.label}` : `Unpinned ${currentPin.label}`);
      },
    },
    ...goTargets(permissions).map((page): KeyBinding => ({
      id: `go.${page.id}`,
      keys: `g ${page.go}`,
      title: `Go to ${page.label}`,
      group: "Navigation",
      scope: "global",
      command: false,
      run: go(page),
    })),
    ...pinList.map((pin): KeyBinding => ({
      id: `pin.open.${pin.href}`,
      keys: letters.get(pin.href) ? `o ${letters.get(pin.href)}` : undefined,
      title: `Open ${pin.label}`,
      group: "Navigation",
      scope: "global",
      icon: <Glyph name="star" />,
      run: () => void router.navigate({ href: pin.href }),
    })),
    ...dashboards.map((one): KeyBinding => ({
      id: `dashboard.${one.key}`,
      title: `Switch to the ${one.name} dashboard`,
      group: "Navigation",
      scope: "global",
      icon: <Glyph name={one.icon} />,
      keywords: ["dashboard", one.name],
      run: () => switchTo(one),
    })),
    ...(["system", "light", "dark"] as const).map((choice): KeyBinding => ({
      id: `theme.${choice}`,
      title: choice === "system" ? "Match the system theme" : `Switch to ${choice} theme`,
      group: "General",
      scope: "global",
      icon: <Glyph name={choice === "system" ? "system" : choice === "light" ? "sun" : "moon"} />,
      keywords: ["appearance", "mode", choice === "system" ? "auto" : choice],
      run: () => themeChoice.set(choice),
    })),
    {
      id: "session.sign-out",
      title: "Sign out",
      group: "General",
      scope: "global",
      icon: <Glyph name="signOut" />,
      run: () => void signOut(),
    },
    // New… (C): where each kind is made today. Pages with their own C override it.
    ...(
      [
        { id: "task", label: "New task", to: "/my-work", icon: "task", needs: [] },
        {
          id: "project",
          label: "New project",
          to: "/projects",
          icon: "project",
          needs: ["project.create"],
        },
        {
          id: "deal",
          label: "New deal",
          to: "/sales/pipeline?new=1",
          icon: "deal",
          needs: ["deal.manage.own"],
        },
        {
          id: "lead",
          label: "New lead",
          to: "/sales/leads?new=1",
          icon: "lead",
          needs: ["lead.manage.own"],
        },
        {
          id: "invoice",
          label: "New invoice",
          to: "/finance/invoices?new=1",
          icon: "invoice",
          needs: ["invoice.create"],
        },
        {
          id: "document",
          label: "New document",
          to: "/documents",
          icon: "document",
          needs: ["document.create", "proposal.create"],
        },
      ] as const
    ).flatMap((one): Array<KeyBinding> =>
      one.needs.length === 0 || one.needs.some((need: string) => permissions.includes(need))
        ? [
            {
              id: `create.${one.id}`,
              title: one.label,
              group: "Create",
              scope: "global",
              icon: <Glyph name={one.icon} />,
              run: () => void router.navigate({ href: one.to }),
            },
          ]
        : [],
    ),
  ];
  useKeys(bindings);

  // ---- The default header for pages that do not draw their own ----
  const steps: Array<ThreadStepData> = [];
  const parentPage = place.page;
  if (place.field !== "neutral" && dashboard) {
    steps.push({
      label: dashboard.name,
      icon: <Glyph name={dashboard.icon} />,
      siblings: dashboard.pages.map((page) => ({
        id: page.id,
        label: page.label,
        href: hrefOf(page),
        icon: <Glyph name={page.icon} />,
        current: page.id === parentPage?.id,
      })),
    });
  }
  if (parentPage) {
    const onIt = pathname === parentPage.to;
    steps.push({
      label: parentPage.label,
      icon: <Glyph name={parentPage.icon} />,
      href: hrefOf(parentPage),
      current: onIt,
    });
    if (!onIt && title) {
      steps.push({ label: title, current: true });
    }
  } else if (title) {
    steps.push({ label: title, current: true });
  }
  const showDefaultHeader = !bare && headerCount === 0;

  const sidebar = (
    <Sidebar
      workspaceName={workspaceName}
      userName={userName}
      dashboards={dashboards}
      dashboard={dashboard}
      place={place}
      countOf={countOf}
      needsYou={needsYou}
      pinList={pinList}
      letters={letters}
      href={href}
      live={live}
      other={other}
      onSwitch={switchTo}
      onSignOut={() => void signOut()}
      collapsed={!phone && collapsed}
    />
  );

  const tabPages = [...PERSONAL_PAGES, ...(dashboard?.pages ?? [])].slice(0, 4);

  return (
    <LiveContext value={live}>
      <div className="bw-field flex h-dvh overflow-hidden" data-field={place.field}>
        {!phone && sidebar}
        <div className="flex min-w-0 flex-1 flex-col">
          {phone && (
            <div className="flex h-14 flex-none items-center gap-2 px-3">
              <DashboardSwitcher
                workspaceName={workspaceName}
                dashboards={dashboards}
                dashboard={dashboard}
                onSwitch={switchTo}
              />
              <span className="flex-1" />
              <IconButton
                icon="search"
                label="Search"
                keys="/"
                onClick={() => openCommandMenu("search")}
              />
              <IconButton
                icon="compose"
                label="New"
                keys="c"
                onClick={() => openCommandMenu("create")}
              />
            </div>
          )}
          <main
            className="bw-pane"
            data-alone={!phone && collapsed ? true : undefined}
            data-peek={peeking ? true : undefined}
            aria-label="Page"
          >
            <PaneContext value={slots}>
              <div className="bw-header" ref={setHeader}>
                {!phone && collapsed && (
                  <IconButton
                    icon="sidebar"
                    label="Show sidebar"
                    keys="["
                    onClick={() => sidebarCollapsed.set(false)}
                  />
                )}
                {showDefaultHeader && steps.length > 0 && <Thread steps={steps} />}
              </div>
              <div className="bw-scroll" data-scroll-restoration-id="pane">
                {bare ? children : <div className="bw-legacy">{children}</div>}
              </div>
              <div className="bw-pane-layer" ref={setLayer} />
            </PaneContext>
          </main>
          {phone && (
            <nav className="bw-tabbar bw-float" aria-label={dashboard?.name ?? "Pages"}>
              {tabPages.map((page) => (
                <HrefLink
                  key={page.id}
                  href={hrefOf(page)}
                  className="bw-tab"
                  data-state={page.id === place.page?.id ? "active" : undefined}
                  aria-current={page.id === place.page?.id ? "page" : undefined}
                >
                  <Glyph name={page.icon} />
                  {page.label}
                </HrefLink>
              ))}
              <button
                type="button"
                className="bw-tab"
                onClick={() => setMoreOpenOn(pathname)}
                aria-haspopup="dialog"
              >
                <Glyph name="more" />
                More
              </button>
            </nav>
          )}
        </div>
        {phone && moreOpen && (
          <Sheet onClose={() => setMoreOpenOn(null)} label="All pages">
            {sidebar}
          </Sheet>
        )}
        <OverlayHost />
        <CommandMenu
          dashboards={dashboards}
          personal={PERSONAL_PAGES}
          other={other}
          permissions={permissions}
          workspaceName={workspaceName}
        />
        <ShortcutsSheet />
        <ToastHost />
      </div>
    </LiveContext>
  );
}

/** Whether the realtime socket is up. Pages read it to say "Reconnecting…" where it matters. */
export const LiveContext = createContext<LiveState>("connecting");

function AgencyMark({ name }: { name: string }) {
  const brand = useQuery({ ...orpc.workspace.brand.queryOptions(), staleTime: 5 * 60_000 });
  const logo = brand.data?.logo;
  return logo ? (
    <img src={logo} alt="" className="bw-logo object-cover" />
  ) : (
    <span className="bw-logo" aria-hidden="true">
      {name.trim()[0]?.toLowerCase() ?? "b"}
    </span>
  );
}

function DashboardSwitcher({
  workspaceName,
  dashboards,
  dashboard,
  onSwitch,
}: {
  workspaceName: string;
  dashboards: ReadonlyArray<Dashboard>;
  dashboard: Dashboard | undefined;
  onSwitch: (dashboard: Dashboard) => void;
}) {
  const entries: Array<MenuEntry> = [
    { kind: "label", id: "label", label: "Dashboards" },
    ...dashboards.map((one) => ({
      id: one.key,
      label: one.name,
      icon: <Glyph name={one.icon} />,
      checked: one.key === dashboard?.key,
      onSelect: () => onSwitch(one),
    })),
  ];
  return (
    <MenuButton
      entries={entries}
      className="bw-switcher"
      label={`${workspaceName}, ${dashboard?.name ?? ""} dashboard: switch dashboard`}
    >
      <AgencyMark name={workspaceName} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-base leading-[1.05]">
        <b className="truncate font-semibold">{workspaceName}</b>
        <span className="truncate text-xs text-muted">{dashboard?.name}</span>
      </span>
      <Glyph name="chevronUpDown" size={13} className="text-faint" />
    </MenuButton>
  );
}

function Sidebar({
  workspaceName,
  userName,
  dashboards,
  dashboard,
  place,
  countOf,
  needsYou,
  pinList,
  letters,
  href,
  live,
  other,
  onSwitch,
  onSignOut,
  collapsed,
}: {
  workspaceName: string;
  userName: string;
  dashboards: ReadonlyArray<Dashboard>;
  dashboard: Dashboard | undefined;
  place: ReturnType<typeof placeLocation>;
  countOf: (page: NavPage) => number | undefined;
  needsYou: number | undefined;
  pinList: ReadonlyArray<{ href: string; label: string }>;
  letters: Map<string, string>;
  href: string;
  live: LiveState;
  other: ReadonlyArray<NavPage>;
  onSwitch: (dashboard: Dashboard) => void;
  onSignOut: () => void;
  collapsed: boolean;
}) {
  const theme = themeChoice.use();
  // "offline" comes only after the socket was up once (useLive), so never on first load.
  const offline = live === "offline";
  const router = useRouter();
  const isOn = (page: NavPage) => page.id === place.page?.id;

  const profile: Array<MenuEntry> = [
    { kind: "label", id: "theme-label", label: "Theme" },
    ...(["system", "light", "dark"] as const).map((choice) => ({
      id: `theme-${choice}`,
      label: choice === "system" ? "System" : choice === "light" ? "Light" : "Dark",
      icon: <Glyph name={choice === "system" ? "system" : choice === "light" ? "sun" : "moon"} />,
      checked: theme === choice,
      onSelect: () => themeChoice.set(choice),
    })),
    { kind: "separator", id: "sep-1" },
    ...other.map((page) => ({
      id: page.id,
      label: page.label,
      icon: <Glyph name={page.icon} />,
      onSelect: () => void router.navigate({ href: hrefOf(page) }),
    })),
    {
      id: "shortcuts",
      label: "Keyboard shortcuts",
      icon: <Glyph name="keyboard" />,
      keys: "?",
      onSelect: () => shortcutsSheet.set(true),
    },
    { kind: "separator", id: "sep-2" },
    { id: "sign-out", label: "Sign out", icon: <Glyph name="signOut" />, onSelect: onSignOut },
  ];

  return (
    <aside
      className="bw-sidebar"
      data-collapsed={collapsed ? true : undefined}
      aria-label="Sidebar"
      aria-hidden={collapsed || undefined}
    >
      <div className="flex items-center gap-2 px-1.5 pt-1 pb-3.5">
        <DashboardSwitcher
          workspaceName={workspaceName}
          dashboards={dashboards}
          dashboard={dashboard}
          onSwitch={onSwitch}
        />
        <IconButton
          icon="search"
          label="Search"
          keys="/"
          onClick={() => openCommandMenu("search")}
        />
        <IconButton icon="compose" label="New" keys="c" onClick={() => openCommandMenu("create")} />
      </div>
      <nav aria-label="Personal" className="pb-1.5">
        {PERSONAL_PAGES.map((page) => (
          <NavItem
            key={page.id}
            href={hrefOf(page)}
            label={page.label}
            icon={page.icon}
            count={countOf(page)}
            strong={page.id === "inbox" && (needsYou ?? 0) > 0}
            active={isOn(page)}
            title={page.go ? `${page.label}  G ${page.go.toUpperCase()}` : undefined}
          />
        ))}
      </nav>
      {dashboard && (
        <>
          <div className="sec">{dashboard.name}</div>
          <nav aria-label={`${dashboard.name} pages`}>
            {dashboard.pages.map((page) => (
              <NavItem
                key={page.id}
                href={hrefOf(page)}
                label={page.label}
                icon={page.icon}
                count={countOf(page)}
                active={isOn(page)}
                title={page.go ? `${page.label}  G ${page.go.toUpperCase()}` : undefined}
              />
            ))}
          </nav>
        </>
      )}
      {pinList.length > 0 && (
        <>
          <div className="sec">Pinned</div>
          <nav aria-label="Pinned">
            {pinList.map((pin) => (
              <NavItem
                key={pin.href}
                href={pin.href}
                label={pin.label}
                icon="star"
                active={pin.href === href}
                title={
                  letters.get(pin.href)
                    ? `${pin.label}  O ${letters.get(pin.href)?.toUpperCase()}`
                    : pin.label
                }
              />
            ))}
          </nav>
        </>
      )}
      <div className="mt-auto pt-2">
        <MenuButton
          entries={profile}
          className="bw-nav w-full"
          label={`${userName}: profile menu`}
          placement="top-start"
        >
          <Avatar name={userName} size="lg" title={false} />
          <span className="l text-left">{userName}</span>
          {offline && (
            <span className="text-xs text-faint" role="status">
              Reconnecting…
            </span>
          )}
        </MenuButton>
      </div>
    </aside>
  );
}
