// কাছের সেবা Messenger app for FadeHost (Node.js, no external dependencies)
// Adapts the Cloudflare Worker (worker.mjs, unchanged logic) to Node:
//  - env.DB    -> D1-compatible shim over built-in node:sqlite (persistent file under DATA_DIR)
//  - env.STATE -> KV-compatible shim over a kv table in the same SQLite file
//  - fetch handler -> node:http server on process.env.PORT || 8080, 0.0.0.0
//  - scheduled handler -> setInterval every 5 minutes (queue drain, escalation, call follow-up)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from './worker.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || (fs.existsSync('/data') ? '/data' : path.join(__dirname, 'data'));
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'kacher-seba.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

// --- Schema (mirrors Cloudflare D1 kacher-seba-registry + later columns) ---
db.exec(`
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY,name_bn TEXT NOT NULL,name_en TEXT,active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS districts(id INTEGER PRIMARY KEY,name_bn TEXT UNIQUE,name_en TEXT);
CREATE TABLE IF NOT EXISTS providers(id INTEGER PRIMARY KEY,psid TEXT,name TEXT NOT NULL,mobile TEXT NOT NULL UNIQUE,address TEXT,district TEXT NOT NULL,upazila TEXT,area TEXT,service_area TEXT,experience TEXT,availability TEXT,consent_at TEXT,mobile_confirmed INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'pending',note TEXT,service_type TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_providers_psid ON providers(psid);
CREATE TABLE IF NOT EXISTS provider_categories(provider_id INTEGER NOT NULL,category_id INTEGER NOT NULL,district TEXT NOT NULL,PRIMARY KEY(provider_id,category_id,district));
CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY,psid TEXT,name TEXT NOT NULL,mobile TEXT NOT NULL UNIQUE,address TEXT,district TEXT NOT NULL,upazila TEXT,area TEXT,consent_share_at TEXT,note TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_customers_psid ON customers(psid);
CREATE TABLE IF NOT EXISTS requests(id INTEGER PRIMARY KEY,customer_id INTEGER NOT NULL,category_id INTEGER NOT NULL,district TEXT NOT NULL,details TEXT,preferred_time TEXT,urgency TEXT,status TEXT NOT NULL DEFAULT 'open',source_lead_key TEXT UNIQUE,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lead_staging(kv_key TEXT PRIMARY KEY,psid TEXT,role TEXT,mobile TEXT,full_info TEXT,at TEXT,status TEXT NOT NULL,parsed TEXT,reason TEXT);
CREATE INDEX IF NOT EXISTS idx_staging_status ON lead_staging(status);
CREATE TABLE IF NOT EXISTS matches(id INTEGER PRIMARY KEY AUTOINCREMENT,request_id INTEGER NOT NULL,provider_id INTEGER NOT NULL,provider_response TEXT,informed_at TEXT,message_id TEXT,mobile_released_at TEXT,charge_required INTEGER NOT NULL DEFAULT 0,provider_called_at TEXT,customer_confirmed_call_at TEXT,call_conflict INTEGER DEFAULT 0,UNIQUE(request_id,provider_id));
CREATE TABLE IF NOT EXISTS msg_queue(id INTEGER PRIMARY KEY AUTOINCREMENT,psid TEXT NOT NULL,mid TEXT UNIQUE,text TEXT NOT NULL,created_at INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending');
CREATE TABLE IF NOT EXISTS msg_lock(psid TEXT PRIMARY KEY,owner TEXT NOT NULL,expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fail_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,at TEXT,stage TEXT,provider TEXT,model TEXT,psid TEXT,error TEXT,status INTEGER,latency_ms INTEGER,msg_len INTEGER,extra TEXT);
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY,value TEXT,expires_at INTEGER);
DROP VIEW IF EXISTS category_district_counts;
CREATE VIEW category_district_counts AS
SELECT pc.category_id,pc.district,COUNT(DISTINCT pc.provider_id) AS provider_count,
CASE WHEN COUNT(DISTINCT pc.provider_id)>=50 THEN 1 ELSE 0 END AS filled
FROM provider_categories pc JOIN providers p ON p.id=pc.provider_id AND p.status='active' AND p.mobile_confirmed=1
GROUP BY pc.category_id,pc.district;
`);
// Seed categories/districts (idempotent)
for (const f of ['seed-categories.sql', 'seed-districts.sql']) {
  try { db.exec(fs.readFileSync(path.join(__dirname, f), 'utf8')); }
  catch (e) { console.log('seed fail', f, e.message); }
}

