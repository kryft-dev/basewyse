# Basewyse

The open-source app small agencies run on: sales, projects, chat, money and a client portal. Built by Kryft. This repo is **public**: never commit secrets, client data, or anything from Kryft's private repos.

## Layout

```
apps/app        the product: TanStack Start, built by Nitro into the Docker image
apps/site       the marketing site for basewyse.com, never shipped to self-hosters
apps/mobile     the phone app: Expo with Expo Router, Android and iOS, no web target
packages/db     Drizzle schema, migrations and row-level security, plain Postgres
packages/auth   Better Auth: magic-link sign-in, workspaces, sessions in Valkey
packages/api    the oRPC procedures (the one API), realtime event types, API tests
ee/             paid features under the commercial licence in ee/LICENSE, not the AGPL
docs/adr/       decisions, read the ones that touch your area before changing it
docs/api.md     how clients sign in and call the API and the realtime socket
docs/database-roles.md  the Postgres roles: owner for migrations, basewyse_server for the app
CONTEXT.md      the glossary, use its words in code, UI and issues
```

## Rules

- **Licence boundary:** AGPL code never imports from `ee/`. `ee/` plugs into extension points the core exposes. See `docs/adr/0004-agpl-core-paid-features-in-ee.md`.
- **One API:** reads and writes go through oRPC procedures, which the web app, the phone app and the public API all share. See `docs/adr/0007-orpc-is-the-one-api.md`.
- **Portable:** no vendor-only runtime features. Neon is just a Postgres connection string, Valkey can be swapped for Redis, files go to any S3-compatible store. See `docs/adr/0005-one-docker-image-on-node-and-postgres.md`.
- **Tenancy:** every table carries `workspace_id`, and row-level security backs it up. Workspace queries run through `withWorkspace` (`packages/db/src/index.ts`) as the `basewyse_app` role. A new workspace table needs a policy in its schema (`inWorkspace` in `packages/db/src/schema/rls.ts`) and a grant to `basewyse_app` in its migration (see `packages/db/migrations/0004_projects.sql`). The app server connects as `basewyse_server`, never the owner: see `docs/database-roles.md`.
- **Design:** Liquid Glass on web, Android and iOS, rounded corners everywhere, no sharp corners. Logo rules are in `design/logo/README.md`. See `docs/adr/0013-liquid-glass-on-every-platform.md`.
- **Phone app:** read `apps/mobile/AGENTS.md` first. Add Expo packages with `npx expo install`, not `vp add`, so versions match the SDK.

## Commands

```sh
vp install                     # install everything
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres valkey mailpit
                               # Postgres :55432, Valkey :56379, Mailpit :58025 (SMTP :51025) for dev and tests
vp run @basewyse/db#migrate    # apply migrations; dev settings live in apps/app/.env.local (see apps/app/.env.example)
vp run @basewyse/db#generate   # new migration from a schema change (drizzle-kit)
vp run dev                     # web app on http://localhost:3000
vp run @basewyse/site#dev      # marketing site on http://localhost:3001
vp run @basewyse/mobile#dev    # Expo dev server for the phone app
vp check                       # format, lint and type check
vp run -r test                 # API tests, against the dev Postgres and Valkey from apps/app/.env.local
vp run -r build                # build every package
vp run @basewyse/api#smoke     # end-to-end check of a running stack: sign-in via Mailpit, tasks, the socket
docker compose up -d           # the full stack, built from this checkout every time: app, Postgres, Valkey; mail via SMTP_* in .env (copy .env.example first)
                               # add -f docker-compose.yml -f docker-compose.dev.yml to catch mail in Mailpit instead
                               # or -f docker-compose.yml -f docker-compose.external-postgres.yml for Neon or any other Postgres
```

## Agent skills

### Issue tracker

GitHub Issues via `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default triage vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: the glossary is `CONTEXT.md` and decisions are in `docs/adr/`. See `docs/agents/domain.md`.

<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->
