# Basewyse

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/logo/final/svg/basewyse-lockup-white.svg">
  <img alt="basewyse" src="design/logo/final/svg/basewyse-lockup-ink.svg" height="56">
</picture>

The open-source app small agencies run on. One place for the whole flow, from sales to projects: deals and clients, projects and tasks, chat with your team and your clients, invoices and the books, and a portal where clients see their side of it.

Basewyse is early and under active development. Nothing here is ready to use yet.

## Run it yourself

You need Docker and an SMTP server to send sign-in emails.

```sh
git clone https://github.com/kryft-dev/basewyse.git && cd basewyse
cp .env.example .env   # then set POSTGRES_PASSWORD, APP_DATABASE_PASSWORD, BETTER_AUTH_SECRET and SMTP_* in it
docker compose up -d
```

Every `docker compose up` builds the image from the code in the folder, so it never runs an old one. The first build takes several minutes; later ones reuse what has not changed. Then open http://localhost:3000 and sign in with your email.

Open Basewyse only at the address in `BETTER_AUTH_URL`. Sign-in links point there, and sign-in is refused from any other address, even http://127.0.0.1:3000. To use another port, set `APP_PORT` and change `BETTER_AUTH_URL` to match. If sign-in says the email could not be sent, `docker compose logs app` shows why.

For a single-agency installation, the agency owner signs in first, names the workspace, then invites the team and clients. On hosted Basewyse, a new agency uses the setup screen to create its own workspace. To join an existing workspace on either deployment, sign in on the web or phone with the email address that received the invitation, then accept it to open the team workspace or client portal.

To try it without a mail server, start it with the development file too. It catches every email in Mailpit, at http://localhost:58025:

```sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

A one-off `migrate` container applies database migrations as the database owner each time the stack starts; the app itself connects as a role that is not a superuser ([docs/database-roles.md](docs/database-roles.md)). `POSTGRES_PASSWORD` only takes effect when the database is first created; `APP_DATABASE_PASSWORD` can change any time. The app refuses to start while `BETTER_AUTH_SECRET` is still the example value, or while `SMTP_FROM` is unset or still the example address; set it to an address your mail server may send as. The API is described in [docs/api.md](docs/api.md), with a live reference at `/api/v1/docs`.

### Use your own Postgres, such as Neon

Set `MIGRATION_DATABASE_URL` (the database owner) and `DATABASE_URL` (the `basewyse_server` role, with `APP_DATABASE_PASSWORD`) in `.env`, as [docs/database-roles.md](docs/database-roles.md) describes, then add the external-Postgres file every time you run Compose:

```sh
docker compose -f docker-compose.yml -f docker-compose.external-postgres.yml up -d
```

The bundled Postgres then never starts, and `POSTGRES_PASSWORD` is not needed. Back up through your provider rather than with the commands below.

### Put it online

Run it behind a reverse proxy that serves HTTPS, such as Caddy or nginx, and set in `.env`:

- `BETTER_AUTH_URL=https://basewyse.example.com`, the address people open.
- `TRUST_PROXY=true`, so rate limits see each visitor's address (see `.env.example`).
- `APP_PORT=127.0.0.1:3000`, so only the proxy reaches the app. Without it, port 3000 is open on every interface.

The proxy must pass WebSocket upgrades on `/api/socket`, or nothing updates live.

### Upgrade

```sh
git pull
docker compose up -d
```

`up` builds the new code before it starts anything, and migrations apply as the stack starts.

### Back up

Everything lives in Postgres. Valkey holds only sessions and short-lived counters, so losing it just signs everyone out.

```sh
docker compose exec -T postgres pg_dump -U basewyse -Fc basewyse > basewyse.dump
```

To restore into a new install, start it once with `docker compose up -d` so the migrations create the database roles, then:

```sh
docker compose exec -T postgres pg_restore -U basewyse -d basewyse --clean --if-exists < basewyse.dump
docker compose restart app
```

### Files

Uploaded files (receipts, statutory records, production assets and render outputs) go to a folder in the `files` volume by default, so back that volume up with Postgres. To keep them in any S3-compatible bucket instead, such as AWS S3, Cloudflare R2 or Backblaze B2, set these in `.env` and restart:

| Setting                                    | What it is                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `FILES_STORE`                              | `s3` to use a bucket; `local` (the default) for the folder in `FILES_DIR`                               |
| `S3_ENDPOINT`                              | The service's address, such as `https://<account id>.r2.cloudflarestorage.com`; leave it out for AWS S3 |
| `S3_REGION`                                | `auto` for R2, the bucket's region for AWS                                                              |
| `S3_BUCKET`                                | The bucket                                                                                              |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | A key that may read and write that bucket, and nothing else                                             |
| `S3_PREFIX`                                | Optional folder inside the bucket, such as `basewyse/`                                                  |
| `S3_PATH_STYLE`                            | `true` puts the bucket in the path, the default when `S3_ENDPOINT` is set                               |

The app refuses to start with `FILES_STORE=s3` and a setting missing. Files already in the folder are not copied over: copy the folder's contents into the bucket (under `S3_PREFIX`) with any S3 tool, keeping their paths. To try it locally, `docker compose -f docker-compose.yml -f docker-compose.dev.yml --profile s3 up -d s3` starts a small S3 gateway on port 59000 (settings in `docker-compose.dev.yml`).

Run `BASEWYSE_TEST_S3=1 vp run @basewyse/api#test` with the development gateway running to test the S3 adapter and API file access against it. The SDK uses the existing bucket keys and `S3_PREFIX` settings, so buckets already in use need no migration.

### Get the phone app

There is no store build yet. On Android, make a development build from this repo, as [apps/mobile/README.md](apps/mobile/README.md) describes, and type your instance's address (your `BETTER_AUTH_URL`) on its sign-in screen. It will come to the Play Store as `com.basewyse.app`. iOS comes later.

## Develop

Basewyse uses [Vite+](https://viteplus.dev). Install `vp`, then:

```sh
vp install
cp .env.example .env                       # set POSTGRES_PASSWORD
cp apps/app/.env.example apps/app/.env.local   # put the same password in DATABASE_URL
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres valkey mailpit
vp run @basewyse/db#migrate
vp run dev
```

Sign-in emails land in Mailpit at http://localhost:58025.

### Documents

Contracts and other documents are rendered to PDF by [Typst](https://typst.app) 0.15.1, which the Docker image carries. To develop without Docker, install the same version (`cargo install --locked typst-cli@0.15.1`, your package manager, or the release binary from GitHub) so `typst` is on your `PATH`, or set `TYPST_BIN` to it. Check with `typst --version`. The API tests render every starter template, so they need it too.

See [AGENTS.md](AGENTS.md) for the layout and commands, [CONTEXT.md](CONTEXT.md) for the words the app uses, and [docs/adr](docs/adr) for why things are the way they are.

## Licence

The core is licensed under the [GNU AGPL v3](LICENSE). Code in [`ee/`](ee) is under a separate [commercial licence](ee/LICENSE) and needs a paid Basewyse licence to use. Basewyse is made by [Kryft](https://kryft.dev).