// --- D1-compatible shim: prepare(sql).bind(...).run()/.first()/.all() ---
function norm(v) { return v === undefined ? null : (typeof v === 'boolean' ? (v ? 1 : 0) : v); }
class Stmt {
  constructor(sql) { this.sql = sql; this.args = []; }
  bind(...args) { this.args = args.map(norm); return this; }
  async run() {
    const r = db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async first() { return db.prepare(this.sql).get(...this.args) || null; }
  async all() { return { results: db.prepare(this.sql).all(...this.args) }; }
}
const DB = { prepare: (sql) => new Stmt(sql), exec: (sql) => db.exec(sql) };

// --- KV-compatible shim with TTL ---
const STATE = {
  async get(key) {
    const r = db.prepare('SELECT value,expires_at FROM kv WHERE key=?').get(key);
    if (!r) return null;
    if (r.expires_at && Date.now() > r.expires_at) { db.prepare('DELETE FROM kv WHERE key=?').run(key); return null; }
    return r.value;
  },
  async put(key, value, opts = {}) {
    const exp = opts.expirationTtl ? Date.now() + opts.expirationTtl * 1000 : null;
    db.prepare('INSERT INTO kv(key,value,expires_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,expires_at=excluded.expires_at')
      .run(key, String(value), exp);
  },
  async delete(key) { db.prepare('DELETE FROM kv WHERE key=?').run(key); },
};

const env = {
  DB, STATE,
  VERIFY_TOKEN: process.env.VERIFY_TOKEN,
  PAGE_ACCESS_TOKEN: process.env.PAGE_ACCESS_TOKEN,
  APP_SECRET: process.env.APP_SECRET,
  SUBQ_API_KEY: process.env.SUBQ_API_KEY,
  ENRAI_API_KEY: process.env.ENRAI_API_KEY,
  SMS_API_KEY: process.env.SMS_API_KEY,
  SMS_SENDER_ID: process.env.SMS_SENDER_ID,
  SYNC_TOKEN: process.env.SYNC_TOKEN,
};

// ctx.waitUntil: run in background, log failures (no Cloudflare 30s cancellation here)
const ctx = { waitUntil(p) { Promise.resolve(p).catch(e => console.log('waitUntil fail', e && e.message)); } };

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const safeUrl = String(req.url || '').replace(/([?&](?:hub\.verify_token|access_token|token)=)[^&]*/gi, '$1<redacted>');
  console.log('REQ', new Date().toISOString(), req.method, safeUrl);
  res.on('finish', () => console.log('RES', new Date().toISOString(), req.method, safeUrl, res.statusCode, (Date.now()-started)+'ms'));
  try {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 1024 * 1024) { res.writeHead(413, { 'Content-Type': 'text/plain' }); res.end('Payload too large'); return; } chunks.push(c); }
    const body = Buffer.concat(chunks);
    const url = 'http://' + (req.headers.host || 'localhost') + req.url;
    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
    });
    const response = await worker.fetch(request, env, ctx);
    const buf = Buffer.from(await response.arrayBuffer());
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(buf);
  } catch (e) {
    console.log('http fail', e && e.message);
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Internal error');
  }
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, '0.0.0.0', () => console.log('kacher-seba listening on 0.0.0.0:' + PORT + ' data=' + DATA_DIR));

// Scheduled work every 5 minutes: escalate stale, call follow-up, drain stuck queue
let scheduledRunning = false;
setInterval(async () => {
  if (scheduledRunning) { console.log('scheduled skip: previous run still running'); return; }
  scheduledRunning = true;
  try {
    db.prepare('DELETE FROM kv WHERE expires_at IS NOT NULL AND expires_at < ?').run(Date.now());
    await worker.scheduled({}, env, { waitUntil: (p) => Promise.resolve(p) });
  } catch (e) { console.log('scheduled fail', e && e.message); }
  finally { scheduledRunning = false; }
}, 5 * 60 * 1000);
