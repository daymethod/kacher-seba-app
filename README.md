# কাছের সেবা Messenger — FadeHost app

Node.js port of the Cloudflare Worker. No external dependencies; uses built-in
`node:sqlite` (Node >= 22.5). Start: `npm start` (listens on `PORT` || 8080, 0.0.0.0).

## Files
- `server.mjs` — HTTP server + D1/KV shims over SQLite + 5-minute scheduled interval
- `worker.mjs` — original Worker logic unchanged (AI chat, OTP, cancellation,
  queue + drain, matching, escalation, call follow-up, fail logs, deterministic fallback)
- `seed-categories.sql`, `seed-districts.sql` — idempotent seeds (42 categories, 64 districts)

## Storage
SQLite file `kacher-seba.db` under `DATA_DIR` env, else `/data` if present, else `./data`.
On FadeHost, files under `/data` survive redeploys. Tables: providers, customers,
requests, categories, districts, provider_categories, matches, lead_staging,
msg_queue, msg_lock, fail_logs, kv (session/history/OTP/verified state with TTL).

## Environment variables (set in FadeHost panel, never in code)
- `VERIFY_TOKEN` — Meta webhook verify token
- `PAGE_ACCESS_TOKEN` — Facebook Page access token
- `APP_SECRET` — Meta app secret (webhook signature check)
- `SUBQ_API_KEY`, `ENRAI_API_KEY` — AI providers (primary/fallback)
- `SMS_API_KEY`, `SMS_SENDER_ID` — BulkSMSBD OTP
- `SYNC_TOKEN` — optional, for /admin/counts, /admin/diag, /admin/notify-open
- `PORT` — provided by FadeHost; `DATA_DIR` — optional override

## Routes
`/` landing, `/health`, `/privacy`, `/data-deletion`, `/webhook` (GET verify, POST events),
`/admin/counts`, `/admin/diag`, `/admin/reprocess-latest`, `/admin/notify-open` (SYNC_TOKEN).

## Migration notes
- Point Meta webhook callback to `https://<app>.fadehost.app/webhook` after deploy.
- Existing Cloudflare D1/KV data is not auto-migrated; export/import separately if needed
  (providers/customers/requests). New registrations will accumulate in SQLite here.
- Free tier sleeps when idle: first webhook after sleep is delayed while waking.
