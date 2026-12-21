# Valkey for sessions, jobs and fan-out

Basewyse needs a Redis-compatible store, and `docker-compose.yml` ships Valkey. It holds sessions and rate limits for Better Auth, runs background jobs through BullMQ (emails, invoice reminders, webhooks), and fans out realtime messages between app instances through pub/sub. Valkey was picked over Redis because it is BSD-licensed, while Redis 8 is AGPL or proprietary; the client code is the same, so a self-hoster can point `REDIS_URL` at Redis instead. It is required, not optional, because an optional store would mean two versions of the job and realtime code.

Initial invoice delivery runs from a Postgres outbox in the same worker. The invoice posting and its delivery jobs commit together, so the worker can recover a queued email even when Valkey is unavailable.
