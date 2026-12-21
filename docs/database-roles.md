# Database roles

Basewyse uses three Postgres roles. The app server never connects as a superuser or as the owner of the tables, so a bug or a breach in the app cannot change the schema or get around row-level security.

| Role              | Who uses it                     | What it can do                                                                                                                                                                                                                                                                                                                                 |
| ----------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the owner         | the migrator only               | Owns every table. Runs migrations. In the bundled Postgres it is `basewyse`, the superuser from `POSTGRES_USER`; on Neon it is the database's owner role.                                                                                                                                                                                      |
| `basewyse_server` | the app server (`DATABASE_URL`) | Signs in. Reads and writes Better Auth's tables (`user`, `account`, `workspace`, `membership`, `invitation`), reads `role` and reads and writes `membership_role` (a member's permissions are worked out before any workspace transaction, and accepting an invite gives roles), and nothing else. No superuser, no `BYPASSRLS`, owns nothing. |
| `basewyse_app`    | every workspace query           | Cannot sign in. `withWorkspace` switches to it with `SET LOCAL ROLE`, and row-level security limits it to the workspace in `app.workspace_id`.                                                                                                                                                                                                 |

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
- Clients see their own company, its projects and their members, the client channels of those projects with their messages, reads and mentions, the company's sent invoices with their lines and payments, and the journal entries and lines behind those invoices (so paid and owed add up), and the ledger accounts that belong to their company or to none. Tasks, deals, invoice numbering, channel membership and invitations are hidden, and so are sensitive ledger accounts (`ledger_account.sensitive`). Of the roles they see the client roles, and of who holds what only their own. `membership_client` shows them their own company's client members and everyone who is not a client, so names in a client channel resolve.

`packages/api/test/portal.test.ts` checks these policies with raw queries as a client, apart from the API's own checks.

Client programme scope further restricts programme-linked projects, channels, documents, and invoices. `membership.programme_ids` and `invitation.programme_ids` use `NULL` for whole-company access and an empty array for a restricted client with no programmes. The current membership supplies the scope for the transaction. Project-linked rows inherit its programme and file, attachment, approval, and invoice history policies follow the parent record. See `packages/api/test/programmes.test.ts` for raw reads, forbidden writes, and checks after a scope change.

Client requests use the current company and programme scope, the assigned active membership, and the contact's active email match. The recipient also needs `portal.projects` and `portal.requests`. The contact directory, request private notes and reminder history are staff-only. The reminder worker discovers workspace IDs across its outbox and reads recipient details only after entering the job's workspace.

Migration 0049 leaves historical document and invoice records in place when their designated company differs from the linked project's company. The portal hides those records. New records and changes to these references must match. An authorized database maintainer can use the following read-only query with a bound workspace UUID to count inconsistencies without returning names, record IDs, or contents.

```sql
SELECT
  (SELECT count(*) FROM invoice i
    JOIN project p ON p.workspace_id = i.workspace_id AND p.id = i.project_id
    WHERE i.workspace_id = $1 AND i.company_id IS DISTINCT FROM p.company_id) AS invoices,
  (SELECT count(*) FROM document d
    JOIN project p ON p.workspace_id = d.workspace_id AND p.id = d.project_id
    WHERE d.workspace_id = $1 AND d.company_id IS NOT NULL
      AND d.company_id IS DISTINCT FROM p.company_id) AS documents;
```

An authorized finance or documents administrator can confirm the intended company and project in the staff interface. Use the existing draft edit, invoice void and reissue, or document amendment workflow as appropriate. Keep the original history and verify access with an account for the intended company before sharing a new link.

`membership.company_id` and `invitation.company_id` reference `company`, but those foreign keys are written by hand at the end of `0010_portal.sql` rather than in the schema: declaring them would make `auth.ts` and `project.ts` import each other. Keep them when regenerating migrations.

## Team members

Everyone who is not a client member is a team member, and what their transaction sees comes from their roles ([ADR 0014](adr/0014-roles-and-permissions.md)). For each request the API works out their permissions and turns them into one visibility setting per area (`visibilityOf` in `packages/db/src/permissions.ts`), which `withWorkspace` sets for the transaction alongside `app.membership_id`:

