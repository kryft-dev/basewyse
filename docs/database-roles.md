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

- **Bundled Postgres:** set `POSTGRES_PASSWORD` and `APP_DATABASE_PASSWORD` in `.env` (letters and digits, since it goes into a URL: `openssl rand -hex 32`). Existing installs need only the new `APP_DATABASE_PASSWORD`; the next `docker compose up -d` creates the role and switches the app to it.
- **Your own Postgres (Neon and others):** set `MIGRATION_DATABASE_URL` to the owner's address, `APP_DATABASE_PASSWORD`, and `DATABASE_URL=postgres://basewyse_server:<that password>@<host>/<db>`. The owner must be allowed to create roles (`CREATEROLE`). Nothing needs `BYPASSRLS`.
- **Development:** `apps/app/.env.local` may keep pointing `DATABASE_URL` at the owner, which is simpler. To run as production does, follow the commented lines in `apps/app/.env.example`.

## Adding a table

- A workspace table: a row-level security policy for `basewyse_app` in its schema (`inWorkspace` in `packages/db/src/schema/rls.ts`) and a grant to `basewyse_app` in its migration. No grant to `basewyse_server`.
- A table Better Auth manages: a grant to `basewyse_server` and, if row-level security is on, a `serverManages` policy.
- An append-only table, such as the ledger's `journal_entry` and `journal_line` and `payment`: grant `basewyse_app` only `SELECT, INSERT`, and add a trigger that refuses updates and deletes to every role (see `0009_money.sql`).
