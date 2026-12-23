# Background jobs

The `worker` service runs `node jobs/worker.mjs` from the same image as the web app. Compose starts it after migrations finish and Postgres and Valkey are healthy. The worker uses the restricted `DATABASE_URL` and the same `REDIS_URL` as producers. Set `JOBS_PREFIX` on both if you run multiple installations against the same Valkey database. The default is `basewyse:jobs`, and the demo Compose override uses `basewyse:jobs:demo`.

```sh
docker compose up -d
docker compose logs -f worker
```

For a source checkout, start the development database and Valkey, run migrations, then start the worker. It reads the same `apps/app/.env.local` as the development app.

```sh
vp run @basewyse/api#worker
```

## Schedule a project check

`project-check-v1` is a read-only job for testing the worker. It confirms that an active membership can see a project. From a trusted operator shell, pass a workspace ID, the actor's membership ID, a project ID and a UUID identifying the operation. An optional ISO 8601 time with an offset schedules the first attempt. The returned job ID identifies its lifecycle in Valkey.

```sh
docker compose exec worker node jobs/worker.mjs enqueue-project-check \
  "$WORKSPACE_ID" "$MEMBERSHIP_ID" "$PROJECT_ID" "$OPERATION_ID" "$RUN_AT"
docker compose exec worker node jobs/worker.mjs inspect "$JOB_ID"
docker compose exec worker node jobs/worker.mjs inspect
```

Omit `"$RUN_AT"` to enqueue immediately. Run `inspect` with a job ID for its state, attempt counts and failure reason, or omit the ID for queue counts and the latest 100 retained failures. Worker logs report failed attempts and stalled jobs. The Compose smoke script exercises a delayed project check when `BASEWYSE_SMOKE_JOBS=1` and `REDIS_URL` points at the stack's Valkey.

## Deduplication and retries

Reuse the original operation UUID when the producer is unsure whether an enqueue succeeded. The job type, workspace, membership, project and operation UUID form the BullMQ job ID. Repeated enqueues refer to the same job while it is retained, including after it finishes. The first enqueue sets the schedule. Completed jobs are retained for up to seven days and failed jobs for up to 30 days, with a cap of 10,000 in each set. BullMQ applies age-based pruning as jobs finish. After a retained job is pruned, its ID can be enqueued again.

Transient failures get three attempts in total, with delays of one and two seconds. A worker can recover a stalled job once, with a maximum of three starts across retries and stalls. Missing memberships, denied permissions, inaccessible projects and invalid payloads fail immediately. Each attempt resolves membership and permissions from Postgres, then accesses the project under the actor's row-level security scope in the same database snapshot.

Inspect a failed job before retrying it. Address the recorded failure and enqueue a fresh operation UUID to request a new project check. A worker can lose its lock or stop after performing work and before recording completion, so a queue job ID only deduplicates enqueues. The project check is safe to repeat because it only reads. Any future job that changes state needs its own transaction-level idempotency or a downstream idempotency key before it can be retried safely.

## Shutdown and persistence

Use `docker compose stop worker` or send `SIGTERM` to a standalone worker. It stops claiming jobs, waits for active attempts, and then closes Valkey and Postgres connections. Compose allows 60 seconds before force-stopping the process. If a worker dies while running a job, a replacement can pick it up once its lock expires and BullMQ detects the stall. Waiting and scheduled jobs remain in Valkey when the worker is stopped.

The bundled Valkey uses a persistent volume, disables key eviction, and takes a snapshot after a minute with writes. Abrupt Valkey or disk failure can lose writes since the last successful snapshot. Preserve the volume during upgrades. For external Valkey or Redis, use a persistent deployment with `maxmemory-policy noeviction` and choose a persistence and replication configuration that meets your recovery requirements.

## Initial invoice delivery

The same worker processes invoice email from a Postgres outbox. Issuing an invoice saves the posting and one job per reviewed recipient in the same transaction. The worker claims only committed jobs and rechecks whether each address is still eligible. Run the worker with the same `SMTP_*` and `BETTER_AUTH_URL` as the app so it can email links to the right instance. Both Compose files configure the worker alongside the app.

The invoice shows delivery status. When SMTP rejects a message or cannot connect, staff can retry the failed delivery from the invoice. A worker that loses its connection after sending data might have missed the server's acknowledgment. The job stays failed without an automated resend or a retry button when acceptance is uncertain. Staff can check their mail server or share the portal link. Addresses already accepted by SMTP are left as sent. Postgres retains the outbox across worker or Valkey restarts.

## Client request reminders

A staff reminder for an open client request commits a Postgres outbox entry. The request history shows queued, sending, sent, failed, skipped or unconfirmed. The worker rechecks the open request, contact and current portal permissions before it emails a sign-in link to the assigned contact. It skips a resolved request or one whose assigned contact lost access. There is one entry per request per UTC day. An interrupted SMTP send becomes unconfirmed when its claim expires. The worker leaves that entry in history and avoids a duplicate send.

## Document follow-up

The worker queues delivery from a Postgres outbox when staff request signing reminders. It rechecks the signing round, the pending signer line and the recipient's current document access before sending. The document's audit trail shows how many reminders were queued and records each sent, skipped, failed or unconfirmed delivery. A recipient can be reminded once per PDF version per UTC day. An interrupted SMTP claim becomes unconfirmed when it expires.

The same worker expires sent, partly signed and executed documents when their expiry date has passed in UTC. The latest PDF, signatures and audit trail stay available under their usual access rules. If the last signature committed before expiry, the worker seals the executed copy before marking the document expired.