| Setting                    | Values                          | From                                                                                   |
| -------------------------- | ------------------------------- | -------------------------------------------------------------------------------------- |
| `app.scope.projects`       | `none`, `member`, `all`         | `project.view.project`, `project.view.all`                                             |
| `app.scope.tasks`          | `none`, `own`, `project`, `all` | `task.view.own`, `task.view.project`, `task.view.all`                                  |
| `app.scope.deals`          | `none`, `own`, `all`            | `deal.view.own`, `deal.view.all`                                                       |
| `app.scope.money`          | `none`, `project`, `all`        | `invoice.view.project`, `invoice.view.all`                                             |
| `app.scope.ledger`         | `none`, `all`                   | `ledger.view`                                                                          |
| `app.scope.equity`         | `none`, `all`                   | `ledger.view.equity`                                                                   |
| `app.scope.documents`      | `none`, `own`, `project`, `all` | `document.view.own`, `document.view.project`, `document.view.all`                      |
| `app.scope.records`        | `none`, `all`                   | `records.view`                                                                         |
| `app.scope.party_tax`      | `none`, `all`                   | `party.tax.view`                                                                       |
| `app.scope.party_identity` | `none`, `all`                   | `party.identity.view`                                                                  |
| `app.scope.audit`          | `none`, `all`                   | `audit.view`                                                                           |
| `app.scope.expenses`       | `none`, `own`, `project`, `all` | `expense.submit.own` or `expense.view.own`, `expense.view.project`, `expense.view.all` |
| `app.scope.leads`          | `none`, `own`, `all`            | `lead.view.own`, `lead.view.all`                                                       |
| `app.scope.outreach`       | `none`, `own`, `all`            | `outreach.view.own`, `outreach.view.all`                                               |
| `app.scope.commission`     | `none`, `own`, `all`            | `commission.view.own`, `commission.view.all`                                           |

A setting that is not set reads as empty, which no policy accepts: a transaction that forgets them sees nothing of those areas. The server's own work (`withWorkspace` with no scope, or `enterWorkspace`) sets every area to `all`. Every table the API narrows has a second RESTRICTIVE policy, `forStaff(name, visible)` in `packages/db/src/schema/rls.ts` (the `_staff` names are kept from when only staff were narrowed), so a forgetful query still gets only what the API would show:

- Projects: every one with `all`; with `member` the ones they are on, plus the name of a project a task of theirs or a deal they own is on. `project_member` follows.
- Tasks: every one with `all`; with `project` those of the projects they are on; with `own` or `project` any task they made or that is on them. `task_assignee` follows the task.
- Deals: every one with `all`, the ones they own with `own`.
- Money: every invoice with `all`; with `project` those of the projects they are on. Their lines and payments follow, and so does invoice numbering for anyone who sees some money.
- Ledger: with `ledger` all, the whole journal and every account; otherwise only the entries and accounts behind the invoices they see. `ledger_balance` needs `ledger` or every invoice. An account marked `sensitive` (partner capital, draws and pay) is hidden, with its lines and balances, without `equity`, so a bookkeeper keeps the books without reading them.
- Finance (migrations 0019 to 0024): `finance_settings` is read by every team member and written with `ledger` or money; `fx_rate` and `revenue_target` follow `ledger` or money. `period_lock` and `entry_sequence` are readable by every team member, since whoever posts must know a month is closed and take the next code; `period_event` needs `ledger`. `entry_receipt` and `payment_leg` follow their entry and payment. Expense claims: every one with `expenses` all (or `ledger` all); with `own` or `project` their own claims and those they paid; with `project` also those of their projects; `expense_line` follows. Vendor bills and subscriptions need `expenses` all or `ledger` all. Never for clients. The database also refuses an entry that does not balance in base, any entry dated in a closed month, and a change to a closed month's receipts, whoever writes; `payment_leg`, `expense_line` and `period_event` are append-only.
- Documents: every one with `all`; with `own` those they made and those of deals they own; with `project` also those of the projects they are on. Their versions, signers, signatures, comments and events follow the document. Clients see their own company's documents once sent, never drafts, reviews or comments.
- Records (legal profile, statutory records, resolutions) with `records`. Templates still read the legal profile through `record_facts_on` (migration 0018), a `SECURITY DEFINER` function for the current workspace only. Policies and their acknowledgements are for every team member.
- Parties' restricted numbers: identity numbers with `party_identity`, tax numbers with `party_tax`. Never for clients. The audit log with `audit`; anyone may add their own line.
- Sales (migrations 0025 to 0031): stages, lost reasons, sources and the sales settings are read by every team member and changed only through the API's `pipeline.configure`. Leads: every one with `leads` all, the ones given them with `own`; their briefs follow the lead. Outreach touches: every one with `outreach` all; with `own` their own and those on the leads and deals they own; a touch is always written as the caller's own, and the database refuses to change or delete one (`outreach_is_append_only`). `deal_stage_log` follows the deal and is written only by a trigger. Pay rules: everyone's with `commission` all, their own with `own`. Commission itself is worked out by the server from payments once `commission.view.own` is checked, and only the caller's own lines are returned without `commission.view.all`.
- Tasks are numbered by a `SECURITY DEFINER` trigger from `task_sequence` (migration 0032), which a task's own policy never reads. A task's reviewer sees it too.
- Production (migrations 0033 to 0038 and 0047, [ADR 0018](adr/0018-production.md)): `production`, `deliverable`, `render_run_archive`, `project_cost` and production approvals follow their project, so whoever sees the project sees them; `project_cost` and `render_run_archive` never reach clients. `brand_kit` is read by every team member, and by a client only for their own company. `asset` is the shared library (no project) for every team member, and a project's assets for those who see the project, except an NDA project's (`project.nda`), which only the people on it see, whatever their `projects` scope (`staff_on_project`). A client sees only the assets shared with them on their company's projects, and only the approvals that name them. A task marked `client_visible` on a client's project reaches that company's client members; every other task stays hidden from them. The database also refuses a second decision on an approval, a change of who asked or decides, and a request to approve one's own request. Archived run reports and project costs retain their original links with read-only app access.
- Chat attachments (migration 0039): `message_attachment` follows its message, for clients and team alike.
- Channels: public general channels, the private ones they are in, and the channels of the projects they are on, or of every project with `projects = all`. Messages, mentions, reads and channel members follow the channel.

