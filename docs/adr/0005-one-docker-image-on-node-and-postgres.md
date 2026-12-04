# One Docker image on Node and Postgres

Basewyse ships as one Docker image that runs anywhere: Kryft's hosted basewyse.app and every self-hosted install run the same image. The web app is TanStack Start built by Nitro for Node, and the database is Postgres through Drizzle and the plain `postgres` driver. The hosted version uses Neon; self-hosters use the Postgres in `docker-compose.yml` or their own. This replaces Prismark's "Cloudflare for everything" decision (Workers, D1, R2, Durable Objects), because a product people self-host cannot depend on one vendor's runtime, and an agency's data outgrows a single SQLite database.

## Consequences

- No Neon-only features in app code, such as its serverless HTTP driver. Neon is only a connection string.
- Every table carries `workspace_id`, with Postgres row-level security as a second guard, so one missed filter cannot show one workspace another's data.
- File bytes go to any S3-compatible store (S3, R2, MinIO, Garage) through signed URLs.
- Email goes out over SMTP, so self-hosters bring their own server.
- The same image runs background jobs with a different command, so there is one image to build and ship.

Amended December 2026 ([ADR 0018](0018-production.md)): the S3-compatible store is built, with `FILES_STORE=s3`. Files pass through the API rather than signed URLs for now, so every download is checked against the caller's permissions and row-level security (the NDA rule among them).
