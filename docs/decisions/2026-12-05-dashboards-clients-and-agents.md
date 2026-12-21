# Dashboards, clients and agents, decided 2026-12-05

After using version 2 with Kryft's real data loaded, Hammad found the interface cramped: every module shared one sidebar, and dozens of projects for a single client sat in one long list. Basewyse exists so that an agency stops depending on separate repositories worked through AI agents, so agents must be first-class users of the app. These decisions came from a question-by-question review of that direction. Nothing here is built yet.

## Workspace

- **No workspace switcher.** Basewyse is for small agencies, and one workspace covers everything an agency does. The first sign-in on an install creates the workspace.
- **Workspaces stay in the data model**, invisible in the interface. Row-level security depends on them, and a hosted Basewyse would hold many agencies.

## Dashboards

- **A dashboard is fully custom:** a name, its own sidebar, and a home page of widgets.
  - The sidebar is an ordered list of pages from any module, saved filtered views (for example "a client's open productions") and links.
  - The home page is a grid of widgets: KPI tiles, charts, lists, the Inbox.
- **Permissions still apply.** A dashboard never shows its viewer more than their roles allow, whoever built it.
- **Presets ship with Basewyse** and are copied into each workspace: Work, Clients, Sales, Finance, Production, Contracts & records, and Admin (people, roles, settings).
- **Who builds them:** members with `dashboards.manage` edit dashboards and publish them to roles, with a default dashboard per role. Anyone can also make personal dashboards.
- **Web navigation:** top left shows the agency's logo and name, then the dashboard switcher; the sidebar below belongs to the chosen dashboard.
- **Phone navigation:** the header holds the dashboard switcher, and the floating tab bar shows the dashboard's first four sidebar items plus More. This replaces the phone's fixed four tabs.

## Clients, programmes and projects

- **Client → optional Programme → Project.** A programme groups a client's work, such as a retainer or a framework agreement. A project can sit directly under a client.
- **Contracts, invoices and chat can attach to a programme** as well as to a project.
- **The client page is the home for a client:** its programmes and projects grouped by status, plus documents, invoices, contacts and chat.
- **The portal uses the same grouping.** A client contact's access can be limited to some programmes.

## Agents

- **Personal agents** belong to one member, shown as "Hammad's agent · laptop". They never hold more permissions than their owner, and the owner can narrow them.
- **Workspace agents** hold roles and name an accountable member who set them up and can pause them, shown as "Kryft agent · Bookkeeping (set up by Hammad)". Members with `agents.manage` create them.
- **One API and one token type, three ways in:**
  - a `basewyse` CLI, published on npm and built from the same API client as the web app. `basewyse login <url>` opens the browser; the member approves, which creates the agent and its token. The token is kept in the system keychain. A native binary may follow.
  - an MCP server built into the app at `/mcp`, using the same agent tokens.
  - skills shipped in the repository that teach agents the agency's workflows through the CLI.
- **Guides:** an agency's own rules and playbooks become versioned Markdown pages in the app, editable by members with permission. Agents read them through MCP and `basewyse guides`, and the shipped skills tell agents to read the relevant guide before acting. This replaces rules kept in repository files.

## Attribution and approvals

- **Every record shows who created it and who last changed it,** human or agent, and for an agent, whose agent it is. Each record keeps an activity history, and agents get a distinct chip.
- **Agents act directly on routine work.** These actions become requests that the agent's human approves in their Inbox:
  - sending anything to a client, and changing anything a client sees (portal tasks, client chat, shared files);
  - signing, where approving means the human signs;
  - posting or reversing ledger entries;
  - paying;
  - deleting.

## Open source and paid

- **AGPL core:** the CLI, the MCP server, the skills, personal agents, and the preset dashboards.
- **`ee/`:** workspace agents, and custom or shared dashboards.
- [ADR 0004](../adr/0004-agpl-core-paid-features-in-ee.md) is amended to match.

## Open points

- ADR 0004 lists the audit log as a paid feature. Per-record attribution and activity history above are needed for safe agent use; whether the workspace-wide audit log view stays in `ee/` is still to decide.
- How Kryft's existing studio productions group into programmes is to be worked out from the studio repository's structure when the importer is updated.
