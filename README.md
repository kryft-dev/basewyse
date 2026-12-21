# Basewyse

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/logo/final/svg/basewyse-lockup-white.svg">
  <img alt="basewyse" src="design/logo/final/svg/basewyse-lockup-ink.svg" height="56">
</picture>

The open-source app small agencies run on. One place for the whole flow, from sales to projects: deals and clients, projects and tasks, chat with your team and your clients, invoices and the books, and a portal where clients see their side of it.

Basewyse is early and under active development. Nothing here is ready to use yet.

## Run it yourself

You need Docker with Compose v2 and an SMTP server to send sign-in emails. Basewyse releases provide the same image for Linux on x86_64 and ARM64. Choose a version from [GitHub Releases](https://github.com/kryft-dev/basewyse/releases) or [build from source](#build-from-source).

```sh
VERSION=vX.Y.Z # replace with the release tag you chose
git clone --branch "$VERSION" https://github.com/kryft-dev/basewyse.git
cd basewyse
cp .env.example .env
printf '\nCOMPOSE_FILE=docker-compose.yml:docker-compose.release.yml\nBASEWYSE_IMAGE=ghcr.io/kryft-dev/basewyse:%s\n' "$VERSION" >> .env
```

Set `POSTGRES_PASSWORD`, `APP_DATABASE_PASSWORD`, `BETTER_AUTH_SECRET` and `SMTP_*` in `.env`. Then pull the pinned image and start the stack:

```sh
docker compose pull migrate app worker
docker compose up -d --wait
```

For a digest pin, look up the manifest digest with `docker buildx imagetools inspect "ghcr.io/kryft-dev/basewyse:$VERSION"` and set `BASEWYSE_IMAGE=ghcr.io/kryft-dev/basewyse@sha256:<manifest-digest>` in `.env`. Open http://localhost:3000 and sign in with your email.

Open Basewyse only at the address in `BETTER_AUTH_URL`. Sign-in links point there, and sign-in is refused from any other address, even http://127.0.0.1:3000. To use another port, set `APP_PORT` and change `BETTER_AUTH_URL` to match. If sign-in says the email could not be sent, `docker compose logs app` shows why.

For a single-agency installation, the agency owner signs in first, names the workspace, then invites the team and clients. On hosted Basewyse, a new agency uses the setup screen to create its own workspace. To join an existing workspace on either deployment, sign in on the web or phone with the email address that received the invitation, then accept it to open the team workspace or client portal.

To try the release without a mail server, include the development file to catch email in Mailpit at http://localhost:58025:

```sh
docker compose -f docker-compose.yml -f docker-compose.release.yml -f docker-compose.dev.yml up -d --wait
```

A one-off `migrate` container applies database migrations as the database owner. The app and worker start after it succeeds and connect as the restricted `basewyse_server` role. `POSTGRES_PASSWORD` is used when the database is first created. The migrator applies changes to `APP_DATABASE_PASSWORD` when run. The app requires a fresh `BETTER_AUTH_SECRET` and an `SMTP_FROM` address your mail server accepts. API reference is available at `/api/v1/docs`. See [database roles](docs/database-roles.md), [background jobs](docs/background-jobs.md) and the [API guide](docs/api.md).

### Use your own Postgres, such as Neon

Set `MIGRATION_DATABASE_URL` (the database owner) and `DATABASE_URL` (the `basewyse_server` role, with `APP_DATABASE_PASSWORD`) in `.env`. For a release install, also set the Compose file list in `.env` so every Compose command uses your external database. See [database roles](docs/database-roles.md).

```dotenv
COMPOSE_FILE=docker-compose.yml:docker-compose.release.yml:docker-compose.external-postgres.yml
```

For a source install, use `COMPOSE_FILE=docker-compose.yml:docker-compose.external-postgres.yml`. Use your provider's database backup and restore tools and follow the same steps for your files.

### Put it online

Run it behind a reverse proxy that serves HTTPS, such as Caddy or nginx, and set in `.env`:

- `BETTER_AUTH_URL=https://basewyse.example.com`, the address people open.
- `TRUST_PROXY=true`, so rate limits see each visitor's address (see `.env.example`).
- `APP_PORT=127.0.0.1:3000`, so only the proxy reaches the app. Without it, port 3000 is open on every interface.

The proxy must pass WebSocket upgrades on `/api/socket`, or nothing updates live.

### Upgrade and roll back

Read the release notes for the version you are moving to. Stop the app and worker, then take the backups shown below. Keep the backups together with a copy of your `.env` and a record of the previous release tag and image reference. Keep `.env` private.

```sh
docker compose stop app worker
VERSION=vX.Y.Z # replace with the new release tag
git fetch --tags
git checkout --detach "$VERSION"
# Set BASEWYSE_IMAGE in .env to the matching version or manifest digest.
docker compose pull migrate app worker
docker compose run --rm migrate
docker compose up -d --wait
```

`migrate` applies pending migrations before the app and worker restart. Check `docker compose logs migrate app worker` if a step fails. To roll back after migrations have started, restore the pre-upgrade backups using the previous release and its image. Database migrations run forward, so starting the previous image against a newer schema may fail. Writes made after the backup will be absent from the restored install.

### Back up and restore

Stop the app and worker for a consistent snapshot of the database, local files and job queue. Back up bundled Postgres, the `files` volume and bundled Valkey with:

```sh
docker compose stop app worker
docker compose exec -T postgres pg_dump -U basewyse -Fc basewyse > basewyse.dump
docker compose run --rm --no-deps -T --entrypoint tar app -C /app/files -cf - . > basewyse-files.tar
docker compose exec -T valkey valkey-cli -e SAVE
docker compose exec -T valkey cat /data/dump.rdb > basewyse-valkey.rdb
```

If you use S3 or external Valkey, take a matching snapshot through your provider while the app and worker are stopped. Keep the backups private because they contain agency data and session state. If you're taking a routine backup, restart with `docker compose up -d --wait` when the snapshot is complete.

For a restore or rollback, use a fresh Compose project with the matching release files and saved `.env`. Start Postgres and run the migrator to create the database roles, then restore the matching backups before bringing the app and worker online:

```sh
export COMPOSE_PROJECT_NAME=basewyse-restore
docker compose up -d --wait postgres
docker compose run --rm migrate
docker compose exec -T postgres pg_restore -U basewyse -d basewyse --clean --if-exists --exit-on-error < basewyse.dump
docker compose run --rm --no-deps -T --entrypoint tar app -C /app/files -xf - < basewyse-files.tar
docker compose run --rm --no-deps -T --entrypoint sh valkey -c 'cat > /data/dump.rdb && chown valkey:valkey /data/dump.rdb' < basewyse-valkey.rdb
docker compose up -d --wait
```

For a restore with external Postgres, Valkey or S3, use your provider's tools and update the connections or bucket settings in `.env` before starting the stack.

### Build from source

Clone the revision you want, copy `.env.example` to `.env` and set the required database, authentication and SMTP settings. With the base Compose file, each `up` builds the image from that checkout:

```sh
docker compose -f docker-compose.yml up -d --wait
```

To upgrade a source install, take the same backups, check out the new revision and run `docker compose -f docker-compose.yml up -d --build --wait` to build, migrate and restart. Append `-f docker-compose.dev.yml` before `up` for Mailpit or `-f docker-compose.external-postgres.yml` for external Postgres.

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

See [AGENTS.md](AGENTS.md) for the layout and commands, [CONTEXT.md](CONTEXT.md) for the words the app uses, [docs/adr](docs/adr) for decisions, and [Publishing a release](docs/releases.md) for maintainer setup.

## Licence

The core is licensed under the [GNU AGPL v3](LICENSE). Code in [`ee/`](ee) is under a separate [commercial licence](ee/LICENSE) and needs a paid Basewyse licence to use. Basewyse is made by [Kryft](https://kryft.dev).
