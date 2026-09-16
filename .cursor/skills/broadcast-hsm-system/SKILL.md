---
name: broadcast-hsm-system
description: Work on the broadcast-system-node service (Node.js + Express + RabbitMQ + Knex/Postgres + WhatsApp HSM broadcast). Use when editing workers, queue consumers, DB pool config, broadcast providers (1engage/damcorp), or WhatsApp HSM/carousel template payloads in this repo.
---

# Broadcast HSM System

Node.js service that broadcasts WhatsApp HSM (template) messages at scale via RabbitMQ workers and a Postgres connection pool.

## Architecture

```
API / scheduler (producer)
   └─ publish → RabbitMQ (broadcast_whatsapp_hsm_queue)
        └─ broadcast_worker (PM2 fork, prefetch=N)
             └─ BroadcastListener.listen()  [short DB trx for reads, HTTP without holding a connection, short write]
                  └─ provider service (1engage | damcorp)
                       └─ sendBroadcast() → WhatsApp API
                       └─ saveBroadcastMessage() [separate short write]
        on failure → publish to broadcast_failed_queue (per item)
             └─ failed_worker → BroadcastListener.failed()
```

Queues/exchanges are defined in `src/config/constants.js`. Failed queue is the DLX target.

## Conventions (follow these)

- **Module system: CommonJS only** (`require` / `module.exports`). Never introduce `import`/`export` — it previously broke `broadcast_repository.js`.
- **File names: snake_case** (e.g. `broadcast_listener.js`, `one_engage_service.js`). Class names stay PascalCase.
- **No magic values** — channel id/client come from `CONSTANTS.CHANNEL.WHATSAPP` (env override `WHATSAPP_CHANNEL_ID`). Queue names from `CONSTANTS.RABBITMQ.QUEUES`.
- **No narration comments / debug `console.log`** in committed code. Remove temporary `console.log("xxx =>", ...)` before finishing.
- After edits, run `NODE_ENV=test npm test` (Jest). Keep all suites green.

## DB pool + RabbitMQ concurrency

The core rule: **one pooled connection per message, and never exceed the pool.**

- Pool configured in `src/config/database.js` via env: `DB_POOL_MIN` (default 1), `DB_POOL_MAX`, idle timeout (default 120s), plus `pg` `keepAlive` so idle TCP is not dropped by firewall/Postgres. Writes retry transient disconnects via `helpers/db_retry.js` — **never retry the WhatsApp HTTP send**.
- `BroadcastListener.listen()` loads integration/template/endpoints in a **short** `db.transaction`, then calls the provider HTTP **without** holding that connection. Writes (`saveBroadcastMessage`, `insertApiLog`) use a separate short query/transaction. Never open unbounded parallel DB work — still one in-flight DB connection per message at a time.
- Worker concurrency is capped with `runWithConcurrencyLimit(items, fn, poolConfig.max)` (`src/helpers/concurrency.js`) — never use unbounded `Promise.all` over a batch.
- RabbitMQ prefetch is capped to `DB_POOL_MAX` at runtime via `capToPool()` (`src/helpers/capacity.js`).
- Total Postgres connections ≈ `Σ(PM2 instances × DB_POOL_MAX)`. Check against PG `max_connections` when changing `instances` in `ecosystem.config.js`.

Symptom of misconfig: `Knex: Timeout acquiring a connection. The pool is probably full.` — if it happens on scheduler ticks while workers are fine, the process reaped its idle connection and a new TCP connect hung (VPN/Postgres). Keep `DB_POOL_MIN>=1`. If it happens under load, reduce prefetch/concurrency or raise pool/PG limits.

## Queue consumers

`src/queue/rabbitmq_manager.js` — both `consumer` and `failedConsumer` must:
- `channel.prefetch(prefetchCount)`
- wrap the callback in try/catch
- `channel.ack(msg)` on success, `channel.nack(msg, false, false)` on error (dead-letter, no requeue loop)
- survive CloudAMQP `CONNECTION_FORCED` via reconnect in `config/rabbitmq.js` (heartbeat + backoff) and `restoreConsumers()`. **One AMQP TCP connection per PM2 process** — `openConnection()` discards the previous socket before connecting so channel-close / crash-restart cannot leak idle connections. Do not `process.exit` on a dropped RMQ socket.

Payloads are normalized in `src/helpers/failed_message.js` (`normalizeWhatsappQueuePayload`, `normalizeFailedQueuePayload`) because messages can arrive as a single object, a batch array, or DLX-redelivered raw payloads.

## WhatsApp HSM payloads (`src/services/whatsapp/utils/content_utility.js`)

There are **two different JSON shapes** — don't confuse them:

1. **Template definition** (create/register template with Meta): uses `format`, `example`, `buttons` (plural), `text` inline, no `card_index`, no `parameters`. This is what's stored in the DB template / `request.template.cards`.
2. **Send-message payload** (what we POST to broadcast): uses `parameters`, `card_index`, `sub_type`, `index`, media as `{ link }`.