Client policies never read these settings: a client's transaction is held to `app.client_company_id` by its own policies, whatever else is set (ADR 0003). `packages/api/test/roles.test.ts` checks both with raw queries.

The checks that would read a table whose own policy reads back (project and its members, task and its assignees, channel and its members) call `staff_on_project`, `staff_sees_project`, `staff_assigned` and `staff_in_channel` (migrations 0012 and 0014). They are `SECURITY DEFINER`, so they read past row-level security and the policies cannot loop, and they answer only about the member in `app.membership_id`. `member_holds(membership_id, permissions)` (migration 0014) answers the same way whether another member holds a permission, for the API's questions about other people, such as who may read a channel.

Companies and memberships are not narrowed: team members see every company and every member, with their email addresses, as the agency's own people.

## Roles, owners and Better Auth

- `role` holds each workspace's roles and their permissions as a `text[]`; `membership_role` says who holds which. A CHECK (`role_permissions_ok`) keeps client roles to `portal.*` permissions and team roles away from them, and `membership_role` references both the member and the role with their `client` flag, so a client role can only go to a client member and a team role only to a team member.
- `membership.owner` is the owner flag. A trigger (`membership_keeps_an_owner`) refuses to unflag or remove a workspace's last owner.
- `membership.client` marks a client member. It is set by the invite they accepted and changes only when a removed member comes back through an invite of the other kind.
- Better Auth's organization plugin still needs `membership.role`. It now only mirrors the flags: `owner`, `member` or `client`, kept by the trigger `membership_kind_sync`, which also sets `owner` when Better Auth inserts a workspace's creator as `owner`. The app never reads it, and the Better Auth endpoints that would change it are refused.

## Adding a table

- A workspace table: a row-level security policy for `basewyse_app` in its schema (`inWorkspace` in `packages/db/src/schema/rls.ts`), a `forClients` or `notForClients` policy saying what client members see of it, a `forStaff` policy reading the `app.scope.*` setting of its area if team members see less than everything, and a grant to `basewyse_app` in its migration. No grant to `basewyse_server`.
- A table Better Auth manages: a grant to `basewyse_server` and, if row-level security is on, a `serverManages` policy.
- A table the database keeps for the app, such as `ledger_balance` (each account's balance per currency and month, kept by a trigger on `journal_line` as the tables' owner, migration `0013_ledger_balance.sql`): grant `basewyse_app` only `SELECT`.
- Documents (migration 0017): `document_version`, `document_signature`, `document_comment` and `document_event` are append-only (`never_changed`, migration 0015, refuses updates and deletes to every role); `document` itself is guarded by `document_guard`, which allows only the status moves of `DOCUMENT_MOVES`, keeps a sent document's terms, and locks an executed one. The same `never_changed` guards template versions, restricted numbers, the audit log, company facts, policy versions and acknowledgements.
- An append-only table, such as the ledger's `journal_entry` and `journal_line` and `payment`: grant `basewyse_app` only `SELECT, INSERT`, and add a trigger that refuses updates and deletes to every role (see `0009_money.sql`).
