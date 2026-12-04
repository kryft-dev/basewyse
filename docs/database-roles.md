# Database roles

Basewyse uses three Postgres roles. The app server never connects as a superuser or as the owner of the tables, so a bug or a breach in the app cannot change the schema or get around row-level security.

| Role              | Who uses it                     | What it can do                                                                                                                                                             |
| ----------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the owner         | the migrator only               | Owns every table. Runs migrations. In the bundled Postgres it is `basewyse`, the superuser from `POSTGRES_USER`; on Neon it is the database's owner role.                  |
| `basewyse_server` | the app server (`DATABASE_URL`) | Signs in. Reads and writes Better Auth's tables (`user`, `account`, `workspace`, `membership`, `invitation`) and nothing else. No superuser, no `BYPASSRLS`, owns nothing. |
| `basewyse_app`    | every workspace query           | Cannot sign in. `withWorkspace` switches to it with `SET LOCAL ROLE`, and row-level security limits it to the workspace in `app.workspace_id`.                             |

So workspace data such as tasks, companies and projects is reachable only through `withWorkspace` (`packages/db/src/index.ts`). Querying `task` as `basewyse_server` directly fails with "permission denied".

## How the roles are made

- `basewyse_app` comes from migration `0000_app_role.sql`, and `basewyse_server` from `0003_server_role.sql`, both created only if missing, so they apply to existing databases as well as new ones. `basewyse_server` starts without `LOGIN`.
- The migrator (`packages/db/src/migrate.ts`, `migrate.mjs` in the image) connects with `MIGRATION_DATABASE_URL`, or `DATABASE_URL` if that is unset. After migrating, if `APP_DATABASE_PASSWORD` is set, it runs `ALTER ROLE basewyse_server WITH LOGIN PASSWORD …`. It does this on every run, so changing the password in `.env` and restarting is enough.
- `docker-compose.yml` runs the migrator as its own one-off `migrate` service with the owner's address. The `app` service starts only after it succeeds, connects as `basewyse_server`, and gets blank `POSTGRES_PASSWORD` and `MIGRATION_DATABASE_URL`, so the owner's password never reaches it.
- The image alone (`docker run`) still migrates before starting, as before, unless `SKIP_MIGRATIONS=1`. Give it `MIGRATION_DATABASE_URL` and `APP_DATABASE_PASSWORD` for that, or run `node migrate.mjs` separately.

## Setting it up

- **Bundled Postgres:** set `POSTGRES_PASSWORD` and `APP_DATABASE_PASSWORD` in `.env` (letters and digits, since it goes into a URL: `openssl rand -hex 32`). Existing installs need only the new `APP_DATABASE_PASSWORD`; the next `docker compose up -d` builds the current code, creates the role and switches the app to it.
- **Your own Postgres (Neon and others):** set `MIGRATION_DATABASE_URL` to the owner's address, `APP_DATABASE_PASSWORD`, and `DATABASE_URL=postgres://basewyse_server:<that password>@<host>/<db>`. The owner must be allowed to create roles (`CREATEROLE`). Nothing needs `BYPASSRLS`. On Neon, use the database's owner role (such as `neondb_owner`) and give the migrator Neon's direct address, not the `-pooler` one, since it holds a lock for the whole run, and add `?sslmode=require` to both addresses. Then start with the external-Postgres file, so the bundled Postgres never starts and nothing waits for it: `docker compose -f docker-compose.yml -f docker-compose.external-postgres.yml up -d`. Compose stops with a message if either address is missing, and `POSTGRES_PASSWORD` is not needed.
- **Development:** `apps/app/.env.local` may keep pointing `DATABASE_URL` at the owner, which is simpler. To run as production does, follow the commented lines in `apps/app/.env.example`.

## Client members

A client member's transaction also sets `app.client_company_id` to their company (`withWorkspace(db, workspaceId, fn, { client: true, clientCompanyId })`; a client with no company gets the nil UUID, which matches nothing). Every workspace table then has a RESTRICTIVE policy for `basewyse_app` on top of `inWorkspace`, so a row must pass both:

- `forClients(name, visible)` in `packages/db/src/schema/rls.ts`: the row is visible when `app.client_company_id` is unset (anyone who does the work) or `visible` holds. `notForClients(name)` hides the whole table from clients.
- Clients see their own company, its projects and their members, the client channels of those projects with their messages, reads and mentions, the company's sent invoices with their lines and payments, and the journal entries and lines behind those invoices (so paid and owed add up), and the ledger accounts that belong to their company or to none. Tasks, deals, invoice numbering, channel membership and invitations are hidden. `membership_client` shows them their own company's client members and everyone who is not a client, so names in a client channel resolve.

`packages/api/test/portal.test.ts` checks these policies with raw queries as a client, apart from the API's own checks.

`membership.company_id` and `invitation.company_id` reference `company`, but those foreign keys are written by hand at the end of `0010_portal.sql` rather than in the schema: declaring them would make `auth.ts` and `project.ts` import each other. Keep them when regenerating migrations.

## Staff

A staff member's transaction (someone who does the work but is neither an owner nor an admin) sets `app.staff_membership_id` to their membership (`withWorkspace(db, workspaceId, fn, { staffMembershipId })`, which `workspaceProcedure` passes for staff). Owners, admins and clients leave it empty. Every table the API narrows for staff has a second RESTRICTIVE policy, `forStaff(name, visible)` in `packages/db/src/schema/rls.ts`, so a forgetful query still gets only what the API would show them (docs/api.md, "Who sees what"):

- Money: `ledger_account`, `journal_entry`, `journal_line`, `invoice`, `invoice_line`, `invoice_sequence`, `payment` and `ledger_balance` are hidden entirely (`notForStaff`). Only owners and admins handle money.
- Projects: the ones they are on, plus the name of a project a task of theirs or a deal they own is on (the API shows it beside those). `project_member`: the members of the projects they are on.
- Tasks: those on the projects they are on, and any task they made or that is on them. `task_assignee` follows the task.
- Deals: the ones they own.
- Channels: public general channels, the private ones they are in, and the internal and client channels of the projects they are on. Messages, mentions, reads and channel members follow the channel. They may start a general channel, private ones too, before anyone is in it.

The checks that would read a table whose own policy reads back (project and its members, task and its assignees, channel and its members) call `staff_on_project`, `staff_sees_project`, `staff_assigned` and `staff_in_channel` from migration `0012_staff_rls.sql`. They are `SECURITY DEFINER`, so they read past row-level security and the policies cannot loop, and they answer only about the staff member the transaction is for.

Companies and memberships are not narrowed: staff see every company and every member, with their email addresses, as the agency's own people.

`packages/api/test/staff.test.ts` checks these policies with raw queries as staff.

## Adding a table

- A workspace table: a row-level security policy for `basewyse_app` in its schema (`inWorkspace` in `packages/db/src/schema/rls.ts`), a `forClients` or `notForClients` policy saying what client members see of it, a `forStaff` or `notForStaff` policy if staff see less than everything, and a grant to `basewyse_app` in its migration. No grant to `basewyse_server`.
- A table Better Auth manages: a grant to `basewyse_server` and, if row-level security is on, a `serverManages` policy.
- A table the database keeps for the app, such as `ledger_balance` (each account's balance per currency and month, kept by a trigger on `journal_line` as the tables' owner, migration `0013_ledger_balance.sql`): grant `basewyse_app` only `SELECT`.
- An append-only table, such as the ledger's `journal_entry` and `journal_line` and `payment`: grant `basewyse_app` only `SELECT, INSERT`, and add a trigger that refuses updates and deletes to every role (see `0009_money.sql`).