`content_utility.js` converts (1) → (2). Key rules for the send payload:
- header → `{ type: "header", parameters: [{ type: "image"|"video"|"document", [type]: { link } }] }`
- body → `{ type: "body", parameters: [{ type: "text", text }] }`
- button → `{ type: "button", sub_type, index: <number>, parameters: [...] }`
- **quick_reply button param MUST be `{ type: "payload", payload: "..." }`** — never `type: "quick_reply"` or `type: "text"`. Meta rejects it with error #100 `enum` violation.
- Prefer `template.cards` when `template.components` / `carousel_cards` only contain HEADER (producer prebuild). Incomplete cards make Meta reject carousel (missing body/button).
- Strip the `format` key from card components (Meta error #100 "Unexpected key format").

Providers: `one_engage_service.js` (default `1engage`) and `damcorp_service.js`. Both call `sendBroadcast()` and `saveBroadcastMessage()` from `repositories/broadcast_repository.js`.
- Damcorp forward is **Frisian Flag only**: `integrations.is_forward` must be true, `app_id` must equal `SALESFORCE_APP_ID` (default 618), and message status must be `sent`. Failed sends are not forwarded. Posts to Salesforce `Whatsapp__c`. Token is cached in Redis as Laravel `ff-access-token` (`{"access_token":"..."}`, TTL 12h) with in-memory fallback if `REDIS_HOST`/`REDIS_URL` is empty. Forward errors go to `api_logs` and must not fail the blast.

## Known gotchas

- **`got` v15 is ESM-only under CJS** — import as `require('got').default || require('got')` and call `got(endpoint, { method: 'POST', ... })`. Top-level `got.post` is undefined (`got[method] is not a function`).
- PM2 log lines containing the word "failed" (e.g. failed-queue startup logs) can show red in Dokploy but are just `console.log` info, not crashes. Monitor must not alert when one instance of a multi-instance app exits while another is still online (PM2 restart / cluster SIGINT). Verify with PM2 status / consumer count before assuming failure.

## Production checklist

- **DB connections**: `(PM2_QUEUE_INSTANCES + PM2_ADIRA_QUEUE_INSTANCES + PM2_FAILED_QUEUE_INSTANCES + 2) × DB_POOL_MAX` must stay below Postgres `max_connections`. Default: `(2+2+1+2) × 5 = 35`.
- **High-volume blast (10k–100k)**: see [docs/SERVER_SPECS.md](../../docs/SERVER_SPECS.md) for server tiers, env tuning, and throughput formulas.
- **Scheduler**: uses keyset pagination (`SCHEDULER_RECIPIENT_PAGE_SIZE`) — never loads all recipients into memory at once.
- **Batch cap**: `MAX_QUEUE_BATCH_SIZE` limits items per RabbitMQ message; worker splits oversized batches automatically.
- **Prefetch**: `RABBITMQ_PREFETCH` and `RABBITMQ_FAILED_PREFETCH` ≤ `DB_POOL_MAX` per process.
- **No metrics HTTP server in workers** — `config/metrics.js` only exports counters; never bind a port from worker imports (was port 3000 conflict).
- **RabbitMQ reconnect**: CloudAMQP `CONNECTION_FORCED` / socket drop must reconnect with heartbeat (`RABBITMQ_HEARTBEAT`, default 30s) and exponential backoff in `config/rabbitmq.js`. Close the old socket (`discardCurrent`) before `amqp.connect` so CloudAMQP does not accumulate zombie connections. Workers re-bind consumers via `restoreConsumers()`. SIGINT/SIGTERM still uses `closeRabbitMQ()` so reconnect does not fight shutdown.
- **Graceful shutdown**: workers and server register `SIGTERM`/`SIGINT` via `helpers/graceful_shutdown.js` → close RabbitMQ + Redis + `db.destroy()`.
- **DB startup**: `config/database.js` retries `SELECT 1` (default 20 × 3s) instead of immediately `process.exit(1)` so Postgres recovery (`starting up`) does not crash-loop PM2.
- **Security**: `ENABLE_STRESS_ENDPOINT=false` in production (disables `/api/monitor/stress-db`). Health check at `GET /api/health`.
- **Scheduler**: single instance only; overlap guard + `FOR UPDATE SKIP LOCKED` in transaction; `SCHEDULER_CHUNK_SIZE` default 50 (not 100).
- **Docker**: multi-stage build, non-root user, `pm2-runtime --env production`, healthcheck on `/api/health`.

## Deploy

- PM2: `ecosystem.config.js` — instances tunable via `PM2_QUEUE_INSTANCES`, `PM2_FAILED_QUEUE_INSTANCES`. Restart: `pm2 restart ecosystem.config.js --env production`.
- Docker: `Dockerfile` runs `pm2-runtime start ecosystem.config.js --env production`.
- CI: `.github/workflows/deploy-sandbox.yml` on `staging` (Dokploy webhook); `deploy-production.yml` on `production` (GHCR image + SSH `git pull` / `pm2 restart ecosystem.config.js --env production`). Needs secrets `PRODUCTION_SSH_HOST`, `PRODUCTION_SSH_USER`, `PRODUCTION_SSH_KEY`, `PRODUCTION_APP_DIR`.

## Key files

| Area | File |
|------|------|
| Queue manager | `src/queue/rabbitmq_manager.js` |
| Workers | `src/workers/broadcast_worker.js`, `src/workers/failed_worker.js` |
| Core logic | `src/services/broadcast_listener.js` |
| Providers | `src/services/whatsapp/one_engage_service.js`, `damcorp_service.js` |
| HSM payload build | `src/services/whatsapp/utils/content_utility.js` |
| DB pool | `src/config/database.js` |
| Concurrency | `src/helpers/concurrency.js` |
| Forward / Salesforce | `src/services/salesforce/salesforce_forward.js` |
| Redis cache | `src/config/redis.js` |
| Constants | `src/config/constants.js` |
