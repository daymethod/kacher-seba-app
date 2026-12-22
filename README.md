# কাছের সেবা Messenger — FadeHost app

TypeScript app on FadeHost (src/*.ts compiled to dist/*.js) with the **managed PostgreSQL** database created from
the FadeHost Databases page (Ira 2026-12-20: no SQLite). Start: `npm start` (`prestart` runs `tsc` build, then `node dist/server.js`;
listens on `PORT` || 8080, 0.0.0.0). Build: `npm run build`,
typecheck: `npm run typecheck` (strict). Dependencies: `pg`, `typescript`,
`@types/node`, `@types/pg` (typescript in dependencies so FadeHost
production install can build).

## Files
- `src/server.ts` (compiled `dist/server.js`) — HTTP server + D1/KV-compatible shims over a `pg` Pool +
  5-minute scheduled interval. Exports `createApp({pool})` for chaos tests.
- `src/worker.ts` (compiled `dist/worker.js`) — Messenger logic (AI chat, OTP, cancellation, queue + drain,
  matching, escalation, call follow-up, fail logs, deterministic fallback)
- `seed-categories.sql`, `seed-districts.sql` — idempotent seeds
  (42 categories after caregiver merge/delete, 64 districts), translated to
  PostgreSQL at startup
- `convert-backup.mjs` — D1 TSV backup -> PostgreSQL INSERT payload
- `convert-sqlite.mjs` — live SQLite file (downloaded from /data before
  deploy) -> PostgreSQL INSERT payload, all tables incl. kv/msg_queue
- `import-current-data.sql` — ready import payload from the Dec 20 backup
  (contains personal data; never commit/email/paste in chat)

## Database
Managed PostgreSQL 17 `kacher_seba` (free: 512MB RAM, Europe, private network
only, 1GB/day DB traffic, **no backups on free DB plan** — export regularly
via `GET /admin/export-sql` with SYNC_TOKEN and keep the file safe).
Connection comes only from the `DATABASE_URL` env var. If it is missing or
unreachable, the app exits loudly — there is no SQLite fallback.
Tables: providers, customers, requests, categories, districts,
provider_categories, matches, lead_staging, msg_queue, msg_lock, fail_logs,
kv (session/history/OTP/verified state with TTL).
`/health` runs `SELECT 1` and returns `{ok, service, db:"ok"|"fail"}`
(503 when the database is down) — use it to prove the database is working.

## Environment variables (set in FadeHost panel, never in code/chat/logs)
- `DATABASE_URL` — from Databases page -> kacher_seba -> Manage
  (reveal password there; build `postgres://postgres:<password>@<host>:5432/<db>`)
- `VERIFY_TOKEN` — Meta webhook verify token
- `PAGE_ACCESS_TOKEN` — Facebook Page access token
- `APP_SECRET` — Meta app secret (webhook signature + OTP HMAC key)
- `SUBQ_API_KEY`, `ENRAI_API_KEY` — AI providers (primary/fallback)
- `SMS_API_KEY`, `SMS_SENDER_ID` — BulkSMSBD OTP
- `OTP_ENABLED` — default on; set `false` only for Ira's temporary OTP-off experiment (registration completes with `mobile_confirmed=0`, `otp_bypass=1`; users are not told OTP is off)
- `SYNC_TOKEN` — for /admin/counts, /admin/diag, /admin/import-sql,
  /admin/export-sql, /admin/notify-open
- `PORT` — provided by FadeHost

## Routes
`/` landing, `/health`, `/privacy`, `/data-deletion`, `/webhook` (GET verify,
POST events), `/admin/counts`, `/admin/diag`, `/admin/import-sql`,
`/admin/export-sql`, `/admin/reprocess-latest`, `/admin/notify-open`
(SYNC_TOKEN).

## OTP
HMAC-SHA256 keyed with APP_SECRET (else SYNC_TOKEN), constant-time compare,
5-minute expiry, 5 attempts, resend after 1 minute, max 3 resends,
single-use delete. Code/hash never logged. With `OTP_ENABLED=false`, no OTP
SMS/code notice is sent and complete registrations insert as `otp_bypass=1`
while `mobile_confirmed` remains 0.

## TypeScript
Converted from server.mjs/worker.mjs 2026-12-20 at Ira's direction
("You should use typescript instead of javascript"). Strict tsconfig,
shared Env/Db/StateStore types in src/worker.ts. Old app .mjs files removed;
convert-*.mjs remain one-off data utilities. Chaos re-run on compiled
dist output: 58/58 PASS. Not deployed by this conversion.

## Chaos tests (before every deploy — Ira standing rule)
`../chaos-test/chaos-pg.mjs` (pg-mem + mocked upstreams, dev-only deps in
chaos-test/package.json): `cd ../chaos-test && npm install && node chaos-pg.mjs`.
Old SQLite chaos.mjs/chaos-ai.mjs are superseded by chaos-pg.mjs.
