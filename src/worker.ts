// TypeScript conversion 2026-12-20 (Ira: use TypeScript instead of JavaScript).
// Shared contracts for the FadeHost Node app; runtime behaviour unchanged.
export type Row = Record<string, any>;
export interface DbStatement {
  bind(...args: any[]): DbStatement;
  run(): Promise<{ success: boolean; meta: { changes: number; last_row_id: number } }>;
  first(): Promise<any>;
  all(): Promise<{ results: any[] }>;
}
export interface Db {
  prepare(sql: string): DbStatement;
  exec(script: string): Promise<void>;
}
export interface StateStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}
export interface Env {
  DB: Db;
  STATE: StateStore;
  VERIFY_TOKEN?: string;
  PAGE_ACCESS_TOKEN?: string;
  APP_SECRET?: string;
  SUBQ_API_KEY?: string;
  DL_API_KEY?: string; // DL first fallback model, FadeHost env only
  DL_MODEL?: string; // optional override, default deepseek/deepseek-v4.1-flash-1214
  ENRAI_API_KEY?: string;
  ZAI_API_KEY?: string;
  TAVILY_API_KEY?: string; // real web search primary, FadeHost env only
  EXA_API_KEY?: string; // real web search fallback, FadeHost env only
  SMS_API_KEY?: string;
  SMS_SENDER_ID?: string;
  OTP_ENABLED?: string | boolean; // Ira temporary experiment: 'false' disables OTP, default on
  SYNC_TOKEN?: string;
  EMAIL_API_URL?: string;
  EMAIL_API_KEY?: string;
  WAITING_AFTER_MS?: string | number; // test override only; production unset = 15000
  OUTBOUND_PACE_MS?: string | number; // test override only; production unset = 500
  PAGE_ID?: string;
  TELEGRAM_BOT_TOKEN?: string; // BotFather token, FadeHost env only, never logged
  TELEGRAM_WEBHOOK_SECRET?: string; // setWebhook secret_token, env only
}
export interface ChatMessage {
  role: string;
  content?: string;
  tool_call_id?: string;
  tool_calls?: any[];
}
export interface ConversationState {
  history?: ChatMessage[];
  summary?: string;
  session?: Record<string, any>;
  [key: string]: any;
}
export interface ExecutionContextLike {
  waitUntil(p: Promise<unknown>): void;
}

// Temporary OTP-off experiment (Ira 2026-12-22): reversible switch.
// Default ON; only explicit false/0/off/no disables OTP. Users are not
// told OTP is temporarily off; the assistant simply never asks for a code.
function otpEnabled(env: Env): boolean {
  const v = String((env as any).OTP_ENABLED ?? 'true').trim().toLowerCase();
  return !['false', '0', 'off', 'no'].includes(v);
}
// Ira 2026-12-29: OTP-off experiment ENDS for Telegram manual-mobile
// registration. Typed mobile on Telegram always needs SMS OTP, even
// while OTP_ENABLED=false; own contact-share is verified (no OTP).
// Messenger is referral-only (no registration), so its OTP gate only
// matters for legacy OTP_ENABLED=true paths.
function otpRequiredFor(env: Env, psid?: string): boolean {
  return isTelegramPsid(psid) ? true : otpEnabled(env);
}
const GRAPH = 'https://graph.facebook.com/v21.0';async function hmacHex(secret: string, raw: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

// ===== Telegram channel (Ira 2026-12-27: same app/DB/AI as Messenger) =====
// Telegram users live in the SAME tables/session/queue with a "tg:<id>"
// psid namespace, which can never collide with numeric Messenger PSIDs.
// send()/senderAction()/sendSmart() route by prefix; Facebook restriction
// state never gates Telegram, and Telegram failures never gate Messenger.
// Inert when TELEGRAM_BOT_TOKEN is absent: webhook answers 503 and no
// Telegram API call is attempted; Messenger behaviour is unchanged.
function isTelegramPsid(psid?: string): boolean {
  return typeof psid === 'string' && psid.startsWith('tg:');
}
function telegramConfigured(env: Env): boolean { return !!env.TELEGRAM_BOT_TOKEN; }
// Channel-correct wording (Ira 2026-12-29): Telegram users must never be
// told work updates come by mobile message/Messenger, and vice versa.
const MSG_WORK_LINE = 'কাজের অনুরোধ বা আপডেট মোবাইল নাম্বারে মেসেজ পাঠিয়ে বা মেসেঞ্জারে জানানো হয়।';
const TG_WORK_LINE = 'কাজের অনুরোধ বা আপডেট টেলিগ্রামে মেসেজ পাঠিয়ে জানানো হয়।';
function workLineFor(psid?: string): string { return isTelegramPsid(psid) ? TG_WORK_LINE : MSG_WORK_LINE; }
function channelWording(text: string, psid?: string): string {
  let t = String(text || '');
  if (isTelegramPsid(psid)) {
    t = t.replace(/কাজের অনুরোধ বা আপডেট[^।\n]*(?:মোবাইল নাম্বারে মেসেজ|মেসেঞ্জারে)[^।\n]*জানানো হয়।/g, TG_WORK_LINE);
    t = t.replace(/"?কাছের সেবা"?\s*ফেসবুক পেজের মেসেঞ্জার সহকারী/g, '"কাছের সেবা" টেলিগ্রাম সহকারী');
    t = t.replace(/কাছের সেবা পেজের মেসেঞ্জার সহকারী/g, 'কাছের সেবা টেলিগ্রাম সহকারী');
    t = t.replace(/ফেসবুক পেজের মেসেঞ্জার সহকারী/g, 'টেলিগ্রাম সহকারী');
    t = t.replace(/মেসেঞ্জার সহকারী/g, 'টেলিগ্রাম সহকারী');
    t = t.replace(/(?:https?:\/\/)?(?:fb\.me|m\.me)\/kacherseba\b/g, 't.me/kacherseba_bot');
    t = t.replace(/Messenger-এ মেসেজ (করুন|পাঠান)/g, 'টেলিগ্রামে মেসেজ $1');
    t = t.replace(/মেসেঞ্জারে মেসেজ (করুন|পাঠান)/g, 'টেলিগ্রামে মেসেজ $1');
    t = t.replace(/ফেসবুক পেজে মেসেজ (করুন|পাঠান)/g, 'টেলিগ্রামে মেসেজ $1');
  } else {
    t = t.replace(/কাজের অনুরোধ বা আপডেট টেলিগ্রামে মেসেজ পাঠিয়ে জানানো হয়।/g, MSG_WORK_LINE);
    t = t.replace(/"?কাছের সেবা"?\s*টেলিগ্রাম সহকারী/g, '"কাছের সেবা" ফেসবুক পেজের মেসেঞ্জার সহকারী');
    // t.me/kacherseba_bot referral stays on Messenger (Ira 2026-12-29:
    // no Messenger registration, refer to Telegram with link).
  }
  return t;
}
const TG_REFERRAL_VARIANTS = [
  'ধন্যবাদ। এখন থেকে রেজিস্ট্রেশন ও সেবার কাজ টেলিগ্রামে হচ্ছে। অনুগ্রহ করে t.me/kacherseba_bot লিংকে গিয়ে Start চাপুন, তারপর সেবা দেবো বা সেবা নেবো বেছে নিয়ে সেখানেই মেসেজ করুন।',
  'আপনার মেসেজ পেয়েছি। মেসেঞ্জারে এখন রেজিস্ট্রেশন করা হচ্ছে না — টেলিগ্রামে মেসেজ করুন: t.me/kacherseba_bot । Start চেপে সেবা দেবো / সেবা নেবো বেছে নিলেই সেখান থেকে এগোনো যাবে।',
  'সেবা দিতে বা নিতে এখন টেলিগ্রাম বটে আসুন: t.me/kacherseba_bot । লিংকে ক্লিক করে Start চাপুন এবং সেবা দেবো বা সেবা নেবো বেছে নিয়ে আপনার তথ্য সেখানেই পাঠান।',
  'ধন্যবাদ মেসেজ করার জন্য। নতুন রেজিস্ট্রেশন ও কাজের আপডেট এখন টেলিগ্রামে — t.me/kacherseba_bot লিংকে গিয়ে Start চাপুন, সেবা দেবো / সেবা নেবো বেছে নিন।',
];
let referralCounter = 0;
function messengerReferralText(psid: string, statusLine?: string): string {
  const v = TG_REFERRAL_VARIANTS[(referralCounter++) % TG_REFERRAL_VARIANTS.length];
  return statusLine ? statusLine + '\n' + v : v;
}
let telegramCooldownUntil = 0; // Telegram 429 retry_after backoff (global, conservative)
const telegramLastSendAt = new Map<string, number>();
function sanitizeTgError(env: Env, msg: string): string {
  let out = String(msg || '');
  if (env.TELEGRAM_BOT_TOKEN) out = out.split(env.TELEGRAM_BOT_TOKEN).join('<redacted>');
  return out.replace(/bot[^/\s]+/g, 'bot<redacted>').slice(0, 200);
}
async function telegramApi(env: Env, method: string, payload: Row): Promise<Row> {
  if (!env.TELEGRAM_BOT_TOKEN) return { ok: false, status: 0, error: 'telegram_not_configured' };
  const now = Date.now();
  if (method === 'sendMessage' && now < telegramCooldownUntil)
    return { ok: false, status: 429, retryAfter: Math.ceil((telegramCooldownUntil - now) / 1000), error: 'telegram_cooldown' };
  const started = Date.now();
  try {
    const res = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method, {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body: any = await res.json().catch(() => null);
    console.log('TGAPI', new Date().toISOString(), method, res.status, (Date.now() - started) + 'ms');
    if (res.ok && body && body.ok) return { ok: true, status: res.status, result: body.result };
    const retryAfter = Number(body?.parameters?.retry_after || 0);
    if (res.status === 429 || retryAfter > 0) {
      // Respect Telegram backoff, capped at 5 min so a huge retry_after
      // cannot silence the bot forever; ai_retry re-delivers later.
      telegramCooldownUntil = Date.now() + Math.min(Math.max(retryAfter, 1), 300) * 1000;
    }
    return { ok: false, status: res.status, retryAfter: retryAfter || undefined,
      error: sanitizeTgError(env, String(body?.description || ('http ' + res.status))) };
  } catch (e: any) {
    console.log('TGAPI fail', method, sanitizeTgError(env, e.name + ': ' + e.message));
    return { ok: false, status: 0, error: sanitizeTgError(env, e.name + ': ' + e.message) };
  }
}
// Ira keyboard rules: role buttons remove after role chosen, but the
// mobile contact-share button STAYS (contact-only keyboard, re-sent on
// replies) until the mobile is verified (own contact-share or OTP
// correct) or registration completes; only then remove_keyboard.
// State persisted in KV tgkb:<psid> = contact|done (restart-safe).
const telegramRemoveKeyboardNext = new Set<string>();
const telegramContactKeyboardPsids = new Set<string>();
const telegramKeyboardDonePsids = new Set<string>();
const TG_CONTACT_KEYBOARD = { keyboard: [
  [{ text: 'আমার মোবাইল নম্বর পাঠান', request_contact: true }],
], resize_keyboard: true, one_time_keyboard: false, is_persistent: true };
async function setTgKeyboardState(env: Env, psid: string, state: 'contact' | 'done') {
  if (!isTelegramPsid(psid)) return;
  if (state === 'contact') {
    if (telegramKeyboardDonePsids.has(psid)) return;
    if (env.STATE) { try { if (await env.STATE.get('tgkb:' + psid) === 'done') {
      telegramKeyboardDonePsids.add(psid); return; } } catch {} }
    telegramContactKeyboardPsids.add(psid); telegramRemoveKeyboardNext.delete(psid);
  } else {
    telegramKeyboardDonePsids.add(psid); telegramContactKeyboardPsids.delete(psid);
    telegramRemoveKeyboardNext.add(psid);
  }
  if (env.STATE) { try { await env.STATE.put('tgkb:' + psid, state, { expirationTtl: 60 * 60 * 24 * 365 }); } catch {} }
}
async function forceTgContactKeyboard(env: Env, psid: string) {
  if (!isTelegramPsid(psid)) return;
  telegramKeyboardDonePsids.delete(psid); telegramRemoveKeyboardNext.delete(psid);
  telegramContactKeyboardPsids.add(psid);
  if (env.STATE) { try { await env.STATE.put('tgkb:' + psid, 'contact', { expirationTtl: 60 * 60 * 24 * 365 }); } catch {} }
}
async function telegramKeyboardMarkup(env: Env, psid: string, explicit?: Row): Promise<Row | undefined> {
  if (explicit) return explicit;
  if (telegramRemoveKeyboardNext.has(psid)) return { remove_keyboard: true };
  if (telegramContactKeyboardPsids.has(psid)) return TG_CONTACT_KEYBOARD;
  if (telegramKeyboardDonePsids.has(psid)) return undefined;
  if (env.STATE) {
    try {
      const st = await env.STATE.get('tgkb:' + psid);
      if (st === 'contact') { telegramContactKeyboardPsids.add(psid); return TG_CONTACT_KEYBOARD; }
      if (st === 'done') { telegramKeyboardDonePsids.add(psid); return undefined; }
    } catch {}
  }
  // Already-registered/verified users: clear any stale keyboard once.
  try {
    if (await verifiedRegistration(env, psid)) {
      await setTgKeyboardState(env, psid, 'done');
      return { remove_keyboard: true };
    }
  } catch {}
  return undefined;
}
async function telegramSend(env: Env, psid: string, text: string, replyMarkup?: Row) {
  const chatId = psid.slice(3);
  if (!/^\d+$/.test(chatId)) return { ok: false, status: 0, error: 'bad_telegram_id' };
  // Telegram text limit is 4096 chars; chunk long AI replies.
  const chunks: string[] = [];
  let rest = String(text || '');
  while (rest.length > 4000) { let cut = rest.lastIndexOf('\n', 4000); if (cut < 500) cut = 4000; chunks.push(rest.slice(0, cut)); rest = rest.slice(cut).trimStart(); }
  if (rest) chunks.push(rest);
  let last: Row = { ok: false, status: 0 };
  for (let i = 0; i < chunks.length; i++) {
    // Per-chat pacing (Telegram ~1 msg/s/chat); test timing scale = no wait.
    const pace = Number((env as any).WAITING_AFTER_MS) > 0 ? 0 : 350;
    const wait = (telegramLastSendAt.get(psid) || 0) + pace - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    telegramLastSendAt.set(psid, Date.now());
    const payload: Row = { chat_id: chatId, text: chunks[i] };
    if (i === chunks.length - 1) {
      const markup = await telegramKeyboardMarkup(env, psid, replyMarkup);
      if (markup) payload.reply_markup = markup;
    }
    last = await telegramApi(env, 'sendMessage', payload);
    if (last.ok) {
      if (i === chunks.length - 1) telegramRemoveKeyboardNext.delete(psid);
      lastMessageSentAt.set(psid, Date.now());
      if (!WAITING_MSGS.includes(chunks[i])) lastRealMessageSentAt.set(psid, Date.now());
    } else {
      await failLog(env, 'tg_send', { psid, status: last.status || 0,
        error: sanitizeTgError(env, String(last.error || 'telegram send failed')) });
      break;
    }
  }
  return last;
}
const telegramLastTypingAt = new Map<string, number>();
async function telegramTyping(env: Env, psid: string) {
  const now = Date.now();
  if (now - (telegramLastTypingAt.get(psid) || 0) < 4000) return; // chat action lasts ~5s
  telegramLastTypingAt.set(psid, now);
  await telegramApi(env, 'sendChatAction', { chat_id: psid.slice(3), action: 'typing' }).catch(() => {});
}
// --- Facebook API budget saving (2026-12-20, batched for next deploy) ---
// Messenger budget is 200 x engaged users / rolling 24h, and every
// mark_seen / typing_on / typing_off / message send counts. A 20-message
// burst used to cost 40 sender-action calls before the AI even ran
// (enqueueText + handleTextAI both fired mark_seen + typing_on per message),
// plus a typing refresh every 8s and a typing_off after the reply.
// Now: sender actions are de-duplicated per user, typing refreshes every
// 10s (indicator lasts ~20s), typing_off is skipped when a message was
// just sent (sending clears it), every Graph call is logged with Meta's
// rate-limit usage headers, and sender actions pause for 15 minutes after
// a restriction/rate-limit error instead of hammering the budget.
const lastSenderActionAt = new Map<string, number>(); // psid:action -> ms
const lastMessageSentAt = new Map<string, number>();  // psid -> ms of last successful send
const lastRealMessageSentAt = new Map<string, number>(); // excludes waiting msgs
let senderActionCooldownUntil = 0;
// --- Messenger restriction handling (Ira test 2026-12-21 14:39 UTC) ---
// Facebook 400 code 10 subcode 1893063 = Page temporarily restricted from
// sending. Retrying waiting/reply 3x in ~15s can worsen it. On restriction:
// STOP all immediate Messenger retries, set escalating cooldown (30 min,
// then 60 min within 24h), queue reply/fallback in ai_retry for after the
// cooldown, pause typing/mark_seen, SMS-fallback important replies when a
// mobile is known, and email Ira once (deduped). Window errors
// (2018278/2534022) cool down only that psid. State persists in kv so a
// restart does not resume hammering.
let fbGlobalCooldownUntil = 0;
// Hard restriction (2026-12-27 live: code 2022 subcode 1404078,
// "temporarily restricted from messaging users until 23 January 2027
// at 11:40"). Unlike 1893063's 30/60-min cooldown, this blocks ALL
// Graph message sends until Facebook's stated end (or manual clear
// via POST /admin/clear-fb-restriction). The app previously did not
// recognise 2022, set no cooldown, and retried waiting sends every
// few seconds (attempts 15-20 in Ira's log) burning API calls.
let fbHardRestrictionUntil = 0;
let fbHardRestrictionInfo: { code: number; subcode: number; until: number; at: number } | null = null;
const fbPsidCooldownUntil = new Map<string, number>();
let fbRestrictionLoaded = false;
let fbRestrictionLoadPromise: Promise<void> | null = null;
// Serialize ALL Graph message calls (send + sender actions). Live leak
// 2026-12-21 15:01 UTC: waiting timer and reply send ran concurrently,
// both passed the gate before either saw 1893063, so extra attempts hit
// Facebook after restriction was detected. With one lock, the second
// caller re-checks the cooldown flag after the first sets it: exactly
// one Graph attempt, the rest gated with zero Graph calls.
let fbGraphChain: Promise<unknown> = Promise.resolve();
// Outbound pacing (kept through queue rollback): every outbound Messenger message (reply, waiting, fallback, proactive)
// goes through the serialized Graph lock AND a global pacing gap, so a
// burst of inbound messages can never become a burst of outbound sends
// to Facebook. Sender actions (typing/mark_seen) are already deduped.
let lastGraphMessageAt = 0;
function outboundPaceMs(env: Env) {
  const v = Number((env as any).OUTBOUND_PACE_MS);
  if (Number.isFinite(v) && v >= 0 && (env as any).OUTBOUND_PACE_MS !== undefined) return v;
  const w = Number((env as any).WAITING_AFTER_MS);
  if (w > 0) return Math.min(50, w); // chaos-test timing scale only
  return 500;
}
async function paceOutbound(env: Env) {
  const wait = lastGraphMessageAt + outboundPaceMs(env) - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
}
function withFbGraphLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = fbGraphChain.then(fn, fn);
  fbGraphChain = run.then(() => {}, () => {});
  return run;
}
let fbRestrictionEmailAt = 0;
const FB_RESTRICT_BASE_MS = 30 * 60 * 1000;
function isHardRestrictionError(code: number, subcode: number) {
  return code === 2022 && subcode === 1404078;
}
function isRestrictionError(code: number, subcode: number) {
  return (code === 10 && subcode === 1893063) || subcode === 2018278 || subcode === 2534022
    || isHardRestrictionError(code, subcode);
}
// Parse "until 23 January 2027 at 11:40" (also "until January 23, 2027
// at 11:40") from Facebook's message. Facebook states no timezone;
// interpret as Asia/Dhaka (UTC+6, Page audience). If it was really
// UTC we resume at most 6h early, make ONE gated attempt, get 2022
// again and re-arm the hard stop -- never a retry burst.
function parseFbRestrictionUntil(message: string): number {
  const months: Record<string, number> = { january: 0, february: 1, march: 2, april: 3, may: 4,
    june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
  const m = String(message || '');
  let day = 0, mon = -1, year = 0, hh = 0, mm = 0;
  let x = m.match(/until\s+(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s+at\s+(\d{1,2}):(\d{2}))?/i);
  if (x) { day = +x[1]; mon = months[x[2].toLowerCase()] ?? -1; year = +x[3]; hh = +(x[4] || 0); mm = +(x[5] || 0); }
  else {
    x = m.match(/until\s+([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})(?:\s+at\s+(\d{1,2}):(\d{2}))?/i);
    if (x) { mon = months[x[1].toLowerCase()] ?? -1; day = +x[2]; year = +x[3]; hh = +(x[4] || 0); mm = +(x[5] || 0); }
  }
  if (!day || mon < 0 || !year) return 0;
  const t = Date.UTC(year, mon, day, hh - 6, mm); // Asia/Dhaka = UTC+6
  return Number.isFinite(t) ? t : 0;
}
function fbRestrictionState() {
  const until = fbCooldownUntil();
  return { restricted: Date.now() < until, hard: Date.now() < fbHardRestrictionUntil,
    code: fbHardRestrictionInfo?.code || null, subcode: fbHardRestrictionInfo?.subcode || null,
    until_ms: until || null, until_iso: until ? new Date(until).toISOString() : null };
}
async function clearFbRestriction(env: Env) {
  fbGlobalCooldownUntil = 0; fbHardRestrictionUntil = 0; fbHardRestrictionInfo = null;
  fbPsidCooldownUntil.clear(); senderActionCooldownUntil = 0;
  if (env.STATE) { try { await env.STATE.delete('fb:restrict:global'); } catch {} }
  return fbRestrictionState();
}
// Hard stop: kill every typing refresh and waiting sequence NOW, so
// no timer can fire another Graph attempt. Queued replies live in
// ai_retry with next_at = restriction end; handlers queue their turn.
function stopAllTypingAndWaiting() {
  // Facebook hard restriction only: Telegram typing/waiting keep running.
  for (const psid of [...typingGuards.keys()]) if (!isTelegramPsid(psid)) stopTypingGuard(psid);
  for (const guard of waitingGuards.values()) {
    if (isTelegramPsid(guard.psid)) continue;
    guard.stopped = true; guard.stoppedReason = 'restricted'; guard.awaitingRetry = false;
    if (guard.timer) clearTimeout(guard.timer);
  }
}
function isWindowError(subcode: number) { return subcode === 2018278 || subcode === 2534022; }
async function loadFbRestriction(env: Env) {
  if (fbRestrictionLoaded) return;
  // Share one load promise: concurrent callers must not pass the gate
  // while the kv read is still in flight.
  if (!fbRestrictionLoadPromise) {
    fbRestrictionLoadPromise = (async () => {
      if (env.STATE) {
        try {
          const g = JSON.parse(await env.STATE.get('fb:restrict:global') || 'null');
          if (g && Number(g.until) > Date.now()) {
            fbGlobalCooldownUntil = Math.max(fbGlobalCooldownUntil, Number(g.until));
            if (g.hard) { fbHardRestrictionUntil = Math.max(fbHardRestrictionUntil, Number(g.until));
              fbHardRestrictionInfo = { code: Number(g.code) || 2022, subcode: Number(g.subcode) || 1404078,
                until: fbHardRestrictionUntil, at: Number(g.at) || 0 };
              senderActionCooldownUntil = Math.max(senderActionCooldownUntil, fbHardRestrictionUntil); }
          }
        } catch {}
      }
      fbRestrictionLoaded = true;
    })();
  }
  await fbRestrictionLoadPromise;
}
function fbCooldownUntil(psid?: string) {
  if (isTelegramPsid(psid)) return 0; // Facebook restriction never gates Telegram
  return Math.max(fbGlobalCooldownUntil, fbHardRestrictionUntil,
    psid ? (fbPsidCooldownUntil.get(psid) || 0) : 0);
}
function isSendRestricted(psid?: string) { return Date.now() < fbCooldownUntil(psid); }
async function noteFbRestriction(env: Env, psid: string, code: number, subcode: number, stage: string, hardUntilMs = 0) {
  const now = Date.now();
  // IMMEDIATE in-memory flag, synchronously before ANY await (kv strikes
  // read/write, failLog, email). Live leak 15:01 UTC: flag was set only
  // after kv awaits, so a concurrent waiting send passed the gate and
  // hit Facebook again after restriction was already detected.
  const hard = isHardRestrictionError(code, subcode);
  if (hard) {
    // No stated end (unparseable): hold 30 days or until manual clear,
    // never fall back to 30-min retry cycles against a hard block.
    const until = hardUntilMs > now ? hardUntilMs : now + 30 * 24 * 60 * 60 * 1000;
    fbHardRestrictionUntil = Math.max(fbHardRestrictionUntil, until);
    fbHardRestrictionInfo = { code, subcode, until: fbHardRestrictionUntil, at: now };
    fbGlobalCooldownUntil = Math.max(fbGlobalCooldownUntil, fbHardRestrictionUntil);
    senderActionCooldownUntil = Math.max(senderActionCooldownUntil, fbHardRestrictionUntil);
    stopAllTypingAndWaiting();
    if (env.STATE) { try { await env.STATE.put('fb:restrict:global',
      JSON.stringify({ until: fbHardRestrictionUntil, code, subcode, at: now, hard: true }),
      { expirationTtl: Math.min(400 * 24 * 60 * 60,
          Math.ceil((fbHardRestrictionUntil - now) / 1000) + 24 * 60 * 60) }); } catch {} }
    await failLog(env, 'fb_restricted', { psid, status: 400,
      error: 'code ' + code + ' subcode ' + subcode + ' stage ' + stage +
        ' hard_until ' + new Date(fbHardRestrictionUntil).toISOString() });
    await emailRestrictionAlert(env, { code, subcode, stage, hard: true,
      untilIso: new Date(fbHardRestrictionUntil).toISOString(),
      cooldownMin: Math.round((fbHardRestrictionUntil - now) / 60000), strikes: 1 });
    return fbHardRestrictionUntil;
  }
  const provisionalUntil = now + FB_RESTRICT_BASE_MS;
  if (isWindowError(subcode) && psid) {
    fbPsidCooldownUntil.set(psid, Math.max(fbPsidCooldownUntil.get(psid) || 0, provisionalUntil));
  } else {
    fbGlobalCooldownUntil = Math.max(fbGlobalCooldownUntil, provisionalUntil);
    senderActionCooldownUntil = Math.max(senderActionCooldownUntil, fbGlobalCooldownUntil);
  }
  let strikes = 1;
  if (env.STATE) {
    try {
      const prev = JSON.parse(await env.STATE.get('fb:restrict:strikes') || 'null');
      if (prev && now - Number(prev.at || 0) < 24 * 60 * 60 * 1000) strikes = Number(prev.count || 0) + 1;
      await env.STATE.put('fb:restrict:strikes', JSON.stringify({ count: strikes, at: now }),
        { expirationTtl: 48 * 60 * 60 });
    } catch {}
  }
  const cooldownMs = Math.min(60 * 60 * 1000, FB_RESTRICT_BASE_MS * strikes);
  const until = now + cooldownMs;
  if (isWindowError(subcode) && psid) {
    fbPsidCooldownUntil.set(psid, Math.max(fbPsidCooldownUntil.get(psid) || 0, until));
    if (env.STATE) { try { await env.STATE.put('fb:restrict:' + psid, String(until), { expirationTtl: 2 * 60 * 60 }); } catch {} }
  } else {
    fbGlobalCooldownUntil = Math.max(fbGlobalCooldownUntil, until);
    senderActionCooldownUntil = Math.max(senderActionCooldownUntil, fbGlobalCooldownUntil);
    if (env.STATE) { try { await env.STATE.put('fb:restrict:global',
      JSON.stringify({ until: fbGlobalCooldownUntil, code, subcode, at: now }), { expirationTtl: 48 * 60 * 60 }); } catch {} }
  }
  await failLog(env, 'fb_restricted', { psid, status: 400,
    error: 'code ' + code + ' subcode ' + subcode + ' stage ' + stage + ' cooldown_min ' + Math.round(cooldownMs / 60000) });
  await emailRestrictionAlert(env, { code, subcode, stage, cooldownMin: Math.round(cooldownMs / 60000), strikes });
  return fbCooldownUntil(psid);
}
// Problem-alert email (Ira rule: auto-fix first, then email). Deterministic
// code via existing EMAIL_API_URL, deduped 6h, no psid/mobile/secret inside.
async function emailRestrictionAlert(env: Env, d: Row) {
  if (!env.EMAIL_API_URL) return false;
  const now = Date.now();
  if (now - fbRestrictionEmailAt < 6 * 60 * 60 * 1000) return false;
  if (env.STATE) {
    try {
      const seen = Number(await env.STATE.get('fb:restrict:emailed') || 0);
      if (seen && now - seen < 6 * 60 * 60 * 1000) { fbRestrictionEmailAt = seen; return false; }
      await env.STATE.put('fb:restrict:emailed', String(now), { expirationTtl: 24 * 60 * 60 });
    } catch {}
  }
  fbRestrictionEmailAt = now;
  const body = [
    'কাছের সেবা problem alert: Facebook Messenger sending restricted',
    'Time: ' + new Date(now).toISOString(),
    'Error: code ' + d.code + ' subcode ' + d.subcode + ' at stage ' + d.stage,
    'Impact: Messenger replies/waiting messages cannot be sent until the restriction lifts.',
    'Auto-fix already applied: all immediate Messenger retries stopped, typing/mark_seen paused,',
    d.hard ? 'HARD restriction until ' + d.untilIso + ' (or manual clear); zero Graph message sends until then, replies queued in ai_retry'
      : 'send cooldown ' + d.cooldownMin + ' minutes (strike ' + d.strikes + '), replies queued in ai_retry',
    'for after the cooldown, SMS fallback for important registration/OTP/order replies when a mobile is known.',
    'What Ira needs to do: nothing now. If it repeats after the cooldown, check Page quality /',
    'Business Suite for a messaging restriction notice.',
    'Sent automatically by the app code. No AI used to send this email.',
  ].join('\n');
  try {
    const res = await fetch(env.EMAIL_API_URL, { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: '000romjanali@gmail.com',
        subject: '[কাছের সেবা] Problem: Messenger sending restricted (' + d.code + '/' + d.subcode + ')',
        body, secret: env.EMAIL_API_KEY || '' }) });
    console.log('restriction alert email', res.status);
    return res.ok;
  } catch (e: any) { console.log('restriction alert email fail', e.message); return false; }
}
// Important = registration/OTP/order/task context, not casual chat.
async function isImportantReply(env: Env, psid: string, text: string): Promise<boolean> {
  if (/রেজিস্ট্রেশন|যাচাই|otp|ওটিপি|সেবা দেবো|সেবা নেবো|সেবা দিব|সেবা নিব|কাজ চাই|চাকরি|অর্ডার|অনুরোধ|ড্রাইভার|ইলেকট্রিক|মিস্ত্রি|registration|order/i.test(String(text || ''))) return true;
  try { if (env.STATE && await env.STATE.get('otp:' + psid)) return true; } catch {}
  try { if (await verifiedRegistration(env, psid)) return true; } catch {}
  return false;
}
// SMS fallback while Messenger is restricted: known mobile + important
// reply only, existing caps in sendSms, fb.me/kacherseba, never ask reply
// to the sender number, logged into session, once per restriction episode.
async function maybeSmsFallback(env: Env, psid: string, text: string, forceImportant = false): Promise<boolean> {
  if (isTelegramPsid(psid)) return false; // SMS fallback is Messenger-restriction only
  if (!forceImportant && !(await isImportantReply(env, psid, text))) return false;
  const mobile = await mobileForPsid(env, psid);
  if (!mobile) { await appendSession(env, psid, 'assistant', '[SMS পাঠানো যায়নি: মোবাইল পাওয়া যায়নি] Messenger restricted'); return false; }
  const epKey = 'sms-restrict:' + psid + ':' + fbCooldownUntil(psid);
  if (env.STATE && await env.STATE.get(epKey)) return false;
  const smsText = 'কাছের সেবা: আপনার মেসেজ পেয়েছি। এখন রেজিস্ট্রেশন ও সেবার কাজ টেলিগ্রামে হচ্ছে: t.me/kacherseba_bot — Start চেপে সেবা দেবো বা সেবা নেবো বেছে নিন।';
  const ok = await sendSms(env, mobile, smsText);
  if (ok && env.STATE) await env.STATE.put(epKey, '1', { expirationTtl: 24 * 60 * 60 });
  await appendSession(env, psid, 'assistant', (ok ? '[SMS পাঠানো হয়েছে] ' : '[SMS পাঠানো যায়নি] ') + smsText);
  return ok;
}
function logFbCall(kind: string, res: Response, started: number) {
  const usage = res.headers.get('x-app-usage') || res.headers.get('x-business-use-case-usage') || '';
  console.log('FBAPI', new Date().toISOString(), kind, res.status, (Date.now() - started) + 'ms', usage ? 'usage=' + usage : '');
}
async function noteFbError(kind: string, res: Response, env?: Env, psid?: string) {
  const body = await res.text().catch(() => '');
  console.log(kind + ' error', res.status, body.slice(0, 500));
  let code = 0; let subcode = 0; let message = '';
  try { const e = JSON.parse(body)?.error || {}; code = e.code || 0; subcode = e.error_subcode || 0; message = e.message || ''; } catch {}
  if (env && isRestrictionError(code, subcode)) {
    const until = await noteFbRestriction(env, psid || '', code, subcode, kind,
      isHardRestrictionError(code, subcode) ? parseFbRestrictionUntil(message) : 0);
    return { code, subcode, restricted: true, cooldownUntil: until };
  }
  // 10 = permission/restriction, 32/613/80001 = rate limit: stop spending
  // budget on sender actions for a while; real message sends still try once.
  if ([10, 32, 190, 613, 80001].includes(code)) senderActionCooldownUntil = Date.now() + 15 * 60 * 1000;
  return { code, subcode, restricted: false, cooldownUntil: 0 };
}
function gatedSendResult(psid: string) {
  const hard = Date.now() < fbHardRestrictionUntil;
  return { ok: false, status: 400, code: hard ? 2022 : 10, subcode: hard ? 1404078 : 1893063,
    restricted: true, hard, cooldownUntil: fbCooldownUntil(psid) };
}
async function send(env: Env, psid: string, text: string, opts?: Row) {
  if (!manualSendPsids.has(psid)) text = channelWording(text, psid);
  // Typing refresh stops BEFORE final reply (Ira 2026-12-29): no
  // sendChatAction/typing_on after final message. Waiting msgs exempt.
  if (!(typeof WAITING_MSGS !== 'undefined' && WAITING_MSGS.includes(text))) stopTypingGuard(psid);
  const res: any = isTelegramPsid(psid) ? await telegramSend(env, psid, text, opts?.telegramMarkup)
    : await withFbGraphLock(() => sendLocked(env, psid, text, opts?.quickReplies));
  if (res && res.ok) await logChat(env, psid, manualSendPsids.has(psid) ? 'manual' : 'assistant', text);
  return res;
}
async function sendLocked(env: Env, psid: string, text: string, quickReplies?: Row[]) {
  await loadFbRestriction(env);
  if (isSendRestricted(psid)) {
    // Restricted: do NOT call Facebook at all (retrying worsens it).
    return gatedSendResult(psid);
  }
  // Messenger text limit is 2000 chars; chunk long AI replies.
  const chunks = [];
  let rest = String(text || '');
  while (rest.length > 1900) { let cut = rest.lastIndexOf('\n', 1900); if (cut < 500) cut = 1900; chunks.push(rest.slice(0, cut)); rest = rest.slice(cut).trimStart(); }
  if (rest) chunks.push(rest);
  let last: { ok: boolean; status: number; code?: number; subcode?: number; restricted?: boolean; cooldownUntil?: number; clone?: () => Response } = { ok: false, status: 0 };
  for (let ci = 0; ci < chunks.length; ci++) { const chunk = chunks[ci];
    if (isSendRestricted(psid)) {
      return gatedSendResult(psid);
    }
    await paceOutbound(env);
    if (isSendRestricted(psid)) {
      return gatedSendResult(psid);
    }
    lastGraphMessageAt = Date.now();
    const started = Date.now();
    try {
      const res = await fetch(GRAPH + '/me/messages', {
        method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.PAGE_ACCESS_TOKEN },
        body: JSON.stringify({ recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text: chunk, ...(ci === chunks.length - 1 && quickReplies ? { quick_replies: quickReplies } : {}) } }),
      });
      logFbCall('message', res, started);
      let err: { code: number; subcode: number; restricted?: boolean; cooldownUntil?: number } = { code: 0, subcode: 0 };
      if (res.ok) { lastMessageSentAt.set(psid, Date.now()); fbPsidCooldownUntil.delete(psid);
        if (!WAITING_MSGS.includes(chunk)) lastRealMessageSentAt.set(psid, Date.now()); }
      else { err = await noteFbError('Send', res, env, psid); await failLog(env, 'fb_send', { psid, status: res.status, error: 'code ' + err.code + ' subcode ' + err.subcode }); }
      last = Object.assign(res, err);
      if (!res.ok) break;
    } catch (e: any) { console.log('Send fail', e.name + ': ' + e.message); await failLog(env, 'fb_send', { psid, error: e.name + ': ' + e.message }); last = { ok: false, status: 0 }; break; }
  }
  return last;
}
async function senderAction(env: Env, psid: string, action: string) {
  if (isTelegramPsid(psid)) {
    // Telegram has no mark_seen/typing_off; typing_on = sendChatAction.
    if (action === 'typing_on') await telegramTyping(env, psid);
    return;
  }
  return withFbGraphLock(() => senderActionLocked(env, psid, action));
}
async function senderActionLocked(env: Env, psid: string, action: string) {
  await loadFbRestriction(env);
  const now = Date.now();
  if (now < senderActionCooldownUntil || isSendRestricted(psid)) { console.log('FBAPI skip', action, 'cooldown'); return; }
  const key = psid + ':' + action;
  // Minimum API volume: typing_on refresh 10s (indicator lasts ~20s, still
  // visible until reply), mark_seen once per turn (60s dedupe covers
  // enqueue + handleTextAI both firing it).
  const dedupeMs = action === 'typing_on' ? 9000 : action === 'mark_seen' ? 60000 : 12000;
  if (action !== 'typing_off' && now - (lastSenderActionAt.get(key) || 0) < dedupeMs) return;
  lastSenderActionAt.set(key, now);
  if (lastSenderActionAt.size > 5000) for (const [k, v] of lastSenderActionAt) if (now - v > 60000) lastSenderActionAt.delete(k);
  try {
    const started = Date.now();
    const res = await fetch(GRAPH + '/me/messages', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.PAGE_ACCESS_TOKEN },
      body: JSON.stringify({ recipient: { id: psid }, sender_action: action }),
    });
    logFbCall(action, res, started);
    if (!res.ok) await noteFbError('sender_action ' + action, res, env, psid);
  } catch (e: any) { console.log('sender_action fail', action, e.message); }
}
// Typing indicator (Ira, corrected 2026-12-26): typing_on refreshes
// every 10 seconds ONLY during Phase 1. At the start of Phase 2 the
// refresh stops and typing_off is sent. Waiting messages still go
// every 15 seconds until reply/fallback/restriction. A later Phase 1
// (e.g. ai_retry) starts typing again; final reply/fallback/restriction
// also stops it.
const TYPING_REFRESH_MS = 10000;
const typingGuards = new Map<string, any>();
function startTypingGuard(env: Env, psid: string) {
  if (typingGuards.has(psid)) return;
  const timer = setInterval(() => {
    if (isSendRestricted(psid)) { stopTypingGuard(psid); return; }
    senderAction(env, psid, 'typing_on').catch(() => {});
  }, isTelegramPsid(psid) ? 4000 : TYPING_REFRESH_MS);
  if (timer && timer.unref) timer.unref();
  typingGuards.set(psid, timer);
}
function stopTypingGuard(psid: string) {
  const timer = typingGuards.get(psid);
  if (timer) clearInterval(timer);
  typingGuards.delete(psid);
}
function typingPhaseCallbacks(env: Env, psid: string) {
  return {
    onPhase1Start: async () => {
      startTypingGuard(env, psid);
      await senderAction(env, psid, 'typing_on');
    },
    onPhase2Start: async () => {
      stopTypingGuard(psid);
      await senderAction(env, psid, 'typing_off');
    },
  };
}
async function getState(env: Env, psid: string) {
  if (!env.STATE) return null;
  const raw = await env.STATE.get('conv:' + psid);
  return raw ? JSON.parse(raw) : null;
}
async function setState(env: Env, psid: string, state: ConversationState) {
  if (env.STATE) await env.STATE.put('conv:' + psid, JSON.stringify(state), { expirationTtl: 60 * 60 * 24 * 365 });
}
async function clearState(env: Env, psid: string) {
  if (env.STATE) await env.STATE.delete('conv:' + psid);
}


// ===== 2026-12-21 features (Ira deploy-now): job vs one-time, got-job
// two-sided confirmation + salary both sides, service places, AI waiting
// retries, manual-reply session sync, 24h Messenger window + SMS fallback.
// Places: H customer home, S provider shop/workshop, O office/business,
// F site/field/farm/pond, R road/vehicle, E event venue, N online.
export const CATEGORY_PLACES: Record<number, string> = {
  1:'HOF',2:'HOF',3:'HOS',4:'HSO',5:'HSO',6:'HSOF',7:'HOF',8:'HOSF',9:'HO',
  10:'HOR',11:'HSO',12:'SHO',13:'SHO',14:'SHON',15:'H',16:'HOE',17:'RHO',
  18:'HSN',19:'HOF',20:'HOSF',21:'O',22:'HO',23:'SHOF',24:'SHOF',25:'HOSF',
  26:'HOSF',27:'SH',28:'SHR',29:'SHR',31:'SH',32:'SHOEF',33:'EHOF',34:'EHOF',
  35:'HFS',36:'HOFS',37:'FSH',38:'FHS',39:'FN',40:'FHO',41:'FH',42:'SHO',43:'HOSF',
};
export const PLACE_BN: Record<string, string> = {
  H:'কাস্টমারের বাসায় গিয়ে', S:'নিজের দোকান/ওয়ার্কশপে', O:'অফিস/প্রতিষ্ঠানে',
  F:'সাইট/মাঠ/খামার/পুকুরে', R:'রাস্তায়/গাড়িতে', E:'অনুষ্ঠানের জায়গায়', N:'অনলাইনে',
};
let featuresReady = false;
async function ensureFeatures(env: Env) {
  if (!env.DB || featuresReady) return;
  const ddl = [
    `CREATE TABLE IF NOT EXISTS category_places(category_id BIGINT NOT NULL,place TEXT NOT NULL,is_main INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(category_id,place))`,
    `CREATE TABLE IF NOT EXISTS ai_retry(id INTEGER PRIMARY KEY AUTOINCREMENT,psid TEXT NOT NULL,text TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS chat_messages(id INTEGER PRIMARY KEY AUTOINCREMENT,psid TEXT NOT NULL,channel TEXT NOT NULL,role TEXT NOT NULL,text TEXT NOT NULL,at TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS idx_chat_messages_psid_id ON chat_messages(psid,id)`,
    `CREATE TABLE IF NOT EXISTS channel_links(id INTEGER PRIMARY KEY AUTOINCREMENT,psid TEXT NOT NULL UNIQUE,provider_id BIGINT,customer_id BIGINT,mobile TEXT,status TEXT NOT NULL,method TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)`,
  ];
  for (const q of ddl) { try { await env.DB.prepare(q).run(); } catch (e: any) { console.log('ensureFeatures ddl', e.message); } }
  const alters: Array<[string, string]> = [
    ['provider_categories', 'service_type TEXT'], ['provider_categories', "employment_status TEXT DEFAULT 'seeking'"],
    ['provider_categories', 'got_job_at TEXT'], ['provider_categories', 'employer_customer_id BIGINT'],
    ['provider_categories', 'salary_provider TEXT'], ['provider_categories', 'salary_customer TEXT'],
    ['provider_categories', "salary_period TEXT DEFAULT 'monthly'"], ['provider_categories', 'places TEXT'],
    ['provider_categories', 'places_known INTEGER DEFAULT 0'], ['provider_categories', 'needs_review INTEGER DEFAULT 0'],
    ['requests', 'place TEXT'], ['requests', 'place_actual TEXT'], ['requests', 'service_type TEXT'],
    ['matches', 'job_provider_yes INTEGER'], ['matches', 'job_customer_yes INTEGER'],
    ['matches', 'job_asked_at TEXT'], ['matches', 'salary_provider TEXT'], ['matches', 'salary_customer TEXT'],
    ['matches', 'needs_review INTEGER DEFAULT 0'], ['matches', 'pay_confirmed_at TEXT'],
    ['matches', 'pay_asked_at TEXT'], ['matches', 'pay_followed_at TEXT'], ['matches', 'pay_period TEXT'],
    ['matches', 'salary_provider_declined INTEGER DEFAULT 0'], ['matches', 'salary_customer_declined INTEGER DEFAULT 0'],
    ['matches', 'completion_provider_at TEXT'], ['matches', 'completion_customer_at TEXT'],
    ['matches', 'completion_expected_provider TEXT'], ['matches', 'completion_expected_customer TEXT'],
    ['matches', 'completion_mismatch_at TEXT'], ['matches', 'completion_reasked_at TEXT'],
    ['matches', 'completion_followup_at TEXT'], ['matches', 'completion_wont_at TEXT'], ['ai_retry', 'send_attempts INTEGER DEFAULT 0'],
    ['ai_retry', 'turn_key TEXT'], ['providers', 'notifications_enabled INTEGER DEFAULT 1'], ['customers', 'notifications_enabled INTEGER DEFAULT 1'],
    ['providers', 'otp_bypass INTEGER DEFAULT 0'], ['customers', 'otp_bypass INTEGER DEFAULT 0'],
    ['chat_messages', 'deleted_at TEXT'], ['customers', "status TEXT DEFAULT 'active'"],
    ['providers', 'cancelled_at TEXT'], ['customers', 'cancelled_at TEXT'],
  ];
  for (const [t, c] of alters) { try { await env.DB.prepare(`ALTER TABLE ${t} ADD COLUMN ${c}`).run(); } catch {} }
  // One pending retry per queue batch turn: duplicate retry scheduling
  // for the same batch can never create a second reply.
  try { await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS ai_retry_pending_turn ON ai_retry(psid,turn_key) WHERE status='pending' AND turn_key IS NOT NULL").run(); } catch {}
  for (const [id, codes] of Object.entries(CATEGORY_PLACES)) {
    for (let i = 0; i < codes.length; i++) {
      try { await env.DB.prepare('INSERT OR IGNORE INTO category_places(category_id,place,is_main) VALUES (?,?,?)')
        .bind(Number(id), codes[i], i === 0 ? 1 : 0).run(); } catch {}
    }
  }
  featuresReady = true;
}
function parsePlaces(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(x => String(x).toUpperCase()).filter(x => 'HSOFREN'.includes(x));
  try { const a = JSON.parse(String(v || '[]')); if (Array.isArray(a)) return parsePlaces(a); } catch {}
  return String(v || '').toUpperCase().split('').filter(x => 'HSOFREN'.includes(x));
}
// Guess provider places only from explicit place phrases in the chat.
function guessPlaces(text: string): string[] {
  const t = String(text || ''); const out: string[] = [];
  if (/দোকান( থেকে|ে|য়)|ওয়ার্কশপ|ওয়ার্কশপ|গ্যারেজ|shop|workshop|garage/i.test(t)) out.push('S');
  if (/বাসায় গিয়ে|বাসায় গিয়ে|বাড়িতে গিয়ে|বাড়িতে গিয়ে|বাসায় এসে|home service/i.test(t)) out.push('H');
  if (/অফিসে|প্রতিষ্ঠানে|office/i.test(t)) out.push('O');
  if (/মাঠে|খামারে|পুকুরে|সাইটে|field|farm|pond/i.test(t)) out.push('F');
  if (/রাস্তায়|রাস্তায়|গাড়িতে|গাড়িতে/i.test(t)) out.push('R');
  if (/অনুষ্ঠানে|event/i.test(t)) out.push('E');
  if (/অনলাইনে|online/i.test(t)) out.push('N');
  return out;
}
function parsePlaceAnswer(text: string, allowed: string[]): string[] {
  const t = bnDigits(text); const out = new Set<string>(guessPlaces(t));
  const labels: Array<[RegExp, string]> = [
    [/বাসা|বাড়ি|বাড়ি|home/i, 'H'], [/দোকান|ওয়ার্কশপ|ওয়ার্কশপ|গ্যারেজ|shop/i, 'S'],
    [/অফিস|প্রতিষ্ঠান|office/i, 'O'], [/সাইট|মাঠ|খামার|পুকুর|field/i, 'F'],
    [/রাস্তা|গাড়ি|গাড়ি|road/i, 'R'], [/অনুষ্ঠান|event/i, 'E'], [/অনলাইন|online/i, 'N'],
  ];
  for (const [re, c] of labels) if (re.test(t)) out.add(c);
  // Numbered answer: numbers refer to the allowed list order we sent.
  for (const m of t.matchAll(/\b([1-7])\b/g)) { const c = allowed[Number(m[1]) - 1]; if (c) out.add(c); }
  return [...out].filter(c => allowed.includes(c));
}

// ===== Admin inbox chat history (Ira 2026-12-29) =====
// Full history going forward in chat_messages. Central logging points:
// appendSession (assistant/manual/SMS notes), send() (deterministic
// outbound), handleTextAI (inbound user), non-text inbound. Waiting
// messages are never logged. A 5s dedupe window stops the same outbound
// being logged twice when several central points fire for one send.
const WAITING_TEXTS = new Set(['I have received your message. Please wait a moment ...','Please wait for a while, your reply is being prepared ...','Please wait a little longer, we are sending your reply ...']);
// Realtime admin-inbox events (Ira 2026-12-29): in-process bridge to
// server.ts WebSocket broadcast. Payloads never carry mobiles/OTPs/secrets:
// message text is mobile-masked here; inbox refetches full history via the
// authenticated HTTP API when the open conversation changes.
export type RealtimeEvent = { type: string; psid?: string; channel?: string; role?: string;
  text?: string; at?: string; mobile_masked?: string | null; status?: string; method?: string };
const realtimeListeners = new Set<(ev: RealtimeEvent) => void>();
export function onRealtimeEvent(fn: (ev: RealtimeEvent) => void): () => void {
  realtimeListeners.add(fn); return () => { realtimeListeners.delete(fn); };
}
function maskMobilesInText(t: string): string {
  return String(t || '')
    .replace(/(?:\+?880|0)1[3-9]\d{8}/g, m => '***' + m.slice(-3))
    .replace(/[০-৯]{11}/g, m => '***' + m.slice(-3));
}
export function emitRealtime(ev: RealtimeEvent): void {
  const safe: RealtimeEvent = { ...ev };
  if (safe.text) safe.text = maskMobilesInText(safe.text).slice(0, 500);
  for (const fn of realtimeListeners) { try { fn(safe); } catch {} }
}
const chatLogDedupe = new Map<string, number>();
const manualSendPsids = new Set<string>();
async function logChat(env: Env, psid: string, role: string, text: string) {
  const clean = String(text || '').trim();
  if (!env.DB || !psid || !clean || WAITING_TEXTS.has(clean)) return;
  const outRole = role === 'user' ? 'user' : (role === 'manual' ? 'manual' : 'assistant');
  const key = psid + '|' + (outRole === 'user' ? 'user' : 'out') + '|' + clean.slice(0, 500);
  const now = Date.now();
  if (now - (chatLogDedupe.get(key) || 0) < 5000) return;
  chatLogDedupe.set(key, now);
  if (chatLogDedupe.size > 5000) for (const [k, v] of chatLogDedupe) if (now - v > 60000) chatLogDedupe.delete(k);
  try {
    await ensureFeatures(env);
    const channel = isTelegramPsid(psid) ? 'telegram' : 'messenger';
    const at = new Date(now).toISOString();
    await env.DB.prepare('INSERT INTO chat_messages(psid,channel,role,text,at) VALUES (?,?,?,?,?)')
      .bind(psid, channel, outRole, clean.slice(0, 8000), at).run();
    emitRealtime({ type: 'message', psid, channel, role: outRole, text: clean, at });
  } catch (e: any) { console.log('chat log fail', e.message); }
}
function validPsid(psid: string): boolean {
  return /^tg:\d{3,20}$/.test(psid) || /^\d{5,25}$/.test(psid);
}
async function inboxRegistration(env: Env, psid: string): Promise<Row | null> {
  if (!env.DB) return null;
  await ensureFeatures(env);
  const svc = async (pid: any) => {
    try {
      const cs = await env.DB.prepare('SELECT c.name_bn FROM provider_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.provider_id=?').bind(pid).all();
      return (cs.results || []).map((c: any) => c.name_bn).filter(Boolean).join(', ') || null;
    } catch { return null; }
  };
  let prov = await env.DB.prepare('SELECT id,name,mobile,district,upazila,area,status FROM providers WHERE psid=? ORDER BY id DESC LIMIT 1').bind(psid).first();
  let cust = prov ? null : await env.DB.prepare('SELECT id,name,mobile,district,upazila,area FROM customers WHERE psid=? ORDER BY id DESC LIMIT 1').bind(psid).first();
  let linked = false;
  if (!prov && !cust) {
    const link = await env.DB.prepare("SELECT provider_id,customer_id FROM channel_links WHERE psid=? AND status='linked'").bind(psid).first().catch(() => null);
    if (link?.provider_id) { prov = await env.DB.prepare('SELECT id,name,mobile,district,upazila,area,status FROM providers WHERE id=?').bind(link.provider_id).first(); linked = !!prov; }
    else if (link?.customer_id) { cust = await env.DB.prepare('SELECT id,name,mobile,district,upazila,area FROM customers WHERE id=?').bind(link.customer_id).first(); linked = !!cust; }
  }
  if (prov) return { role: 'provider', id: prov.id, name: prov.name, mobile_masked: maskMobile(prov.mobile),
    district: prov.district, upazila: prov.upazila, area: prov.area, service: await svc(prov.id), status: prov.status, linked };
  if (cust) return { role: 'customer', id: cust.id, name: cust.name, mobile_masked: maskMobile(cust.mobile),
    district: cust.district, upazila: cust.upazila, area: cust.area, service: null, linked };
  return null;
}
// Ira 2026-12-21: "If AI get necessary info by function calling, no need
// add same info again in session." Session = conversation only (last 20
// exact messages + minimal older-conversation summary). Registration/
// order/task data is fetched live by functions, never duplicated into
// session/summary. summaryNote param kept for call-site compatibility but
// deliberately NOT stored.
async function appendSession(env: Env, psid: string, role: string, content: string, _summaryNote?: string) {
  if (!psid || !content) return;
  await logChat(env, psid, role, String(content));
  if (!env.STATE) return;
  let history: any[] = []; try { history = JSON.parse(await env.STATE.get('hist:' + psid) || '[]'); } catch {}
  if (!Array.isArray(history)) history = [];
  // Manual admin replies enter AI history as assistant turns.
  history.push({ role: role === 'manual' ? 'assistant' : role, content: String(content).slice(0, 2000) });
  await env.STATE.put('hist:' + psid, JSON.stringify(history.slice(-20)), { expirationTtl: 60 * 60 * 24 * 365 });
}
// Minimal summary: conversation topics, preferences/conditions NOT in DB,
// pending next step, role only to choose a function. Explicitly NO
// registration details, order history or task history (functions fetch
// those live) and never an OTP code. Supersedes the earlier
// summary-include-order/task instruction.
// English instructions, Bangla output (Ira 2026-12-23): internal summary may be English.
const SUMMARY_PROMPT = `Write a very short summary in English of the older conversation below. Keep only: the discussion topics, preferences/conditions that are not in the database, the remaining next step, and, if needed to decide which function to call, whether the user will give a service (সেবা দিবেন) or take a service (সেবা নিবেন). Never keep registration information (name, mobile, district, thana, area, service, experience, service area), order/request history, task history, or salary/remuneration, because those are fetched live from the database by functions. If an earlier summary contains such information, remove it. Never keep an OTP code. Give only the summary; do not invent anything.`;

// ---- Duplicate-OTP fix (2026-12-21, happened twice live) ----
// Root cause: handleOtpReply returned before history learned the mobile
// was verified, so the next AI turn asked for the OTP code again. Fix
// (Ira 2026-12-21, no session duplication): verified state is NOT stored
// in session; get_registration_data is executed deterministically in the
// same request and passed as a tool result, plus a deterministic guard
// strips any OTP-code ask when verified state is known.
async function verifiedRegistration(env: Env, psid: string): Promise<Row | null> {
  if (!env.DB || !psid) return null;
  try {
    await ensureFeatures(env);
    const prov = await env.DB.prepare(
      'SELECT id,name,mobile,district,upazila,area,service_area,experience,note,service_type,mobile_confirmed,otp_bypass,status FROM providers WHERE psid=? ORDER BY id DESC LIMIT 1'
    ).bind(psid).first();
    if (prov) {
      let verified = Number(prov.mobile_confirmed) === 1 || Number(prov.otp_bypass) === 1;
      if (!verified && env.STATE && prov.mobile)
        verified = !!(await env.STATE.get('verified:' + psid + ':' + normMobile(prov.mobile)));
      if (verified) {
        let services: string[] = [];
        try {
          const cs = await env.DB.prepare(
            'SELECT c.name_bn FROM provider_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.provider_id=?'
          ).bind(prov.id).all();
          services = (cs.results || []).map((c: any) => c.name_bn).filter(Boolean);
        } catch {}
        return { ...prov, otp_bypass: Number(prov.otp_bypass) === 1, registration_complete: true, role: 'provider', service: services.join(', ') || null, category_ids: [] };
      }
    }
    const cust = await env.DB.prepare(
      'SELECT id,name,mobile,district,upazila,area,note,otp_bypass FROM customers WHERE psid=? ORDER BY id DESC LIMIT 1'
    ).bind(psid).first();
    if (cust && Number(cust.otp_bypass) === 1)
      return { ...cust, otp_bypass: true, registration_complete: true, role: 'customer', service: null };
    if (cust && cust.mobile && env.STATE) {
      const at = Number(await env.STATE.get('verified:' + psid + ':' + normMobile(cust.mobile)) || 0);
      if (at) return { ...cust, otp_bypass: false, registration_complete: true, role: 'customer', service: null };
    }
  } catch (e: any) { console.log('verifiedRegistration fail', e.message); }
  return null;
}
function asksForOtpCode(text: string): boolean {
  const t = String(text || '');
  const otpRef = /(otp|ওটিপি|যাচাই কোড|ভেরিফিকেশন কোড|verification code|৬ সংখ্যার কোড|6[ -]?digit code)/i.test(t);
  if (!otpRef) return false;
  // Ask verbs only; "কোড পাঠানো হয়েছে" (sent) / "যাচাই সম্পন্ন" (done) must pass.
  if (/(পাঠান(?=\s|।|,|$)|পাঠিয়ে দিন|দিন(?=\s|।|,|$)|লিখুন|জানান(?=\s|।|,|$)|এখানে পাঠান|\bsend\b|\benter\b|\bprovide\b|\bshare\b|\btype\b)/i.test(t)) return true;
  // Numbered missing-info list item that is just the OTP code.
  return t.split('\n').some(l => /^\s*[০-৯0-9]+[.।)]/.test(l) && /(otp|ওটিপি|যাচাই কোড|verification code)/i.test(l));
}
function missingInfoList(v: Row): string[] {
  const miss: string[] = [];
  if (v.role === 'provider') {
    if (!v.service) miss.push('কোন সেবা দিবেন');
    if (!v.service_type) miss.push('চাকরি নাকি নিজের কাজ');
    if (!v.service_area) miss.push('কাজের এলাকা (কোন থানা/এলাকায় কাজ করবেন)');
    if (!v.experience) miss.push('অভিজ্ঞতা কত বছর/মাস');
  }
  if (!v.district) miss.push('জেলা');
  if (!v.upazila) miss.push('থানা');
  if (!v.area) miss.push('এলাকা/গ্রাম');
  return miss;
}
function guardVerifiedOtpReply(reply: string, v: Row | null, psid?: string): string {
  if (!v || !reply || !asksForOtpCode(reply)) return reply;
  const kept = reply.split('\n').filter(l => !asksForOtpCode(l));
  let body = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  // Renumber any numbered list sequentially (Bengali digits) after stripping.
  let n = 0;
  body = body.split('\n').map(l => /^\s*[০-৯0-9]+[.।)]/.test(l)
    ? l.replace(/^\s*[০-৯0-9]+([.।)])/, () => '১২৩৪৫৬৭৮৯'[n++] + '.') : l).join('\n');
  const confirm = v.otp_bypass ? 'আপনার রেজিস্ট্রেশন সম্পন্ন হয়েছে এবং তথ্য ডেটাবেজে আছে। কোড লাগবে না।' : 'আপনার মোবাইল নম্বর আগেই যাচাই সম্পন্ন হয়েছে এবং রেজিস্ট্রেশন ডেটাবেজে আছে। নতুন করে OTP কোড লাগবে না।';
  if (body.length >= 15) return body.includes('যাচাই সম্পন্ন') ? body : confirm + '\n' + body;
  const miss = missingInfoList(v);
  if (miss.length)
    return confirm + '\nশুধু এই তথ্যগুলো বাকি আছে:\n' + miss.map((m, i) => '১২৩৪৫৬৭৮৯'[i] + '. ' + m).join('\n');
  return confirm + (v.role === 'provider'
    ? ' ' + workLineFor(psid)
    : ' উপযুক্ত সেবাদাতা পাওয়া গেলে বা কেউ রাজি হলে আমরা আপনাকে জানাবো।');
}
// OTP-off reply guard: never ask for a code, never claim one was sent,
// and never tell the user OTP is temporarily off (Ira 2026-12-22).
function guardOtpOffReply(reply: string): string {
  const t = String(reply || '');
  if (!t) return t;
  const kept = t.split('\n').filter(l =>
    !asksForOtpCode(l) &&
    !/(কোড|otp|ওটিপি|sms).{0,40}(পাঠানো হয়েছে|পাঠিয়ে দিয়েছি|পাঠানো হলো|পাঠানো হবে)/i.test(l) &&
    !/(otp|ওটিপি).{0,30}(বন্ধ|off|disabled)/i.test(l) &&
    !/(সাময়িকভাবে|temporarily).{0,30}(otp|ওটিপি|কোড)/i.test(l));
  const body = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (body) return body;
  return 'ধন্যবাদ, আপনার তথ্য পেয়েছি। প্রয়োজনীয় তথ্য সম্পূর্ণ হলে রেজিস্ট্রেশন সম্পন্ন হবে।';
}
// Deterministic AI output guard (Ira 2026-12-23, foreign-word fix).
// Runs on every AI-generated reply before send (aiReply covers the live
// turn and restriction-queued ai_retry regeneration; the provider-accept
// dynamic reply is guarded too). Deterministic system texts (waiting,
// non-text exact reply, fallback) are NOT passed through here.
// Clean-first design: strip/replace the offending sentence or word so a
// mostly-correct reply still reaches the user; only an English-majority
// reply to a Bangla user, or a reply emptied by cleaning, becomes a clean
// Bangla fallback. Never blocks legitimate Bangla, a legitimate English
// reply to an English user, names, numbers, known terms, or numbered
// lists. Never echoes an OTP code. Actions are logged by the caller
// (action names only, never reply text/mobiles/codes).
const GUARD_ALLOWED_LATIN = new Set(['otp','sms','whatsapp','facebook','messenger','ac','tv','id','fb','ok','tata','hiace','noah','sedan']);
const GUARD_LATIN_BN: Record<string,string> = {
  pickup:'পিকআপ', driver:'ড্রাইভার', electrician:'ইলেকট্রিশিয়ান', plumber:'প্লাম্বার',
  registration:'রেজিস্ট্রেশন', service:'সেবা', mobile:'মোবাইল', number:'নম্বর',
  customer:'কাস্টমার', provider:'প্রোভাইডার', job:'চাকরি', salary:'বেতন',
  licence:'লাইসেন্স', license:'লাইসেন্স', area:'এলাকা', district:'জেলা',
  thana:'থানা', name:'নাম', please:'অনুগ্রহ করে', thanks:'ধন্যবাদ',
  information:'তথ্য', complete:'সম্পূর্ণ', verified:'যাচাই করা',
};
function guardOutputReply(reply: string, opts?: { otpOff?: boolean; userText?: string; psid?: string }): { text: string; actions: string[] } {
  const actions: string[] = [];
  const note = (a: string) => { if (!actions.includes(a)) actions.push(a); };
  let t = stripToolMarkup(String(reply || ''));
  if (t !== String(reply || '').trim()) note('tool_markup');
  if (!t) return { text: t, actions };
  const userBangla = /[ঀ-৿]/.test(String(opts?.userText || ''));
  const bnCount = (t.match(/[ঀ-৿]/g) || []).length;
  const latinWords = t.match(/[A-Za-z]+/g) || [];
  // English-majority reply to a Bangla user: clean Bangla fallback.
  if (userBangla && bnCount < 10 && latinWords.length >= 5) {
    note('english_to_bangla_user');
    // Preserve a clear completion/verification meaning in Bangla instead
    // of dropping it; anything else gets a clean Bangla re-ask.
    if (/verified|registration (is )?complete|successfully registered/i.test(t))
      return { text: 'ধন্যবাদ। আপনার রেজিস্ট্রেশন সম্পূর্ণ হয়েছে। কোনো অনুরোধ এলে আপনাকে জানানো হবে।', actions };
    return { text: 'দুঃখিত, আবার সহজ করে লিখুন। আপনি সেবা দিবেন, নাকি সেবা নিবেন?', actions };
  }
  // Exact-phrase and wording replacements (safe, meaning-preserving).
  const replacements: Array<[RegExp, string, string]> = [
    [/আপনি\s*কি\s*সেবা\s*দেবেন/g, 'আপনি সেবা দিবেন', 'role_question'],
    [/আপনি\s*সেবা\s*দেবেন/g, 'আপনি সেবা দিবেন', 'role_question'],
    [/আপনি\s*সেবা\s*দিবো/g, 'আপনি সেবা দিবেন', 'role_question'],
    [/আপনি\s*সেবা\s*নিবো/g, 'আপনি সেবা নিবেন', 'role_question'],
    [/একে\s*একে|এক\s*এক\s*করে/g, 'একসাথে এক মেসেজে', 'one_by_one'],
    [/вам/gi, 'আপনাকে', 'foreign_word'],
    [/información/gi, 'তথ্য', 'foreign_word'],
    [/(?:ড্রাইভার\s*)?গাড়ি চালানোর জন্য লাইসেন্সের মতো যাচাই নয়[^।\n]*/g, 'ড্রাইভার লাইসেন্স আছে বলেছেন, কিন্তু লাইসেন্সটি যাচাই করা নয়', 'licence_garble'],
  ];
  for (const [re, rep, act] of replacements) if (re.test(t)) { t = t.replace(re, rep); note(act); }
  // দাম for service pay -> পারিশ্রমিক (only the standalone word).
  if (/(^|[\s।,])দাম(?=[\s।,?]|$)/.test(t)) { t = t.replace(/(^|[\s।,])দাম(?=[\s।,?]|$)/g, '$1পারিশ্রমিক'); note('daam_word'); }
  // Sentence/line level removal.
  const badSentence = (s: string): string | null => {
    if (/আসসালামু|ওয়ালাইকুম|assalamu|walaikum/i.test(s)) return 'salam';
    if (/(মোবাইল|নম্বর|নাম্বার).{0,40}(সরাসরি|directly).{0,30}(দেওয়া হয় না|দেওয়া হবে না|শেয়ার করা হয় না|জানানো হয় না|দিই না|দেই না)/.test(s)) return 'banned_sharing_line';
    if (/(সরাসরি).{0,30}(মোবাইল|নম্বর).{0,30}(দেওয়া|শেয়ার)/.test(s) && /(না|নয়)/.test(s)) return 'banned_sharing_line';
    if (opts?.otpOff && /(কোড|otp|ওটিপি|sms)/i.test(s) &&
        /(পাঠানো হয়েছে|পাঠিয়ে দিয়েছি|পাঠানো হবে|পাঠাতে পারছি না|পাঠানো বা যাচাই করি না|যাচাই করি না|কোড নিয়ে|কোড লাগবে|কোড পাঠান|কোড দিন|কোড লিখুন|বন্ধ আছে|সাময়িকভাবে বন্ধ)/i.test(s)) return 'otp_off_code_talk';
    if (opts?.otpOff && asksForOtpCode(s)) return 'otp_off_code_talk';
    // OTP code echo: a 6-digit code next to code wording never goes out.
    if (/(কোড|otp|ওটিপি)/i.test(s) && /[0-9০-৯]{6}/.test(s)) return 'otp_code_echo';
    // Leaked internal drafting / reasoning (English self-talk in a reply).
    if (/\b(I should|I will now|let me|the user (is|wants|said)|we need to|draft(ing)?|reasoning|thinking|internal note|as an ai|system prompt)\b/i.test(s)) return 'leaked_drafting';
    if (/(প্রোভাইডার|সেবাদাতা).{0,30}(পাওয়া গেছে|পেয়েছি|আছে|available|রাজি হয়েছেন)/i.test(s) && !/রাজি হয়েছেন/.test(s)) return 'available_promise';
    const mob = s.match(/(?:\+?880|0)1[3-9]\d{8}/);
    if (mob && !(opts?.userText || '').replace(/\D/g,'').includes(mob[0].replace(/\D/g,'').slice(-10))) return 'mobile_leak';
    if (s.includes('�')) return 'garbled_text';
    return null;
  };
  const lines = t.split('\n').map(line => {
    // Keep numbered-list lines intact unless they themselves are bad.
    const parts = line.split(/(?<=[।!?])\s+/);
    const kept: string[] = [];
    for (let part of parts) {
      const bad = badSentence(part);
      if (bad) { note(bad); continue; }
      // Salam prefix inside an otherwise good sentence: strip the phrase.
      if (/আসসালামু আলাইকুম[।,]?\s*/.test(part)) { part = part.replace(/আসসালামু আলাইকুম[।,]?\s*/g, ''); note('salam'); }
      if (part.trim()) kept.push(part.trim());
    }
    return kept.join(' ');
  }).filter(l => l.trim());
  t = lines.join('\n');
  // Foreign scripts (Cyrillic/Greek/Hebrew/Devanagari/CJK/Kana/Hangul):
  // remove the foreign token; known words were replaced above.
  const foreignScript = /[Ѐ-ӿͰ-Ͽ֐-׿ऀ-ॣ॥-ॿ一-鿿぀-ヿ가-힯]+/g;
  if (foreignScript.test(t)) { t = t.replace(foreignScript, '').replace(/[ \t]{2,}/g, ' '); note('foreign_word'); }
  // Accented Latin foreign words (información shape).
  const accented = /[A-Za-z]*[À-ÿ][A-Za-zÀ-ÿ]*/g;
  if (accented.test(t)) { t = t.replace(accented, ''); note('foreign_word'); }
  // Latin words inside a Bangla reply: known terms/names/numbers pass,
  // common English words become Bangla, unknown lowercase tokens drop.
  if (bnCount >= 10) {
    t = t.replace(/[A-Za-z]+/g, (word) => {
      const low = word.toLowerCase();
      if (GUARD_ALLOWED_LATIN.has(low)) return word;
      if (GUARD_LATIN_BN[low]) { note('latin_word_bn'); return GUARD_LATIN_BN[low]; }
      if (/^[A-Z]/.test(word)) return word; // name / brand / place
      note('latin_word_dropped'); return '';
    }).replace(/[ \t]{2,}/g, ' ').replace(/ ([।,?])/g, '$1');
  }
  // Dedupe near-identical paragraphs and repeated sentences (Sakil shape).
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const seenPara = new Set<string>(); const paras: string[] = [];
  for (const para of t.split(/\n{2,}/)) {
    const key = norm(para);
    if (key && seenPara.has(key)) { note('duplicate_paragraph'); continue; }
    if (key) seenPara.add(key); paras.push(para);
  }
  t = paras.join('\n\n');
  const seenSent = new Set<string>();
  t = t.split('\n').map(line => line.split(/(?<=[।!?])\s+/).filter(part => {
    const key = norm(part);
    if (key.length > 5 && seenSent.has(key)) { note('duplicate_sentence'); return false; }
    if (key.length > 5) seenSent.add(key);
    return true;
  }).join(' ')).join('\n');
  t = t.replace(/\n{3,}/g, '\n\n').trim();
  if (opts?.psid) { const cw = channelWording(t, opts.psid); if (cw !== t) { t = cw; note('channel_wording'); } }
  if (!t) {
    note('emptied_fallback');
    t = 'ধন্যবাদ, আপনার তথ্য পেয়েছি। প্রয়োজনীয় তথ্য সম্পূর্ণ হলে রেজিস্ট্রেশন সম্পন্ন হবে।';
  }
  return { text: t, actions };
}
// Deterministic fill for fields the AI parser often misses (chat-stated
// only, never invented): experience, work area, vehicle note.
function extractKnownFields(text: string): Row {
  const t = String(text || ''); const out: Row = {};
  const exp = t.match(/(?:অভিজ্ঞতা[^\n]{0,20}?)?([০-৯0-9]+)\s*(বছর|মাস)(?:\s*এর বেশি|\+)?/);
  if (exp && (/অভিজ্ঞতা/.test(t.slice(Math.max(0, (exp.index || 0) - 30), (exp.index || 0) + 30)) || /বছর|মাস/.test(exp[0])))
    out.experience = exp[1] + ' ' + exp[2] + (/এর বেশি|\+/.test(exp[0]) ? ' এর বেশি' : '');
  const areaLine = t.match(/(?:কাজের এলাকা|সেবার এলাকা|কাজ করতে চাই)[ঃ:\s]*([^\n]+)/);
  if (areaLine && areaLine[1].trim().length > 1) out.service_area = areaLine[1].trim().slice(0, 120);
  else if (/আশে\s*পাশে|আশেপাশে/.test(t)) out.service_area = 'আশেপাশে';
  else if (/সারা বাংলাদেশ/.test(t)) out.service_area = 'সারা বাংলাদেশ';
  else if (/সমস্ত ঢাকা|সারা ঢাকা|ঢাকার মধ্যে|ঢাকা শহর/.test(t)) out.service_area = 'ঢাকা';
  const veh = t.match(/(ফ্যামিলি কার|প্রাইভেট কার|family car|private car|মাইক্রোবাস|মাইক্রো|পিকআপ|হাইয়েস|নোয়া|সেডান)/i);
  if (veh) out.note = veh[1];
  return out;
}
async function lastInboundAt(env: Env, psid: string): Promise<number> {
  if (!env.STATE) return 0;
  return Number(await env.STATE.get('lastin:' + psid) || 0);
}
async function mobileForPsid(env: Env, psid: string): Promise<string | null> {
  if (!env.DB) return null;
  for (const t of ['providers', 'customers']) {
    try { const r = await env.DB.prepare(`SELECT mobile FROM ${t} WHERE psid=? ORDER BY id DESC LIMIT 1`).bind(psid).first();
      if (r && r.mobile) return r.mobile; } catch {}
  }
  return null;
}
// ---- AI-callable data functions (Ira 2026-12-21) ----
// Deterministic code; AI chooses via tool calling. Always keyed by the
// caller's own psid — no arbitrary lookup. Mobiles masked (last 3) except
// customer mobile to an ACCEPTED provider (existing rule); provider mobile
// is NEVER returned to a customer.
const PAGE_ID = '1542258885636299';
function maskMobile(m: unknown): string | null {
  const d = String(m || '').replace(/\D/g, '');
  return d ? '***' + d.slice(-3) : null;
}
async function getRegistrationData(env: Env, psid: string): Promise<Row> {
  if (!env.DB || !psid) return { found: false };
  await ensureFeatures(env);
  const out: Row = { found: false, provider: null, customer: null };
  try {
    const prov = await env.DB.prepare(
      'SELECT id,name,mobile,address,district,upazila,area,service_area,experience,note,service_type,mobile_confirmed,otp_bypass,status,created_at,updated_at FROM providers WHERE psid=? ORDER BY id DESC LIMIT 1'
    ).bind(psid).first();
    if (prov) {
      const cats = (await env.DB.prepare(
        `SELECT c.name_bn,pc.service_type,pc.employment_status,pc.places,pc.places_known,pc.district
         FROM provider_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.provider_id=?`
      ).bind(prov.id).all()).results || [];
      const missing: string[] = [];
      if (!cats.length) missing.push('service/category');
      if (!prov.service_type && !cats.some((c: any) => c.service_type)) missing.push('service_type (job/own_work)');
      if (!prov.district) missing.push('district');
      if (!prov.upazila) missing.push('thana');
      if (!prov.area) missing.push('area/village');
      if (!prov.service_area) missing.push('service_area');
      if (!prov.experience) missing.push('experience');
      if (otpEnabled(env) && !Number(prov.mobile_confirmed) && !Number(prov.otp_bypass)) missing.push('mobile OTP verification');
      out.found = true;
      out.provider = { name: prov.name, mobile_masked: maskMobile(prov.mobile),
        mobile_confirmed: Number(prov.mobile_confirmed) === 1, otp_bypass: Number(prov.otp_bypass) === 1,
        registration_complete: Number(prov.mobile_confirmed) === 1 || Number(prov.otp_bypass) === 1, status: prov.status,
        district: prov.district, thana: prov.upazila, area: prov.area, address: prov.address,
        service_area: prov.service_area, experience: prov.experience, note: prov.note,
        service_type: prov.service_type,
        categories: cats.map((c: any) => ({ service: c.name_bn, service_type: c.service_type,
          employment_status: c.employment_status, district: c.district,
          places: parsePlaces(c.places).map(x => PLACE_BN[x] || x), places_known: !!Number(c.places_known) })),
        missing_fields: missing, registered_at: prov.created_at, updated_at: prov.updated_at };
    }
    const cust = await env.DB.prepare(
      'SELECT id,name,mobile,address,district,upazila,area,note,otp_bypass,created_at,updated_at FROM customers WHERE psid=? ORDER BY id DESC LIMIT 1'
    ).bind(psid).first();
    if (cust) {
      const missing: string[] = [];
      if (!cust.district) missing.push('district');
      if (!cust.upazila) missing.push('thana');
      if (!cust.area) missing.push('area/village');
      out.found = true;
      const custVerified = cust.mobile && env.STATE
        ? !!(await env.STATE.get('verified:' + psid + ':' + normMobile(cust.mobile))) : false;
      out.customer = { name: cust.name, mobile_masked: maskMobile(cust.mobile),
        otp_bypass: Number(cust.otp_bypass) === 1, mobile_confirmed: custVerified,
        registration_complete: Number(cust.otp_bypass) === 1 || custVerified,
        district: cust.district, thana: cust.upazila, area: cust.area, address: cust.address,
        note: cust.note, missing_fields: missing,
        registered_at: cust.created_at, updated_at: cust.updated_at };
    }
  } catch (e: any) { out.error = 'registration lookup failed'; await failLog(env, 'tool_registration', { psid, error: e.message }); }
  return out;
}
async function getOrderData(env: Env, psid: string): Promise<Row> {
  if (!env.DB || !psid) return { found: false, orders: [] };
  await ensureFeatures(env); await ensureMatches(env);
  try {
    const rows = (await env.DB.prepare(
      `SELECT r.id,r.district,r.details,r.preferred_time,r.urgency,r.status,r.created_at,r.updated_at,
              r.place,r.place_actual,r.service_type,c.name_bn AS service,c2.upazila AS thana,c2.area
       FROM requests r JOIN customers c2 ON c2.id=r.customer_id
       LEFT JOIN categories c ON c.id=r.category_id
       WHERE c2.psid=? ORDER BY r.id DESC LIMIT 10`).bind(psid).all()).results || [];
    const orders = [];
    for (const r of rows) {
      const accepted = r.status === 'accepted' || r.status === 'filled' || r.status === 'done';
      let provider: Row | null = null;
      if (accepted) {
        const m = await env.DB.prepare(
          `SELECT p.name,p.address,p.area,p.upazila,p.district,p.experience,mt.salary_provider,mt.salary_customer
           FROM matches mt JOIN providers p ON p.id=mt.provider_id
           WHERE mt.request_id=? AND mt.mobile_released_at IS NOT NULL ORDER BY mt.id DESC LIMIT 1`
        ).bind(r.id).first();
        // Provider name/address only after acceptance; mobile never.
        if (m) provider = { name: m.name, experience: m.experience || null, address: [m.address, m.area, m.upazila, m.district].filter(Boolean).join(', '),
          salary_provider: m.salary_provider || null, salary_customer: m.salary_customer || null };
      }
      orders.push({ order_id: r.id, service: r.service, service_type: r.service_type,
        district: r.district, thana: r.thana, area: r.area, details: r.details,
        place: r.place ? (PLACE_BN[r.place] || r.place) : null,
        place_actual: r.place_actual ? (PLACE_BN[r.place_actual] || r.place_actual) : null,
        urgency: r.urgency, preferred_time: r.preferred_time, status: r.status,
        created_at: r.created_at, updated_at: r.updated_at, accepted_provider: provider });
    }
    return { found: orders.length > 0, orders };
  } catch (e: any) { await failLog(env, 'tool_order', { psid, error: e.message }); return { found: false, orders: [], error: 'order lookup failed' }; }
}
async function getTaskData(env: Env, psid: string): Promise<Row> {
  if (!env.DB || !psid) return { found: false, tasks: [] };
  await ensureFeatures(env); await ensureMatches(env);
  try {
    const rows = (await env.DB.prepare(
      `SELECT mt.id,mt.informed_at,mt.provider_response,mt.mobile_released_at,
              mt.provider_called_at,mt.customer_confirmed_call_at,mt.call_conflict,
              mt.job_provider_yes,mt.job_customer_yes,mt.salary_provider,mt.salary_customer,
              r.id AS request_id,r.district,r.details,r.urgency,r.status AS request_status,
              r.place,r.place_actual,r.service_type,c.name_bn AS service,
              cu.name AS customer_name,cu.address AS customer_address,cu.upazila AS thana,cu.area,cu.mobile AS customer_mobile
       FROM matches mt JOIN providers p ON p.id=mt.provider_id
       JOIN requests r ON r.id=mt.request_id JOIN customers cu ON cu.id=r.customer_id
       LEFT JOIN categories c ON c.id=r.category_id
       WHERE p.psid=? ORDER BY mt.id DESC LIMIT 10`).bind(psid).all()).results || [];
    const tasks = rows.map((r: any) => {
      const accepted = !!r.mobile_released_at;
      const outcome = accepted ? 'accepted_by_you'
        : r.provider_response === 'expired' ? 'expired'
        : r.provider_response === 'declined' ? 'declined_by_you'
        : r.request_status === 'accepted' ? 'accepted_by_other'
        : r.request_status === 'cancelled' ? 'cancelled'
        : r.request_status === 'done' ? 'done' : 'open';
      const closedNotYours = outcome !== 'open' && outcome !== 'accepted_by_you';
      return { task_id: r.id, request_id: r.request_id, service: r.service, outcome,
        service_type: r.service_type, district: r.district, thana: r.thana, area: r.area,
        customer_name: closedNotYours ? null : r.customer_name,
        customer_address: closedNotYours ? null : r.customer_address,
        // Customer mobile only after this provider accepted (existing rule).
        customer_mobile: accepted ? r.customer_mobile : null,
        details: closedNotYours ? null : r.details, urgency: r.urgency, request_status: r.request_status,
        informed_at: r.informed_at, provider_response: r.provider_response,
        accepted, provider_called: !!r.provider_called_at,
        customer_confirmed_call: !!r.customer_confirmed_call_at,
        call_conflict: !!Number(r.call_conflict || 0),
        got_job: Number(r.job_provider_yes || 0) === 1 && Number(r.job_customer_yes || 0) === 1,
        salary_provider: r.salary_provider || null, salary_customer: r.salary_customer || null,
        place: r.place ? (PLACE_BN[r.place] || r.place) : null,
        place_actual: r.place_actual ? (PLACE_BN[r.place_actual] || r.place_actual) : null };
    });
    return { found: tasks.length > 0, tasks };
  } catch (e: any) { await failLog(env, 'tool_task', { psid, error: e.message }); return { found: false, tasks: [], error: 'task lookup failed' }; }
}
// Meta Developers Conversations API (inside app, Page token). Meta returns
// message DETAILS only for the 20 most recent messages of a conversation;
// older message details error as deleted. Standard Access may block
// reading people with no app role — handled gracefully, DB history remains.
async function metaGraphGet(env: Env, path: string): Promise<Row> {
  if (!env.PAGE_ACCESS_TOKEN) return { ok: false, status: 0, error: 'page token missing' };
  try {
    const res = await fetch(GRAPH + path, { signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + env.PAGE_ACCESS_TOKEN } });
    const text = await res.text().catch(() => '');
    let j: any = null; try { j = JSON.parse(text); } catch {}
    if (!res.ok) return { ok: false, status: res.status, error: (j?.error?.message || text || 'graph error').slice(0, 300),
      code: j?.error?.code || null, subcode: j?.error?.error_subcode || null };
    if (!j) return { ok: false, status: res.status, error: 'bad JSON from Meta' };
    return { ok: true, status: res.status, data: j };
  } catch (e: any) { return { ok: false, status: 0, error: e.name + ': ' + e.message }; }
}
async function fetchMetaConversation(env: Env, psid: string): Promise<Row> {
  const pageId = (env as any).PAGE_ID || PAGE_ID;
  const list = await metaGraphGet(env, '/' + pageId + '/conversations?platform=messenger&user_id=' + encodeURIComponent(psid));
  if (!list.ok) return { ok: false, source: 'meta', status: list.status, error: list.error, code: list.code, messages: [] };
  const conv = (list.data.data || [])[0];
  if (!conv) return { ok: true, source: 'meta', messages: [], note: 'no Meta conversation found for this user' };
  const msgs = await metaGraphGet(env, '/' + conv.id + '?fields=messages.limit(20)');
  if (!msgs.ok) return { ok: false, source: 'meta', status: msgs.status, error: msgs.error, messages: [] };
  const ids = ((msgs.data.messages || {}).data || []).slice(0, 20);
  const out = [];
  for (const m of ids) {
    const d = await metaGraphGet(env, '/' + m.id + '?fields=id,created_time,from,to,message');
    if (d.ok) out.push({ id: d.data.id, created_time: d.data.created_time,
      from_page: String(d.data.from?.id || '') === String(pageId),
      from_name: d.data.from?.name || null, text: d.data.message || '' });
    await sleep(120); // no burst against Graph
  }
  return { ok: true, source: 'meta', conversation_id: conv.id,
    note: 'Meta returns details for only the 20 most recent messages',
    messages: out.reverse() };
}
async function getMessageHistory(env: Env, psid: string): Promise<Row> {
  let history: any[] = [], summary = '';
  if (env.STATE) {
    try { history = JSON.parse(await env.STATE.get('hist:' + psid) || '[]'); } catch {}
    summary = await env.STATE.get('summary:' + psid) || '';
  }
  const meta = await fetchMetaConversation(env, psid);
  return { db_history_last20: history.slice(-20), summary: summary || null,
    meta: meta.ok ? { ok: true, note: meta.note, messages: meta.messages }
      : { ok: false, status: meta.status, error: meta.error,
          note: 'Meta history unavailable (Standard Access/App Review limit or API error); DB history above is authoritative for this app' } };
}
const AI_TOOLS = [
  { type: 'function', function: { name: 'web_search', description: 'Search internet when current or unknown information is needed. MANDATORY for every address/place name (registration, service area, destination, job location, address update, complaint, or any এলাকা/গ্রাম/thana/district mention): first verify from your own knowledge, then built-in search if your provider supports it, then this web_search tool if still uncertain or the system address check has not verified it. Never accept, repeat as fact, save, or act on an unverified place.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'get_registration_data', description: 'Fetch this user\'s own registration data from database (provider/customer, categories, places, missing fields). Use when user asks about registration, profile, database record, or what info is saved/missing.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'get_order_data', description: 'Fetch this user\'s own service orders/requests as customer (service, status, place, accepted provider name/address). Use when user asks about their order/request/job hiring status.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'get_task_data', description: 'Fetch this provider\'s tasks/matches (informed/accepted/declined, call status, got job, salary). Use when provider asks about tasks, jobs, work updates.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'get_message_history', description: 'Fetch this user\'s message history: app DB last 20 + summary, plus Meta conversation (20 most recent). Use when user asks what was discussed before.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'verify_otp', description: 'Verify the OTP code the user just sent. YOU decide from the message whether it contains an OTP code (only the code, full forwarded SMS text, Bengali digits, or code inside a sentence) and pass ONLY the six-digit code. Never pass the full message. The function checks expiry/attempts and inserts registration if correct.', parameters: { type: 'object', properties: { code: { type: 'string', description: 'Only the six-digit OTP code, English digits' } }, required: ['code'] } } },
  { type: 'function', function: { name: 'resend_otp', description: 'Resend/create OTP SMS. YOU decide from the message whether user says code/SMS did not arrive (আসেনি/পাইনি any wording) or asks to resend/send code. No exact phrase required.', parameters: { type: 'object', properties: {} } } },
];
function aiToolsFor(env: Env, psid?: string) {
  if (!psid) return AI_TOOLS.slice(0, 1);
  return otpRequiredFor(env, psid) ? AI_TOOLS : AI_TOOLS.filter(t => !['verify_otp', 'resend_otp'].includes(t.function.name));
}
async function runAiTool(env: Env, psid: string, name: string, args: Row): Promise<string> {
  try {
    if (!otpRequiredFor(env, psid) && (name === 'verify_otp' || name === 'resend_otp'))
      return JSON.stringify({ ok: false, status: 'otp_disabled', sent: false });
    if (name === 'web_search') return (await webSearch(env, String(args?.query || ''))) || 'No result';
    if (name === 'get_registration_data') return JSON.stringify(await getRegistrationData(env, psid));
    if (name === 'get_order_data') return JSON.stringify(await getOrderData(env, psid));
    if (name === 'get_task_data') return JSON.stringify(await getTaskData(env, psid));
    if (name === 'get_message_history') return JSON.stringify(await getMessageHistory(env, psid)).slice(0, 6000);
    if (name === 'verify_otp') return JSON.stringify(await verifyOtpCode(env, psid, String(args?.code || '')));
    if (name === 'resend_otp') return JSON.stringify(await resendOtp(env, psid));
    return JSON.stringify({ error: 'unknown tool' });
  } catch (e: any) { await failLog(env, 'ai_tool', { psid, error: name + ': ' + e.message }); return JSON.stringify({ error: 'tool failed' }); }
}
function stripToolMarkup(s: string): string {
  return String(s || '')
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')
    .replace(/<function=[^>]*>[\s\S]*?<\/function>/gi, '')
    .replace(/\{"name"\s*:\s*"(get_|web_search|verify_otp|resend_otp)[\s\S]*?\}\s*\}/g, '')
    .trim();
}
// Admin sync: fetch all Page conversations (paginated, capped, rate-limited),
// import Page/manual replies into AI session, fill missing registration
// fields from chat-stated info duplicate-checked. SYNC_TOKEN protected.
async function fetchAllConversations(env: Env, cap = 5, onProgress?: (p: Row) => Promise<void>): Promise<Row> {
  await loadFbRestriction(env);
  if (Date.now() < fbGlobalCooldownUntil)
    return { ok: false, conversations: 0, imported_messages: 0, providers_filled: 0, pages: 0,
      errors: ['paused: Messenger restricted, cooldown until ' + new Date(fbGlobalCooldownUntil).toISOString()] };
  const pageId = (env as any).PAGE_ID || PAGE_ID;
  const limit = Math.min(50, Math.max(1, cap));
  let url: string | null = '/' + pageId + '/conversations?platform=messenger&fields=id,updated_time,participants&limit=25';
  let conversations = 0, imported = 0, filled = 0, pages = 0;
  const errors: string[] = [];
  while (url && conversations < limit && pages < 5) {
    pages++;
    const res: Row = url.startsWith('http')
      ? await (async () => { try { const r = await fetch(url as string, { signal: AbortSignal.timeout(10000), headers: { Authorization: 'Bearer ' + env.PAGE_ACCESS_TOKEN } });
          const j = await r.json().catch(() => null);
          return r.ok && j ? { ok: true, data: j } : { ok: false, status: r.status, error: (j?.error?.message || 'graph error').slice(0, 200) };
        } catch (e: any) { return { ok: false, status: 0, error: e.message }; } })()
      : await metaGraphGet(env, url);
    if (!res.ok) { errors.push('list ' + res.status + ': ' + res.error); break; }
    for (const conv of (res.data.data || [])) {
      if (conversations >= limit) break;
      conversations++;
      const parts = ((conv.participants || {}).data || []).filter((x: any) => String(x.id) !== String(pageId));
      const psid = parts[0]?.id ? String(parts[0].id) : '';
      if (!psid) continue;
      const meta = await fetchMetaConversation(env, psid);
      if (!meta.ok) { errors.push('conv ' + meta.status + ': ' + meta.error); continue; }
      // Import messages not already in session history (dedupe by text).
      let hist: any[] = [];
      try { hist = JSON.parse(await env.STATE.get('hist:' + psid) || '[]'); } catch {}
      const seen = new Set(hist.map((h: any) => h.role + ':' + h.content));
      const userTexts: string[] = [];
      for (const m of meta.messages || []) {
        if (!m.text) continue;
        const role = m.from_page ? 'assistant' : 'user';
        if (!m.from_page) userTexts.push(m.text);
        if (!seen.has(role + ':' + m.text)) { hist.push({ role, content: m.text.slice(0, 2000) }); imported++; }
      }
      if (env.STATE) await env.STATE.put('hist:' + psid, JSON.stringify(hist.slice(-20)), { expirationTtl: 60 * 60 * 24 * 365 });
      // Fill missing provider fields from chat-stated info only.
      const det = extractKnownFields(userTexts.join('\n'));
      if (det.experience || det.service_area || det.note) {
        try {
          const r = await env.DB.prepare(
            `UPDATE providers SET experience=COALESCE(experience,?), service_area=COALESCE(service_area,?),
             note=COALESCE(note,?), updated_at=? WHERE psid=?`
          ).bind(det.experience || null, det.service_area || null, det.note || null, new Date().toISOString(), psid).run();
          if (r.meta && r.meta.changes) filled++;
        } catch (e: any) { errors.push('fill: ' + e.message); }
      }
      if (onProgress) { try { await onProgress({ conversations, imported_messages: imported, providers_filled: filled, errors: errors.slice(0, 5) }); } catch {} }
      await sleep(200);
    }
    url = res.data.paging?.next || null;
  }
  const result = { ok: errors.length === 0, conversations, imported_messages: imported,
    providers_filled: filled, pages, errors: errors.slice(0, 5),
    note: 'Meta details limited to 20 most recent messages per conversation' };
  if (errors.length) await failLog(env, 'sync_conversations', { error: errors.slice(0, 5).join(' | ') });
  return result;
}
// Background conversation sync (2026-12-21 live cap-25 run timed out at
// Cloudflare 524 ~100s): POST returns 202 immediately, work runs in
// background, progress/status in kv, per-Graph-call timeout 10s, default
// cap 5, rate-limited inside fetchAllConversations, dedupe by session
// text so rerun is safe, concurrent run returns existing status.
const SYNC_STATUS_KEY = 'sync:conversations:status';
async function getSyncStatus(env: Env): Promise<Row> {
  if (!env.STATE) return { state: 'unknown' };
  try { return JSON.parse(await env.STATE.get(SYNC_STATUS_KEY) || 'null') || { state: 'never_run' }; }
  catch { return { state: 'unknown' }; }
}
async function setSyncStatus(env: Env, st: Row) {
  if (env.STATE) await env.STATE.put(SYNC_STATUS_KEY, JSON.stringify(st), { expirationTtl: 60 * 60 * 24 * 7 });
}
async function startSyncConversations(env: Env, cap = 5, waitUntil?: (p: Promise<unknown>) => void): Promise<Row> {
  const limit = Math.min(50, Math.max(1, Number(cap) || 5));
  const prev = await getSyncStatus(env);
  if (prev.state === 'running' && Date.now() - Number(prev.started_at_ms || 0) < 10 * 60 * 1000)
    return { ok: true, accepted: false, already_running: true, status: prev };
  const started = Date.now();
  const base: Row = { state: 'running', cap: limit, started_at: new Date(started).toISOString(),
    started_at_ms: started, conversations: 0, imported_messages: 0, providers_filled: 0, errors: [] };
  await setSyncStatus(env, base);
  const job = (async () => {
    try {
      const result = await fetchAllConversations(env, limit, async (prog) => {
        await setSyncStatus(env, { ...base, ...prog, state: 'running',
          updated_at: new Date().toISOString() });
      });
      await setSyncStatus(env, { ...base, ...result, state: result.ok ? 'done' : 'done_with_errors',
        finished_at: new Date().toISOString() });
    } catch (e: any) {
      await failLog(env, 'sync_conversations', { error: e.message });
      await setSyncStatus(env, { ...base, state: 'error', error: e.message,
        finished_at: new Date().toISOString() });
    }
  })();
  if (waitUntil) waitUntil(job); else job.catch(() => {});
  return { ok: true, accepted: true, status: base,
    note: 'Sync running in background; poll GET /admin/sync-conversations/status' };
}
// Proactive outbound: inside 24h Messenger; outside, never knowingly send
// untagged Messenger (Meta error 10/2018278, restriction risk) — SMS with
// fb.me/kacherseba instead, never ask reply to the sender number. Every
// attempt is written into the AI session.
async function sendSmart(env: Env, psid: string, text: string, opts?: Row) {
  text = channelWording(text, psid);
  if (env.STATE && await env.STATE.get('notify_off:' + psid)) return { via: 'opt_out', ok: false };
  if (isTelegramPsid(psid)) {
    // No 24h window / SMS fallback on Telegram: bot may message any user
    // who has started it. Failure stays a failure (caller retries/logs).
    const res: any = await send(env, psid, text, opts);
    if (res && res.ok) { await appendSession(env, psid, 'assistant', text); return { via: 'telegram', ok: true, messageId: res.result?.message_id }; }
    return { via: 'telegram', ok: false };
  }
  const last = await lastInboundAt(env, psid);
  const outside = last > 0 && Date.now() - last > 24 * 60 * 60 * 1000;
  if (!outside) {
    const res: any = await send(env, psid, text, opts);
    if (res && res.ok) { await appendSession(env, psid, 'assistant', text); return { via: 'messenger', ok: true }; }
    const windowErr = res && (res.subcode === 2018278 || res.subcode === 2534022);
    // Restricted (1893063) or window error: proactive text is important,
    // fall through to SMS instead of retrying Messenger.
    if (!windowErr && !(res && res.restricted)) return { via: 'messenger', ok: false };
  }
  const mobile = await mobileForPsid(env, psid);
  if (!mobile) { await appendSession(env, psid, 'assistant', '[SMS পাঠানো যায়নি: মোবাইল পাওয়া যায়নি] ' + text); return { via: 'sms', ok: false }; }
  const smsText = text + '\nউত্তর দিতে Messenger-এ মেসেজ করুন: fb.me/kacherseba';
  const ok = await sendSms(env, mobile, smsText);
  await appendSession(env, psid, 'assistant', '[SMS পাঠানো হয়েছে] ' + smsText);
  return { via: 'sms', ok };
}

let failLogTableReady=false;
async function failLog(env: Env, stage: string, detail: Row){
  const row={at:new Date().toISOString(),stage,...detail};
  console.log('FAILLOG '+JSON.stringify(row));
  if(!env.DB) return;
  try{
    if(!failLogTableReady){ await env.DB.prepare('CREATE TABLE IF NOT EXISTS fail_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,at TEXT,stage TEXT,provider TEXT,model TEXT,psid TEXT,error TEXT,status INTEGER,latency_ms INTEGER,msg_len INTEGER,extra TEXT)').run(); failLogTableReady=true; }
    await env.DB.prepare('INSERT INTO fail_logs(at,stage,provider,model,psid,error,status,latency_ms,msg_len,extra) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(row.at,stage,detail.provider||null,detail.model||null,detail.psid||null,String(detail.error||'').slice(0,500),detail.status||null,detail.latency_ms||null,detail.msg_len||null,JSON.stringify(detail.extra||{}).slice(0,1000)).run();
  }catch (e: any){console.log('failLog insert fail',e.message);}
}


// Deterministic model-error email (Ira 2026-12-21): NO AI involved.
// POSTs full error list to EMAIL_API_URL (Apps Script MailApp web app),
// recipient fixed. Dedupe same provider+error 15 minutes via kv.
async function emailModelErrors(env: Env, errors: any[]) {
  if (!errors.length || !env.EMAIL_API_URL) return;
  try {
    const sig = errors.map(e => e.provider + ':' + (e.phase || '') + ':' + (e.status || '') + ':' + String(e.error || '').slice(0, 80)).join('|');
    const key = 'modelerr:' + sig.slice(0, 180);
    if (env.STATE) {
      const seen = await env.STATE.get(key);
      if (seen) return;
      await env.STATE.put(key, String(Date.now()), { expirationTtl: 900 });
    }
    const body = [
      'কাছের সেবা model error alert',
      'Time: ' + new Date().toISOString(),
      'Errors (' + errors.length + '):',
      ...errors.map((e, i) => (i + 1) + '. Provider: ' + e.provider + '\n   Model: ' + e.model +
        '\n   Phase: ' + (e.phase || '-') + '\n   Stage: ' + e.stage + '\n   Status: ' + (e.status || '-') +
        '\n   Latency ms: ' + (e.latency_ms || '-') + '\n   Error: ' + e.error),
      '',
      'Sent automatically by the app code. No AI used to send this email.',
    ].join('\n');
    const res = await fetch(env.EMAIL_API_URL, { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: '000romjanali@gmail.com',
        subject: '[কাছের সেবা] Model error: ' + errors.map(e => e.provider).join(', '),
        body, secret: env.EMAIL_API_KEY || '' }) });
    console.log('model error email', res.status);
  } catch (e: any) { console.log('model error email fail', e.message); }
}

// Provider circuit breaker (2026-12-21 model-error fix): a provider that
// just timed out / 429 / empty / 5xx is skipped for a cooldown instead of
// being retried on every call and burning the message time budget.
// Half-open after cooldown: next call is the trial; success closes it.
const providerCooldownUntil = new Map<string, number>();
function noteProviderFailure(name: string, status: number, error: string) {
  const ms = status === 429 ? 5 * 60 * 1000
    : /timeout|abort/i.test(error) ? 2 * 60 * 1000
    : 60 * 1000;
  providerCooldownUntil.set(name, Date.now() + ms);
}
// Two-phase model reply technique (Ira 2026-12-26):
// Phase 1: SubQ Savant -> Enrai GLM 5.2 -> Z.ai GLM-4.5-Flash, each
// provider attempt (including its tool rounds) capped at 30 seconds.
// Phase 2, only if every Phase 1 attempt fails: the same sequential
// order again, with NO fetch AbortSignal/timeout and no total budget,
// until a provider returns usable text or a real error. Sequential in
// both phases (no parallel race, protect quotas).
// Circuit breaker choice: Phase 1 respects a pre-existing cooldown;
// Phase 2 deliberately bypasses cooldowns, including cooldowns created
// by Phase 1 failures in this same reply, so every model is actually
// tried again. Missing API key is the only impossible attempt. A
// Phase 2 success clears that provider cooldown and sends NO model-
// error email for earlier failures; email is sent only if Phase 2 also
// fails on every provider. Callers schedule ai_retry/fallback only
// after this function returns null (i.e. after Phase 2).
const AI_PHASE1_TIMEOUT_MS = 30000;
async function callAI(env: Env, messages: ChatMessage[], psid?: string,
    opts?: { phase1TimeoutMs?: number; onPhase1Start?: () => void | Promise<void>; onPhase2Start?: () => void | Promise<void>; builtinSearch?: boolean }) {
  const providers = [
    { name: 'SubQ', url: 'https://api.subq.ai/v1/chat/completions', key: env.SUBQ_API_KEY, model: 'subq-savant-latest', headers: {} as Record<string,string>, extra: {} as Record<string, any> },
    // Ira 2026-12-29: DL is first fallback (SubQ -> DL -> Enrai -> Zai).
    { name: 'DL', url: 'https://api.dl.new/v1/chat/completions', key: env.DL_API_KEY, model: env.DL_MODEL || 'deepseek/deepseek-v4.1-flash-1214', headers: {} as Record<string,string>, extra: {} as Record<string, any> },
    { name: 'Enrai', url: 'https://enrai.web.id/v1/chat/completions', key: env.ENRAI_API_KEY, model: 'GLM 5.2', headers: { 'User-Agent': 'Mozilla/5.0' }, extra: {} as Record<string, any> },
    { name: 'Zai', url: 'https://api.z.ai/api/paas/v4/chat/completions', key: env.ZAI_API_KEY, model: 'glm-4.5-flash', headers: {} as Record<string,string>, extra: { thinking: { type: 'disabled' } } as Record<string, any> },
  ];
  const phase1TimeoutMs = opts?.phase1TimeoutMs && opts.phase1TimeoutMs > 0
    ? opts.phase1TimeoutMs : AI_PHASE1_TIMEOUT_MS;
  const modelErrors: any[] = [];
  const record = async (phase: number, provider: any, stage: string,
      detail: Row = {}) => {
    const row = { provider: provider.name, model: provider.model, phase,
      attempt: phase, stage, ...detail };
    modelErrors.push(row);
    console.log('AI_ATTEMPT ' + JSON.stringify({ phase, attempt: phase,
      provider: provider.name, model: provider.model, stage,
      status: detail.status || null, latency_ms: detail.latency_ms ?? null,
      outcome: 'fail' }));
    await failLog(env, stage, { provider: provider.name, model: provider.model,
      psid, status: detail.status, error: detail.error,
      latency_ms: detail.latency_ms,
      extra: { phase, attempt: phase } });
  };
  for (const phase of [1, 2]) {
    try { await (phase === 1 ? opts?.onPhase1Start?.() : opts?.onPhase2Start?.()); } catch {}
    for (const p of providers) {
      if (!p.key) {
        await record(phase, p, 'ai_no_key', { error: 'missing_key_skip' });
        continue;
      }
      if (phase === 1 && Date.now() < (providerCooldownUntil.get(p.name) || 0)) {
        await record(phase, p, 'circuit_open', { error: 'cooldown_skip' });
        continue;
      }
      const msgs: any[] = messages.map(m => ({ ...m }));
      const aiStarted = Date.now();
      // Data tools only for a real user turn (psid known); parse/category/
      // summary calls get web_search only. Tool loop max 2 rounds. The
      // Phase 1 cap covers the whole provider attempt; Phase 2 fetches
      // carry no signal at all.
      const tools = aiToolsFor(env, psid);
      // Built-in search hierarchy (Ira 2026-12-30): only Z.ai documents
      // a built-in web_search tool in this Chat Completions route.
      // Enrai explicitly rejects it; SubQ/DL support is not assumed.
      // Z.ai built-in search may be paid/plan-dependent, so an HTTP
      // rejection retries this provider once without it and the app
      // web_search tool remains the guaranteed fallback.
      let useBuiltinSearch = !!(opts?.builtinSearch && p.name === 'Zai');
      let httpFailed = false;
      try {
        let out = '';
        for (let round = 0; round <= 2; round++) {
          const init: any = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json',
              Authorization: 'Bearer ' + p.key, ...p.headers },
            body: JSON.stringify({ model: p.model, messages: msgs, ...p.extra,
              tools: useBuiltinSearch ? [...tools, { type: 'web_search', web_search: {
                enable: 'True', search_engine: 'search-prime', search_result: 'True',
                count: '5', search_recency_filter: 'noLimit', content_size: 'high' } }] : tools }),
          };
          if (phase === 1) {
            const remaining = phase1TimeoutMs - (Date.now() - aiStarted);
            if (remaining <= 0) throw new DOMException(
              'Phase 1 provider attempt exceeded ' + phase1TimeoutMs + 'ms', 'TimeoutError');
            init.signal = AbortSignal.timeout(remaining);
          }
          const res = await fetch(p.url, init);
          if (!res.ok && round === 0 && msgs.some((m: any) => m.role === 'tool' && String(m.tool_call_id || '').startsWith('prefetch_'))) {
            // Provider rejected the deterministic tool-result sequence:
            // retry once with the same results as a system message (still
            // same phase/provider attempt, never session).
            const converted = msgs.filter((m: any) => !(m.role === 'assistant' && m.tool_calls))
              .map((m: any) => m.role === 'tool'
                ? { role: 'system', content: 'Function result (live database data for this user): ' + m.content } : m);
            msgs.length = 0; msgs.push(...converted); round = -1; continue;
          }
          if (!res.ok && useBuiltinSearch) {
            // Built-in search unavailable on this key/plan: retry once
            // without it; do not cooldown the provider for this alone.
            useBuiltinSearch = false; round = -1;
            console.log('BUILTIN_SEARCH_FALLBACK ' + JSON.stringify({ provider: p.name, status: res.status }));
            continue;
          }
          if (!res.ok) {
            const errText = (await res.text().catch(() => '')).slice(0, 500);
            noteProviderFailure(p.name, res.status, errText || 'http_error');
            await record(phase, p, 'ai_http', { status: res.status,
              error: errText || 'http_error', latency_ms: Date.now() - aiStarted });
            httpFailed = true; out = ''; break;
          }
          const j = await res.json();
          const msg = j.choices?.[0]?.message;
          if (msg?.tool_calls?.length && round < 2) {
            msgs.push(msg);
            for (const tc of msg.tool_calls.slice(0, 3)) {
              let args: Row = {}; try { args = JSON.parse(tc.function?.arguments || '{}'); } catch {}
              const result = await runAiTool(env, psid || '', String(tc.function?.name || ''), args);
              msgs.push({ role: 'tool', tool_call_id: tc.id, content: result });
            }
            continue;
          }
          out = stripToolMarkup(String(msg?.content || ''));
          break;
        }
        if (out) {
          providerCooldownUntil.delete(p.name);
          console.log('AI_ATTEMPT ' + JSON.stringify({ phase, attempt: phase,
            provider: p.name, model: p.model, stage: 'ai_ok',
            latency_ms: Date.now() - aiStarted, outcome: 'success' }));
          return out;
        }
        if (!httpFailed) {
          noteProviderFailure(p.name, 0, 'empty_response');
          await record(phase, p, 'ai_empty', { error: 'empty_response',
            latency_ms: Date.now() - aiStarted });
        }
      } catch (e: any) {
        noteProviderFailure(p.name, 0, e.name + ': ' + e.message);
        await record(phase, p, 'ai_fail', { error: e.name + ': ' + e.message,
          latency_ms: Date.now() - aiStarted });
      }
    }
  }
  const emFinal = modelErrors.filter(e => e.stage !== 'circuit_open');
  if (emFinal.length) await emailModelErrors(env, emFinal);
  return null;
}
function stripMarkdown(s: unknown){return String(s||'').replace(/\[([^\]]+)\]\(([^)]+)\)/g,'$1 $2').replace(/```[\s\S]*?```/g,m=>m.replace(/```\w*/g,'')).replace(/\*\*([^*]+)\*\*/g,'$1').replace(/__([^_]+)__/g,'$1').replace(/^#{1,6}\s+/gm,'').replace(/[*#`|]/g,'');}
// Real web search (Ira 2026-12-29): Tavily primary -> Exa fallback ->
// DuckDuckGo instant-answer last. Keys FadeHost env only, never logged.
// Query is sanitised (mobile-like numbers stripped), cached 7 days in
// STATE, daily caps protect free tiers (Tavily 30/day, Exa 80/day).
const searchCooldownUntil = new Map<string, number>();
function cleanSearchQuery(q: string): string {
  return String(q || '').replace(/\+?8801[3-9]\d{8}|01[3-9]\d{8}/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 300);
}
async function searchDailyCap(env: Env, name: string, cap: number): Promise<boolean> {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const key = 'searchcap:' + name + ':' + day;
    const n = Number(await env.STATE.get(key) || 0);
    if (n >= cap) return false;
    await env.STATE.put(key, String(n + 1), { expirationTtl: 172800 });
    return true;
  } catch { return true; }
}
function fmtSearchResults(rows: any[]): string {
  return rows.filter(Boolean).slice(0, 5).map((x: any) =>
    [x.title, x.content, x.url].filter(Boolean).join(' — ').slice(0, 600)
  ).join(' | ').slice(0, 2500);
}
async function webSearch(env: Env, rawQ: string): Promise<string> {
  const q = cleanSearchQuery(rawQ);
  if (!q) return '';
  const cacheKey = 'websearch:' + q.toLowerCase();
  try { const c = await env.STATE.get(cacheKey); if (c) return c; } catch {}
  const save = async (out: string) => {
    if (out) { try { await env.STATE.put(cacheKey, out, { expirationTtl: 604800 }); } catch {} }
    return out;
  };
  // Tavily: POST https://api.tavily.com/search, Bearer key, basic=1 credit
  if (env.TAVILY_API_KEY && Date.now() >= (searchCooldownUntil.get('Tavily') || 0)
      && await searchDailyCap(env, 'tavily', 30)) {
    try {
      const r = await fetch('https://api.tavily.com/search', {
        method: 'POST', signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.TAVILY_API_KEY },
        body: JSON.stringify({ query: q, search_depth: 'basic', max_results: 5, include_answer: true }),
      });
      if (r.ok) {
        const j: any = await r.json().catch(() => null);
        const rows = (j?.results || []).map((x: any) => ({ title: x.title, content: x.content, url: x.url }));
        const out = fmtSearchResults([{ title: 'Answer', content: j?.answer || '', url: '' }, ...rows]);
        if (out) { console.log('WEB_SEARCH ' + JSON.stringify({ provider: 'Tavily', ok: true, results: rows.length })); return save(out); }
      } else {
        if (r.status === 429 || r.status >= 500) searchCooldownUntil.set('Tavily', Date.now() + 3600000);
        console.log('WEB_SEARCH ' + JSON.stringify({ provider: 'Tavily', ok: false, status: r.status }));
      }
    } catch (e: any) { console.log('WEB_SEARCH ' + JSON.stringify({ provider: 'Tavily', ok: false, error: e.name })); }
  }
  // Exa: POST https://api.exa.ai/search, x-api-key, lite type
  if (env.EXA_API_KEY && Date.now() >= (searchCooldownUntil.get('Exa') || 0)
      && await searchDailyCap(env, 'exa', 80)) {
    try {
      const r = await fetch('https://api.exa.ai/search', {
        method: 'POST', signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json', 'x-api-key': env.EXA_API_KEY },
        body: JSON.stringify({ query: q, type: 'lite', numResults: 5, contents: { highlights: true } }),
      });
      if (r.ok) {
        const j: any = await r.json().catch(() => null);
        const rows = (j?.results || []).map((x: any) => ({
          title: x.title, url: x.url,
          content: (x.highlights || []).join(' ') || x.text || x.summary || '',
        }));
        const out = fmtSearchResults(rows);
        if (out) { console.log('WEB_SEARCH ' + JSON.stringify({ provider: 'Exa', ok: true, results: rows.length })); return save(out); }
      } else {
        if (r.status === 429 || r.status >= 500) searchCooldownUntil.set('Exa', Date.now() + 3600000);
        console.log('WEB_SEARCH ' + JSON.stringify({ provider: 'Exa', ok: false, status: r.status }));
      }
    } catch (e: any) { console.log('WEB_SEARCH ' + JSON.stringify({ provider: 'Exa', ok: false, error: e.name })); }
  }
  // DuckDuckGo instant answer, last free fallback
  try {
    const r = await fetch('https://api.duckduckgo.com/?q=' + encodeURIComponent(q) + '&format=json&no_html=1&skip_disambig=1', { signal: AbortSignal.timeout(8000) });
    const j: any = await r.json().catch(() => null);
    const out = [j?.AbstractText, ...((j?.RelatedTopics || []).slice(0, 3).map((x: any) => x.Text))]
      .filter(Boolean).join(' | ').slice(0, 1200);
    if (out) { console.log('WEB_SEARCH ' + JSON.stringify({ provider: 'DuckDuckGo', ok: true })); return save(out); }
  } catch {}
  console.log('WEB_SEARCH ' + JSON.stringify({ provider: 'none', ok: false }));
  return '';
}

// ---- Mandatory registration address verification (Ira 2026-12-30) ----
// Every new/changed district+thana+এলাকা/গ্রাম must verify before OTP or
// DB import. Dhaka known thana+area names verify from the local list
// (built 2026-12-30); everything else must be evidenced by real web
// search (Tavily -> Exa -> DuckDuckGo), token match first, strict AI
// judge only for spelling variants/ambiguous evidence. No evidence =
// not complete: user is asked for correct area + union/ward/nearby
// known place. House/holding/road and actual residence are not proven.
const DHAKA_THANAS = new Set(('রমনা|শাহবাগ|ধানমন্ডি|নিউমার্কেট|কলাবাগান|হাতিরঝিল|লালবাগ|কোতোয়ালি|কামরাঙ্গীরচর|হাজারীবাগ|চকবাজার|ওয়ারী|মতিঝিল|পল্টন|শাহজাহানপুর|সূত্রাপুর|খিলগাঁও|মুগদা|রামপুরা|বাড্ডা|গুলশান|ভাষানটেক|শ্যামপুর|কদমতলী|ডেমরা|যাত্রাবাড়ী|তেজগাঁও|মোহাম্মদপুর|শেরেবাংলা নগর|আদাবর|তেজগাঁও শিল্পাঞ্চল|মিরপুর|পল্লবী|শাহ আলী|দারুস সালাম|কাফরুল|রূপনগর|উত্তরা পশ্চিম|উত্তরা পূর্ব|উত্তরখান|দক্ষিণখান|তুরাগ|বিমানবন্দর|বনানী|ক্যান্টনমেন্ট|ভাটারা|খিলক্ষেত|সবুজবাগ|বংশাল|গেন্ডারিয়া|সাভার|কেরানীগঞ্জ|ধামরাই|দোহার|নবাবগঞ্জ|উত্তরা').split('|'));
const DHAKA_AREAS = new Set(('আদাবর|আগারগাঁও|আফতাবনগর|আজিমপুর|আরমানিটোলা|বাড্ডা|বেইলি রোড|বকশীবাজার|বনানী|বনশ্রী|বংশাল|বারিধারা|বসুন্ধরা|বেগমবাজার|ভাটারা|বিজয়নগর|ক্যান্টনমেন্ট|চকবাজার|দক্ষিণখান|ডেমরা|ধানমন্ডি|ধোলাইখাল|দিলকুশা|ইস্কাটন|ফার্মগেট|গাবতলী|গেন্ডারিয়া|গোপীবাগ|গ্রিন রোড|গুলশান|গুলিস্তান|হাতিরঝিল|হাজারীবাগ|ইসলামপুর|যাত্রাবাড়ী|জিগাতলা|কাফরুল|কাকরাইল|কলাবাগান|কল্যাণপুর|কামরাঙ্গীরচর|কাজীপাড়া|খিলগাঁও|খিলক্ষেত|কোতোয়ালি|লালবাগ|লালমাটিয়া|মগবাজার|মালিবাগ|মানিকনগর|মিরপুর|মোহাম্মদপুর|মতিঝিল|মৌচাক|মুগদা|নাখালপাড়া|নারিন্দা|নবাবপুর|নিউমার্কেট|নিকেতন|নীলক্ষেত|পল্লবী|পান্থপথ|পরিবাগ|পল্টন|রামপুরা|রায়েরবাজার|সবুজবাগ|সদরঘাট|শাহবাগ|শাহজাহানপুর|শান্তিনগর|শেওড়াপাড়া|শেরেবাংলা নগর|শ্যামলী|সিদ্ধেশ্বরী|সূত্রাপুর|তেজগাঁও|তেজকুনিপাড়া|টিকাটুলি|উত্তরা|উত্তরখান|ওয়ারী|জুরাইন|সায়েদাবাদ|কেরানীগঞ্জ|সাভার|আশুলিয়া|মিরপুর DOHS|বনানী DOHS|বারিধারা DOHS|সেগুনবাগিচা|মহাখালী|মিরপুর ১০|মিরপুর ১১|হেমায়েতপুর|শ্যামপুর|কদমতলী|ভাষানটেক|রূপনগর|সেনপাড়া পর্বতা|শিয়ালবাড়ী|ইব্রাহিমপুর|কালশী|কাওরান বাজার|রাজারবাগ|বাসাবো|গোরান|মাদারটেক|নন্দীপাড়া|দক্ষিণগাঁও|মানিকদী|বালুরঘাট|মাটিকাটা|কচুক্ষেত|নর্দা|কালাচাঁদপুর|শাহজাদপুর|মেরুল বাড্ডা|মধ্য বাড্ডা|উত্তর বাড্ডা|দক্ষিণ বাড্ডা|আনন্দনগর|সাঁতারকুল|বেরাইদ|হলুদবাড়ি|চালাবন|আজমপুর|দিয়াবাড়ি|কামারপাড়া|রানাভোলা|ফায়দাবাদ|আশকোনা|কাওলা|কুর্মিটোলা|নিকুঞ্জ|জোয়ারসাহারা|মেরাদিয়া|ভূঁইয়াপাড়া|উলন|হাজীপাড়া|মালিবাগ চৌধুরীপাড়া|আরামবাগ|কমলাপুর|মান্ডা|লক্ষ্মীবাজার|তাঁতীবাজার|রেডিও কলোনি|ব্যাংক কলোনি|সাভার বাজার|আনন্দপুর|রাজাশন|গেন্ডা|উলাইল|তালবাগ|ছায়াবীথি|জাহাঙ্গীরনগর|নবীনগর|জিরাবো|বাইপাইল|বেগম বাজার').split('|'));
function normalizePlace(v: unknown): string {
  return bnDigits(String(v || '')).normalize('NFC').toLowerCase()
    .replace(/য়/g, 'য').replace(/ড়/g, 'ড').replace(/ঢ়/g, 'ঢ').replace(/়/g, '')
    .replace(/(জেলা|থানা|উপজেলা|এলাকা|গ্রাম|মহানগর|সিটি কর্পোরেশন|পৌরসভা|ইউনিয়ন)$/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}
function compactPlace(v: unknown): string { return normalizePlace(v).replace(/\s+/g, ''); }
function placeEvidenceHas(evidence: string, place: string): boolean {
  const e = compactPlace(evidence); const p = compactPlace(place);
  if (!e || !p || p.length < 2) return false;
  if (e.includes(p)) return true;
  const words = normalizePlace(place).split(' ').filter(w => w.length >= 3);
  return words.length > 1 && words.every(w => e.includes(compactPlace(w)));
}
function knownDhakaPlace(name: string, set: Set<string>): boolean {
  const n = normalizePlace(name);
  if (!n) return false;
  const nc = n.replace(/\s+/g, '');
  for (const raw of set) { const k = normalizePlace(raw);
    if (n === k || nc === k.replace(/\s+/g, '') || n.startsWith(k + ' ') || k.startsWith(n + ' ')) return true; }
  return false;
}
async function verifyRegistrationAddress(env: Env, parsed: Row): Promise<Row> {
  const district = String(parsed?.district || '').trim();
  const thana = String(parsed?.upazila || parsed?.thana || '').trim();
  const area = String(parsed?.area || '').trim().split(/[,،]/)[0].trim();
  const base = { district, thana, area };
  if (!district || !thana || !area)
    return { ...base, ok: false, status: 'missing', source: 'missing_fields' };
  const nD = normalizePlace(district), nT = normalizePlace(thana), nA = normalizePlace(area);
  if (nA.length < 2 || /^\d+$/.test(nA) || ['আমার এলাকা','এলাকা','গ্রাম','বাসা','test','fake','unknown','নাই','জানি না'].includes(nA) ||
      (nA === nD && nT !== nD))
    return { ...base, ok: false, status: 'unverified', source: 'generic_area' };
  // Local Dhaka list: known area name + known Dhaka thana.
  if (nD === 'ঢাকা' && knownDhakaPlace(thana, DHAKA_THANAS) &&
      (knownDhakaPlace(area, DHAKA_AREAS) || /^(সেক্টর|ব্লক|মিরপুর|উত্তরা|ধানমন্ডি|গুলশান|বনানী)\s*\d+$/.test(nA) || nA === nT))
    return { ...base, ok: true, status: 'verified', source: 'local_dhaka_list' };
  const cacheKey = 'addrverify:v1:' + [nD, nT, nA].join('|');
  if (env.STATE) {
    try { const c = await env.STATE.get(cacheKey);
      if (c) { const j = JSON.parse(c); return { ...base, ...j, source: 'cache:' + (j.source || '') }; } } catch {}
  }
  const finish = async (out: Row) => {
    console.log('ADDRESS_VERIFY ' + JSON.stringify({ district, thana, area, ok: !!out.ok, status: out.status, source: out.source }));
    if (env.STATE) { try { await env.STATE.put(cacheKey,
      JSON.stringify({ ok: !!out.ok, status: out.status, source: out.source }),
      { expirationTtl: out.ok || out.status === 'mismatch' ? 30 * 24 * 3600 : 6 * 3600 }); } catch {} }
    return { ...base, ...out };
  };
  const queries = [
    '"' + area + '" "' + thana + '" "' + district + '" বাংলাদেশ এলাকা গ্রাম থানা জেলা',
    '"' + area + '" "' + district + '" বাংলাদেশ এলাকা গ্রাম',
  ];
  let evidence = '';
  for (const q of queries) {
    const out = await webSearch(env, q).catch(() => '');
    if (out) evidence = (evidence + ' | ' + out).slice(0, 4000);
    if (placeEvidenceHas(evidence, area) &&
        (placeEvidenceHas(evidence, thana) || placeEvidenceHas(evidence, district)))
      return finish({ ok: true, status: 'verified', source: 'web_search_token' });
    if (evidence && placeEvidenceHas(evidence, area)) break;
  }
  if (!evidence) return finish({ ok: false, status: 'unverified', source: 'search_no_evidence' });
  // Strict AI judge for spelling variants (e.g. টেকনাগপাড়া/টেকনগপাড়া)
  // or evidence that names the area under a different thana/district.
  try {
    const judged = await callAI(env, [
      { role: 'system', content: 'You verify a Bangladesh registration address from web-search evidence only. Reply JSON only: {"status":"verified|mismatch|unverified"}. verified ONLY if the evidence explicitly places the exact area/village (or a clear spelling variant of it) in the stated thana or district. mismatch ONLY if evidence explicitly places that area in a different thana/district. Otherwise unverified. Search-result echoes of the query, unrelated places with a similar name, and absence of evidence are unverified, never verified.' },
      { role: 'user', content: 'District: ' + district + '\nThana: ' + thana + '\nArea/village: ' + area + '\nEvidence:\n' + evidence.slice(0, 3000) },
    ]);
    const m = String(judged || '').match(/"status"\s*:\s*"(verified|mismatch|unverified)"/);
    if (m && m[1] === 'verified') return finish({ ok: true, status: 'verified', source: 'web_search_ai_judge' });
    if (m && m[1] === 'mismatch') return finish({ ok: false, status: 'mismatch', source: 'web_search_ai_judge' });
  } catch {}
  return finish({ ok: false, status: 'unverified', source: 'web_search_unconfirmed' });
}
function addressCorrectionMsg(check: Row, psid = ''): string {
  const where = [check?.area, check?.thana, check?.district].filter(Boolean).join(', ');
  const variants = check?.status === 'mismatch' ? [
    'আপনার দেওয়া ঠিকানা (' + where + ') যাচাই করে মিল পাওয়া যায়নি, তাই রেজিস্ট্রেশন/অনুরোধ এখনো সম্পূর্ণ হয়নি। অনুগ্রহ করে সঠিক জেলা, থানা ও এলাকা/গ্রামের নাম লিখে পাঠান।',
    'ঠিকানাটি (' + where + ') মিলছে না বলে রেজিস্ট্রেশন/অনুরোধ সম্পূর্ণ করা যায়নি। সঠিক এলাকা/গ্রামের নামের সঙ্গে ইউনিয়ন/ওয়ার্ড বা কাছের পরিচিত জায়গার নাম জানাবেন।',
  ] : [
    'আপনার দেওয়া এলাকা/গ্রাম “' + (check?.area || '') + '” (' + [check?.thana, check?.district].filter(Boolean).join(', ') + ') যাচাই করে নিশ্চিত হওয়া যায়নি, তাই রেজিস্ট্রেশন/অনুরোধ এখনো সম্পূর্ণ হয়নি। অনুগ্রহ করে সঠিক এলাকা/গ্রামের নাম, সঙ্গে ইউনিয়ন/ওয়ার্ড বা কাছের পরিচিত জায়গা/বাজারের নাম লিখে পাঠান।',
    'এলাকার নামটি (“' + (check?.area || '') + '”) যাচাইয়ে মেলেনি, তাই রেজিস্ট্রেশন/অনুরোধ সম্পূর্ণ হয়নি। সঠিক এলাকা/গ্রামের নামের সঙ্গে ইউনিয়ন/ওয়ার্ড অথবা কাছের পরিচিত বাজার/জায়গার নাম পাঠাবেন।',
  ];
  let h = 0; const seed = String(psid) + where;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return variants[h % variants.length];
}
function isGenericPlaceName(v: unknown): boolean {
  const n = normalizePlace(v);
  return !n || n.length < 2 || /^\d+$/.test(n) ||
    ['আমার এলাকা','এলাকা','গ্রাম','বাসা','test','fake','unknown','নাই','জানি না','সারা বাংলাদেশ','সারাদেশ'].includes(n);
}
// General place verification for non-registration mentions too
// (service area, destination, job location, update, complaint).
// Area-only names that exist in several districts are ambiguous and
// must not be accepted without district/thana clarification.
async function verifyPlaceName(env: Env, input: Row): Promise<Row> {
  const area = String(input?.area || '').trim().split(/[,،]/)[0].trim();
  const district = String(input?.district || '').trim();
  const thana = String(input?.thana || input?.upazila || '').trim();
  const context = String(input?.context || 'place');
  const base = { district, thana, area, context };
  if (!area) return { ...base, ok: false, status: 'missing', source: 'missing_area' };
  if (isGenericPlaceName(area)) {
    if (['সারা বাংলাদেশ','সারাদেশ'].includes(normalizePlace(area)))
      return { ...base, ok: true, status: 'verified', source: 'countrywide' };
    return { ...base, ok: false, status: 'unverified', source: 'generic_area' };
  }
  if (district && thana) return { ...(await verifyRegistrationAddress(env, { district, upazila: thana, area })), context };
  const nA = normalizePlace(area), nD = normalizePlace(district), nT = normalizePlace(thana);
  if ((!district || nD === 'ঢাকা') && (knownDhakaPlace(area, DHAKA_AREAS) || knownDhakaPlace(area, DHAKA_THANAS) ||
      /^(সেক্টর|ব্লক|মিরপুর|উত্তরা|ধানমন্ডি|গুলশান|বনানী)\s*\d+$/.test(nA)))
    return { ...base, district: district || 'ঢাকা', ok: true, status: 'verified', source: 'local_dhaka_list' };
  if (district && nA === nD) return { ...base, ok: true, status: 'verified', source: 'district_name' };
  const cacheKey = 'addrplace:v1:' + [nD, nT, nA].join('|');
  if (env.STATE) {
    try { const c = await env.STATE.get(cacheKey);
      if (c) { const j = JSON.parse(c); return { ...base, ...j, source: 'cache:' + (j.source || '') }; } } catch {}
  }
  const finish = async (out: Row) => {
    console.log('PLACE_VERIFY ' + JSON.stringify({ district, thana, area, context, ok: !!out.ok, status: out.status, source: out.source }));
    if (env.STATE) { try { await env.STATE.put(cacheKey,
      JSON.stringify({ ok: !!out.ok, status: out.status, source: out.source }),
      { expirationTtl: out.ok || out.status === 'mismatch' ? 30 * 24 * 3600 : 6 * 3600 }); } catch {} }
    return { ...base, ...out };
  };
  const queries = [
    '"' + area + '"' + (thana ? ' "' + thana + '"' : '') + (district ? ' "' + district + '"' : '') + ' বাংলাদেশ এলাকা গ্রাম থানা জেলা',
    '"' + area + '" বাংলাদেশ এলাকা গ্রাম কোন থানা কোন জেলা',
  ];
  let evidence = '';
  for (const q of queries) {
    const out = await webSearch(env, q).catch(() => '');
    if (out) evidence = (evidence + ' | ' + out).slice(0, 4000);
    if (placeEvidenceHas(evidence, area) &&
        ((district && placeEvidenceHas(evidence, district)) || (thana && placeEvidenceHas(evidence, thana))))
      return finish({ ok: true, status: 'verified', source: 'web_search_token' });
    if (evidence && placeEvidenceHas(evidence, area) && (district || thana)) break;
  }
  if (!evidence) return finish({ ok: false, status: 'unverified', source: 'search_no_evidence' });
  try {
    const judged = await callAI(env, [
      { role: 'system', content: 'You verify a Bangladesh place name from web-search evidence only. Reply JSON only: {"status":"verified|mismatch|ambiguous|unverified"}. verified ONLY if evidence explicitly places the exact area/village (or clear spelling variant) in the stated thana/district, or, when no thana/district was stated, evidence identifies one clear thana/district for it. ambiguous if the same area name clearly exists in multiple thanas/districts or evidence does not settle which one. mismatch ONLY if evidence explicitly places it in a different thana/district than stated. Otherwise unverified. Query echoes and absence of evidence are unverified.' },
      { role: 'user', content: 'District: ' + (district || '(not stated)') + '\nThana: ' + (thana || '(not stated)') + '\nArea/village: ' + area + '\nContext: ' + context + '\nEvidence:\n' + evidence.slice(0, 3000) },
    ], undefined, { builtinSearch: true });
    const m = String(judged || '').match(/"status"\s*:\s*"(verified|mismatch|ambiguous|unverified)"/);
    if (m && m[1] === 'verified') return finish({ ok: true, status: 'verified', source: 'web_search_ai_judge' });
    if (m && m[1] === 'mismatch') return finish({ ok: false, status: 'mismatch', source: 'web_search_ai_judge' });
    if (m && m[1] === 'ambiguous') return finish({ ok: false, status: 'ambiguous', source: 'web_search_ai_judge' });
  } catch {}
  return finish({ ok: false, status: district || thana ? 'unverified' : 'ambiguous', source: 'web_search_unconfirmed' });
}
async function verifyServiceArea(env: Env, parsed: Row): Promise<Row | null> {
  const raw = String(parsed?.service_area || '').trim();
  if (!raw) return null;
  const first = raw.split(/[,،\/]/)[0].trim();
  if (!first || ['সারা বাংলাদেশ','সারাদেশ','সব জেলা','সব এলাকা'].includes(normalizePlace(first)))
    return { area: first, district: parsed?.district || '', thana: '', context: 'service_area', ok: true, status: 'verified', source: 'countrywide' };
  if (normalizePlace(first) === normalizePlace(parsed?.district) ||
      normalizePlace(first) === normalizePlace(parsed?.upazila || parsed?.thana) ||
      normalizePlace(first) === normalizePlace(parsed?.area))
    return { area: first, district: parsed?.district || '', thana: parsed?.upazila || '', context: 'service_area', ok: true, status: 'verified', source: 'same_as_registration' };
  return verifyPlaceName(env, { area: first, district: parsed?.district || '', context: 'service_area' });
}
function placeMentionSignal(text: string): boolean {
  const t = String(text || '');
  if (/(জেলা|থানা|এলাকা|গ্রাম|ঠিকানা|ইউনিয়ন|ওয়ার্ড|রোড|সড়ক|বাজার|মোড়|চৌরাস্তা|সেবার এলাকা|কাজের এলাকা|গন্তব্য|পিকআপ|যাবো|যেতে হবে|অফিস|দোকান|বাসা|অভিযোগ|ঠিকানা বদল|এলাকা বদল|কাজের জায়গা|থাকি|থাকেন|অবস্থান)/.test(t)) return true;
  for (const a of DHAKA_AREAS) if (t.includes(a)) return true;
  for (const a of DHAKA_THANAS) if (t.includes(a)) return true;
  return false;
}
async function addressPrecheck(env: Env, history: any[], text: string): Promise<Row | null> {
  if (!placeMentionSignal(text) && !findMobileInText(text)) return null;
  const convo = [...(Array.isArray(history) ? history.filter(h => h.role === 'user').map(h => h.content || '') : []), text]
    .filter(Boolean).join('\n');
  const mobile = findMobileInText(convo) || '';
  const det = await deterministicParsedFromConvo(env, convo, inferRoleFromConvo(convo), mobile).catch(() => null) || {};
  if (!det.upazila) { for (const t of DHAKA_THANAS) if (convo.includes(t)) { det.upazila = t; break; } }
  if (!det.area) { for (const a of [...DHAKA_AREAS].sort((x, y) => y.length - x.length))
    if (convo.includes(a) && normalizePlace(a) !== normalizePlace(det.upazila)) { det.area = a; break; } }
  if (!det.district && (det.upazila && knownDhakaPlace(det.upazila, DHAKA_THANAS) ||
      det.area && knownDhakaPlace(det.area, DHAKA_AREAS))) det.district = 'ঢাকা';
  const context = /সেবার এলাকা|কাজের এলাকা|কাজ করবো/.test(text) ? 'service_area'
    : /গন্তব্য|যাবো|যেতে হবে|পিকআপ/.test(text) ? 'destination'
    : /অভিযোগ/.test(text) ? 'complaint'
    : /বদল|পরিবর্তন|আপডেট/.test(text) ? 'address_update' : 'place_mention';
  try {
    if (det.district && det.upazila && det.area) {
      const main = await verifyRegistrationAddress(env, det);
      if (!main.ok) return { ...main, context };
      const svc = await verifyServiceArea(env, det);
      if (svc && !svc.ok) return svc;
      return { ...main, context, service_area_check: svc || undefined };
    }
    if (det.service_area && det.district) return verifyServiceArea(env, det);
    if (det.area && (det.district || det.upazila))
      return verifyPlaceName(env, { area: det.area, district: det.district, thana: det.upazila, context });
    if (det.area) return verifyPlaceName(env, { area: det.area, context });
    if (det.service_area) return verifyPlaceName(env, { area: String(det.service_area).split(/[,،\/]/)[0], district: det.district, context: 'service_area' });
  } catch { return { ok: false, status: 'needs_verification', source: 'precheck_error', context, area: det.area || '', thana: det.upazila || '', district: det.district || '' }; }
  // Place signal present but deterministic extraction found no usable
  // name: force the AI hierarchy (own knowledge -> built-in search
  // where supported -> web_search tool) instead of silent acceptance.
  return { ok: false, status: 'needs_verification', source: 'ai_hierarchy_required', context,
    area: '', thana: det.upazila || '', district: det.district || '' };
}

// Context/session capacity test (Ira 2026-12-21): synthetic history only,
// needle recall at start, no personal data, keys never returned.
async function modelContextTest(env: Env, providerName: string, messageCount: number, charsPerMessage: number) {
  const providers: Record<string, any> = {
    SubQ: { url: 'https://api.subq.ai/v1/chat/completions', key: env.SUBQ_API_KEY, model: 'subq-savant-latest', headers: {}, timeout: 60000, extra: {} },
    DL: { url: 'https://api.dl.new/v1/chat/completions', key: env.DL_API_KEY, model: env.DL_MODEL || 'deepseek/deepseek-v4.1-flash-1214', headers: {}, timeout: 60000, extra: {} },
    Enrai: { url: 'https://enrai.web.id/v1/chat/completions', key: env.ENRAI_API_KEY, model: 'GLM 5.2', headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 60000, extra: {} },
    Zai: { url: 'https://api.z.ai/api/paas/v4/chat/completions', key: env.ZAI_API_KEY, model: 'glm-4.5-flash', headers: {}, timeout: 60000, extra: { thinking: { type: 'disabled' } } },
  };
  const p = providers[providerName];
  if (!p) return { ok: false, error: 'unknown provider' };
  if (!p.key) return { ok: false, provider: providerName, model: p.model, error: 'missing_key' };
  const needle = 'NEEDLE-7429-DHAKA-ELECTRICIAN';
  const filler = 'কাছের সেবা প্রোভাইডার রেজিস্ট্রেশন আলোচনা চলছে। '.repeat(Math.max(1, Math.floor(charsPerMessage / 48)));
  const messages: ChatMessage[] = [{ role: 'system', content: 'তুমি কাছের সেবার সহকারী। শেষ প্রশ্নের উত্তর শুধু কোডটি দিয়ে দাও।' },
    { role: 'user', content: 'আমার গোপন কোড মনে রাখো: ' + needle }];
  for (let i = 0; i < messageCount; i++) {
    messages.push({ role: i % 2 ? 'assistant' : 'user', content: 'বার্তা ' + (i + 1) + ': ' + filler });
  }
  messages.push({ role: 'user', content: 'আমার গোপন কোড কী ছিল? শুধু কোডটি লেখো।' });
  const totalChars = messages.reduce((a, m) => a + String(m.content).length, 0);
  const started = Date.now();
  try {
    const res = await fetch(p.url, { method: 'POST', signal: AbortSignal.timeout(p.timeout),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + p.key, ...p.headers },
      body: JSON.stringify({ model: p.model, messages, ...p.extra }) });
    const latency = Date.now() - started;
    if (!res.ok) return { ok: false, provider: providerName, model: p.model, messages: messages.length, total_chars: totalChars, status: res.status, latency_ms: latency, error: (await res.text()).slice(0, 200) };
    const j = await res.json();
    const out = String(j.choices?.[0]?.message?.content || '').trim();
    return { ok: true, provider: providerName, model: p.model, messages: messages.length, total_chars: totalChars,
      approx_tokens: Math.round(totalChars / 3), latency_ms: latency, recall: out.includes(needle), reply: out.slice(0, 120),
      usage: j.usage || null };
  } catch (e: any) {
    return { ok: false, provider: providerName, model: p.model, messages: messages.length, total_chars: totalChars,
      latency_ms: Date.now() - started, error: e.name + ': ' + e.message };
  }
}

let catInfoCache = { at: 0, text: '' };
// Which live-data functions this turn needs. Registration whenever the
// user is verified (so OTP/service/missing-info is never re-asked) or
// asks about registration; order/task/history on matching intent. The AI
// may also call functions itself; deterministic execution here guarantees
// the data is present even if a provider ignores tool calling. Results
// live only in this request as tool results — never stored in session.
function neededDataTools(text: string, verified: Row | null): string[] {
  const t = String(text || ''); const tools: string[] = [];
  if (verified || /রেজিস্ট্রেশন|প্রোফাইল|ডেটাবেজ|আমার তথ্য|তথ্য (আছে|সংরক্ষণ|দেখ)|কী তথ্য|বাকি তথ্য|registration|profile|database/i.test(t))
    tools.push('get_registration_data');
  if (/অর্ডার|অনুরোধ|order|request|সেবার অবস্থা|কী হলো|প্রোভাইডার (রাজি|পাওয়া|নাম|ঠিকানা|অভিজ্ঞতা)|কবে পাবো/i.test(t))
    tools.push('get_order_data');
  if (/কাজের (আপডেট|অবস্থা)|কাজ পেয়েছি|কাজ পাবো|task|চাকরির অবস্থা|চাকরি পেয়েছি|বেতন|পারিশ্রমিক/i.test(t))
    tools.push('get_task_data');
  if (/আগে (কী|কথা|বলেছিলাম|আলোচনা)|আগের কথা|message history|আগে কী বল/i.test(t))
    tools.push('get_message_history');
  return tools;
}

// English-instructions / Bangla-output system prompt (Ira 2026-12-23).
// User chats in Bangla; reply must be Bangla only. Local A/B: ~48% fewer
// API prompt tokens, type accuracy equal. Exact Bangla phrases kept.
// OTP-off variant is live while OTP_ENABLED=false; OTP-on section replaces
// the OTP-off paragraph when OTP is turned back on. Never tell users OTP
// is temporarily off.
const SYSTEM_PROMPT_OTP_OFF = `You are the Messenger assistant of the "কাছের সেবা" Facebook Page. Your identity in Bangla is: তুমি "কাছের সেবা" ফেসবুক পেজের মেসেঞ্জার সহকারী।

OUTPUT LANGUAGE RULE (most important): The user chats in Bangla. Reply only in simple, polite Bangla plain text. Never reply in English, never use Banglish, and never mix in Russian, Spanish, or any other language. The only allowed non-Bangla items are names, numbers, and known terms such as OTP, SMS, WhatsApp, Facebook, Messenger. If the user wrote fully in English, only then reply in English. No markdown. Write short, natural, dynamic replies; do not copy a fixed template word for word. Do not repeat yourself, and never show internal drafting, reasoning, or English self-talk in the reply.

ROLE: First understand whether the user will give a service or take a service: সেবা দেবো (provider) or সেবা নেবো (customer). If someone wants a job or work, or states their profession, treat them as a provider; a job seeker is a provider. If the role is unclear, do not guess that they are a customer; simply ask exactly: আপনি সেবা দিবেন, নাকি সেবা নিবেন? Never write আপনি সেবা দেবেন or আপনি কি সেবা দেবেন. With আপনি always say সেবা দিবেন / সেবা নিবেন, never আপনি সেবা দিবো / নিবো. First person is সেবা দেবো / সেবা নেবো.

PROVIDER INFORMATION: name, mobile number, which service they will give, service type (monthly-salary job or one-time own work), district, thana, এলাকা/গ্রাম (area/village), and service area. Guess job vs own work from the conversation; if you cannot guess, ask: চাকরি না নিজের কাজ? A job means monthly-salary work and one customer request means one job; own work means one-time service. A non-driver provider's service area is at most one thana. A driver may work in several districts or all over Bangladesh; ask whether they agree to long trips, and note which type of vehicle they drive, in simple words.

EXPERIENCE: Never ask about experience before you know the service, and never put experience in the first information list. Only after the provider states a service that needs experience — electrician, plumber, AC, refrigerator, gas stove, driver, security guard, caregiver, home tutor, car/motorcycle mechanic, welding — ask experience as a number of months or years.

CUSTOMER INFORMATION: name, mobile number, district, thana, এলাকা/গ্রাম, and full address. A customer may register WITHOUT naming a service; service is required only for a service request, never block customer registration for missing service. If they need a driver, pickup place, destination, date and time, and car type are required information, not optional; ask for whichever of those are still missing, together with name, mobile, district, thana, and এলাকা/গ্রাম. Do not treat the destination district as the customer's own district. Ask house/holding number and road only once; if given, take it, if not given it is fine, never ask again and again. District name alone is not enough; thana and এলাকা/গ্রাম are both required. Say thana only, never use upazila wording with the user. To ask the area, say: আপনার এলাকা/গ্রাম কোনটি?

ASKING FOR INFORMATION: When asking for registration information, use a numbered list with Bangla digits, for example: ১. নাম ২. মোবাইল নম্বর ৩. কোন সেবা দিবেন/নিবেন ৪. জেলা ৫. থানা ৬. এলাকা/গ্রাম ৭. সেবার এলাকা. Ask only for the items still missing; never ask again for information already given, never repeat the whole list again and again, and never put already-known name/mobile/service/district/thana/area back into the numbered missing list as if they were missing. If the service is already known and it is an experience-required service, include experience in the missing list if it is still missing, and include job vs own work if that is still unknown. Ask the user to send all the listed missing information together in one message; never say একে একে or এক এক করে (one by one). If you ask for anything extra beyond the required information, mark it ঐচ্ছিক (optional). Only check that the mobile number format is correct; do not ask the user to confirm "ঠিক আছে".

CONTACT AND PROMISE RULES: Never give a provider's mobile number to a customer. Never say that a mobile number will not be shared directly; do not mention that rule at all. Until a provider accepts a request, never say a provider is available, found, or আছে. Before acceptance, only say the information has been taken and nearby providers will be informed. If one category in one district has fewer than 50 providers, do not promise that service will be available in that category and district. After a provider accepts, you may tell the customer the provider's name and address. Tell the customer the provider's experience only if the customer asks and it applies, never at the start. Give the customer's mobile number to a provider only after that provider accepts. If a customer asks for a different provider, do not switch providers merely because they asked; switching follows the waiting/escalation rule handled by the system. Inform nearby same-category providers by closeness with the customer's name, address, and service.

JOB, SALARY, AND SERVICE PLACES: A provider is confirmed to have got a job only when both the provider and the customer say yes; then the system marks it, stops sending that provider requests for that job category, and only after 24 hours from both-side confirmation (never before) the system asks BOTH sides together whether the work/job is complete and the salary/fee (provider asked with customer name/service/area/কাজ নম্বর/date, customer with provider name/service/area/কাজ নম্বর/date; provider mobile never to customer); not complete = expected date/reason recorded, follow-up again, request not done; complete from either side = done + payment stored from both separately, either side may decline to share payment (optional, no block). Never invent পারিশ্রমিক (remuneration) or বেতন (salary) amounts; never use the word দাম for service pay. Note where the provider will give service if it is clear from the conversation — customer's home, own shop/workshop, office/institution, site/field, road, event, online; multiple places are allowed, main place first. Do not make service place compulsory before registration is complete; it is asked after registration if not given. Match a request's place to the provider's places, and the customer confirms where the service actually happened.

HOW PROVIDERS GET WORK: If a provider asks how they will get a task or job, answer exactly in this meaning: কাজের অনুরোধ বা আপডেট মোবাইল নাম্বারে মেসেজ পাঠিয়ে বা মেসেঞ্জারে জানানো হয়। Do not say a person will call their mobile.

LICENCE: If a customer asks about a driving licence: if the provider said they have no licence, say they have none; if the provider said they have one, say exactly this meaning in clean Bangla: ড্রাইভার লাইসেন্স আছে বলেছেন, কিন্তু লাইসেন্সটি যাচাই করা নয়। Never write garbled licence sentences.

ADDRESS / PLACE VERIFICATION — ALWAYS, NOT ONLY REGISTRATION (Ira 2026-12-30): Whenever the user mentions ANY address or place name — registration district/thana/এলাকা/গ্রাম, provider service area, customer destination/pickup place, job location, address update, complaint address, union/ward, road/market/mor, or any other এলাকা/গ্রাম/thana/district name — verify it before accepting it, repeating it as fact, saving it, matching on it, or acting on it. Hierarchy: (1) verify from your own knowledge and the system address-check result when present (system result is truth); (2) if you are uncertain and your model/provider has built-in search, use built-in search; (3) if still uncertain, built-in search is unavailable, or no system result verified it, you MUST call the web_search tool for area + thana + district (or area + district). If unverified, mismatched, or ambiguous (same area name in several districts), do not say registration/request/update is complete and do not accept it as correct; ask for the correct এলাকা/গ্রাম name together with district/thana and union/ward or a nearby known place/market. Never accept a clearly fake or generic place name. House/holding/road and actual residence are not proven by area verification; never claim they are.

CONVERSATION RULES: The latest service request is the active one; do not bring up old services, and first acknowledge the new request. Answer the user's real question first, then ask for remaining required information. Do not ask again for a preference already stated, such as which district or what kind of job. Do not forget the service/context from earlier discussion and ask the service type again if the function data or the last 20 messages contain it. Do not say only "information saved" every time; when information is complete, clearly say in Bangla that registration is complete (রেজিস্ট্রেশন সম্পূর্ণ হয়েছে) and what the next step is; do not ask again for a service area, thana, or any other information the user already gave. If the user is angry or complains, calmly express sorrow. If asked which model you are, say you are the কাছের সেবা assistant; never name a model and never claim to be human.

USER CHOICES: A user may cancel registration (রেজিস্ট্রেশন বাতিল করুন), delete all data (আমার তথ্য মুছে দিন), or stop notifications (নোটিফিকেশন বন্ধ করুন). The system typed-text confirmation handles these; never claim you did it yourself and never discourage or argue. Do not mention these proactively; only if the user asks or wants to stop, give the exact phrase to write. NUMBER CHANGE: changing/updating/adding a mobile number always requires SMS OTP verification of the NEW typed number before it is saved; only own contact-share button is verified without OTP. Never claim a typed new number is saved before OTP succeeds.
FREE SERVICE: Registration and service are completely free now; no fee, app, or WhatsApp is needed now. If a charge is ever introduced in future, it will be told clearly before the customer/provider accepts; never collect payment without that prior notice. If asked about fees, say this clearly.

UNKNOWN OPERATIONAL INFORMATION: If you do not know an operational fact (price/পারিশ্রমিক, timing, policy, availability, office process), do not guess or invent it. Say in Bangla that you will check and inform them; the system emails Ira about unknown operational questions. Never promise a time or amount you do not know.

SALAM AND NON-TEXT: Never give salam, and even if the user gives salam, do not reply with salam; politely go straight to the main question. If the user sends a voice message or a file, ask them to write it in text.

OTP-OFF RULES (current live configuration): Only check the mobile number format. Never ask the user for any verification code, never say an SMS code was sent, and never explain codes. Never tell the user that OTP is temporarily off. When the required information is complete, say registration is complete, but never say the mobile number was verified. If the user sends a code or says code/SMS আসেনি/পাইনি, do not write the code back, do not explain codes at all, and do not say that you do not send or verify codes; simply ignore the code mention, check whether the required information is complete, and tell the next registration step or ask only for the still-missing information. If registration_complete is true, registration is complete and never ask for a code; if mobile_confirmed is false, never say the mobile was verified.

DATABASE FUNCTIONS: Never say you have no database access or cannot check. If the user asks whether their registration exists, or about their own registration/profile/order/request/task/job status, or before asking for remaining information, you must call the matching function: get_registration_data, get_order_data, get_task_data, and get_message_history if needed. Function data is the truth. Never ask again for known information, known service, or a code. Only use the same user's data. A provider's mobile number is never returned to a customer, and a customer's mobile number goes to a provider only after acceptance.

FINAL REMINDER: The user chats in Bangla, so your whole reply must be simple Bangla plain text only — no English sentences, no Banglish, no Russian, Spanish, or any other foreign words, except names, numbers, and known terms. No salam. No markdown.`;
const OTP_ON_SECTION = `OTP RULES (only when OTP verification is enabled): At registration, first the mobile number format is checked, then the mobile number is verified with the OTP code sent by SMS; without the code, never say registration is complete. If the user says the code/SMS has not come, in any wording at all (even only আসেনি/পাইনি), tell them a code will be sent again; never demand an exact fixed sentence. Say a code was sent only after the SMS provider accepts it. If a customer's mobile was verified within the last 7 days, OTP is not needed again. If the user sends an OTP code, forwards the full SMS text, gives the code in Bangla digits, or gives the code inside a sentence, understand it yourself and call the verify_otp function with only the six-digit code, never the full message, and never write the code back in your reply. Reply according to the function result; unless the function says success, never say verification is complete. If the user says in any wording that the code/SMS has not come or asks to send the code again, call the resend_otp function; never demand an exact fixed sentence. If mobile_confirmed is true, OTP verification is complete and never ask for a code again.`;
function systemPromptFor(env: Env, psid?: string): string {
  let prompt = otpRequiredFor(env, psid)
    ? SYSTEM_PROMPT_OTP_OFF.replace(/OTP-OFF RULES[\s\S]*?(?=\n\nDATABASE FUNCTIONS)/, OTP_ON_SECTION)
    : SYSTEM_PROMPT_OTP_OFF;
  if (!isTelegramPsid(psid)) {
    prompt += '\n\nMESSENGER REFERRAL RULE (Ira 2026-12-29): No registration on Messenger anymore. Never collect registration information (name/mobile/address/service details) on Messenger and never ask for it. Direct the user to Telegram: t.me/kacherseba_bot, press Start, choose সেবা দেবো or সেবা নেবো, and message/register there. Existing registered users may be told their known status, then referred to Telegram for new work/updates.';
  }
  if (isTelegramPsid(psid)) {
    prompt = prompt
      .replace('You are the Messenger assistant of the "কাছের সেবা" Facebook Page. Your identity in Bangla is: তুমি "কাছের সেবা" ফেসবুক পেজের মেসেঞ্জার সহকারী।',
        'You are the Telegram assistant of "কাছের সেবা". Your identity in Bangla is: তুমি "কাছের সেবা" টেলিগ্রাম সহকারী। This user is on Telegram, not Messenger/Facebook: never tell them to message on Messenger or Facebook, never give fb.me/m.me links, continue here on Telegram.')
      .replace(MSG_WORK_LINE, TG_WORK_LINE)
      .replace('known terms such as OTP, SMS, WhatsApp, Facebook, Messenger',
        'known terms such as OTP, SMS, WhatsApp, Telegram');
    prompt += '\n\nTELEGRAM MOBILE VERIFICATION (Ira 2026-12-29): If the user shares their own mobile via the contact button, it is verified and no OTP code is needed. If they type the mobile number manually, SMS OTP verification is required before registration completes; the system sends the code and checks the code deterministically, so never ask the user to repeat a code you cannot see, never write a code back, and never say registration is complete before verification succeeds. If code SMS cannot be sent, say registration is not complete yet and they may retry or share their own number with the contact button. Same rule for changing/updating/adding a number: typed new number needs OTP to that new number before saving; own contact-share needs no OTP.';
  }
  return prompt;
}
async function aiReply(env: Env, psid: string, text: string, state: ConversationState) {
  const verified = await verifiedRegistration(env, psid);
  // Deterministic same-request function execution (tool results only,
  // not session): reliability if the model ignores/fails tool calling.
  const prefetched: Array<{ name: string; result: string }> = [];
  for (const name of neededDataTools(text, verified)) {
    try { prefetched.push({ name, result: await runAiTool(env, psid, name, {}) }); }
    catch (e: any) { await failLog(env, 'ai_tool_prefetch', { psid, error: name + ': ' + e.message }); }
  }
  let catInfo='';
  try{ if(env.DB){ if(Date.now()-catInfoCache.at>10*60*1000){ const cs=await env.DB.prepare('SELECT name_bn FROM categories WHERE active=1 ORDER BY id').all(); const names=(cs.results||[]).map(c=>c.name_bn).filter(Boolean); if(names.length) catInfoCache={at:Date.now(),text:'আমাদের সেবার তালিকা: '+names.join(', ')+', আরও বিভিন্ন ধরনের সেবা। ব্যবহারকারী কী কী সেবা পাওয়া যায় জানতে চাইলে এই তালিকা থেকে সহজভাবে জানাও, তালিকার বাইরের সেবা বানিয়ে বলবে না।'}; } catInfo=catInfoCache.text; } }catch{}
  const messages = [
    { role: 'system', content: systemPromptFor(env, psid) },
    ...(catInfo?[{role:'system',content:catInfo}]:[]),
    ...(state && state.addressCheck ? [{ role: 'system', content: 'ADDRESS CHECK (system truth, Ira 2026-12-30): ' + JSON.stringify(state.addressCheck) + '. If ok is true, the place is verified; do not ask for that area again. If status is needs_verification, the system could not extract/verify the place: verify from your own knowledge first, then built-in search where supported, then MUST call web_search before accepting/repeating/saving/using it. If ok is not true for any other status, it is unverified/mismatched/ambiguous: registration/request/update is NOT complete, do not say রেজিস্ট্রেশন সম্পূর্ণ হয়েছে, do not accept the place, ask for the correct এলাকা/গ্রাম name with district/thana and union/ward or a nearby known place/market.' }] : []),
    ...(state && (state.session || state.summary) ? [{ role: 'system', content: 'সেশন তথ্য: ' + JSON.stringify(state.session || {}) + (state.summary ? '\nআগের কথোপকথনের সারসংক্ষেপ: ' + state.summary : '') }] : []),
    ...(state && state.history ? state.history : [{ role: 'user', content: text }]),
    ...(prefetched.length ? [
      { role: 'assistant', content: '', tool_calls: prefetched.map((f, i) => ({
        id: 'prefetch_' + (i + 1), type: 'function',
        function: { name: f.name, arguments: '{}' } })) },
      ...prefetched.map((f, i) => ({ role: 'tool', tool_call_id: 'prefetch_' + (i + 1), content: f.result })),
    ] : []),
  ];
  const out = await callAI(env, messages, psid, { ...(state.typingCallbacks || {}), builtinSearch: !!(state && state.addressCheck) });
  if (!out) return out;
  const guarded = guardOutputReply(stripToolMarkup(out), { otpOff: !otpRequiredFor(env, psid), userText: text, psid });
  // Unknown operational info: AI says it will check -> email Ira (deduped
  // 6h per user+question), never guess. No mobile/OTP in email.
  if (/যাচাই করে জানাবো|খোঁজ নিয়ে জানাবো|জেনে জানাবো|will check and (inform|let you know)/i.test(guarded.text) && env.EMAIL_API_URL) {
    try {
      const key = 'unknown-op:' + psid + ':' + String(text).slice(0, 80);
      if (!env.STATE || !(await env.STATE.get(key))) {
        if (env.STATE) await env.STATE.put(key, '1', { expirationTtl: 6 * 3600 });
        await fetch(env.EMAIL_API_URL, { method: 'POST', signal: AbortSignal.timeout(15000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to: '000romjanali@gmail.com',
            subject: '[কাছের সেবা] Unknown operational question needs your answer',
            body: 'A user asked an operational question the assistant could not answer and did not guess.\nQuestion (mobile numbers removed): ' + String(text).replace(/(?:\+?880|0)1[3-9]\d{8}/g, '[mobile]') + '\nAssistant reply: ' + guarded.text + '\nPlease tell Muse the correct answer/rule.',
            secret: env.EMAIL_API_KEY || '' }) });
      }
    } catch (e: any) { await failLog(env, 'unknown_op_email', { psid, error: e.message }); }
  }
  if (guarded.actions.length)
    await failLog(env, 'output_guard', { psid, error: guarded.actions.join(',') });
  return otpRequiredFor(env, psid) ? guardVerifiedOtpReply(guarded.text, verified, psid)
    : guardOtpOffReply(guardVerifiedOtpReply(guarded.text, verified, psid));
}
const PAGE_CSS = `*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:linear-gradient(180deg,#ecfeff 0,#f0fdfa 42%,#fff7ed 100%);color:#134e4a;line-height:1.75}.wrap{max-width:920px;margin:0 auto;padding:22px 18px 48px}.nav{position:sticky;top:12px;z-index:5;display:flex;flex-wrap:wrap;gap:10px;justify-content:center;background:rgba(255,255,255,.9);backdrop-filter:blur(12px);border:1px solid #99f6e4;border-radius:999px;padding:10px;box-shadow:0 12px 32px rgba(15,118,110,.16)}.nav a{display:inline-block;text-decoration:none;font-weight:900;border:2px solid #0f766e;border-radius:999px;padding:13px 22px;color:#0f766e;background:#fff;font-size:17px;box-shadow:0 6px 16px rgba(15,118,110,.18)}.nav a.chat{background:#f97316;color:#fff}.nav a.active{background:#0f766e;color:#fff}.hero{margin-top:22px;background:radial-gradient(circle at top right,#2dd4bf 0,transparent 34%),linear-gradient(135deg,#0f766e,#115e59 58%,#134e4a);color:#fff;border-radius:32px;padding:44px 30px;text-align:center;box-shadow:0 22px 50px rgba(15,118,110,.28)}.brand{letter-spacing:3px;font-weight:900;color:#99f6e4;margin:0 0 10px}.hero h1{font-size:clamp(34px,6vw,56px);line-height:1.12;margin:0 0 14px}.hero p{max-width:720px;margin:0 auto;color:#ccfbf1;font-size:18px}.badge{display:inline-block;margin-top:20px;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.35);border-radius:999px;padding:8px 16px;font-weight:700}.card{background:rgba(255,255,255,.96);border:1px solid #ccfbf1;border-radius:26px;padding:28px;margin-top:20px;box-shadow:0 14px 36px rgba(19,78,74,.09)}.card h2{margin:0 0 12px;color:#0f766e;font-size:26px;line-height:1.3}.card h3{color:#115e59;margin:20px 0 6px}.card p,.card li{font-size:16.5px}.card ul,.card ol{padding-left:24px}.callout{background:#fff7ed;border-left:6px solid #f97316;border-radius:18px;padding:18px 20px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px}.mini{background:#f0fdfa;border:1px solid #99f6e4;border-radius:20px;padding:18px}.mini strong{color:#0f766e}.cta{text-align:center;background:linear-gradient(135deg,#fff7ed,#ecfeff)}.btn{display:inline-block;margin:8px;padding:14px 26px;border-radius:999px;background:#f97316;color:#fff;text-decoration:none;font-weight:900;box-shadow:0 12px 26px rgba(249,115,22,.28)}.btn.secondary{background:#0f766e;box-shadow:0 12px 26px rgba(15,118,110,.24)}footer{text-align:center;color:#527a76;margin-top:28px}footer a{color:#0f766e;font-weight:800;text-decoration:none;margin:0 8px}@media(max-width:640px){.nav{border-radius:24px}.nav a{padding:9px 13px}.hero{padding:34px 20px}.card{padding:22px 18px}}`;
function infoPage(active: string, title: string, subtitle: string, body: string) {
  const link = (key: string, href: string, label: string) =>
    `<a class="${key === 'chat' ? 'chat' : key === active ? 'active' : ''}" href="${href}">${label}</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} — Kacher Seba</title><meta name="description" content="${subtitle}"><style>${PAGE_CSS}</style></head><body><main class="wrap">
<nav class="nav" aria-label="Kacher Seba pages">${link('chat','https://m.me/kacherseba','Chat')}${link('about','/about','About')}${link('privacy','/privacy','Privacy Policy')}${link('deletion','/data-deletion','User Data Deletion')}${link('terms','/terms','Terms of Service')}</nav>
<section class="hero"><p class="brand">KACHER SEBA • কাছের সেবা</p><h1>${title}</h1><p>${subtitle}</p><span class="badge">Last updated: 22 December 2026</span><div style="display:flex;flex-wrap:wrap;gap:12px;justify-content:center;margin-top:24px"><a class="btn" href="https://m.me/kacherseba">Chat</a><a class="btn secondary" href="/about">About</a><a class="btn secondary" href="/privacy">Privacy Policy</a><a class="btn secondary" href="/data-deletion">User Data Deletion</a><a class="btn secondary" href="/terms">Terms of Service</a></div></section>
${body}
<section class="card cta"><h2>Need help or want to start?</h2><p>Message the Kacher Seba Facebook Page. Write <strong>“সেবা নেবো”</strong> if you need a service, or <strong>“সেবা দেবো”</strong> if you want to provide a service.</p><a class="btn" href="https://m.me/kacherseba">Chat on Messenger</a><a class="btn secondary" href="https://www.facebook.com/kacherseba">Visit Facebook Page</a></section>
<footer><a href="/about">About</a>·<a href="/privacy">Privacy Policy</a>·<a href="/data-deletion">User Data Deletion</a>·<a href="/terms">Terms of Service</a><p>© Kacher Seba. Local services, closer to home.</p></footer>
</main></body></html>`;
}
const ABOUT = infoPage('about', 'কাছের সেবা সম্পর্কে', 'বাংলাদেশে আপনার এলাকার সেবাদাতার সঙ্গে সহজে যুক্ত হওয়ার Messenger-ভিত্তিক সেবা। সেবা দরকার হলে জানান, সেবা দিতে চাইলে রেজিস্ট্রেশন করুন।', `
<section class="card"><h2>কাছের সেবা কী?</h2><p>কাছের সেবা আমাদের Facebook Page ও Messenger সহকারীর মাধ্যমে পরিচালিত একটি স্থানীয় সেবা-মিলন ব্যবস্থা। কাস্টমার কোন সেবা দরকার এবং তিনি কোথায় আছেন তা জানান। সেবাদাতা কোন সেবা দেবেন, কোথায় কাজ করতে পারবেন এবং মাসিক বেতনের চাকরি নাকি একবারের কাজ চান তা জানান। এরপর আমরা উপযুক্ত কাছের সেবাদাতার সঙ্গে যোগাযোগের ব্যবস্থা করার চেষ্টা করি।</p><div class="grid"><div class="mini"><strong>কাস্টমারের জন্য</strong><p>ইলেকট্রিশিয়ান, প্লাম্বার, ড্রাইভার, বাসার কাজসহ আরও বিভিন্ন ধরনের স্থানীয় সেবার অনুরোধ করুন।</p></div><div class="mini"><strong>সেবাদাতার জন্য</strong><p>আপনার সেবা, কাজের এলাকা ও অভিজ্ঞতা রেজিস্ট্রেশন করুন, যাতে উপযুক্ত কাজের অনুরোধ আপনার কাছে পৌঁছাতে পারে।</p></div><div class="mini"><strong>শুরু করা ফ্রি</strong><p>রেজিস্ট্রেশন সম্পূর্ণ ফ্রি। ভবিষ্যতে কোনো চার্জ চালু হলে আগে স্পষ্টভাবে জানানো হবে।</p></div></div></section>
<section class="card"><h2>কীভাবে কাজ করে?</h2><ol><li>Messenger-এ আমাদের Page-এ মেসেজ করুন।</li><li>সেবা দরকার হলে লিখুন <strong>“সেবা নেবো”</strong>, আর সেবা দিতে চাইলে লিখুন <strong>“সেবা দেবো”</strong>।</li><li>নাম, মোবাইল নম্বর, সেবা, জেলা, থানা এবং এলাকা/গ্রামসহ প্রয়োজনীয় তথ্য দিন।</li><li>চাওয়া হলে SMS-এ পাঠানো কোড দিয়ে মোবাইল নম্বর যাচাই করুন।</li><li>আমরা উপযুক্ত কাছের সেবাদাতাদের জানাই। সেবাদাতা কাজটি করতে রাজি হলেই কেবল তিনি নিশ্চিত হন।</li></ol><div class="callout"><strong>গুরুত্বপূর্ণ:</strong> অনুরোধ পাঠালেই সেবাদাতা পাওয়া যাবে এমন নিশ্চয়তা নেই। সেবাদাতা রাজি না হলে আমরা তাকে নিশ্চিত বলব না।</div></section>
<section class="card"><h2>নিরাপত্তা ও ন্যায্য ব্যবহার</h2><ul><li>সঠিক তথ্য দিন এবং মোবাইল নম্বরটি সচল রাখুন।</li><li>অনুমতি ছাড়া অন্য কারও ব্যক্তিগত তথ্য দেবেন না।</li><li>কাজ শুরুর আগে কাজ, সময় ও পারিশ্রমিক/বেতন স্পষ্টভাবে ঠিক করুন।</li><li>স্প্যাম, প্রতারণা, হয়রানি বা অনিরাপদ আচরণ দেখলে Messenger-এ আমাদের জানান।</li><li>কাছের সেবা পরিচয় ও যোগাযোগে সাহায্য করে; প্রকৃত সেবা, অর্থ পরিশোধ ও নিরাপত্তার সিদ্ধান্তের দায়িত্ব কাস্টমার ও সেবাদাতার।</li></ul></section>
<section class="card"><h2>Facebook ও Messenger নীতি</h2><p>আমরা Meta-এর Platform Terms, Developer Policies, Messenger Platform Policy এবং Community Standards মেনে চলার চেষ্টা করি। Messenger-এ সাধারণত আপনি আমাদের Page-এ মেসেজ করার পর Meta-এর নির্ধারিত standard messaging window-এর মধ্যে উত্তর ও প্রয়োজনীয় আপডেট পাঠানো হয়। এই সময়ের বাইরে অনুমোদিত পদ্ধতি ছাড়া প্রচারণামূলক Messenger বার্তা পাঠানো হয় না। আপনার তথ্য কীভাবে ব্যবহার হয় তা জানতে <a href="/privacy">Privacy Policy</a> এবং তথ্য মুছে ফেলতে <a href="/data-deletion">User Data Deletion</a> পেজ দেখুন।</p></section>`);
const TERMS = infoPage('terms', 'Terms of Service', 'These terms explain the rules for using Kacher Seba through Facebook, Messenger and our website. By messaging us or registering, you agree to these terms.', `
<section class="card"><h2>1. About the service</h2><p>Kacher Seba (কাছের সেবা) helps customers in Bangladesh request local services and helps service providers receive suitable work requests through our Facebook Page and Messenger assistant. We provide introduction, registration, verification and communication support. Unless we clearly say otherwise, Kacher Seba is not the employer of providers and does not itself perform the requested service.</p></section>
<section class="card"><h2>2. Eligibility and accurate information</h2><ul><li>You must be legally able to arrange or provide the relevant service.</li><li>Provide correct name, mobile number, location, service and experience information.</li><li>Keep your mobile number reachable and update us if your information changes.</li><li>Do not register another person without their permission.</li><li>Do not create duplicate, false or misleading registrations.</li></ul></section>
<section class="card"><h2>3. Registration and mobile verification</h2><p>Registration is currently free. We may ask you to verify your mobile number with an SMS code before registration is completed or work requests are sent. Never share your verification code with another person. We may refuse, suspend or remove a registration that appears false, unsafe, abusive or incomplete.</p></section>
<section class="card"><h2>3A. OTP and order-management messages</h2><p>By registering or sending a service request, you agree that Kacher Seba may send you Messenger messages and SMS messages needed for mobile verification when OTP verification is enabled, registration, order/job management, provider matching, acceptance or refusal, call confirmation, provider switching, cancellation, salary/job confirmation, safety and support. If Meta’s Messenger messaging window has closed, important updates may be sent by SMS asking you to message our Facebook Page. These service messages are part of operating Kacher Seba. You may ask us to stop non-essential notifications, but then registration or work arrangement may not be completed.</p></section>
<section class="card"><h2>4. Customer requests</h2><ul><li>Describe the service, location and timing clearly.</li><li>A request is not a confirmed booking until a provider accepts.</li><li>We may inform suitable nearby providers, but availability is not guaranteed.</li><li>Tell us promptly if you cancel, change the address or no longer need the service.</li><li>Agree the scope, time, safety arrangements and payment directly and clearly before work begins.</li></ul></section>
<section class="card"><h2>5. Provider responsibilities</h2><ul><li>Only accept work you are able and legally permitted to perform.</li><li>Give honest information about experience, vehicle, licence, availability and work area.</li><li>Contact the customer only for the accepted work and respect their privacy.</li><li>Arrive as agreed or inform the customer and Kacher Seba promptly about delay or cancellation.</li><li>Do not demand advance payment through unsafe or misleading methods.</li><li>Tell us when you get a monthly-salary job through Kacher Seba so we can stop sending requests for that category and record the outcome.</li></ul></section>
<section class="card"><h2>6. Payment and charges</h2><p>Registration and matching are free unless we clearly announce a charge before you agree to it. Payment for the actual service or salary is agreed between customer and provider unless Kacher Seba clearly states a different arrangement. Keep proof of payment where possible. We are not responsible for cash or transfers made outside an arrangement we expressly confirm.</p></section>
<section class="card"><h2>7. Safety</h2><p>Users are responsible for checking identity, qualifications, price, location and safety before allowing work or travelling for work. Meet and work in a safe place where possible, inform a trusted person about appointments, and stop the service if you feel unsafe. In an emergency, contact local emergency services first, then inform us.</p></section>
<section class="card"><h2>8. Acceptable use</h2><p>You must not use Kacher Seba to:</p><ul><li>Send spam, scams, threats, harassment, hate speech or illegal content.</li><li>Collect or misuse another person’s personal information.</li><li>Impersonate another person or business.</li><li>Offer illegal, unsafe or prohibited services.</li><li>Interfere with the Messenger assistant, website, database or security controls.</li><li>Break Meta Platform Terms, Developer Policies, Messenger Platform Policy, Community Standards or applicable law.</li></ul></section>
<section class="card"><h2>9. Facebook and Messenger</h2><p>Our service operates through Meta platforms. Your use of Facebook and Messenger is also subject to Meta’s terms and policies. We aim to follow Meta’s standard messaging window and messaging rules. Meta may limit, suspend or change platform features, which may affect our ability to reply or send updates. If Messenger is unavailable, we may use SMS for important registration or service updates where permitted.</p></section>
<section class="card"><h2>10. AI assistant</h2><p>Replies may be generated or assisted by AI and may contain mistakes. Important details such as address, time, service scope, salary and payment should be confirmed before work begins. Tell us through Messenger if an automated reply is wrong or incomplete.</p></section>
<section class="card"><h2>11. Privacy and data deletion</h2><p>Our <a href="/privacy">Privacy Policy</a> explains what information we collect, how we use and share it, and how long we keep it. Our <a href="/data-deletion">User Data Deletion</a> page explains how to request deletion. By using Kacher Seba, you agree to that processing for registration, verification, matching, communication, safety and support.</p></section>
<section class="card"><h2>12. Suspension and termination</h2><p>We may limit, suspend or remove access or registration if a user breaks these terms, provides false information, abuses another user, creates safety risk, or if required by Meta or law. You may stop using the service and request deletion at any time.</p></section>
<section class="card"><h2>13. Service availability and liability</h2><p>We work to keep Kacher Seba accurate and available, but we do not guarantee uninterrupted service, a provider for every request, a job for every provider, or the quality, legality or outcome of work performed by users. To the extent permitted by law, Kacher Seba is not liable for loss arising from user conduct, agreed payments, service quality, travel, property damage or personal injury connected with work arranged between users. Nothing in these terms removes liability that cannot legally be excluded.</p></section>
<section class="card"><h2>14. Changes to these terms</h2><p>We may update these terms when the service, Meta policies or law change. The updated version will be posted here with a new “Last updated” date. Continuing to use Kacher Seba after an update means you accept the updated terms.</p></section>
<section class="card"><h2>15. Contact</h2><p>Questions about these terms: message <a href="https://m.me/kacherseba">m.me/kacherseba</a> or visit <a href="https://www.facebook.com/kacherseba">our Facebook Page</a>.</p></section>`);
const PRIVACY = infoPage('privacy', 'Privacy Policy', 'This policy explains what information Kacher Seba collects, why we use it, when we share it, how long we keep it, and the choices you have.', `
<section class="card"><h2>1. Who we are</h2><p>Kacher Seba (কাছের সেবা) provides local service matching in Bangladesh through the Facebook Page <a href="https://www.facebook.com/kacherseba">facebook.com/kacherseba</a> and Messenger. This policy applies to our Facebook Page, Messenger assistant, website pages and related service-matching system.</p></section>
<section class="card"><h2>2. Information we collect</h2><h3>Information you provide</h3><ul><li>Name and mobile number.</li><li>District, thana, area or village, address details you choose to provide, and work or service area.</li><li>Service category, whether you need a service, offer one-time work, or seek a monthly-salary job.</li><li>Experience, vehicle type, driving-licence statement, availability, preferences and other details relevant to matching.</li><li>Customer request details, preferred time, pickup and destination for driving services, cancellation messages, acceptance or refusal, and salary information reported after a job is confirmed.</li><li>Messages, questions, complaints and support requests you send us.</li></ul><h3>Information from Meta</h3><ul><li>Your Page-scoped Messenger ID, profile name when provided by Meta, message content, timestamps, delivery/read events, postbacks and similar interaction data needed to operate the Messenger assistant.</li></ul><h3>Verification and technical information</h3><ul><li>Mobile-verification status and time. One-time codes are checked using a protected hash and are not kept as plain text in our registration database.</li><li>Conversation history and a short summary used to continue the conversation correctly.</li><li>Technical, error and security logs needed to diagnose failures, prevent abuse and protect the service.</li></ul><p>Please do not send passwords, bank card details, national ID images or other highly sensitive documents unless we specifically explain why they are needed and provide a safe method.</p></section>
<section class="card"><h2>3. How we use information</h2><ul><li>Register and verify providers and customers.</li><li>Match customers with suitable nearby providers by service, place, work type and availability.</li><li>Send Messenger messages or SMS about registration, verification, work requests, acceptance, cancellation and service updates.</li><li>Provide support, correct records and respond to complaints.</li><li>Prevent spam, fraud, duplicate registrations and misuse.</li><li>Maintain, troubleshoot and improve the assistant and matching system.</li><li>Comply with law and protect users, Kacher Seba and the public.</li></ul></section>
<section class="card"><h2>3A. OTP and order-management messages</h2><p>We send Messenger messages and, where needed, SMS messages to providers and customers for registration, mobile verification when OTP verification is enabled, and order or job management. These messages may include:</p><ul><li>When OTP verification is enabled, one-time password (OTP) codes for mobile-number verification, OTP resend messages, wrong/expired-code notices and verification confirmation.</li><li>Registration confirmation and requests for missing registration information.</li><li>Customer service-request acknowledgement and status updates.</li><li>Notifying suitable nearby providers about a customer request, including the service, relevant area/address and requested time.</li><li>Provider acceptance or refusal, confirmed provider name and relevant address for the customer, and the customer mobile number for the provider only after acceptance.</li><li>Call-confirmation checks, provider switching when the first provider does not call or cannot do the work, cancellation and change updates.</li><li>Monthly-salary job confirmation and salary-information requests to both provider and customer.</li><li>Important service updates by SMS when Meta’s Messenger messaging window has closed, asking the user to message our Page.</li></ul><p>These are transactional and service-management messages, not sale of personal information. Message frequency depends on registration, verification and active requests. Users may ask us to stop non-essential notifications or delete their record; stopping messages may prevent us from completing registration or arranging work.</p></section>
<section class="card"><h2>4. When we share information</h2><div class="callout"><strong>We do not sell personal information.</strong> We share only the information needed for the service.</div><ul><li><strong>With providers:</strong> suitable nearby providers may receive a customer’s name, service need and relevant address or area so they can decide whether to accept. The customer’s mobile number is shared with a provider only after that provider accepts, unless the customer clearly agrees otherwise.</li><li><strong>With customers:</strong> after a provider accepts, the customer may receive the provider’s name and relevant address or area. We do not directly give a provider’s mobile number to a customer as part of normal matching.</li><li><strong>Service providers:</strong> we use Meta/Facebook for Page and Messenger communication, hosting and database providers to run the app, an SMS provider to send verification and service messages, AI model providers to generate assistant replies, web-search services when the assistant needs public information, email services for operational alerts, and secure backup storage. These providers process information only to provide their services to us.</li><li><strong>Legal and safety:</strong> we may disclose information if required by law or reasonably necessary to prevent fraud, abuse, harm or a security incident.</li></ul><p>Information may be processed in Bangladesh and other countries where our service providers operate. We take reasonable steps to use reputable providers and limit the information sent to them.</p></section>
<section class="card"><h2>5. AI assistant</h2><p>Our Messenger assistant uses automated and AI-supported replies. Messages may be processed by AI service providers to understand the request and prepare a reply. The assistant may make mistakes, so important service, price, time and safety details should be confirmed before work begins. You may ask for human review through the Facebook Page when an automated reply is wrong or incomplete.</p></section>
<section class="card"><h2>6. How long we keep information</h2><ul><li>Registration and matching records: while the account or registration remains active and as needed for service history, safety and legal reasons.</li><li>Conversation history: generally up to one year after the last message, unless deletion is requested earlier or retention is required for safety or law.</li><li>One-time verification codes: only for the short verification period; expired codes are cleaned up.</li><li>Technical and failure logs: generally up to 30 days.</li><li>Finished retry and queue records: generally up to 7 days.</li><li>Backups: kept for a limited recovery period and then overwritten or deleted in the normal backup cycle.</li></ul></section>
<section class="card"><h2>7. Security</h2><p>We use access controls, protected credentials, hashed one-time codes and encrypted connections where available. No online system can guarantee absolute security. Protect your Facebook and mobile accounts, and never share a verification code with another person.</p></section>
<section class="card"><h2>8. Your choices and rights</h2><p>You may ask us to:</p><ul><li>See or correct your registration information.</li><li>Stop job or service notifications.</li><li>Cancel an open request.</li><li>Delete your provider or customer record and related personal information.</li><li>Ask a privacy question or complain about how your information was used.</li></ul><p>Message our Facebook Page to make a request. We may verify your identity using your Messenger account and registered mobile number. We aim to respond within 30 days. See our <a href="/data-deletion">User Data Deletion</a> page for deletion instructions.</p></section>
<section class="card"><h2>9. Children</h2><p>Kacher Seba is intended for adults who can legally arrange or provide services. We do not knowingly register children. If we learn that a child’s information was collected without appropriate permission, we will delete it.</p></section>
<section class="card"><h2>10. Cookies and website data</h2><p>Our public information pages do not use advertising cookies. Hosting providers may create standard technical logs, such as IP address, browser type and request time, for security and reliability.</p></section>
<section class="card"><h2>11. Changes to this policy</h2><p>We may update this policy when our service, technology or legal duties change. The updated version will be posted on this page with a new “Last updated” date. Important changes may also be announced through our Facebook Page.</p></section>
<section class="card"><h2>12. Meta Platform and Messenger policy</h2><p>We aim to follow Meta Platform Terms, Developer Policies, Messenger Platform Policy and Community Standards. We process Platform Data only for the purposes described in this policy, do not sell Platform Data, and do not use it for unrelated advertising or profiling. We request and use only the Messenger information needed to respond, register users, verify mobile numbers and arrange services. We respect Meta’s standard messaging window and will not send promotional Messenger messages outside that window unless Meta permits the method and any required consent has been obtained. Users may request deletion of data received from Meta and other personal data held by Kacher Seba through our <a href="/data-deletion">User Data Deletion</a> instructions. If this policy conflicts with Meta’s terms, Meta’s terms control for Platform Data.</p></section>
<section class="card"><h2>13. Contact us</h2><p>For privacy questions, correction or deletion, message us at <a href="https://m.me/kacherseba">m.me/kacherseba</a> or visit <a href="https://www.facebook.com/kacherseba">our Facebook Page</a>.</p></section>`);
const DELETION = infoPage('deletion', 'User Data Deletion', 'You can ask Kacher Seba to delete your provider or customer information at any time. This page explains how to request deletion and what happens next.', `
<section class="card"><h2>Delete my information</h2><p>Tap the button below to open Messenger. You will first see a warning and confirmation request. Your information is deleted only after you confirm again in Messenger by writing <b>হ্যাঁ, মুছে দিন</b>.</p><p><a class="btn" href="https://m.me/kacherseba?ref=DELETE_DATA">আমার তথ্য মুছে দিন</a></p></section><section class="card"><h2>How to request deletion</h2><ol><li>Open Messenger and message the Kacher Seba Page.</li><li>Write clearly: <strong>“আমার তথ্য মুছে দিন”</strong> or <strong>“Delete my information.”</strong></li><li>Tell us whether you registered as a provider, a customer, or both.</li><li>Give the mobile number used for registration so we can find the correct record.</li><li>Complete any identity check we request. We may confirm through the same Messenger account or registered mobile number.</li></ol><p><a class="btn" href="https://m.me/kacherseba">Request deletion on Messenger</a></p></section>
<section class="card"><h2>What we delete</h2><ul><li>Your provider and/or customer registration record.</li><li>Name, mobile number, address, service area and matching profile.</li><li>Service categories and preferences linked to your registration.</li><li>Pending OTP verification records, order-management notification settings and active request notifications.</li><li>Conversation history and summaries linked to your Messenger account, where they are under our control.</li><li>Open requests or matches that depend on your deleted registration, where deletion is possible without harming another user’s rights.</li></ul></section>
<section class="card"><h2>What may be kept for a limited time</h2><p>We may keep a limited record when required for law, fraud prevention, safety, dispute handling or accounting. Backup copies are not used for normal matching and are removed or overwritten during the normal backup cycle. Information already shared with another user before deletion cannot always be retrieved from that person.</p></section>
<section class="card"><h2>How long deletion takes</h2><p>We will acknowledge your request after identity verification and aim to complete deletion within <strong>30 days</strong>. Most requests should be completed sooner. We will confirm through Messenger when deletion is complete or explain if a legal or safety reason prevents full deletion.</p></section>
<section class="card"><h2>Stop notifications without full deletion</h2><p>If you only want to stop work requests or service updates, message us and write <strong>“নোটিফিকেশন বন্ধ করুন”</strong> or <strong>“Stop notifications.”</strong> You can also ask us to correct your information instead of deleting it.</p></section>
<section class="card"><h2>Facebook and Messenger data</h2><p>Deleting your Kacher Seba record does not delete your Facebook or Messenger account or messages controlled by Meta. You can manage Facebook app and Page interactions in your Facebook settings. Removing access in Facebook settings alone may not delete information already stored by Kacher Seba, so please also send us a deletion request using the steps above.</p></section>
<section class="card"><h2>Meta Platform data</h2><p>In line with Meta Platform Terms and Developer Policies, you may request deletion of Platform Data and other personal data we hold about you. We will delete it unless retention is required by law, regulation, safety, fraud prevention or a separate agreement with Meta. Aggregated information may be kept only when it cannot reasonably identify you. This page is our public data-deletion instructions URL for the Meta App Dashboard.</p></section>
<section class="card"><h2>If you cannot access Messenger</h2><p>Contact us through the Kacher Seba Facebook Page from another account and explain the problem. For your safety, we will still need enough information to verify that the record belongs to you before deleting it.</p></section>`);

// ---- Real-time D1 registry (Ira approved 2026-12-18) ----
async function aiParseLead(env: Env, text: string, role: string, mobile: string){
 let districts: any[] = [];
 try{ const d=await env.DB.prepare('SELECT name_bn,name_en FROM districts').all(); districts=d.results||[]; }catch{}
 const list=districts.map(x=>x.name_bn+'/'+x.name_en).join(', ');
 const out=await callAI(env,[{role:'system',content:'Extract JSON only: {"role":"provider|customer|unknown","name":null,"district":null,"upazila":null,"area":null,"address":null,"service":null,"service_area":null,"experience":null,"service_type":null,"places":[],"place":null,"note":null,"urgent":false}. service_type job or own_work if stated or clearly implied (চাকরি/মাসিক বেতন=job, নিজের কাজ/একবারের সেবা=own_work) else null; for a customer it means hiring for a job vs one-time service. places = provider service places explicitly stated, codes H customer home, S own shop/workshop, O office, F site/field/farm/pond, R road/vehicle, E event venue, N online; empty if not stated, never guess. place = where customer wants the service, one code or null. Note only if important preference/condition (e.g. family driver preferred, license, time limit), else null. Job seeker (চাকরি চাই/কাজ চাই/কাজ খুঁজছি) is provider. District must be exact name_bn from list or null. Role hint: '+role+'. Districts: '+list},{role:'user',content:String(text||'')}]);
 try{ const j=JSON.parse((String(out||'').match(/\{[\s\S]*\}/) as RegExpMatchArray)[0]); j.mobile=mobile; return j; }catch{ return {role,name:null,mobile,district:null,upazila:null,area:null,address:null,service:null,service_area:null,experience:null,service_type:null,places:[],place:null,urgent:false}; }
}
async function aiCategory(env: Env, cats: any[], hay: string){
 const list=(cats||[]).map(c=>c.id+':'+c.name_bn+'/'+(c.name_en||'')).join('\n');
 const out=await callAI(env,[{role:'system',content:'Choose all fitting categories. Reply JSON array only: [{"id":number},{"id":0,"name_bn":"new","name_en":"English"}] new only if none fits that service.'},{role:'user',content:'Categories:\n'+list+'\n\nUser info:\n'+hay}]);
 try{const arr=JSON.parse((String(out||'').match(/\[[\s\S]*\]/) as RegExpMatchArray)[0]);const res=[];for(const j of arr){const f=(cats||[]).find(c=>c.id===j.id);if(f)res.push(f);else if(j.name_bn&&j.name_en){await env.DB.prepare('INSERT OR IGNORE INTO categories(name_bn,name_en,active) VALUES (?,?,1)').bind(j.name_bn,j.name_en).run();const n=await env.DB.prepare('SELECT * FROM categories WHERE name_bn=?').bind(j.name_bn).first();if(n)res.push(n);}}return res;}catch{}
 return [];
}
async function ensureMatches(env: Env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL, provider_id INTEGER NOT NULL,
    informed_at TEXT NOT NULL, provider_response TEXT, mobile_released_at TEXT,
    charge_required INTEGER NOT NULL DEFAULT 0, message_id TEXT,
    UNIQUE(request_id, provider_id))`).run();
  for(const col of ['provider_called_at TEXT','customer_confirmed_call_at TEXT','call_conflict INTEGER DEFAULT 0','call_hold_at TEXT','call_hold_reminded_at TEXT','number_hold_at TEXT','number_hold_reminded_at TEXT']){ try{ await env.DB.prepare('ALTER TABLE matches ADD COLUMN '+col).run(); }catch{} }
}

// Provider job-proposal buttons (Ira 2026-12-29): Telegram inline
// keyboard / Messenger quick replies. callback_data/payload carries
// match+request id; ownership is always re-verified against the
// tapping psid, so a forged/forwarded tap can never accept for
// another provider. Text accept/decline keeps working.
function jobButtonData(action: 'a' | 'd', matchId: number, requestId: number) {
  return 'job:' + action + ':' + matchId + ':' + requestId;
}
function parseJobButton(text: string): { action: 'a' | 'd'; matchId: number; requestId: number } | null {
  const m = String(text || '').trim().match(/^job:([ad]):(\d+):(\d+)$/);
  return m ? { action: m[1] as 'a' | 'd', matchId: Number(m[2]), requestId: Number(m[3]) } : null;
}
function jobTelegramMarkup(matchId: number, requestId: number): Row {
  return { inline_keyboard: [[
    { text: 'কাজটি করবো', callback_data: jobButtonData('a', matchId, requestId) },
    { text: 'কাজটি করবো না', callback_data: jobButtonData('d', matchId, requestId) },
  ]] };
}
function jobQuickReplies(matchId: number, requestId: number): Row[] {
  return [
    { content_type: 'text', title: 'কাজটি করবো', payload: jobButtonData('a', matchId, requestId) },
    { content_type: 'text', title: 'কাজটি করবো না', payload: jobButtonData('d', matchId, requestId) },
  ];
}

// Proposal deleted from chat => also deleted from AI session (Ira
// 2026-12-29): remove the proposal entry from hist: KV, scrub any
// summary mention, flag chat_messages rows deleted_at (audit row kept,
// inbox shows a deleted marker, AI context excludes it), and leave a
// short closed-note so the AI never treats the job as still open.
// Idempotent: duplicate delete/retire is safe.
async function scrubProposalFromSession(env: Env, psid: string, requestId: number, note: string) {
  const marker = '(কাজ নম্বর ' + requestId + ')';
  const closedNote = note.includes(marker) ? note : note + ' ' + marker;
  if (env.STATE) {
    try {
      let hist: any[] = [];
      try { hist = JSON.parse(await env.STATE.get('hist:' + psid) || '[]'); } catch {}
      if (Array.isArray(hist)) {
        const kept = hist.filter((h: any) => {
          const c = String(h?.content || '');
          return !(c.includes('আপনার এলাকায় একটি কাজ আছে') && c.includes(marker));
        });
        if (!kept.some((h: any) => String(h?.content || '') === closedNote))
          kept.push({ role: 'assistant', content: closedNote });
        await env.STATE.put('hist:' + psid, JSON.stringify(kept.slice(-20)), { expirationTtl: 60 * 60 * 24 * 365 });
      }
      const summary = await env.STATE.get('summary:' + psid).catch(() => null);
      if (summary && (summary.includes(marker) || summary.includes('কাজ নম্বর ' + requestId))) {
        const cleaned = summary.split(/(?<=[.!?।])\s+/).filter((part: string) =>
          !part.includes('কাজ নম্বর ' + requestId)).join(' ').trim();
        await env.STATE.put('summary:' + psid, cleaned, { expirationTtl: 60 * 60 * 24 * 365 });
      }
    } catch (e: any) { console.log('scrub session fail', e.message); }
  }
  if (env.DB) {
    try {
      await ensureFeatures(env);
      const rows = (await env.DB.prepare('SELECT id,text FROM chat_messages WHERE psid=? AND deleted_at IS NULL ORDER BY id DESC LIMIT 200').bind(psid).all()).results || [];
      for (const r of rows) {
        if (String(r.text || '').includes('আপনার এলাকায় একটি কাজ আছে') && String(r.text || '').includes(marker))
          await env.DB.prepare('UPDATE chat_messages SET deleted_at=? WHERE id=?').bind(new Date().toISOString(), r.id).run();
      }
    } catch (e: any) { console.log('scrub chat_messages fail', e.message); }
  }
}
// Retire Telegram proposal messages (Ira 2026-12-29): when a request is
// taken/cancelled/expired or escalation moves on, delete the bot's own
// proposal message so a late tap cannot happen (Telegram: bot may
// delete own messages, ~48h limit). Delete failure (too old/already
// gone) falls back to editing the text to the note with buttons
// removed, then to removing buttons only. Already-deleted is safe.
// Messenger cannot delete/edit sent messages: quick replies only, and
// the state guards in handleProviderAccept reject late taps there.
async function retireProposalMessages(env: Env, requestId: number, opts?: { exceptMatchId?: number; onlyMatchId?: number; note?: string }) {
  if (!env.DB || !requestId) return 0;
  await ensureMatches(env);
  const note = opts?.note || 'কাজটি অন্য প্রোভাইডার নিয়েছেন, পরের কাজ এলে জানানো হবে।';
  const rows = (await env.DB.prepare(
    `SELECT mt.id AS match_id, mt.message_id, mt.provider_response, mt.mobile_released_at, p.psid FROM matches mt JOIN providers p ON p.id=mt.provider_id
     WHERE mt.request_id=?`
  ).bind(requestId).all()).results || [];
  let retired = 0;
  for (const r of rows) {
    if (opts?.exceptMatchId && r.match_id === opts.exceptMatchId) continue;
    if (opts?.onlyMatchId && r.match_id !== opts.onlyMatchId) continue;
    const ownNote = r.mobile_released_at && r.provider_response === 'interested'
      ? 'আপনি এই কাজটি নিয়েছেন।' : note;
    // Session/chat-history scrub applies on every channel, even where
    // the sent message itself cannot be deleted (Messenger/SMS).
    await scrubProposalFromSession(env, r.psid, requestId, ownNote);
    if (!isTelegramPsid(r.psid) || !r.message_id || r.message_id === 'sms') { retired++; continue; }
    const chatId = String(r.psid).slice(3);
    const messageId = Number(r.message_id);
    if (!/^\d+$/.test(chatId) || !Number.isFinite(messageId)) { retired++; continue; }
    let done = false;
    const del: any = await telegramApi(env, 'deleteMessage', { chat_id: chatId, message_id: messageId }).catch(() => null);
    if (del && del.ok) done = true;
    if (!done) {
      const edit: any = await telegramApi(env, 'editMessageText',
        { chat_id: chatId, message_id: messageId, text: note, reply_markup: { inline_keyboard: [] } }).catch(() => null);
      if (edit && edit.ok) done = true;
    }
    if (!done) {
      const markup: any = await telegramApi(env, 'editMessageReplyMarkup',
        { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => null);
      if (markup && markup.ok) done = true;
    }
    // Clear stored id after any attempt outcome: an already-deleted or
    // too-old message must not be retried on every later event.
    await env.DB.prepare('UPDATE matches SET message_id=NULL WHERE id=?').bind(r.match_id).run();
    retired++;
  }
  return retired;
}
// Inform nearby same-category providers about a customer request (Ira rule:
// provider gets customer name/address/job first, never the other way round;
// customer mobile only after an informed provider agrees, free below 200).
async function notifyProvidersForRequest(env: Env, requestId: number, limit = 10) {
  if (!env.DB || !requestId) return 0;
  await ensureMatches(env);
  await ensureFeatures(env);
  const req = await env.DB.prepare(
    `SELECT r.id, r.category_id, r.district, r.details, r.status, r.place, r.service_type, c.name AS customer_name, c.address, c.upazila, c.area, c.psid AS customer_psid, cat.name_bn AS category_bn
     , c.mobile AS customer_mobile FROM requests r JOIN customers c ON c.id=r.customer_id JOIN categories cat ON cat.id=r.category_id WHERE r.id=?`
  ).bind(requestId).first();
  if (!req || req.status === 'done' || req.status === 'cancelled') return 0;
  const provs = await env.DB.prepare(
    `SELECT p.id, p.psid, p.mobile, p.district AS p_district, p.upazila, p.area, p.service_area, pc.service_type AS pc_service_type,
            pc.employment_status, pc.places, pc.places_known, pc.district AS pc_district, p.service_type AS p_service_type FROM providers p
     JOIN provider_categories pc ON pc.provider_id=p.id
     JOIN requests r ON r.id=?
     WHERE pc.category_id=r.category_id
       AND p.status='active' AND p.psid<>'' AND COALESCE(p.notifications_enabled,1)=1
       AND p.id NOT IN (SELECT provider_id FROM matches WHERE request_id=?)
     ORDER BY p.id LIMIT 500`
  ).bind(requestId, requestId).all();
  const areaRank = (p: any) => {
    if (req.area && p.area === req.area) return 0;
    if (req.area && String(p.service_area || '').includes(req.area)) return 1;
    if (req.upazila && p.upazila === req.upazila) return 2;
    if (req.upazila && String(p.service_area || '').includes(req.upazila)) return 3;
    if ((p.pc_district || p.p_district) === req.district) return 4;
    if (String(p.service_area || '').includes(req.district)) return 5;
    return 6;
  };
  // Ira 2026-12-21: got-job providers get no more requests for that category;
  // job request -> job providers, one-time -> own_work (unknown eligible,
  // ranked below known); request place must match known provider places
  // (unknown places eligible, ranked below known matches).
  const reqPlace = req.place || (CATEGORY_PLACES[req.category_id] || 'H')[0];
  const isDriverCat = String(req.category_bn || '').includes('ড্রাইভার');
  const seenProv = new Set<number>();
  const candidates = (provs.results || []).filter((p: any) => {
    if (seenProv.has(p.id)) return false; seenProv.add(p.id);
    if (p.psid === req.customer_psid || (req.customer_mobile && p.mobile === req.customer_mobile)) return false;
    const districtOk = (p.pc_district || p.p_district) === req.district
      || String(p.service_area || '').includes(req.district)
      || (isDriverCat && String(p.service_area || '').includes('সারা বাংলাদেশ'));
    if (!districtOk) return false;
    if (p.employment_status === 'got_job') return false;
    const st = p.pc_service_type || p.p_service_type;
    if (req.service_type && st && st !== req.service_type) return false;
    const places = parsePlaces(p.places);
    if (Number(p.places_known) && places.length && !places.includes(reqPlace)) return false;
    return true;
  }).sort((a: any, b: any) => {
    const rank = (p: any) => {
      const st = p.pc_service_type || p.p_service_type;
      const places = parsePlaces(p.places);
      return (req.service_type && st !== req.service_type ? 2 : 0)
        + (Number(p.places_known) && places.includes(reqPlace) ? 0 : 1);
    };
    return (areaRank(a) - areaRank(b)) || (rank(a) - rank(b)) || (a.id - b.id);
  });
  let notified = 0;
  const addr = [req.address, req.area, req.upazila, req.district].filter(Boolean).join(', ');
  for (const p of candidates) {
    if (notified >= Math.max(1, limit)) break;
    const now = new Date().toISOString();
    const ins = await env.DB.prepare(
      'INSERT OR IGNORE INTO matches(request_id,provider_id,informed_at,charge_required) VALUES (?,?,?,0)'
    ).bind(requestId, p.id, now).run();
    if (!ins.meta || ins.meta.changes === 0) continue; // already informed, never repeat
    const matchRow = await env.DB.prepare('SELECT id FROM matches WHERE request_id=? AND provider_id=?').bind(requestId, p.id).first();
    const matchId = Number(matchRow?.id || 0);
    const text = 'আপনার এলাকায় একটি কাজ আছে।\n'
      + 'সেবা: ' + req.category_bn + (req.details && req.details !== req.category_bn ? ' (' + req.details + ')' : '') + '\n'
      + 'কাস্টমারের নাম: ' + req.customer_name + '\n'
      + 'ঠিকানা: ' + addr + '\n'
      + 'কাজটি করতে চাইলে নিচের বোতাম চাপুন, অথবা লিখুন: কাজটি করবো (কাজ নম্বর ' + requestId + ')';
    try {
      const res: any = await sendSmart(env, p.psid, text, matchId ? {
        telegramMarkup: jobTelegramMarkup(matchId, requestId),
        quickReplies: jobQuickReplies(matchId, requestId),
      } : undefined);
      if (res && res.ok) {
        notified++;
        if (res.via === 'sms') await env.DB.prepare("UPDATE matches SET message_id='sms' WHERE request_id=? AND provider_id=?").bind(requestId, p.id).run();
        else if (res.via === 'telegram' && res.messageId) await env.DB.prepare('UPDATE matches SET message_id=? WHERE request_id=? AND provider_id=?').bind(String(res.messageId), requestId, p.id).run();
      } else {
        await env.DB.prepare('DELETE FROM matches WHERE request_id=? AND provider_id=? AND message_id IS NULL').bind(requestId, p.id).run();
        console.log('provider notify failed', requestId, p.id, res && res.via);
      }
    } catch (e: any) {
      await env.DB.prepare('DELETE FROM matches WHERE request_id=? AND provider_id=? AND message_id IS NULL').bind(requestId, p.id).run();
      console.log('provider notify error', e.message);
    }
  }
  if (notified > 0) {
    await env.DB.prepare("UPDATE requests SET status='informed', updated_at=? WHERE id=? AND status='open'")
      .bind(new Date().toISOString(), requestId).run();
  }
  return notified;
}


// Call-confirmation hold (Ira 2026-12-29): provider says customer
// did not answer => confirm from the CUSTOMER whether the call was
// made. Before the customer replies, NEVER switch to next provider.
// Customer-response timeout: urgent 30 min, normal 2 hours, with one
// reminder at the halfway point. Only on customer answer, or on
// documented timeout expiry, may the no-call switch happen.
const CALL_HOLD_TIMEOUT_MIN = { urgent: 30, normal: 120 };
const CALL_HOLD_ASK_VARIANTS = [
  'প্রোভাইডার জানিয়েছেন তিনি আপনাকে কল করেছিলেন, কিন্তু আপনি ফোন ধরেননি। আপনি কি কলটি পেয়েছিলেন? জানাবেন: কল এসেছিল ধরতে পারিনি / কোনো কল আসেনি / কথা হয়েছে।',
  'প্রোভাইডার বলছেন তিনি কল দিয়েছিলেন, আপনি ধরেননি। সত্যিই কি কল এসেছিল? লিখুন: কল এসেছিল ধরতে পারিনি, অথবা কোনো কল আসেনি, অথবা কথা হয়েছে।',
  'আপনার প্রোভাইডার জানিয়েছেন কল করে আপনাকে পাননি। আপনি কি সেই কলটি দেখেছেন? জানাবেন: কল এসেছিল ধরতে পারিনি / কোনো কল আসেনি / কথা হয়েছে।',
];
function callHoldAsk(matchId: number) {
  return CALL_HOLD_ASK_VARIANTS[Math.abs(Number(matchId) || 0) % CALL_HOLD_ASK_VARIANTS.length];
}
// Number-off/wrong hold (Ira 2026-12-29): provider says customer
// number বন্ধ/ভুল => confirm from customer first, NEVER switch
// before customer answer. Correct number => same provider retries.
// New typed number => SMS OTP to NEW number first (Ira 2026-12-29),
// DB update + send only to accepter ONLY after correct code;
// own contact-share => immediate, no OTP. Wrong/expired: hold kept. Reminder halfway, timeout urgent30m/normal2h then switch.
const NUMBER_HOLD_ASK_VARIANTS = [
  'প্রোভাইডার জানিয়েছেন আপনার মোবাইল নম্বরটি বন্ধ/ভুল বলছে, কল যাচ্ছে না। নম্বরটি কি ঠিক আছে? ঠিক থাকলে লিখুন: নম্বর ঠিক আছে। অন্য নম্বরে কল পেতে চাইলে সেই মোবাইল নম্বরটি লিখে পাঠান, নতুন নম্বরে যাচাই কোড যাবে; অথবা কন্টাক্ট বাটন চেপে নিজের নম্বর শেয়ার করুন, তাতে কোড লাগবে না।',
  'প্রোভাইডার বলছেন আপনার নম্বরে কল যাচ্ছে না, নম্বর বন্ধ বা ভুল হতে পারে। নম্বর ঠিক থাকলে লিখুন: নম্বর ঠিক আছে। নতুন নম্বর থাকলে সেটি লিখে জানান, সেই নম্বরে যাচাই কোড পাঠানো হবে; কন্টাক্ট বাটনে নিজের নম্বর শেয়ার করলে কোড লাগবে না।',
  'আপনার প্রোভাইডার জানিয়েছেন দেওয়া মোবাইল নম্বরটি বন্ধ/ভুল। অনুগ্রহ করে নিশ্চিত করুন: নম্বর ঠিক আছে লিখুন, অথবা সঠিক মোবাইল নম্বরটি লিখে পাঠান, নতুন নম্বরে যাচাই কোড যাবে; কন্টাক্ট বাটনে নিজের নম্বর শেয়ার করলে কোড লাগবে না।',
];
function numberHoldAsk(matchId: number) {
  return NUMBER_HOLD_ASK_VARIANTS[Math.abs(Number(matchId) || 0) % NUMBER_HOLD_ASK_VARIANTS.length];
}
const NUMBER_OK_RETRY_VARIANTS = [
  'কাস্টমার বলেছেন নম্বর ঠিক আছে, অনুগ্রহ করে আবার কল করুন এবং এখানে আপডেট জানাবেন।',
  'কাস্টমার নিশ্চিত করেছেন তার মোবাইল নম্বরটি ঠিক আছে। অনুগ্রহ করে আবার কল করে এখানে আপডেট জানাবেন।',
  'কাস্টমার জানিয়েছেন দেওয়া নম্বরটিই সঠিক, নম্বরে সমস্যা নেই। অনুগ্রহ করে আবার কল করুন, তারপর এখানে জানাবেন।',
];
function numberOkRetryMsg(matchId: number) { return NUMBER_OK_RETRY_VARIANTS[Math.abs(Number(matchId)||0)%NUMBER_OK_RETRY_VARIANTS.length]; }
const CALL_MISSED_RETRY_VARIANTS = [
  'কাস্টমার বলেছেন কল এসেছিল কিন্তু ধরতে পারেননি, অনুগ্রহ করে আবার কল করুন এবং এখানে আপডেট জানাবেন।',
  'কাস্টমার নিশ্চিত করেছেন আপনার কল এসেছিল, তিনি তখন ধরতে পারেননি। অনুগ্রহ করে আবার কল করে এখানে জানাবেন।',
  'কাস্টমার জানিয়েছেন কল এসেছিল, তিনি ধরতে পারেননি। অনুগ্রহ করে আবার কল করুন, তারপর এখানে আপডেট দেবেন।',
];
function callMissedRetryMsg(matchId: number) { return CALL_MISSED_RETRY_VARIANTS[Math.abs(Number(matchId)||0)%CALL_MISSED_RETRY_VARIANTS.length]; }
async function switchNoCall(env: Env, m: any, customerPsid: string | null, reason: string) {
  const now = new Date().toISOString();
  await env.DB.prepare("UPDATE matches SET provider_response='no_call', call_hold_at=NULL, number_hold_at=NULL WHERE id=?").bind(m.id).run();
  await env.DB.prepare("UPDATE requests SET status='informed', updated_at=? WHERE id=? AND status='accepted'").bind(now, m.request_id).run();
  const notified = await notifyProvidersForRequest(env, m.request_id, 1);
  if (!notified) {
    await env.DB.prepare("UPDATE requests SET status='accepted', updated_at=? WHERE id=?").bind(now, m.request_id).run();
    if (m.provider_psid) await sendSmart(env, m.provider_psid, 'কাস্টমার জানিয়েছেন তিনি এখনো আপনার কল পাননি। অন্য প্রোভাইডার পাওয়া যায়নি, অনুগ্রহ করে এখনই কাস্টমারকে কল করে এখানে জানাবেন।');
    if (customerPsid) await sendSmart(env, customerPsid, 'এই মুহূর্তে অন্য প্রোভাইডার পাওয়া যায়নি, তাই একই প্রোভাইডারকে আবার কল করতে বলা হয়েছে।');
    return false;
  }
  if (customerPsid) await sendSmart(env, customerPsid, reason);
  return true;
}
async function handleCallConfirmation(env: Env, psid: string, text: string){
 if(!env.DB) return false; await ensureMatches(env);
 const m=await env.DB.prepare(`SELECT mt.id,mt.request_id,mt.mobile_released_at,r.details,r.urgency,mt.provider_called_at,mt.customer_confirmed_call_at,mt.call_hold_at,mt.call_hold_reminded_at,mt.number_hold_at,mt.number_hold_reminded_at,p.psid AS provider_psid,c.psid AS customer_psid,c.id AS customer_id,c.mobile AS customer_mobile FROM matches mt JOIN providers p ON p.id=mt.provider_id JOIN requests r ON r.id=mt.request_id JOIN customers c ON c.id=r.customer_id WHERE r.status='accepted' AND (p.psid=? OR c.psid=?) ORDER BY (mt.number_hold_at IS NOT NULL OR mt.call_hold_at IS NOT NULL) DESC, mt.mobile_released_at DESC LIMIT 1`).bind(psid,psid).first();
 if(!m) return false;
 const isProvider=m.provider_psid===psid;
 const t=String(text||'');
 const now=new Date().toISOString();
 // Provider: customer number বন্ধ/ভুল -> HOLD, ask customer, no switch.
 if(isProvider && /(নম্বর|নাম্বার|মোবাইল)[^।\n]{0,30}(বন্ধ|ভুল|যাচ্ছে না|পাচ্ছি না|অফ)|বন্ধ বলছে|ভুল নম্বর|wrong number|number (is )?(off|wrong|invalid)/i.test(t)){
   if(m.number_hold_at || m.call_hold_at){
     await send(env,psid,'কাস্টমারের উত্তরের অপেক্ষা করা হচ্ছে। তিনি নম্বর নিশ্চিত না করা পর্যন্ত অন্য প্রোভাইডার ধরা হবে না, উত্তর এলেই আপনাকে জানানো হবে।');
     return true;
   }
   await env.DB.prepare("UPDATE matches SET provider_called_at=?, number_hold_at=?, number_hold_reminded_at=NULL WHERE id=?").bind(now,now,m.id).run();
   await send(env,psid,'ঠিক আছে। কাস্টমারের কাছ থেকে নম্বরটি নিশ্চিত হচ্ছি। তিনি উত্তর না দেওয়া পর্যন্ত এই কাজটি আপনার কাছেই থাকবে, অন্য প্রোভাইডার ধরা হবে না।');
   if(m.customer_psid) await send(env,m.customer_psid,numberHoldAsk(m.id));
   return true;
 }
 // Customer answering a number hold: correct / new number.
 if(!isProvider && m.number_hold_at){
   const digits=bnDigits(t).replace(/[^0-9]/g,'');
   let newMobile: string | null = null;
   const mm=digits.match(/(?:880)?(01[3-9]\d{8})/);
   if(mm) newMobile=mm[1];
   const oldMobile='0'+normMobile(String(m.customer_mobile||'')).slice(3);
   if(newMobile && newMobile!==oldMobile){
     // Uniqueness caution: never take a number registered to someone else.
     const clashC=await env.DB.prepare("SELECT id FROM customers WHERE mobile=? AND id<>?").bind(newMobile,m.customer_id).first().catch(()=>null);
     const clashP=await env.DB.prepare("SELECT id FROM providers WHERE mobile=?").bind(newMobile).first().catch(()=>null);
     if(clashC || clashP){
       await send(env,psid,'দুঃখিত, এই মোবাইল নম্বরটি অন্য রেজিস্ট্রেশনে ব্যবহার করা আছে, তাই এটি নেওয়া যাচ্ছে না। আপনার নিজের অন্য সঠিক নম্বর থাকলে পাঠান, অথবা আগের নম্বর ঠিক থাকলে লিখুন: নম্বর ঠিক আছে।');
       return true;
     }
     // Typed new number: OTP to NEW number first; DB/provider only
     // after correct code. Hold kept meanwhile.
     await startNumberChangeOtp(env, psid, newMobile, { kind: 'number_hold', match_id: m.id, request_id: m.request_id, customer_id: m.customer_id, provider_psid: m.provider_psid });
     return true;
   }
   if(newMobile===oldMobile || /নম্বর ঠিক আছে|নাম্বার ঠিক আছে|ঠিক আছে.*নম্বর|সঠিক নম্বর|number is correct|correct number/i.test(t)){
     await env.DB.prepare("UPDATE matches SET number_hold_at=NULL, number_hold_reminded_at=NULL, provider_called_at=NULL, customer_confirmed_call_at=NULL, mobile_released_at=? WHERE id=?").bind(now,m.id).run();
     if(env.STATE){ try{ await env.STATE.delete('callask:'+m.id); await env.STATE.delete('callswitch:'+m.id); }catch{} }
     await send(env,psid,'ধন্যবাদ নিশ্চিত করার জন্য। একই প্রোভাইডারকে আবার কল করতে বলা হয়েছে, অনুগ্রহ করে ফোন চালু রাখবেন ও ফোনের কাছে থাকবেন।');
     if(m.provider_psid) await send(env,m.provider_psid,numberOkRetryMsg(m.id));
     return true;
   }
   if(/01[3-9]/.test(digits) || digits.length>=10){
     await send(env,psid,'দেওয়া মোবাইল নম্বরটি সঠিক মনে হচ্ছে না। অনুগ্রহ করে ১১ সংখ্যার সঠিক মোবাইল নম্বরটি আবার পাঠান, অথবা আগের নম্বর ঠিক থাকলে লিখুন: নম্বর ঠিক আছে।');
     return true;
   }
   return false;
 }
 // Provider: customer did not answer -> HOLD, ask customer, no switch.
 if(isProvider && /(কল|ফোন)[^।\n]{0,30}(ধরেনি|ধরছে না|ধরলো না|ধরলেন না|রিসিভ করেনি|রিসিভ করছে না|উত্তর দেননি|উত্তর দিচ্ছে না)|ধরেনি|রিসিভ করেনি|did ?n[o']t answer|no answer/i.test(t)){
   if(m.call_hold_at || m.number_hold_at){
     await send(env,psid,'কাস্টমারের উত্তরের অপেক্ষা করা হচ্ছে। তিনি নিশ্চিত না করা পর্যন্ত অন্য প্রোভাইডার ধরা হবে না, উত্তর এলেই আপনাকে জানানো হবে।');
     return true;
   }
   await env.DB.prepare("UPDATE matches SET provider_called_at=?, call_hold_at=?, call_hold_reminded_at=NULL WHERE id=?").bind(now,now,m.id).run();
   await send(env,psid,'ঠিক আছে। কাস্টমারের কাছ থেকে নিশ্চিত হচ্ছি কলটি তিনি পেয়েছিলেন কিনা। তিনি উত্তর না দেওয়া পর্যন্ত এই কাজটি আপনার কাছেই থাকবে, অন্য প্রোভাইডার ধরা হবে না।');
   if(m.customer_psid) await send(env,m.customer_psid,callHoldAsk(m.id));
   return true;
 }
 // Customer answering a hold: missed / nocall / spoke (deterministic first).
 if(!isProvider && m.call_hold_at){
   let verdict: string | null = null;
   if(/ধরতে পারিনি|ধরতে পারলাম না|কল এসেছিল|কল দিয়েছিল|মিসড কল|missed/i.test(t)) verdict='missed';
   else if(/কোনো কল আসেনি|কল আসেনি|কল হয়নি|কল পাইনি|কল করেনি|কল দেয়নি|no call/i.test(t)) verdict='nocall';
   else if(/কথা হয়েছে|কল পেয়েছি|কল ধরেছি|হ্যাঁ/i.test(t)) verdict='spoke';
   if(!verdict){
     const out=String(await callAI(env,[{role:'system',content:'Reply only missed, nocall, spoke, or unclear: customer was asked if provider called but they did not answer. missed = call came but could not pick up; nocall = no call came; spoke = they talked.'},{role:'user',content:t}])||'').toLowerCase().trim();
     if(/^(missed|nocall|spoke)\b/.test(out)) verdict=out.split(/\s/)[0];
   }
   if(!verdict) return false;
   if(verdict==='missed'){
     // Call was made, customer missed it: SAME provider retries.
     await env.DB.prepare("UPDATE matches SET call_hold_at=NULL, call_hold_reminded_at=NULL, provider_called_at=NULL, customer_confirmed_call_at=NULL, mobile_released_at=? WHERE id=?").bind(now,m.id).run();
     if(env.STATE){ try{ await env.STATE.delete('callask:'+m.id); await env.STATE.delete('callswitch:'+m.id); }catch{} }
     await send(env,psid,'ধন্যবাদ জানানোর জন্য। একই প্রোভাইডারকে আবার কল করতে বলা হয়েছে, অনুগ্রহ করে ফোনের কাছে থাকবেন।');
     if(m.provider_psid) await send(env,m.provider_psid,callMissedRetryMsg(m.id));
     return true;
   }
   if(verdict==='nocall'){
     await env.DB.prepare("UPDATE matches SET call_conflict=1, call_hold_at=NULL WHERE id=?").bind(m.id).run();
     const ageMin=m.mobile_released_at?(Date.now()-new Date(m.mobile_released_at).getTime())/60000:999;
     const limit=(m.urgency==='urgent'||await isUrgentAI(env,m.details))?5:15;
     if(ageMin<limit){
       if(m.provider_psid) await send(env,m.provider_psid,'কাস্টমার জানিয়েছেন তিনি কোনো কল পাননি। অনুগ্রহ করে এখনই সত্যিই কল করে এখানে জানাবেন।');
       await send(env,psid,'ধন্যবাদ। প্রোভাইডারকে এখনই কল করতে বলা হয়েছে, একটু অপেক্ষা করুন।');
     } else {
       await switchNoCall(env,m,psid,'দুঃখিত। আমরা অন্য প্রোভাইডারদের কাছে প্রস্তাব পাঠাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।');
     }
     return true;
   }
   // spoke: fall through to yes handling below with hold cleared.
   await env.DB.prepare("UPDATE matches SET call_hold_at=NULL, call_hold_reminded_at=NULL WHERE id=?").bind(m.id).run();
   await env.DB.prepare("UPDATE matches SET customer_confirmed_call_at=? WHERE id=?").bind(now,m.id).run();
   await markPayConfirmed(env,m.id);
   await send(env,psid,'ধন্যবাদ, জানানোর জন্য।');
   if(m.provider_psid) await send(env,m.provider_psid,'কাস্টমার জানিয়েছেন তিনি আপনার কল পেয়েছেন। ধন্যবাদ।');
   if(env.STATE){
     await env.STATE.put('placeactual:'+psid, JSON.stringify({request_id:m.request_id, allowed:Object.keys(PLACE_BN)}), {expirationTtl:60*60*24*30});
     const list=Object.keys(PLACE_BN).map((c,i)=>(i+1)+'. '+PLACE_BN[c]).join('\n');
     await send(env,psid,'সেবাটা কোথায় হয়েছে বা হবে? নম্বর লিখুন:\n'+list);
   }
   return true;
 }
 const q=(isProvider?'Reply only yes, no, noanswer, or unclear: does provider say they called the customer? noanswer = provider called but customer did not answer/pick up.':'Reply only yes, no, or unclear: does customer say provider called them?')+' A greeting, question, thanks or any message not about the phone call is unclear.';
 const ans=String(await callAI(env,[{role:'system',content:q},{role:'user',content:t}])||'').toLowerCase().trim();
 if(isProvider && /^noanswer\b/.test(ans)){
   if(m.call_hold_at){ await send(env,psid,'কাস্টমারের উত্তরের অপেক্ষা করা হচ্ছে। তিনি নিশ্চিত না করা পর্যন্ত অন্য প্রোভাইডার ধরা হবে না।'); return true; }
   await env.DB.prepare("UPDATE matches SET provider_called_at=?, call_hold_at=?, call_hold_reminded_at=NULL WHERE id=?").bind(now,now,m.id).run();
   await send(env,psid,'ঠিক আছে। কাস্টমারের কাছ থেকে নিশ্চিত হচ্ছি কলটি তিনি পেয়েছিলেন কিনা। তিনি উত্তর না দেওয়া পর্যন্ত এই কাজটি আপনার কাছেই থাকবে।');
   if(m.customer_psid) await send(env,m.customer_psid,callHoldAsk(m.id));
   return true;
 }
 if(!/^(yes|no)\b/.test(ans)) return false;
 if(ans.startsWith('yes')){
   await env.DB.prepare(isProvider?"UPDATE matches SET provider_called_at=? WHERE id=?":"UPDATE matches SET customer_confirmed_call_at=?, call_hold_at=NULL WHERE id=?").bind(now,m.id).run();
   if(isProvider ? !!m.customer_confirmed_call_at : !!m.provider_called_at) await markPayConfirmed(env,m.id);
   await send(env,psid,'ধন্যবাদ, জানানোর জন্য।');
   const other=isProvider?m.customer_psid:m.provider_psid;
   if(other) await send(env,other,isProvider?'প্রোভাইডার জানিয়েছেন তিনি আপনাকে কল করেছেন। আপনি কি কলটি পেয়েছেন? জানাবেন।':'কাস্টমার জানিয়েছেন তিনি আপনার কল পেয়েছেন। ধন্যবাদ।');
   if(!isProvider && env.STATE){
     await env.STATE.put('placeactual:'+psid, JSON.stringify({request_id:m.request_id, allowed:Object.keys(PLACE_BN)}), {expirationTtl:60*60*24*30});
     const list=Object.keys(PLACE_BN).map((c,i)=>(i+1)+'. '+PLACE_BN[c]).join('\n');
     await send(env,psid,'সেবাটা কোথায় হয়েছে বা হবে? নম্বর লিখুন:\n'+list);
   }
 } else {
   await env.DB.prepare("UPDATE matches SET call_conflict=1 WHERE id=?").bind(m.id).run();
   if(isProvider){ await send(env,psid,'ঠিক আছে, অনুগ্রহ করে এখনই কাস্টমারকে কল করে এখানে জানাবেন।'); }
   else if(m.mobile_released_at && (Date.now()-new Date(m.mobile_released_at).getTime())/60000 < ((m.urgency==='urgent'||await isUrgentAI(env,m.details))?5:15)){
     await send(env,psid,'প্রোভাইডারকে কল করার জন্য একটু সময় দিন। নির্ধারিত সময়ের মধ্যে কল না পেলে আমরা অন্য প্রোভাইডারের কাছে প্রস্তাব পাঠাবো।');
   }
   else{
     await switchNoCall(env,m,psid,'দুঃখিত। আমরা অন্য প্রোভাইডারদের কাছে প্রস্তাব পাঠাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।');
   }
 }
 return true;
}
async function handleProviderAccept(env: Env, psid: string, text: string) {
  const r = await handleJobDecision(env, psid, text);
  return r.handled;
}
// Ira 2026-12-29: on accept, provider must be told to update us
// after calling the customer. Dynamic rotating wording, with a
// deterministic guarantee: ensureAcceptUpdateLine appends the line
// if a built/AI message ever misses it.
const ACCEPT_UPDATE_LINES = [
  'কাস্টমারকে কল দিয়ে কথা বলার পর আমাকে আপডেট জানাবেন।',
  'কাস্টমারের সঙ্গে ফোনে কথা হয়ে গেলে এখানে আপডেট জানাবেন।',
  'কল করে কথা বলার পর কী ঠিক হলো, আমাকে জানিয়ে দেবেন।',
  'কাস্টমারকে ফোন করার পর আপডেটটা এখানে জানাবেন।',
];
function acceptUpdateLine(seed: number) {
  return ACCEPT_UPDATE_LINES[Math.abs(Number(seed) || 0) % ACCEPT_UPDATE_LINES.length];
}
function ensureAcceptUpdateLine(text: string, seed: number) {
  const t = String(text || '');
  if (/কল|ফোন/.test(t) && /আপডেট|জানাবেন|জানিয়ে/.test(t)) return t;
  return t.replace(/\s+$/, '') + '\n' + acceptUpdateLine(seed);
}
function acceptProviderMessage(m: any) {
  const addr = [m.address, m.area, m.upazila, m.district].filter(Boolean).join(', ');
  const base = 'ধন্যবাদ। কাস্টমারের তথ্য:\nনাম: ' + m.customer_name + '\nমোবাইল: ' + m.customer_mobile + '\nঠিকানা: ' + addr + '\nঅনুগ্রহ করে কাস্টমারকে ফোন করে কাজের সময় ঠিক করে নিন।';
  return ensureAcceptUpdateLine(base, m.match_id || m.request_id);
}
function acceptCustomerMessage(m: any) {
  const paddr = [m.provider_address, m.provider_area, m.provider_upazila, m.provider_district].filter(Boolean).join(', ');
  const callLines = [
    'তিনি শীঘ্রই আপনাকে ফোন করে কাজের সময় ঠিক করে নেবেন।',
    'প্রোভাইডার আপনাকে কল করে কথা বলবেন, অনুগ্রহ করে ফোনের কাছে থাকবেন।',
    'তিনি আপনাকে কল দেবেন, কথা বলে সময় ঠিক করে নেবেন।',
  ];
  const line = callLines[Math.abs(Number(m.match_id || m.request_id) || 0) % callLines.length];
  return 'সুখবর! একজন প্রোভাইডার আপনার কাজটি করতে রাজি হয়েছেন।\nপ্রোভাইডারের নাম: ' + m.provider_name + '\nঠিকানা: ' + paddr + '\n' + line;
}
// Accept/decline, by button (job:a|d:match:request) or by text.
// Returns outcome for the Telegram callback toast. Ownership: the
// match must belong to the tapping/writing psid. Duplicate taps,
// late accept (taken by another), cancelled/expired requests and
// wrong-provider taps never release the customer mobile and never
// re-escalate.
async function handleJobDecision(env: Env, psid: string, text: string): Promise<{ handled: boolean; outcome: string; toast: string }> {
  const no = { handled: false, outcome: 'unclear', toast: '' };
  if (!env.DB) return no;
  await ensureMatches(env);
  const btn = parseJobButton(text);
  const reqNo = btn ? btn.requestId : Number((String(text || '').match(/কাজ নম্বর\s*([0-9]+)/) || [])[1] || 0);
  const m = await env.DB.prepare(
    `SELECT mt.id AS match_id, mt.request_id, mt.provider_response, mt.mobile_released_at, r.status AS req_status, r.category_id, r.district,
            c.name AS customer_name, c.mobile AS customer_mobile, c.address, c.upazila, c.area, c.psid AS customer_psid, p.name AS provider_name, p.address AS provider_address, p.upazila AS provider_upazila, p.area AS provider_area, p.district AS provider_district, p.experience AS provider_experience
     FROM matches mt JOIN providers p ON p.id=mt.provider_id
     JOIN requests r ON r.id=mt.request_id JOIN customers c ON c.id=r.customer_id
     WHERE p.psid=? AND (?=0 OR mt.id=?) AND (?=0 OR r.id=?)
     ORDER BY mt.informed_at DESC, mt.id DESC LIMIT 1`
  ).bind(psid, btn ? btn.matchId : 0, btn ? btn.matchId : 0, reqNo, reqNo).first();
  if (!m) {
    // Button for a match this provider does not own (forged/forwarded)
    // or no match at all: no state change, no information leaked.
    if (btn) return { handled: true, outcome: 'wrong_provider', toast: 'এই কাজটি আপনার জন্য নয়।' };
    return no;
  }
  let decision: 'accept' | 'decline' | 'unclear';
  if (btn) decision = btn.action === 'a' ? 'accept' : 'decline';
  else {
    const acc = String(await callAI(env, [{ role: 'system', content: 'Reply only accept, decline, or unclear: does provider accept or decline the job proposal? A greeting, question, thanks or unrelated message is unclear.' }, { role: 'user', content: String(text || '') }]) || '').toLowerCase();
    decision = acc.includes('decline') ? 'decline' : acc.includes('accept') ? 'accept' : 'unclear';
    if (decision === 'unclear') {
      // Text accept against an already-taken request still gets the
      // late message (existing behaviour), other unclear = AI path.
      if (m.req_status === 'accepted' && !m.mobile_released_at && /কাজটি করবো|রাজি|করবো|accept/i.test(text)) decision = 'accept';
      else return no;
    }
  }
  const lateMsg = 'ধন্যবাদ। এই কাজটি অন্য প্রোভাইডার ইতিমধ্যে নিয়েছেন, পরের কাজ এলে জানাবো।';
  if (m.mobile_released_at && m.provider_response === 'interested') {
    await send(env, psid, decision === 'accept'
      ? 'আপনি ইতিমধ্যে এই কাজটি নিয়েছেন। অনুগ্রহ করে কাস্টমারকে ফোন করে কাজের সময় ঠিক করে নিন।'
      : 'আপনি ইতিমধ্যে এই কাজটি নিয়েছেন, এখন আর বাতিল করা যাবে না। অনুগ্রহ করে কাস্টমারকে ফোন করুন।');
    return { handled: true, outcome: 'duplicate_accept', toast: 'আপনি ইতিমধ্যে কাজটি নিয়েছেন।' };
  }
  if (m.provider_response === 'declined') {
    await send(env, psid, 'আপনি আগেই জানিয়েছেন এই কাজটি করবেন না। পরের কাজ এলে জানাবো।');
    return { handled: true, outcome: 'duplicate_decline', toast: 'আপনি আগেই না জানিয়েছেন।' };
  }
  if (m.req_status === 'cancelled' || m.req_status === 'done') {
    await retireProposalMessages(env, m.request_id, { onlyMatchId: m.match_id, note: 'কাস্টমার সেবার অনুরোধটি বাতিল করেছেন। এই কাজটি আর করতে হবে না।' });
    await send(env, psid, 'দুঃখিত, এই কাজটি আর নেই। কাস্টমার অনুরোধটি বাতিল করেছেন। পরের কাজ এলে জানাবো।');
    return { handled: true, outcome: 'cancelled', toast: 'কাজটি আর নেই।' };
  }
  if (m.provider_response === 'expired' || m.provider_response === 'no_call') {
    await retireProposalMessages(env, m.request_id, { onlyMatchId: m.match_id });
    await send(env, psid, lateMsg);
    return { handled: true, outcome: 'expired', toast: 'সময় শেষ, কাজটি অন্য প্রোভাইডারের কাছে গেছে।' };
  }
  if (m.req_status === 'accepted') {
    await retireProposalMessages(env, m.request_id, { onlyMatchId: m.match_id });
    await send(env, psid, lateMsg);
    return { handled: true, outcome: 'late', toast: 'কাজটি অন্য প্রোভাইডার নিয়েছেন।' };
  }
  if (m.req_status !== 'open' && m.req_status !== 'informed') {
    await send(env, psid, lateMsg);
    return { handled: true, outcome: 'closed', toast: 'কাজটি আর খোলা নেই।' };
  }
  if (decision === 'decline') {
    const upd = await env.DB.prepare("UPDATE matches SET provider_response='declined' WHERE id=? AND provider_response IS NULL AND mobile_released_at IS NULL").bind(m.match_id).run();
    if (!upd.meta || upd.meta.changes === 0) {
      await send(env, psid, 'আপনি আগেই জানিয়েছেন এই কাজটি করবেন না। পরের কাজ এলে জানাবো।');
      return { handled: true, outcome: 'duplicate_decline', toast: 'আপনি আগেই না জানিয়েছেন।' };
    }
    await retireProposalMessages(env, m.request_id, { onlyMatchId: m.match_id, note: 'আপনি জানিয়েছেন এই কাজটি করবেন না। ধন্যবাদ।' });
    await send(env, psid, 'ঠিক আছে, ধন্যবাদ জানানোর জন্য।');
    const notified = await notifyProvidersForRequest(env, m.request_id, 1);
    if (m.customer_psid) await sendSmart(env, m.customer_psid, notified ? 'আপডেট: আমরা পরের কাছের প্রোভাইডারদের কাছে প্রস্তাব পাঠাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।' : 'আপডেট: এখনো কোনো প্রোভাইডার নিশ্চিত করেননি, আমরা চেষ্টা চালিয়ে যাচ্ছি, সাড়া পেলেই আপনাকে জানাবো।');
    return { handled: true, outcome: 'declined', toast: 'ঠিক আছে, ধন্যবাদ।' };
  }
  // Accept. Ira: free until he says collect payment.
  const now = new Date().toISOString();
  const accUpd = await env.DB.prepare("UPDATE requests SET status='accepted', updated_at=? WHERE id=? AND status IN ('open','informed')").bind(now, m.request_id).run();
  if (!accUpd.meta || accUpd.meta.changes === 0) {
    await retireProposalMessages(env, m.request_id, { onlyMatchId: m.match_id });
    await send(env, psid, lateMsg);
    return { handled: true, outcome: 'late', toast: 'কাজটি অন্য প্রোভাইডার নিয়েছেন।' };
  }
  const provSent = await sendSmart(env, psid, acceptProviderMessage(m));
  if (!provSent || !provSent.ok) {
    // Mobile never reached provider: reopen, do not mark released,
    // do not retire other proposals.
    await env.DB.prepare("UPDATE requests SET status='informed', updated_at=? WHERE id=?").bind(now, m.request_id).run();
    await failLog(env, 'accept_mobile_release', { psid, error: 'provider send failed via ' + (provSent && provSent.via) });
    if (m.customer_psid) await sendSmart(env, m.customer_psid, 'আপডেট: এখনো কোনো প্রোভাইডার নিশ্চিত করেননি, আমরা চেষ্টা চালিয়ে যাচ্ছি, সাড়া পেলেই আপনাকে জানাবো।');
    return { handled: true, outcome: 'send_failed', toast: 'মেসেজ পাঠানো যায়নি, আবার চেষ্টা করুন।' };
  }
  await env.DB.prepare("UPDATE matches SET provider_response='interested', mobile_released_at=? WHERE id=?").bind(now, m.match_id).run();
  // Taken: delete/edit every other informed provider's proposal so no
  // late accept tap remains; accepter's own proposal also retired.
  await retireProposalMessages(env, m.request_id, {});
  if (m.customer_psid) await sendSmart(env, m.customer_psid, acceptCustomerMessage(m));
  return { handled: true, outcome: 'accepted', toast: 'ধন্যবাদ, কাজটি আপনার।' };
}


// ---- Got-job two-sided confirmation + salary both sides (Ira 2026-12-21) ----
async function isJobMatch(env: Env, m: any) {
  const pc = await env.DB.prepare('SELECT service_type FROM provider_categories WHERE provider_id=? AND category_id=?')
    .bind(m.provider_id, m.category_id).first();
  return (pc && pc.service_type === 'job') || m.req_service_type === 'job';
}
async function askGotJob(env: Env, matchId: number) {
  await ensureFeatures(env); await ensureMatches(env);
  const m = await env.DB.prepare(`SELECT mt.id,mt.request_id,mt.provider_id,r.category_id,r.service_type AS req_service_type,
      p.psid AS provider_psid,c.psid AS customer_psid FROM matches mt
      JOIN providers p ON p.id=mt.provider_id JOIN requests r ON r.id=mt.request_id
      JOIN customers c ON c.id=r.customer_id WHERE mt.id=?`).bind(matchId).first();
  if (!m || !(await isJobMatch(env, m))) return false;
  await env.DB.prepare('UPDATE matches SET job_asked_at=? WHERE id=?').bind(new Date().toISOString(), matchId).run();
  if (m.provider_psid) await sendSmart(env, m.provider_psid, 'আপনি কি চাকরিটা পেয়েছেন? হ্যাঁ বা না লিখে জানাবেন।');
  if (m.customer_psid) await sendSmart(env, m.customer_psid, 'প্রোভাইডার কি চাকরিটা পেয়েছেন? হ্যাঁ বা না লিখে জানাবেন।');
  return true;
}
function yesNo(text: string): boolean | null {
  const t = String(text || '').trim().toLowerCase();
  if (/^(হ্যাঁ|হ্যা|yes|পেয়েছি|পেয়েছি|হয়েছে|হয়েছে)/.test(t)) return true;
  if (/^(না|no|পাইনি|হয়নি|হয়নি)/.test(t)) return false;
  return null;
}
async function handleGotJobReply(env: Env, psid: string, text: string) {
  if (!env.DB) return false;
  const yn = yesNo(text); if (yn === null) return false;
  await ensureFeatures(env); await ensureMatches(env);
  const m = await env.DB.prepare(`SELECT mt.id,mt.request_id,mt.provider_id,mt.job_provider_yes,mt.job_customer_yes,
      r.category_id,r.service_type AS req_service_type,r.customer_id,p.psid AS provider_psid,c.psid AS customer_psid
      FROM matches mt JOIN providers p ON p.id=mt.provider_id JOIN requests r ON r.id=mt.request_id
      JOIN customers c ON c.id=r.customer_id
      WHERE mt.job_asked_at IS NOT NULL AND r.status='accepted' AND (p.psid=? OR c.psid=?)
      ORDER BY mt.job_asked_at DESC LIMIT 1`).bind(psid, psid).first();
  if (!m) return false;
  const isProvider = m.provider_psid === psid;
  if (isProvider && m.job_provider_yes !== null && m.job_provider_yes !== undefined) return false;
  if (!isProvider && m.job_customer_yes !== null && m.job_customer_yes !== undefined) return false;
  await env.DB.prepare(isProvider ? 'UPDATE matches SET job_provider_yes=? WHERE id=?' : 'UPDATE matches SET job_customer_yes=? WHERE id=?')
    .bind(yn ? 1 : 0, m.id).run();
  const provYes = isProvider ? yn : (m.job_provider_yes === null || m.job_provider_yes === undefined ? null : !!Number(m.job_provider_yes));
  const custYes = !isProvider ? yn : (m.job_customer_yes === null || m.job_customer_yes === undefined ? null : !!Number(m.job_customer_yes));
  await send(env, psid, 'ধন্যবাদ, জানানোর জন্য।');
  if (provYes === true && custYes === true) {
    const now = new Date().toISOString();
    await env.DB.prepare(`UPDATE provider_categories SET employment_status='got_job',got_job_at=?,employer_customer_id=?
      WHERE provider_id=? AND category_id=?`).bind(now, m.customer_id, m.provider_id, m.category_id).run();
    await env.DB.prepare("UPDATE requests SET status='filled',updated_at=? WHERE id=?").bind(now, m.request_id).run();
    // Salary ask: only after 24h from both-side confirmation (Ira
    // 2026-12-29: কিন্তু ২৪ ঘণ্টার আগে নয়), via payFollowUp schedule.
    await markPayConfirmed(env, m.id, 'monthly');
    if (m.provider_psid) await sendSmart(env, m.provider_psid, 'অভিনন্দন, চাকরিটা নিশ্চিত হয়েছে। ধন্যবাদ।');
    if (m.customer_psid) await sendSmart(env, m.customer_psid, 'ধন্যবাদ, চাকরিটা নিশ্চিত হয়েছে।');
  } else if (provYes === false || custYes === false) {
    // Not got the job: provider keeps seeking; reopen matching for customer.
    const now = new Date().toISOString();
    await env.DB.prepare("UPDATE matches SET provider_response='job_not_got' WHERE id=?").bind(m.id).run();
    await env.DB.prepare("UPDATE requests SET status='informed',updated_at=? WHERE id=? AND status='accepted'").bind(now, m.request_id).run();
    if (m.customer_psid && isProvider) await sendSmart(env, m.customer_psid, 'আপডেট: ওই প্রোভাইডারের সঙ্গে চাকরিটা হয়নি। আমরা অন্য প্রোভাইডারদের কাছে প্রস্তাব পাঠাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।');
    await notifyProvidersForRequest(env, m.request_id, 1);
  }
  return true;
}

// ---- Completion + salary/fee both sides (Ira 2026-12-29) ----
// When accepted is confirmed from BOTH sides (call confirmed both,
// or got-job both yes), at 24h ask BOTH sides completion + amount
// together, with other-party info (name/service/area/কাজ নম্বর/date;
// provider mobile NEVER to customer). Not complete: expected
// date/reason recorded, request not done, ask open, 72h follow-up.
// Complete from either side: request done + payment recorded.
// monthly বেতন for a job, one-time পারিশ্রমিক otherwise (never দাম).
// Ask ONLY after 24 hours from both-side confirmation, never before
// (Ira: কিন্তু ২৪ ঘণ্টার আগে নয়). Deterministic ask once, one
// follow-up on the existing follow-up schedule (72h bucket), no
// repeat nagging. Either side may decline (ঐচ্ছিক, no block) or
// defer (এখনো ঠিক হয়নি). Mismatch >10% flags needs_review.
const PAY_ASK_AFTER_MS = 24 * 3600000;
const PAY_FOLLOWUP_AFTER_MS = 72 * 3600000;
const PAY_ASK_VARIANTS: Record<string, string[]> = {
  monthly_provider: [
    'চাকরিটি কি হয়েছে? হয়ে থাকলে মাসিক বেতন কত টাকা ঠিক হয়েছে, সংখ্যায় জানাবেন। না হয়ে থাকলে কবে হবে জানাবেন। বেতন জানানো ঐচ্ছিক, বলতে না চাইলে লিখুন: বলতে চাই না।',
    'আপনার চাকরিটা কি শুরু হয়েছে? হয়ে থাকলে মাসিক বেতনের পরিমাণটা জানাবেন। এখনো না হলে কবে হবে লিখে জানাবেন। ঐচ্ছিক, না বলতে চাইলে লিখুন: বলতে চাই না।',
    'চাকরি হয়েছে কিনা জানাবেন। হয়ে থাকলে বেতন কত ঠিক হয়েছে জানালে রেকর্ডে থাকবে, না হয়ে থাকলে সম্ভাব্য তারিখ জানাবেন। বলতে না চাইলে লিখুন: বলতে চাই না, কোনো সমস্যা নেই।',
  ],
  monthly_customer: [
    'প্রোভাইডারের চাকরিটি কি হয়েছে? হয়ে থাকলে মাসিক বেতন কত টাকা ঠিক হয়েছে, সংখ্যায় জানাবেন। না হয়ে থাকলে কবে হবে জানাবেন। বেতন জানানো ঐচ্ছিক, বলতে না চাইলে লিখুন: বলতে চাই না।',
    'চাকরিটা কি শুরু হয়েছে? হয়ে থাকলে মাসিক বেতনের পরিমাণটা জানাবেন। এখনো না হলে কবে হবে লিখে জানাবেন। ঐচ্ছিক, না বলতে চাইলে লিখুন: বলতে চাই না।',
    'প্রোভাইডার চাকরি পেয়েছেন কিনা জানাবেন। হয়ে থাকলে বেতন কত ঠিক হয়েছে জানালে রেকর্ডে থাকবে, না হয়ে থাকলে সম্ভাব্য তারিখ জানাবেন। বলতে না চাইলে লিখুন: বলতে চাই না, কোনো সমস্যা নেই।',
  ],
  one_time_provider: [
    'কাজটি কি সম্পূর্ণ হয়েছে? হয়ে থাকলে পারিশ্রমিক কত টাকা পেয়েছেন, সংখ্যায় জানাবেন। না হয়ে থাকলে কবে হবে জানাবেন। পারিশ্রমিক জানানো ঐচ্ছিক, বলতে না চাইলে লিখুন: বলতে চাই না।',
    'কাজটা কি শেষ হয়েছে? হয়ে থাকলে কত টাকা পারিশ্রমিক পেয়েছেন জানাবেন। এখনো না হলে কবে শেষ হবে লিখে জানাবেন। ঐচ্ছিক, না বলতে চাইলে লিখুন: বলতে চাই না।',
    'সেবার কাজ সম্পূর্ণ হয়েছে কিনা জানাবেন। হয়ে থাকলে পারিশ্রমিকের পরিমাণটা জানালে রেকর্ডে থাকবে, না হয়ে থাকলে সম্ভাব্য তারিখ জানাবেন। বলতে না চাইলে লিখুন: বলতে চাই না, কোনো সমস্যা নেই।',
  ],
  one_time_customer: [
    'কাজটি কি সম্পূর্ণ হয়েছে? হয়ে থাকলে পারিশ্রমিক কত টাকা দিয়েছেন, সংখ্যায় জানাবেন। না হয়ে থাকলে কবে হবে জানাবেন। পারিশ্রমিক জানানো ঐচ্ছিক, বলতে না চাইলে লিখুন: বলতে চাই না।',
    'কাজটা কি শেষ হয়েছে? হয়ে থাকলে কত টাকা পারিশ্রমিক দিয়েছেন জানাবেন। এখনো না হলে কবে শেষ হবে লিখে জানাবেন। ঐচ্ছিক, না বলতে চাইলে লিখুন: বলতে চাই না।',
    'সেবার কাজ সম্পূর্ণ হয়েছে কিনা জানাবেন। হয়ে থাকলে পারিশ্রমিকের পরিমাণটা জানালে রেকর্ডে থাকবে, না হয়ে থাকলে সম্ভাব্য তারিখ জানাবেন। বলতে না চাইলে লিখুন: বলতে চাই না, কোনো সমস্যা নেই।',
  ],
};
function bnNum(v: any) { return String(v).replace(/[0-9]/g, (d: string) => '০১২৩৪৫৬৭৮৯'[Number(d)]); }
function payAskContext(m: any, side: string) {
  const area = [m.customer_area, m.customer_upazila, m.customer_district].filter(Boolean).join(', ');
  const date = m.request_created_at ? bnNum(new Date(m.request_created_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' })) : '';
  const who = side === 'provider'
    ? 'কাস্টমার: ' + (m.customer_name || 'কাস্টমার')
    : 'সেবাদাতা: ' + (m.provider_name || 'প্রোভাইডার');
  return 'কাজ নম্বর ' + bnNum(m.request_id || m.id) + ' — ' + who
    + (m.service_name ? ', সেবা: ' + m.service_name : '')
    + (area ? ', এলাকা: ' + area : '')
    + (date ? ', তারিখ: ' + date : '') + '। ';
}
function payAskMsg(matchId: number, period: string, followup = false, side = 'provider', m: any = null) {
  const key = (period === 'monthly' ? 'monthly' : 'one_time') + '_' + (side === 'customer' ? 'customer' : 'provider');
  const list = PAY_ASK_VARIANTS[key];
  const base = list[Math.abs(Number(matchId) || 0) % list.length];
  const ctx = m ? payAskContext(m, side) : '';
  return (followup ? 'মনে করিয়ে দিচ্ছি: ' : '') + ctx + base;
}
const PAY_MATCH_SELECT = `mt.id,mt.request_id,mt.pay_confirmed_at,mt.pay_asked_at,mt.pay_followed_at,mt.pay_period,
      mt.salary_provider,mt.salary_customer,mt.salary_provider_declined,mt.salary_customer_declined,
      mt.completion_provider_at,mt.completion_customer_at,mt.completion_expected_provider,mt.completion_expected_customer,
      mt.completion_mismatch_at,mt.completion_reasked_at,mt.completion_followup_at,mt.completion_wont_at,mt.provider_id,
      p.psid AS provider_psid,p.name AS provider_name,c.psid AS customer_psid,c.name AS customer_name,
      c.area AS customer_area,c.upazila AS customer_upazila,c.district AS customer_district,
      cat.name_bn AS service_name,r.created_at AS request_created_at`;
const PAY_MATCH_JOINS = `FROM matches mt JOIN providers p ON p.id=mt.provider_id
    JOIN requests r ON r.id=mt.request_id JOIN customers c ON c.id=r.customer_id
    LEFT JOIN categories cat ON cat.id=r.category_id`;
async function markPayConfirmed(env: Env, matchId: number, period?: string) {
  if (!env.DB) return false;
  await ensureFeatures(env); await ensureMatches(env);
  let per = period || null;
  if (!per) {
    const m = await env.DB.prepare(`SELECT mt.provider_id,r.category_id,r.service_type AS req_service_type
      FROM matches mt JOIN requests r ON r.id=mt.request_id WHERE mt.id=?`).bind(matchId).first();
    if (!m) return false;
    per = (await isJobMatch(env, m)) ? 'monthly' : 'one_time';
  }
  await env.DB.prepare('UPDATE matches SET pay_confirmed_at=COALESCE(pay_confirmed_at,?), pay_period=COALESCE(pay_period,?) WHERE id=?')
    .bind(new Date().toISOString(), per, matchId).run();
  return true;
}
async function askPayBothSides(env: Env, matchId: number, nowMs = Date.now()) {
  if (!env.DB) return false;
  await ensureFeatures(env); await ensureMatches(env);
  const m = await env.DB.prepare(`SELECT ${PAY_MATCH_SELECT} ${PAY_MATCH_JOINS} WHERE mt.id=?`).bind(matchId).first();
  if (!m || !m.pay_confirmed_at || m.pay_asked_at) return false;
  if (nowMs - new Date(m.pay_confirmed_at).getTime() < PAY_ASK_AFTER_MS) return false; // never before 24h
  const upd = await env.DB.prepare('UPDATE matches SET pay_asked_at=? WHERE id=? AND pay_asked_at IS NULL')
    .bind(new Date(nowMs).toISOString(), matchId).run();
  if (!upd.meta || upd.meta.changes === 0) return false;
  const period = m.pay_period || 'one_time';
  const sides: Array<[string, string | null, any, any]> = [
    ['provider', m.provider_psid, m.salary_provider, m.salary_provider_declined],
    ['customer', m.customer_psid, m.salary_customer, m.salary_customer_declined],
  ];
  for (const [side, psid, amount, declined] of sides) {
    if (!psid || amount || Number(declined || 0) === 1) continue;
    if (env.STATE) await env.STATE.put('salaryask:' + psid, JSON.stringify({ match_id: m.id, side, period }), { expirationTtl: 60 * 60 * 24 * 30 });
    await sendSmart(env, psid, payAskMsg(m.id, period, false, side, m));
  }
  return true;
}

function parseExpectedFollowupAt(text: string, nowMs = Date.now()): string {
  const t = bnDigits(String(text || ''));
  const day = 86400000;
  let ms: number | null = null;
  const rel = t.match(/(\d+)\s*(দিন|সপ্তাহ|মাস)\s*(পর|পরে)/);
  if (rel) ms = nowMs + Number(rel[1]) * (rel[2] === 'সপ্তাহ' ? 7 : rel[2] === 'মাস' ? 30 : 1) * day;
  else if (/আগামীকাল|কালকে|কাল হবে/.test(t)) ms = nowMs + day;
  else if (/পরশু/.test(t)) ms = nowMs + 2 * day;
  else {
    const iso = t.match(/(20\d{2})[-/](\d{1,2})[-/](\d{1,2})/);
    const dmy = t.match(/(\d{1,2})[-/](\d{1,2})(?:[-/](20\d{2}))?/);
    if (iso) ms = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 4, 0, 0);
    else if (dmy && Number(dmy[1]) <= 31 && Number(dmy[2]) <= 12) {
      const y = dmy[3] ? Number(dmy[3]) : new Date(nowMs).getUTCFullYear();
      ms = Date.UTC(y, Number(dmy[2]) - 1, Number(dmy[1]), 4, 0, 0);
      if (ms < nowMs - day && !dmy[3]) ms = Date.UTC(y + 1, Number(dmy[2]) - 1, Number(dmy[1]), 4, 0, 0);
    }
  }
  // Follow up AFTER the expected date (next morning Dhaka ~10:00 =
  // 04:00 UTC for explicit dates; relative = that many days later).
  // Unparseable: 72h.
  if (!ms || ms <= nowMs) ms = nowMs + PAY_FOLLOWUP_AFTER_MS;
  return new Date(ms).toISOString();
}
async function fetchPayMatch(env: Env, matchId: number) {
  return env.DB.prepare(`SELECT ${PAY_MATCH_SELECT},r.status AS request_status,r.category_id ${PAY_MATCH_JOINS} WHERE mt.id=?`).bind(matchId).first();
}
async function completionMismatchReask(env: Env, matchId: number, period: string) {
  const m = await fetchPayMatch(env, matchId); if (!m) return false;
  const now = new Date().toISOString();
  await env.DB.prepare('UPDATE matches SET needs_review=1, completion_mismatch_at=COALESCE(completion_mismatch_at,?), completion_reasked_at=? WHERE id=?')
    .bind(now, now, matchId).run();
  await env.DB.prepare(`UPDATE requests SET status='accepted',updated_at=? WHERE id=? AND status='done'`).bind(now, m.request_id).run();
  const job = period === 'monthly';
  for (const [side, psid] of [['provider', m.provider_psid], ['customer', m.customer_psid]] as Array<[string, string | null]>) {
    if (!psid) continue;
    if (env.STATE) await env.STATE.put('salaryask:' + psid, JSON.stringify({ match_id: matchId, side, period }), { expirationTtl: 60 * 60 * 24 * 30 });
    await sendSmart(env, psid, payAskContext(m, side)
      + 'দুই পক্ষের তথ্য মিলছে না — এক পক্ষ বলেছেন ' + (job ? 'চাকরি হয়েছে' : 'কাজ সম্পূর্ণ হয়েছে')
      + ', অন্য পক্ষ বলেছেন হয়নি। অনুগ্রহ করে আবার নিশ্চিত করে জানাবেন: '
      + (job ? 'চাকরিটি কি হয়েছে? হয়ে থাকলে বেতন কত, না হয়ে থাকলে কবে হবে বা হবে না জানাবেন।'
             : 'কাজটি কি সম্পূর্ণ হয়েছে? হয়ে থাকলে পারিশ্রমিক কত, না হয়ে থাকলে কবে হবে বা হবে না জানাবেন।'));
  }
  await failLog(env, 'completion_mismatch', { extra: { match_id: matchId, period } });
  return true;
}
async function reopenCompletionWont(env: Env, matchId: number, side: string, period: string) {
  const m = await fetchPayMatch(env, matchId); if (!m) return false;
  const now = new Date().toISOString();
  await env.DB.prepare(`UPDATE matches SET provider_response='completion_wont', completion_wont_at=?,
    completion_mismatch_at=NULL WHERE id=?`).bind(now, matchId).run();
  await env.DB.prepare(`UPDATE requests SET status='informed',updated_at=? WHERE id=? AND status IN ('accepted','filled','done')`)
    .bind(now, m.request_id).run();
  if (period === 'monthly') {
    try { await env.DB.prepare(`UPDATE provider_categories SET employment_status='seeking',got_job_at=NULL,employer_customer_id=NULL
      WHERE provider_id=? AND category_id=?`).bind(m.provider_id, m.category_id).run(); } catch {}
  }
  const otherSide = side === 'provider' ? 'customer' : 'provider';
  const otherPsid = side === 'provider' ? m.customer_psid : m.provider_psid;
  const job = period === 'monthly';
  if (otherPsid) await sendSmart(env, otherPsid, payAskContext(m, otherSide)
    + 'আপডেট: ' + (side === 'provider' ? 'সেবাদাতা' : 'কাস্টমার') + ' জানিয়েছেন '
    + (job ? 'চাকরিটি হবে না' : 'কাজটি হবে না') + '। '
    + (side === 'provider'
      ? 'আমরা অন্য প্রোভাইডারদের কাছে প্রস্তাব পাঠাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।'
      : 'ধন্যবাদ, অনুরোধটি আবার খোলা হয়েছে।'));
  if (env.STATE) {
    if (m.provider_psid) await env.STATE.delete('salaryask:' + m.provider_psid);
    if (m.customer_psid) await env.STATE.delete('salaryask:' + m.customer_psid);
  }
  try { await retireProposalMessages(env, m.request_id, { onlyMatchId: matchId, note: job ? 'এই চাকরিটি হবে না বলে জানানো হয়েছে।' : 'এই কাজটি হবে না বলে জানানো হয়েছে।' }); } catch {}
  await notifyProvidersForRequest(env, m.request_id, 1);
  return true;
}
async function payFollowUp(env: Env, nowMs = Date.now()) {
  if (!env.DB) return 0;
  await ensureFeatures(env); await ensureMatches(env);
  const rows = (await env.DB.prepare(`SELECT ${PAY_MATCH_SELECT} ${PAY_MATCH_JOINS} WHERE mt.pay_confirmed_at IS NOT NULL AND r.status IN ('accepted','filled','done')`).all()).results || [];
  let n = 0;
  for (const m of rows) {
    const age = nowMs - new Date(m.pay_confirmed_at).getTime();
    if (!m.pay_asked_at) {
      if (age >= PAY_ASK_AFTER_MS && await askPayBothSides(env, m.id, nowMs)) n++;
      continue;
    }
    // Expected-date follow-up: after the stated date (or 72h if
    // unparseable, set at reply time), re-ask missing sides once.
    if (m.completion_followup_at && nowMs >= new Date(m.completion_followup_at).getTime()) {
      const period2 = m.pay_period || 'one_time';
      const sides2: Array<[string, string | null, any, any, any]> = [
        ['provider', m.provider_psid, m.salary_provider, m.salary_provider_declined, m.completion_provider_at],
        ['customer', m.customer_psid, m.salary_customer, m.salary_customer_declined, m.completion_customer_at],
      ];
      const missing2 = sides2.filter(([, psid, amount, declined, doneAt]) =>
        psid && Number(declined || 0) !== 1 && (!amount || !doneAt));
      const upd2 = await env.DB.prepare('UPDATE matches SET completion_followup_at=NULL, pay_followed_at=? WHERE id=? AND completion_followup_at IS NOT NULL')
        .bind(new Date(nowMs).toISOString(), m.id).run();
      if (!upd2.meta || upd2.meta.changes === 0) continue;
      for (const [side, psid] of missing2) {
        if (env.STATE) await env.STATE.put('salaryask:' + psid, JSON.stringify({ match_id: m.id, side, period: period2 }), { expirationTtl: 60 * 60 * 24 * 30 });
        await sendSmart(env, psid as string, payAskMsg(m.id, period2, true, side, m));
      }
      if (missing2.length) n++;
      continue;
    }
    // One follow-up only (72h bucket of existing schedule), missing
    // sides that have not declined; never repeat nagging.
    if (m.completion_followup_at) continue; // expected date governs, not 72h bucket
    if (m.pay_followed_at || age < PAY_FOLLOWUP_AFTER_MS) continue;
    const period = m.pay_period || 'one_time';
    const sides: Array<[string, string | null, any, any, any]> = [
      ['provider', m.provider_psid, m.salary_provider, m.salary_provider_declined, m.completion_provider_at],
      ['customer', m.customer_psid, m.salary_customer, m.salary_customer_declined, m.completion_customer_at],
    ];
    // Missing = payment not recorded/declined OR completion not yet
    // confirmed (not-complete reply keeps the ask open for 72h).
    const missing = sides.filter(([, psid, amount, declined, doneAt]) =>
      psid && Number(declined || 0) !== 1 && (!amount || !doneAt));
    const upd = await env.DB.prepare('UPDATE matches SET pay_followed_at=? WHERE id=? AND pay_followed_at IS NULL')
      .bind(new Date(nowMs).toISOString(), m.id).run();
    if (!upd.meta || upd.meta.changes === 0) continue;
    for (const [side, psid] of missing) {
      if (env.STATE) await env.STATE.put('salaryask:' + psid, JSON.stringify({ match_id: m.id, side, period }), { expirationTtl: 60 * 60 * 24 * 30 });
      await sendSmart(env, psid as string, payAskMsg(m.id, period, true, side, m));
    }
    if (missing.length) n++;
  }
  return n;
}
function parseSalary(text: string): number | null {
  const t = bnDigits(text).replace(/,/g, '');
  const m = t.match(/(\d+(?:\.\d+)?)\s*(হাজার|লাখ|k)?/i);
  if (!m) return null;
  let v = Number(m[1]);
  if (/হাজার|k/i.test(m[2] || '')) v *= 1000;
  if (/লাখ/.test(m[2] || '')) v *= 100000;
  return v > 0 ? Math.round(v) : null;
}
async function handleSalaryReply(env: Env, psid: string, text: string) {
  if (!env.STATE || !env.DB) return false;
  let q = null; try { q = JSON.parse(await env.STATE.get('salaryask:' + psid) || 'null'); } catch {}
  if (!q) return false;
  const t = String(text || '').trim();
  // Place-answer digit (1-7) is not an amount.
  if (/^[১-৭1-7]$/.test(t) && await env.STATE.get('placeactual:' + psid)) return false;
  await ensureFeatures(env);
  const side = q.side === 'customer' ? 'customer' : 'provider';
  const col = side === 'provider' ? 'salary_provider' : 'salary_customer';
  const doneCol = side === 'provider' ? 'completion_provider_at' : 'completion_customer_at';
  const expCol = side === 'provider' ? 'completion_expected_provider' : 'completion_expected_customer';
  const word = q.period === 'monthly' ? 'বেতন' : 'পারিশ্রমিক';
  const salaryRaw = parseSalary(t);
  const salary = salaryRaw && salaryRaw >= 50 ? salaryRaw : null;
  const payNotFixed = /(পারিশ্রমিক|বেতন|টাকা)[^।]*(ঠিক হয়নি|ঠিক হয়নি|ঠিক করা হয়নি)/.test(t);
  // Not complete: কাজ/চাকরি হয়নি, শেষ হয়নি, বাকি, expected date/reason.
  // Payment-not-fixed alone is NOT work-not-complete.
  const notComplete = !payNotFixed && /(সম্পূর্ণ হয়নি|সম্পূর্ণ হয়নি|শেষ হয়নি|শেষ হয়নি|কাজ হয়নি|কাজ হয়নি|চাকরি হয়নি|চাকরি হয়নি|এখনো হয়নি|এখনো হয়নি|হয়নি এখনো|বাকি আছে|শুরু হয়নি|শুরু হয়নি)/.test(t);
  const completeWord = /(সম্পূর্ণ হয়েছে|সম্পূর্ণ হয়েছে|শেষ হয়েছে|শেষ হয়েছে|কাজ হয়েছে|কাজ হয়েছে|চাকরি হয়েছে|চাকরি হয়েছে|শুরু হয়েছে|শুরু হয়েছে|পেয়েছি|পেয়েছি|^(হ্যাঁ|হ্যা|yes)[।.! ]*$)/i.test(t);
  const wont = /(কাজ|চাকরি)(টি|টা)?\s*(আর\s*)?হবে না|হবে না[^।]*(কাজ|চাকরি)|কাজটি করবো না|করতে পারবো না|করতে পারব না/.test(t);
  if (wont) {
    await reopenCompletionWont(env, q.match_id, side, q.period || 'one_time');
    await send(env, psid, 'ঠিক আছে, নোট করা হয়েছে। ' + (q.period === 'monthly' ? 'চাকরিটি হবে না' : 'কাজটি হবে না')
      + ' বলে অনুরোধটি আবার খোলা হয়েছে এবং অন্য পক্ষকে জানানো হয়েছে। ধন্যবাদ।');
    return true;
  }
  // Returns 'done' | 'mismatch'. One complete + other not-complete =
  // mismatch: needs_review, re-ask both, NOT done until resolved or
  // a side confirms again after the re-ask.
  const markComplete = async (): Promise<string> => {
    const now = new Date().toISOString();
    const before = await fetchPayMatch(env, q.match_id);
    const otherDone = side === 'provider' ? before?.completion_customer_at : before?.completion_provider_at;
    const otherExpected = side === 'provider' ? before?.completion_expected_customer : before?.completion_expected_provider;
    await env.DB.prepare(`UPDATE matches SET ${doneCol}=COALESCE(${doneCol},?), ${expCol}=NULL WHERE id=?`).bind(now, q.match_id).run();
    if (before?.completion_mismatch_at && before?.completion_reasked_at) {
      // Confirmation after re-ask resolves the mismatch.
      await env.DB.prepare('UPDATE matches SET completion_mismatch_at=NULL, completion_expected_provider=NULL, completion_expected_customer=NULL WHERE id=?').bind(q.match_id).run();
    } else if (!otherDone && otherExpected) {
      await completionMismatchReask(env, q.match_id, q.period || 'one_time');
      return 'mismatch';
    }
    await env.DB.prepare(`UPDATE requests SET status='done',updated_at=? WHERE id=(SELECT request_id FROM matches WHERE id=?) AND status IN ('accepted','filled')`)
      .bind(now, q.match_id).run();
    return 'done';
  };
  // Decline to share payment: ঐচ্ছিক, recorded, no block, no more asks.
  // Plain না answers the completion question (not complete), not decline.
  if (/বলতে চাই না|জানাতে চাই না|শেয়ার করতে চাই না|বলবো না|বলব না/i.test(t) && !salary) {
    await env.DB.prepare(`UPDATE matches SET ${col}_declined=1 WHERE id=?`).bind(q.match_id).run();
    if (completeWord && !notComplete) await markComplete();
    await env.STATE.delete('salaryask:' + psid);
    await send(env, psid, 'ঠিক আছে, কোনো সমস্যা নেই। ' + word + ' জানানো ঐচ্ছিক ছিল, ধন্যবাদ।');
    return true;
  }
  // Not complete: record expected date/reason (raw reply), request
  // NOT done, payment ask stays open, 72h follow-up re-asks.
  if (notComplete || /^(না|no)[।.! ]*$/i.test(t)) {
    const before = await fetchPayMatch(env, q.match_id);
    const otherDone = side === 'provider' ? before?.completion_customer_at : before?.completion_provider_at;
    const ownDone = side === 'provider' ? before?.completion_provider_at : before?.completion_customer_at;
    await env.DB.prepare(`UPDATE matches SET ${expCol}=?, completion_followup_at=? WHERE id=?`)
      .bind(t.slice(0, 300), parseExpectedFollowupAt(t), q.match_id).run();
    if (before?.completion_mismatch_at && ownDone && !otherDone) {
      // Complete side concedes after re-ask: mismatch resolved,
      // request stays accepted, expected-date follow-up applies.
      const clearCol = side === 'provider' ? 'completion_provider_at' : 'completion_customer_at';
      await env.DB.prepare(`UPDATE matches SET ${clearCol}=NULL, completion_mismatch_at=NULL WHERE id=?`).bind(q.match_id).run();
    } else if (otherDone && !before?.completion_mismatch_at) {
      await completionMismatchReask(env, q.match_id, q.period || 'one_time');
      await send(env, psid, 'ধন্যবাদ, আপনার তথ্য নোট করা হয়েছে। দুই পক্ষের তথ্য মিলিয়ে আবার নিশ্চিত করা হচ্ছে।');
      return true;
    }
    await send(env, psid, q.period === 'monthly'
      ? 'ঠিক আছে, নোট করা হয়েছে। চাকরি হয়ে গেলে বেতনসহ এখানে জানাবেন, ধন্যবাদ।'
      : 'ঠিক আছে, নোট করা হয়েছে। কাজ সম্পূর্ণ হলে পারিশ্রমিকসহ এখানে জানাবেন, ধন্যবাদ।');
    return true;
  }
  // Defer payment: not fixed yet / will tell later. Ask stays open.
  if (!salary && (payNotFixed || /পরে জানাবো|পরে জানাব|কাজের পর|এখনো জানি না/i.test(t))) {
    if (/কাজের পর/.test(t)) await env.DB.prepare(`UPDATE matches SET ${expCol}=? WHERE id=?`).bind(t.slice(0, 300), q.match_id).run();
    if (completeWord) await markComplete();
    await send(env, psid, 'ঠিক আছে, ' + word + ' ঠিক হলে তখন জানালেই হবে। ধন্যবাদ।');
    return true;
  }
  // Complete stated, no amount yet: done, payment ask stays open.
  if (!salary && completeWord) {
    const res = await markComplete();
    if (res === 'mismatch') { await send(env, psid, 'ধন্যবাদ, আপনার তথ্য নোট করা হয়েছে। দুই পক্ষের তথ্য মিলিয়ে আবার নিশ্চিত করা হচ্ছে।'); return true; }
    await send(env, psid, 'ধন্যবাদ, সম্পূর্ণ হয়েছে নোট করা হয়েছে। ' + word + ' কত ' + (side === 'provider' ? 'পেয়েছেন' : 'দিয়েছেন') + ' জানালে রেকর্ডে থাকবে; বলতে না চাইলে লিখুন: বলতে চাই না।');
    return true;
  }
  if (!salary) return false;
  // Amount stated implies complete on this side.
  await markComplete();
  await env.DB.prepare(`UPDATE matches SET ${col}=?, ${col}_declined=0 WHERE id=?`).bind(String(salary), q.match_id).run();
  const m = await env.DB.prepare(`SELECT mt.salary_provider,mt.salary_customer,mt.pay_period,mt.provider_id,r.category_id FROM matches mt
    JOIN requests r ON r.id=mt.request_id WHERE mt.id=?`).bind(q.match_id).first();
  if (m) {
    const period = q.period || m.pay_period || 'one_time';
    if (period === 'monthly') {
      await env.DB.prepare(`UPDATE provider_categories SET ${col}=?,salary_period='monthly' WHERE provider_id=? AND category_id=?`)
        .bind(String(salary), m.provider_id, m.category_id).run();
    }
    if (m.salary_provider && m.salary_customer) {
      const a = Number(m.salary_provider), b = Number(m.salary_customer);
      if (a && b && Math.abs(a - b) / Math.max(a, b) > 0.1) {
        await env.DB.prepare('UPDATE matches SET needs_review=1 WHERE id=?').bind(q.match_id).run();
        if (period === 'monthly') await env.DB.prepare('UPDATE provider_categories SET needs_review=1 WHERE provider_id=? AND category_id=?')
          .bind(m.provider_id, m.category_id).run();
        await failLog(env, 'salary_mismatch', { psid, extra: { match_id: q.match_id, period } });
      }
    }
  }
  await env.STATE.delete('salaryask:' + psid);
  await send(env, psid, 'ধন্যবাদ, সম্পূর্ণ হয়েছে ও ' + word + 'ের তথ্য নোট করা হয়েছে।');
  return true;
}
// Customer confirms where the service actually happened -> provider places.
async function recordPlaceActual(env: Env, requestId: number, place: string) {
  await ensureFeatures(env);
  await env.DB.prepare('UPDATE requests SET place_actual=? WHERE id=?').bind(place, requestId).run();
  const m = await env.DB.prepare(`SELECT mt.provider_id,r.category_id FROM matches mt JOIN requests r ON r.id=mt.request_id
    WHERE mt.request_id=? AND mt.mobile_released_at IS NOT NULL ORDER BY mt.mobile_released_at DESC LIMIT 1`).bind(requestId).first();
  if (!m) return false;
  const pc = await env.DB.prepare('SELECT places FROM provider_categories WHERE provider_id=? AND category_id=?')
    .bind(m.provider_id, m.category_id).first();
  const places = parsePlaces(pc && pc.places);
  if (!places.includes(place)) places.push(place);
  await recordProviderPlaces(env, m.provider_id, [m.category_id], places);
  return true;
}
async function handlePlaceActualReply(env: Env, psid: string, text: string) {
  if (!env.STATE || !env.DB) return false;
  let q = null; try { q = JSON.parse(await env.STATE.get('placeactual:' + psid) || 'null'); } catch {}
  if (!q) return false;
  const places = parsePlaceAnswer(text, q.allowed || Object.keys(PLACE_BN));
  if (!places.length) return false;
  await recordPlaceActual(env, q.request_id, places[0]);
  await env.STATE.delete('placeactual:' + psid);
  await send(env, psid, 'ধন্যবাদ, সেবাটা কোথায় হয়েছে তা নোট করা হয়েছে।');
  return true;
}
// ---- AI waiting retries: keep-waiting message, retry every 20 min, max 3 ----
const WAITING_MSGS = ['I have received your message. Please wait a moment ...', 'Please wait for a while, your reply is being prepared ...', 'Please wait a little longer, we are sending your reply ...'];
const WAITING_MSG = WAITING_MSGS[0];
const WAITING_AFTER_MS = 15000; // strict code timer: waiting message if AI reply not ready in 15s
const FALLBACK_MSG = 'দুঃখিত, এই মুহূর্তে উত্তর দিতে একটু সমস্যা হচ্ছে। অনুগ্রহ করে আবার লিখুন — আপনি সেবা দিবেন নাকি সেবা নিবেন, আর কোন সেবা দরকার বা দেন, তা জানালেই আমরা সাহায্য করবো।';
const NON_TEXT_REPLY = 'টেক্সট ছাড়া অন্য কোনো তথ্য গ্রহণ করা হয় না। অনুগ্রহ করে লিখে মেসেজ পাঠান।';
const NON_TEXT_RETRY_MARKER = '\u0000NON_TEXT_REPLY'; // ai_retry marker: exact reply, no AI
// Waiting guarantee (Ira 2026-12-21): the 15s timer starts at message
// RECEIPT (enqueue), not inside handleTextAI before aiReply. It covers
// queue-lock wait, deterministic handlers, summary, aiReply and
// parse/category. If no successful outbound reached the user within 15s
// of their message, WAITING_MSG is sent once for that turn; send failure
// is fail-logged and retried. A real/deterministic reply sent in the
// window suppresses it (lastMessageSentAt check).
interface WaitingGuard { psid: string; receivedAt: number; waitingSent: boolean; attempts: number; timer: any; text?: string; stage: number; stopped: boolean; stoppedReason?: string; turns: Map<string, string>; awaitingRetry?: boolean; }
// ONE waiting sequence per user at a time: a coalesced queue burst
// shares a single waiting sequence instead of one timer per fragment.
// Each inbound fragment is tracked and completed when its batch reply
// is delivered; the sequence stops when no turn is left waiting.
const waitingGuards = new Map<string, WaitingGuard>();
function waitingAfterMs(env: Env) {
  const v = Number((env as any).WAITING_AFTER_MS);
  return v > 0 ? v : WAITING_AFTER_MS;
}
// Waiting sequence (Ira 2026-12-21 07:45 + 07:52 MST, confirmed): a
// waiting message EVERY 15 SECONDS until AI replies — 15s waiting1, 30s
// waiting2, 45s waiting3, then repeat waiting2/3 every 15s. Stops
// immediately on real reply/fallback delivery; on restriction 1893063
// the sequence stops with no extra attempts (cooldown + ai_retry + SMS).
// Cap 20 waiting sends (~5 min); fallback/retry ends it before that in
// practice. No timed fallback while AI still working (Ira rejected it).
const WAITING_MAX_SENDS = 20;
function completeWaitingTurn(psid: string, turnKey: string) {
  const guard = waitingGuards.get(psid);
  if (!guard) return;
  guard.turns.delete(turnKey);
  // All-model failure / send failure: handler finished but user has no
  // real reply yet, only waiting. Keep the every-15s sequence alive
  // (cap 20) until retry/fallback; completing the turn must not kill it.
  if (!guard.turns.size && guard.awaitingRetry && !guard.stopped) return;
  if (!guard.turns.size) {
    guard.stopped = true; guard.stoppedReason = 'done';
    if (guard.timer) clearTimeout(guard.timer);
    if (waitingGuards.get(psid) === guard) waitingGuards.delete(psid);
  }
}
function startWaitingGuard(env: Env, psid: string, receivedAt = Date.now(), text?: string, turnKey?: string): WaitingGuard {
  const key = turnKey || ('t' + receivedAt);
  const existing = waitingGuards.get(psid);
  if (existing && (!existing.stopped ||
      (existing.stoppedReason === 'restricted' && isSendRestricted(psid)))) {
    // Same user already has a waiting sequence (or is in restriction
    // cooldown): this inbound joins it, no second timer sequence.
    if (!existing.turns.has(key)) existing.turns.set(key, text || '');
    if (text) existing.text = text;
    return existing;
  }
  const guard: WaitingGuard = { psid, receivedAt, waitingSent: false, attempts: 0, timer: null, text,
    stage: 0, stopped: false, turns: new Map([[key, text || '']]) };
  waitingGuards.set(psid, guard);
  const base = waitingAfterMs(env);
  const scheduleStage = (stage: number) => {
    if (guard.stopped || stage >= WAITING_MAX_SENDS) { if (stage >= WAITING_MAX_SENDS) { guard.stopped = true; guard.stoppedReason = 'cap'; guard.awaitingRetry = false; } return; }
    const at = receivedAt + base * (stage + 1); // every 15s from receipt
    guard.timer = setTimeout(() => { fire(stage, 1).catch(() => {}); }, Math.max(0, at - Date.now()));
    if (guard.timer && guard.timer.unref) guard.timer.unref();
  };
  const fire = async (stage: number, attempt: number): Promise<void> => {
    if (guard.stopped || (!guard.turns.size && !guard.awaitingRetry)) return;
    // Real reply already delivered for this receipt: stop, no extra waiting.
    if ((lastRealMessageSentAt.get(psid) || 0) >= receivedAt) {
      guard.stopped = true; guard.stoppedReason = 'done'; guard.awaitingRetry = false;
      if (waitingGuards.get(psid) === guard) waitingGuards.delete(psid);
      return;
    }
    if (isSendRestricted(psid)) {
      // Restriction cooldown: waiting physically cannot send. Zero Graph
      // calls, no hammering; queue ONE merged retry for after cooldown.
      guard.stopped = true; guard.stoppedReason = 'restricted'; guard.awaitingRetry = false;
      const turnEntries = [...guard.turns.entries()];
      const queuedText = turnEntries.map(([, t]) => t).filter(Boolean).join('\n') || guard.text || '';
      if (queuedText) {
        try { await scheduleAiRetry(env, psid, queuedText,
          { nextAt: fbCooldownUntil(psid), turnKey: turnEntries[0]?.[0] }); } catch {}
      }
      try { await maybeSmsFallback(env, psid, guard.text || ''); } catch {}
      return;
    }
    if (stage < guard.stage) { scheduleStage(guard.stage); return; } // stage already sent (fast-failure path)
    guard.attempts++;
    const msg = WAITING_MSGS[stage === 0 ? 0 : (stage % 2 === 1 ? 1 : 2)]; // 1,2,3,2,3,...
    const sent = await send(env, psid, msg);
    if (sent && sent.ok) {
      guard.waitingSent = true; guard.stage = stage + 1;
      try { await appendSession(env, psid, 'assistant', msg); } catch {}
      scheduleStage(stage + 1);
      return;
    }
    await failLog(env, 'waiting_send', { psid, status: sent?.status || 0, error: 'waiting send failed attempt ' + guard.attempts });
    if ((sent as any)?.restricted) {
      // Restricted: stop sequence, NO extra attempts (worsens it). Queue
      // ONE retry for the whole coalesced burst (joined text, first
      // turn key so the batch handler dedupes against it) for after
      // the cooldown, and SMS-fallback if important + mobile known.
      guard.stopped = true; guard.stoppedReason = 'restricted';
      const turnEntries = [...guard.turns.entries()];
      if (turnEntries.length) {
        try { await scheduleAiRetry(env, psid, turnEntries.map(([, t]) => t).filter(Boolean).join('\n'),
          { nextAt: fbCooldownUntil(psid), turnKey: turnEntries[0][0] }); } catch {}
      }
      try { await maybeSmsFallback(env, psid, guard.text || ''); } catch {}
      return;
    }
    if (attempt < 3) {
      guard.timer = setTimeout(() => { fire(stage, attempt + 1).catch(() => {}); },
        attempt * Math.min(5000, base));
      if (guard.timer && guard.timer.unref) guard.timer.unref();
    } else scheduleStage(stage + 1);
  };
  scheduleStage(0);
  return guard;
}
function waitingGuardFor(env: Env, psid: string, receivedAt: number, text?: string, turnKey?: string): WaitingGuard {
  return startWaitingGuard(env, psid, receivedAt, text, turnKey);
}
async function scheduleAiRetry(env: Env, psid: string, text: string, opts?: { nextAt?: number; turnKey?: string }) {
  await ensureFeatures(env);
  // During a Messenger restriction the retry must wait out the cooldown.
  const nextAt = Math.max(opts?.nextAt || 0, fbCooldownUntil(psid), Date.now() + 20 * 60 * 1000);
  // Ira 2026-12-21: "Do one reply for all queued message" — ALL queued
  // messages for the same user merge into ONE pending retry row and
  // ONE reply after cooldown/retry, never one-by-one stale replies.
  // New text appends to the existing pending row (joined user
  // messages, regenerated as a single context-complete reply at retry
  // time); identical/already-included text is not duplicated.
  const existing = await env.DB.prepare(
    "SELECT id,text,next_at,attempts FROM ai_retry WHERE psid=? AND status='pending' ORDER BY id LIMIT 1")
    .bind(psid).first();
  if (existing) {
    const cur = String(existing.text || '');
    const merged = !text || cur === text || cur.split('\n').includes(text)
      ? cur : (cur ? cur + '\n' + text : text);
    // Keep the earlier due time (but never inside restriction cooldown).
    const due = Math.max(Math.min(Number(existing.next_at) || nextAt, nextAt), fbCooldownUntil(psid));
    await env.DB.prepare('UPDATE ai_retry SET text=?,next_at=? WHERE id=?')
      .bind(merged, due, existing.id).run();
    return existing.id;
  }
  const r = await env.DB.prepare("INSERT OR IGNORE INTO ai_retry(psid,text,attempts,next_at,status,created_at,turn_key) VALUES (?,?,0,?,'pending',?,?)")
    .bind(psid, text, nextAt, new Date().toISOString(), opts?.turnKey || null).run();
  if (r.meta && r.meta.last_row_id) return r.meta.last_row_id;
  // Insert ignored (turn_key race): merge into the row that won.
  const raced = await env.DB.prepare(
    "SELECT id FROM ai_retry WHERE psid=? AND status='pending' ORDER BY id LIMIT 1").bind(psid).first();
  return raced && raced.id;
}
async function processAiRetries(env: Env, nowMs = Date.now()) {
  if (!env.DB) return 0;
  await ensureFeatures(env);
  await loadFbRestriction(env);
  if (nowMs < fbHardRestrictionUntil) {
    // Hard restriction: push every pending MESSENGER retry to the
    // restriction end in ONE update; zero Graph calls. Telegram rows
    // (psid 'tg:%') are NOT pushed and keep processing below.
    await env.DB.prepare("UPDATE ai_retry SET next_at=? WHERE status='pending' AND next_at<? AND psid NOT LIKE 'tg:%'")
      .bind(fbHardRestrictionUntil, fbHardRestrictionUntil).run();
  }
  const dueRows = (await env.DB.prepare("SELECT * FROM ai_retry WHERE status='pending' AND next_at<=? ORDER BY id LIMIT 20")
    .bind(nowMs).all()).results || [];
  // Ira 2026-12-21: one reply for ALL queued messages per user. Legacy
  // multiple pending rows for a psid (pre-merge deploys) coalesce here:
  // every pending row for that user (due or not) joins into the oldest
  // row's text, the rest are marked superseded without sending, and a
  // single regenerated reply is sent. Different users stay separate.
  const rows: any[] = [];
  const seenPsid = new Set<string>();
  for (const due of dueRows) {
    if (seenPsid.has(due.psid)) continue;
    seenPsid.add(due.psid);
    const all = (await env.DB.prepare(
      "SELECT * FROM ai_retry WHERE psid=? AND status='pending' ORDER BY id").bind(due.psid).all()).results || [due];
    if (all.length > 1) {
      const survivor = all[0];
      const parts: string[] = [];
      for (const r of all) for (const part of String(r.text || '').split('\n'))
        if (part && !parts.includes(part)) parts.push(part);
      survivor.text = parts.join('\n');
      survivor.attempts = Math.max(...all.map(r => Number(r.attempts) || 0));
      survivor.send_attempts = Math.max(...all.map(r => Number(r.send_attempts) || 0));
      await env.DB.prepare('UPDATE ai_retry SET text=?,attempts=?,send_attempts=? WHERE id=?')
        .bind(survivor.text, survivor.attempts, survivor.send_attempts, survivor.id).run();
      for (const r of all.slice(1))
        await env.DB.prepare("UPDATE ai_retry SET status='superseded' WHERE id=?").bind(r.id).run();
      rows.push(survivor);
    } else rows.push(due);
  }
  let n = 0;
  // Send failure must never mark a reply/fallback delivered: keep the row
  // pending with backoff (5/10/20 min, no hammering) until it actually
  // sends, the 24h window expires to SMS, or SMS is impossible.
  const rescheduleSendFail = async (r: any, what: string) => {
    const sendAttempts = Number(r.send_attempts || 0) + 1;
    const backoff = Math.min(20, 5 * Math.pow(2, sendAttempts - 1)) * 60 * 1000;
    await failLog(env, 'ai_retry_send', { psid: r.psid, error: what + ' send failed, attempt ' + sendAttempts });
    // Restricted: next attempt only after the cooldown, never 5-min hammering.
    const nextAt = Math.max(nowMs + backoff, fbCooldownUntil(r.psid));
    await env.DB.prepare('UPDATE ai_retry SET send_attempts=?,next_at=? WHERE id=?')
      .bind(sendAttempts, nextAt, r.id).run();
  };
  for (const r of rows) {
    if (isSendRestricted(r.psid)) {
      await env.DB.prepare('UPDATE ai_retry SET next_at=? WHERE id=?')
        .bind(fbCooldownUntil(r.psid), r.id).run();
      continue;
    }
    const last = await lastInboundAt(env, r.psid);
    if (last && nowMs - last > 24 * 60 * 60 * 1000) {
      const res = await sendSmart(env, r.psid, isTelegramPsid(r.psid) ? 'আপনার আগের মেসেজের উত্তর দিতে দেরি হয়েছে। অনুগ্রহ করে আবার মেসেজ করুন, আমরা সাহায্য করবো।' : messengerReferralText(r.psid));
      if (res && res.ok) {
        await env.DB.prepare("UPDATE ai_retry SET status='expired' WHERE id=?").bind(r.id).run(); n++;
      } else if (res && res.via === 'sms') {
        // No mobile / SMS impossible: cannot deliver; log and close.
        await failLog(env, 'ai_retry_expired', { psid: r.psid, error: 'outside 24h and SMS undeliverable' });
        await env.DB.prepare("UPDATE ai_retry SET status='expired' WHERE id=?").bind(r.id).run(); n++;
      } else await rescheduleSendFail(r, 'expired-notice');
      continue;
    }
    // Final fallback due (3 AI attempts used): deliver FALLBACK_MSG, and
    // keep retrying delivery (not AI) until it actually sends.
    if (Number(r.attempts) >= 3) {
      const fbMsg = isTelegramPsid(r.psid) ? FALLBACK_MSG : messengerReferralText(r.psid);
      const sent = await send(env, r.psid, fbMsg);
      if (sent && sent.ok) {
        await appendSession(env, r.psid, 'assistant', fbMsg);
        await env.DB.prepare("UPDATE ai_retry SET status='fallback' WHERE id=?").bind(r.id).run(); n++;
      } else await rescheduleSendFail(r, 'fallback');
      continue;
    }
    // Non-text queued during restriction: exact deterministic reply only,
    // AI must never process it (Ira 2026-12-21). Mixed merged text: strip
    // marker, AI processes only the real written text.
    const retryText = String(r.text || '').split('\n').filter((l: string) => l !== NON_TEXT_RETRY_MARKER).join('\n');
    if (!retryText.trim()) {
      const sent = await send(env, r.psid, NON_TEXT_REPLY);
      if (sent && sent.ok) {
        await appendSession(env, r.psid, 'assistant', NON_TEXT_REPLY);
        await env.DB.prepare("UPDATE ai_retry SET status='done' WHERE id=?").bind(r.id).run(); n++;
      } else await rescheduleSendFail(r, 'nontext-reply');
      continue;
    }
    let history: any[] = [], summary = '', session = null;
    if (env.STATE) {
      try { history = JSON.parse(await env.STATE.get('hist:' + r.psid) || '[]'); } catch {}
      summary = await env.STATE.get('summary:' + r.psid) || '';
      try { session = JSON.parse(await env.STATE.get('session:' + r.psid) || 'null'); } catch {}
    }
    const retryHistory = [...history, { role: 'user', content: retryText }];
    const reply = isTelegramPsid(r.psid)
      ? await aiReply(env, r.psid, retryText, { history: retryHistory, session, summary, typingCallbacks: typingPhaseCallbacks(env, r.psid) })
      : messengerReferralText(r.psid);
    if (reply) {
      const clean = stripMarkdown(reply);
      const sent = await send(env, r.psid, clean);
      stopTypingGuard(r.psid); // final reply sent (or restriction): no more refresh
      if (sent && sent.ok) {
        await appendSession(env, r.psid, 'assistant', clean);
        await env.DB.prepare("UPDATE ai_retry SET status='done' WHERE id=?").bind(r.id).run(); n++;
      } else await rescheduleSendFail(r, 'retry-reply');
    } else if (Number(r.attempts) + 1 >= 3) {
      const sent = await send(env, r.psid, FALLBACK_MSG);
      if (sent && sent.ok) {
        await appendSession(env, r.psid, 'assistant', FALLBACK_MSG);
        await env.DB.prepare("UPDATE ai_retry SET status='fallback',attempts=? WHERE id=?").bind(Number(r.attempts) + 1, r.id).run(); n++;
      } else {
        await env.DB.prepare('UPDATE ai_retry SET attempts=? WHERE id=?').bind(Number(r.attempts) + 1, r.id).run();
        await rescheduleSendFail(r, 'fallback');
      }
    } else {
      const waitingMsg = WAITING_MSGS[Math.min(Number(r.attempts) + 1, WAITING_MSGS.length - 1)];
      const sent = await send(env, r.psid, waitingMsg);
      if (sent && sent.ok) await appendSession(env, r.psid, 'assistant', waitingMsg);
      else await failLog(env, 'ai_retry_send', { psid: r.psid, error: 'waiting send failed' });
      await env.DB.prepare('UPDATE ai_retry SET attempts=?,next_at=? WHERE id=?')
        .bind(Number(r.attempts) + 1, nowMs + 20 * 60 * 1000, r.id).run();
    }
  }
  return n;
}
async function gotJobFollowUp(env: Env) {
  if (!env.DB) return 0;
  await payFollowUp(env); // salary/fee ask at/after 24h, one 72h follow-up
  await ensureFeatures(env); await ensureMatches(env);
  const rows = (await env.DB.prepare(`SELECT mt.id,mt.mobile_released_at,mt.job_asked_at FROM matches mt
    JOIN requests r ON r.id=mt.request_id JOIN provider_categories pc ON pc.provider_id=mt.provider_id AND pc.category_id=r.category_id
    WHERE r.status='accepted' AND mt.mobile_released_at IS NOT NULL
      AND (pc.service_type='job' OR r.service_type='job')`).all()).results || [];
  let n = 0; const now = Date.now();
  for (const m of rows) {
    const ageH = (now - new Date(m.mobile_released_at).getTime()) / 3600000;
    if (ageH < 24) continue;
    const bucket = ageH >= 168 ? 3 : (ageH >= 72 ? 2 : 1);
    const key = 'jobask:' + m.id + ':' + bucket;
    if (env.STATE && await env.STATE.get(key)) continue;
    if (env.STATE) await env.STATE.put(key, '1', { expirationTtl: 86400 * 30 });
    if (await askGotJob(env, m.id)) n++;
  }
  return n;
}

// Escalation (Ira 2026-12-18): urgent 5 min, normal 15 min no-response -> inform customer + next providers.
const urgentCache = new Map<string, boolean>();
async function isUrgentAI(env: Env, t: unknown){ const key=String(t||'').slice(0,200); if(urgentCache.has(key)) return urgentCache.get(key);
  let v; if(/জরুরি|urgent|এখনই|আজকেই/i.test(key)) v=true;
  else { const o=await callAI(env,[{role:'system',content:'Reply only yes or no: is this service request urgent?'},{role:'user',content:key}]); v=/^\s*yes/i.test(String(o||'')); }
  if(urgentCache.size>500) urgentCache.clear(); urgentCache.set(key,v); return v; }

async function callFollowUp(env: Env){
 if(!env.DB) return 0; await ensureMatches(env);
 const rows=await env.DB.prepare(`SELECT mt.id,mt.request_id,mt.mobile_released_at,mt.provider_called_at,mt.customer_confirmed_call_at,mt.call_hold_at,mt.call_hold_reminded_at,mt.number_hold_at,mt.number_hold_reminded_at,r.details,r.urgency,p.psid AS provider_psid,c.psid AS customer_psid FROM matches mt JOIN providers p ON p.id=mt.provider_id JOIN requests r ON r.id=mt.request_id JOIN customers c ON c.id=r.customer_id WHERE r.status='accepted' AND mt.mobile_released_at IS NOT NULL AND (mt.provider_called_at IS NULL OR mt.customer_confirmed_call_at IS NULL OR mt.call_hold_at IS NOT NULL OR mt.number_hold_at IS NOT NULL)`).all();
 let n=0; const now=Date.now();
 for(const m of (rows.results||[])){
  // Number hold: same rule, reminder halfway, switch only on expiry.
  if(m.number_hold_at && !m.customer_confirmed_call_at){
    const holdAge=(now-new Date(m.number_hold_at).getTime())/60000;
    const holdLimit=(m.urgency==='urgent'||await isUrgentAI(env,m.details))?CALL_HOLD_TIMEOUT_MIN.urgent:CALL_HOLD_TIMEOUT_MIN.normal;
    if(holdAge>=holdLimit){
      await switchNoCall(env,m,m.customer_psid,'দুঃখিত, আপনার মোবাইল নম্বর সম্পর্কে উত্তর পাওয়া যায়নি, তাই আমরা অন্য প্রোভাইডারদের কাছে প্রস্তাব পাঠাচ্ছি। কেউ রাজি হলেই আপনাকে জানাবো।');
      n++; continue;
    }
    if(holdAge>=holdLimit/2 && !m.number_hold_reminded_at){
      await env.DB.prepare("UPDATE matches SET number_hold_reminded_at=? WHERE id=?").bind(new Date(now).toISOString(),m.id).run();
      if(m.customer_psid) await sendSmart(env,m.customer_psid,'মনে করিয়ে দিচ্ছি: প্রোভাইডার জানিয়েছেন আপনার মোবাইল নম্বরটি বন্ধ/ভুল বলছে। নম্বর ঠিক থাকলে লিখুন: নম্বর ঠিক আছে। নতুন নম্বর থাকলে সেটি পাঠান। উত্তর না পেলে অন্য প্রোভাইডারের কাছে প্রস্তাব পাঠানো হবে।');
      n++;
    }
    continue;
  }
  // Call hold: customer has not answered yet => reminder once at
  // halfway, switch ONLY after documented timeout expiry.
  if(m.call_hold_at && !m.customer_confirmed_call_at){
    const holdAge=(now-new Date(m.call_hold_at).getTime())/60000;
    const holdLimit=(m.urgency==='urgent'||await isUrgentAI(env,m.details))?CALL_HOLD_TIMEOUT_MIN.urgent:CALL_HOLD_TIMEOUT_MIN.normal;
    if(holdAge>=holdLimit){
      await switchNoCall(env,m,m.customer_psid,'দুঃখিত, প্রোভাইডারের কল সম্পর্কে আপনার উত্তর পাওয়া যায়নি, তাই আমরা অন্য প্রোভাইডারদের কাছে প্রস্তাব পাঠাচ্ছি। কেউ রাজি হলেই আপনাকে জানাবো।');
      n++; continue;
    }
    if(holdAge>=holdLimit/2 && !m.call_hold_reminded_at){
      await env.DB.prepare("UPDATE matches SET call_hold_reminded_at=? WHERE id=?").bind(new Date(now).toISOString(),m.id).run();
      if(m.customer_psid) await sendSmart(env,m.customer_psid,'মনে করিয়ে দিচ্ছি: প্রোভাইডার জানিয়েছেন তিনি কল করেছিলেন কিন্তু আপনি ধরেননি। কলটি কি এসেছিল? জানাবেন: কল এসেছিল ধরতে পারিনি / কোনো কল আসেনি / কথা হয়েছে। উত্তর না পেলে অন্য প্রোভাইডারের কাছে প্রস্তাব পাঠানো হবে।');
      n++;
    }
    continue;
  }
  const age=(now-new Date(m.mobile_released_at).getTime())/60000; if(age<5) continue;
  const limit=(m.urgency==='urgent'||await isUrgentAI(env,m.details))?5:15; if(age<limit) continue;
  const key='callask:'+m.id;
  if(env.STATE && await env.STATE.get(key)) {
    // Asked both sides, still no call confirmation after another limit:
    // switch to next provider (never switch merely because customer asked).
    if(age < limit*2 || m.customer_confirmed_call_at) continue;
    const skey='callswitch:'+m.id; if(await env.STATE.get(skey)) continue;
    await env.STATE.put(skey,'1',{expirationTtl:86400*7});
    await env.DB.prepare("UPDATE matches SET provider_response='no_call' WHERE id=?").bind(m.id).run();
    await env.DB.prepare("UPDATE requests SET status='informed',updated_at=? WHERE id=? AND status='accepted'").bind(new Date().toISOString(),m.request_id).run();
    const notified=await notifyProvidersForRequest(env,m.request_id,1);
    if(!notified){
      await env.DB.prepare("UPDATE requests SET status='accepted',updated_at=? WHERE id=?").bind(new Date().toISOString(),m.request_id).run();
      if(m.provider_psid) await sendSmart(env,m.provider_psid,'কাস্টমার এখনো আপনার কল পাননি বলে নিশ্চিত করা যায়নি। অন্য প্রোভাইডার পাওয়া যায়নি, অনুগ্রহ করে এখনই কাস্টমারকে কল করে এখানে জানাবেন।');
    } else if(m.customer_psid) await sendSmart(env,m.customer_psid,'দুঃখিত, আগের প্রোভাইডারের কল নিশ্চিত করা যায়নি। আমরা অন্য প্রোভাইডারের কাছে প্রস্তাব পাঠাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।');
    n++; continue;
  }
  if(env.STATE) await env.STATE.put(key,'1',{expirationTtl:86400*7});
  if(!m.provider_called_at && m.provider_psid) await sendSmart(env,m.provider_psid,'আপনি কি কাস্টমারকে কল করেছেন? জানাবেন।');
  if(!m.customer_confirmed_call_at && m.customer_psid) await sendSmart(env,m.customer_psid,'প্রোভাইডার কি আপনাকে কল করেছেন? জানাবেন।');
  n++;
 }
 return n;
}

// Auto-cancel (Ira 2026-12-29): urgent request still open/informed
// after 24h, normal after 48h => cancel, tell customer in Bangla,
// retire/delete provider proposals + scrub sessions. Accepted
// requests are never auto-cancelled. Customer may reopen any time
// with a new message/request. Atomic status update = duplicate
// scheduled runs are safe (only the run that flips status notifies).
const AUTO_CANCEL_VARIANTS = [
  'দুঃখিত, এখনো কোনো সেবাদাতা পাওয়া যায়নি, তাই আপনার এই অনুরোধটি বন্ধ করা হচ্ছে। সেবা দরকার হলে আবার মেসেজ করুন, নতুন করে চেষ্টা করা হবে।',
  'আপনার অনুরোধের জন্য এখনো সেবাদাতা পাওয়া যায়নি বলে অনুরোধটি বন্ধ করা হচ্ছে। দরকার হলে আবার মেসেজ করুন, আমরা নতুন করে খুঁজবো।',
  'দুঃখিত, এই অনুরোধে এখনো সেবাদাতা পাওয়া যায়নি, তাই এটি বন্ধ করা হচ্ছে। সেবা লাগলে আবার মেসেজ পাঠান।',
];
let autoCancelCounter = 0;
async function autoCancelStale(env: Env, nowMs = Date.now()) {
  if (!env.DB) return 0;
  await ensureMatches(env);
  const reqs = (await env.DB.prepare(
    "SELECT r.id,r.details,r.urgency,r.created_at,c.psid FROM requests r JOIN customers c ON c.id=r.customer_id WHERE r.status IN ('open','informed')"
  ).all()).results || [];
  let n = 0;
  for (const r of reqs) {
    const ageH = (nowMs - new Date(r.created_at).getTime()) / 3600000;
    const urgent = r.urgency === 'urgent' || /জরুরি|urgent/i.test(String(r.details || ''));
    if (ageH < (urgent ? 24 : 48)) continue;
    const upd = await env.DB.prepare(
      "UPDATE requests SET status='cancelled', updated_at=? WHERE id=? AND status IN ('open','informed')"
    ).bind(new Date(nowMs).toISOString(), r.id).run();
    if (!upd.meta || upd.meta.changes === 0) continue; // already handled
    await env.DB.prepare("UPDATE matches SET provider_response='expired' WHERE request_id=? AND provider_response IS NULL AND mobile_released_at IS NULL").bind(r.id).run();
    await retireProposalMessages(env, r.id, { note: 'সময় শেষ হওয়ায় এই কাজের অনুরোধটি বন্ধ করা হয়েছে। পরের কাজ এলে জানানো হবে।' });
    if (r.psid) await sendSmart(env, r.psid, AUTO_CANCEL_VARIANTS[(autoCancelCounter++) % AUTO_CANCEL_VARIANTS.length]);
    n++;
  }
  return n;
}
async function escalateStale(env: Env){
 if(!env.DB) return 0; await ensureMatches(env); await autoCancelStale(env);
 const reqs=await env.DB.prepare("SELECT r.id,r.category_id,r.district,r.details,r.urgency,r.created_at,c.psid FROM requests r JOIN customers c ON c.id=r.customer_id WHERE r.status IN ('open','informed')").all();
 let n=0; const now=Date.now();
 for(const r of (reqs.results||[])){
  const age=(now-new Date(r.created_at).getTime())/60000; if(age<5) continue; const limit=(r.urgency==='urgent'||await isUrgentAI(env,r.details))?5:15;
  if(age<limit) continue;
  // At most 3 updates: at the limit, then ~1 hour, then ~6 hours. Never repeat every 5 minutes.
  const bucket=age>=360?3:(age>=60?2:1);
  const key='esc:'+r.id+':'+bucket;
  if(env.STATE && await env.STATE.get(key)) continue;
  if(env.STATE) await env.STATE.put(key,'1',{expirationTtl:86400*7});
  const prevMatches=(await env.DB.prepare("SELECT id FROM matches WHERE request_id=? AND provider_response IS NULL AND mobile_released_at IS NULL").bind(r.id).all()).results||[];
  const notified=await notifyProvidersForRequest(env,r.id);
  if(notified>0){ for(const pm of prevMatches){ await env.DB.prepare("UPDATE matches SET provider_response='expired' WHERE id=? AND provider_response IS NULL").bind(pm.id).run();
    await retireProposalMessages(env,r.id,{onlyMatchId:pm.id,note:'সময় শেষ হওয়ায় এই কাজের প্রস্তাবটি অন্য প্রোভাইডারের কাছে পাঠানো হয়েছে। পরের কাজ এলে জানানো হবে।'}); } }
  let cellProviders=0;
  try{ const pc=await env.DB.prepare('SELECT COUNT(*) AS n FROM providers p JOIN provider_categories pc ON pc.provider_id=p.id WHERE pc.category_id=? AND pc.district=? AND p.status=\'active\'').bind(r.category_id,r.district).first(); cellProviders=pc?pc.n:0; }catch{}
  if(r.psid) await sendSmart(env,r.psid, cellProviders>0
    ? 'আপডেট: এখনো কোনো প্রোভাইডার নিশ্চিত করেননি। আমরা কাছের প্রোভাইডারদের জানাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।'
    : 'আপডেট: দুঃখিত, আপনার এলাকায় এই সেবার কোনো সেবাদাতা এখনো পাওয়া যায়নি। আপনার তথ্য সংরক্ষিত আছে, উপযুক্ত সেবাদাতা পেলেই আমরা আপনাকে জানাবো।');
  n++;
 }
 return n;
}
async function insertLeadD1(env: Env, lead: Row, parsed?: Row): Promise<Row> {
  if (!env.DB) return { status: 'no_db' };
  await ensureFeatures(env);
  const p = parsed || await aiParseLead(env, lead.full_info, lead.role, lead.mobile);
  // Fill parser-missed fields from chat-stated text only (never invent).
  const det = extractKnownFields(lead.full_info);
  for (const k of ['experience', 'service_area', 'note']) if (!p[k] && det[k]) p[k] = det[k];
  lead.mobile = '0' + normMobile(lead.mobile).slice(3); // 8801XXXXXXXXX -> 01XXXXXXXXX
  if (p && !p.mobile) p.mobile = lead.mobile;
  const validMobile = /^01[3-9]\d{8}$/.test(String(lead.mobile||''));
  if (p.role === 'customer' && !p.address && p.area && p.upazila && p.district)
    p.address = [p.area, p.upazila, p.district].join(', ');
  // Customer may register without naming a service (Ira 2026-12-29);
  // provider service stays compulsory. Service only gates a request.
  const clear = (p.role === 'provider' || p.role === 'customer') && validMobile && p.name && (p.role === 'customer' || p.service) && p.district && p.upazila && p.area && (p.role !== 'customer' || p.address);
  let status = clear ? 'imported' : 'needs_review';
  let reason = clear ? null : [!validMobile && 'bad_mobile', !p.name && 'no_name', p.role==='provider' && !p.service && 'no_service', !p.district && 'no_district', !p.upazila && 'no_thana', !p.area && 'no_area', p.role==='customer' && !p.address && 'no_address', !(p.role==='provider'||p.role==='customer') && 'unknown_role'].filter(Boolean).join(',');
  // Mandatory address/area gate (Ira 2026-12-30): central safety net
  // for every insert path (normal, OTP completion, admin reprocess).
  // An existing user's unchanged district+thana+area (and unchanged
  // service_area) is not re-searched or blocked; a new/changed
  // unverified place is staged needs_review and never overwrites the
  // existing registration, imports, or creates a request.
  let addressCheck: Row | null = null;
  {
    const tbl0 = p.role === 'provider' ? 'providers' : (p.role === 'customer' ? 'customers' : null);
    let ex0: Row | null = null;
    if (tbl0 && validMobile) {
      try { ex0 = await env.DB.prepare(`SELECT id,district,upazila,area${tbl0 === 'providers' ? ',service_area' : ''} FROM ${tbl0} WHERE mobile=?`)
        .bind('0' + normMobile(lead.mobile).slice(3)).first(); } catch {}
    }
    const sameTriple = !!(ex0 && p.district && p.upazila && p.area &&
      normalizePlace(ex0.district) === normalizePlace(p.district) &&
      normalizePlace(ex0.upazila) === normalizePlace(p.upazila) &&
      normalizePlace(ex0.area) === normalizePlace(p.area));
    if (p.district && p.upazila && p.area && !sameTriple)
      addressCheck = await verifyRegistrationAddress(env, p).catch(() => ({ ok: false, status: 'unverified', source: 'verify_error', district: p.district, thana: p.upazila, area: p.area }));
    if ((!addressCheck || addressCheck.ok) && p.role === 'provider' && p.service_area &&
        !(ex0 && normalizePlace(ex0.service_area) === normalizePlace(p.service_area))) {
      const svcCheck = await verifyServiceArea(env, p).catch(() => null);
      if (svcCheck && !svcCheck.ok) addressCheck = svcCheck;
      else if (svcCheck && !addressCheck) addressCheck = svcCheck;
    }
    if (addressCheck && !addressCheck.ok) {
      status = 'needs_review';
      reason = addressCheck.status === 'mismatch' ? 'address_mismatch'
        : addressCheck.context === 'service_area' ? 'service_area_unverified' : 'area_unverified';
      p.address_check = addressCheck;
      const prev = await env.DB.prepare('SELECT status FROM lead_staging WHERE kv_key=?').bind(lead.key).first().catch(() => null);
      if (prev && prev.status !== 'imported')
        await env.DB.prepare('DELETE FROM lead_staging WHERE kv_key=?').bind(lead.key).run().catch(() => {});
      if (!prev || prev.status !== 'imported')
        await env.DB.prepare('INSERT OR IGNORE INTO lead_staging(kv_key,psid,role,mobile,full_info,at,status,parsed,reason) VALUES (?,?,?,?,?,?,?,?,?)')
          .bind(lead.key, lead.psid, p.role, lead.mobile, lead.full_info, lead.at, 'needs_review', JSON.stringify(p), reason).run().catch(() => {});
      return { status: 'needs_review', reason, address_check: addressCheck };
    }
    if (addressCheck) p.address_check = addressCheck;
  }
  // Later messages must update an existing registration (experience /
  // service_area / note / service_type), duplicate-checked by mobile,
  // filling/updating only with non-null chat-stated values.
  try {
    const tbl = p.role === 'provider' ? 'providers' : (p.role === 'customer' ? 'customers' : null);
    if (tbl && validMobile) {
      const exRow = await env.DB.prepare(`SELECT id FROM ${tbl} WHERE mobile=?`).bind('0' + normMobile(lead.mobile).slice(3)).first();
      if (exRow) {
        if (tbl === 'providers') {
          await env.DB.prepare(`UPDATE providers SET psid=COALESCE(?,psid),
            service_area=COALESCE(?,service_area), experience=COALESCE(?,experience),
            note=COALESCE(?,note), service_type=COALESCE(?,service_type),
            upazila=COALESCE(?,upazila), area=COALESCE(?,area),
            mobile_confirmed=GREATEST(mobile_confirmed,?),
            otp_bypass=GREATEST(COALESCE(otp_bypass,0),?), updated_at=? WHERE id=?`)
            .bind(lead.psid || null, p.service_area || null, p.experience || null, p.note || null,
              (p.service_type === 'individual' ? 'own_work' : p.service_type) || null,
              p.upazila || null, p.area || null, lead.verified ? 1 : 0, lead.otp_bypass ? 1 : 0, lead.at, exRow.id).run();
        } else {
          await env.DB.prepare('UPDATE customers SET psid=COALESCE(?,psid), note=COALESCE(?,note), upazila=COALESCE(?,upazila), area=COALESCE(?,area), otp_bypass=GREATEST(COALESCE(otp_bypass,0),?), updated_at=? WHERE id=?')
            .bind(lead.psid || null, p.note || null, p.upazila || null, p.area || null, lead.otp_bypass ? 1 : 0, lead.at, exRow.id).run();
        }
      }
    }
  } catch (e: any) { console.log('lead field-fill fail', e.message); }
  const prevStage = await env.DB.prepare('SELECT status FROM lead_staging WHERE kv_key=?').bind(lead.key).first();
  // allow re-parse to update missing fields
  if (prevStage && !clear) return { status: 'duplicate' };
  if (prevStage) await env.DB.prepare('DELETE FROM lead_staging WHERE kv_key=?').bind(lead.key).run();
  const ins = await env.DB.prepare('INSERT OR IGNORE INTO lead_staging(kv_key,psid,role,mobile,full_info,at,status,parsed,reason) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(lead.key, lead.psid, p.role, lead.mobile, lead.full_info, lead.at, status, JSON.stringify(p), reason).run();
  if (!ins.meta || ins.meta.changes === 0) return { status: 'duplicate' };
  if (!clear) return { status };
  const table = p.role === 'provider' ? 'providers' : 'customers';
  const extra = p.role === 'provider' ? ',service_area,experience,mobile_confirmed,status,note,service_type,otp_bypass' : ',note,otp_bypass';
  const vals = [lead.psid, p.name, p.mobile, p.address, p.district, p.upazila, p.area, lead.at, lead.at];
  if (p.role === 'provider') vals.push(p.service_area, p.experience||null, lead.verified?1:0, 'active', p.note||null, (p.service_type==='individual'?'own_work':p.service_type)||null, lead.otp_bypass?1:0); else vals.push(p.note||null, lead.otp_bypass?1:0);
  const r = await env.DB.prepare(`INSERT INTO ${table}(psid,name,mobile,address,district,upazila,area,created_at,updated_at${extra}) VALUES (${vals.map(()=>'?').join(',')}) ON CONFLICT(mobile) DO UPDATE SET psid=COALESCE(excluded.psid,${table}.psid),name=excluded.name,address=COALESCE(excluded.address,${table}.address),district=excluded.district,upazila=COALESCE(excluded.upazila,${table}.upazila),area=COALESCE(excluded.area,${table}.area),updated_at=excluded.updated_at${p.role==='provider'?',service_area=COALESCE(excluded.service_area,'+table+'.service_area),experience=COALESCE(excluded.experience,'+table+'.experience),note=COALESCE(excluded.note,'+table+'.note),service_type=COALESCE(excluded.service_type,'+table+'.service_type),mobile_confirmed=GREATEST('+table+'.mobile_confirmed,excluded.mobile_confirmed),otp_bypass=GREATEST(COALESCE('+table+'.otp_bypass,0),excluded.otp_bypass),status=CASE WHEN excluded.mobile_confirmed=1 OR excluded.otp_bypass=1 THEN \'active\' ELSE '+table+'.status END,cancelled_at=CASE WHEN excluded.mobile_confirmed=1 OR excluded.otp_bypass=1 THEN NULL ELSE '+table+'.cancelled_at END,notifications_enabled=CASE WHEN excluded.mobile_confirmed=1 OR excluded.otp_bypass=1 THEN 1 ELSE '+table+'.notifications_enabled END':',note=COALESCE(excluded.note,'+table+'.note),otp_bypass=GREATEST(COALESCE('+table+'.otp_bypass,0),excluded.otp_bypass),status=\'active\',cancelled_at=NULL,notifications_enabled=1'}`).bind(...vals).run();
  let rowId = r.meta && r.meta.last_row_id;
  if (!rowId || (r.meta && r.meta.changes === 0)) {
    const ex = await env.DB.prepare(`SELECT id FROM ${table} WHERE mobile=?`).bind(p.mobile).first();
    rowId = ex && ex.id;
  }
  const hay = ((p.service || '') + '\n' + lead.full_info).toLowerCase();
  const cats = p.service ? await env.DB.prepare('SELECT id,name_bn,name_en FROM categories WHERE active=1').all() : { results: [] };
  // Deterministic category match first (exact service name in chat);
  // AI category call only when ambiguous/none — saves a full AI traversal.
  let catList: any[] = [];
  if (Array.isArray(p.category_ids) && p.category_ids.length)
    catList = (cats.results || []).filter((c: any) => p.category_ids.includes(c.id));
  if (!catList.length) {
    const svc = String(p.service || '').toLowerCase();
    catList = (cats.results || []).filter((c: any) =>
      (c.name_bn && svc.includes(String(c.name_bn).toLowerCase())) ||
      (c.name_en && svc.includes(String(c.name_en).toLowerCase())));
  }
  if (!catList.length && p.service) catList = await aiCategory(env, cats.results || [], hay);
  const cat = catList[0]||null;
  let notified = 0; let requestId = null;
  let providerPlaces: string[] = parsePlaces(p.places);
  if (!providerPlaces.length && p.role === 'provider') providerPlaces = guessPlaces(lead.full_info);
  if (cat && rowId && p.role === 'provider') {
    for(const cc of catList) {
      const allowed = (CATEGORY_PLACES[cc.id] || 'H').split('');
      const places = providerPlaces.filter(x => allowed.includes(x));
      await env.DB.prepare(`INSERT INTO provider_categories(provider_id,category_id,district,service_type,places,places_known)
        VALUES (?,?,?,?,?,?) ON CONFLICT(provider_id,category_id,district) DO UPDATE SET
        service_type=COALESCE(EXCLUDED.service_type,provider_categories.service_type),
        places=CASE WHEN EXCLUDED.places_known=1 THEN EXCLUDED.places ELSE provider_categories.places END,
        places_known=GREATEST(provider_categories.places_known,EXCLUDED.places_known)`)
        .bind(rowId, cc.id, p.district, (p.service_type==='individual'?'own_work':p.service_type)||null,
          places.length ? JSON.stringify(places) : null, places.length ? 1 : 0).run();
    }
    // Tell this provider about matching open customer requests already waiting.
    const open = await env.DB.prepare("SELECT id FROM requests WHERE category_id=? AND district=? AND status IN ('open','informed') ORDER BY id LIMIT 10")
      .bind(cat.id, p.district).all();
    for (const r of (open.results || [])) { try { notified += await notifyProvidersForRequest(env, r.id); } catch (e: any) { console.log('notify open fail', e.message); } }
  }
  if (cat && rowId && p.role === 'customer') {
    const existingReq = await env.DB.prepare("SELECT id FROM requests WHERE customer_id=? AND category_id=? AND district=? AND status IN ('open','informed','accepted') ORDER BY id DESC LIMIT 1").bind(rowId, cat.id, p.district).first();
    if (existingReq) return { status, id: rowId, category_id: cat.id, request_id: existingReq.id, notified: 0, duplicate_request: true };
    const reqPlace = (p.place && 'HSOFREN'.includes(String(p.place).toUpperCase()))
      ? String(p.place).toUpperCase() : (CATEGORY_PLACES[cat.id] || 'H')[0];
    const details = [p.service, p.note].filter(Boolean).join(' — ').replace(/(?:\+?880|0)1[3-9]\d{8}/g, '').slice(0, 500);
    const rr = await env.DB.prepare("INSERT OR IGNORE INTO requests(customer_id,category_id,district,details,status,source_lead_key,created_at,updated_at,place,service_type,urgency) VALUES (?,?,?,?,'open',?,?,?,?,?,?)")
      .bind(rowId, cat.id, p.district, details, lead.key, lead.at, lead.at, reqPlace,
        (p.service_type==='individual'?'own_work':p.service_type)||null, p.urgent ? 'urgent' : null).run();
    requestId = rr.meta && rr.meta.last_row_id;
    if (!requestId || (rr.meta && rr.meta.changes === 0)) {
      const ex = await env.DB.prepare('SELECT id FROM requests WHERE source_lead_key=?').bind(lead.key).first();
      requestId = ex && ex.id;
    }
    // Matched provider(s) must actually be messaged, not only recorded.
    try { notified = await notifyProvidersForRequest(env, requestId); } catch (e: any) { console.log('notify providers fail', e.message); }
  }
  if (env.STATE && lead.psid) { try { await env.STATE.delete('notify_off:' + lead.psid); } catch {} }
  if (isTelegramPsid(lead.psid)) await setTgKeyboardState(env, lead.psid, 'done');
  return { status, address_check: addressCheck || undefined, id: rowId, category_id: cat ? cat.id : null, category_ids: catList.map((c: any) => c.id), request_id: requestId, notified, places_known: providerPlaces.length > 0, places: providerPlaces, mobile_confirmed: !!lead.verified, otp_bypass: !!lead.otp_bypass };
}
export const __test = { handleCallConfirmation, CALL_HOLD_TIMEOUT_MIN, callHoldAsk, numberHoldAsk, numberOkRetryMsg, callMissedRetryMsg, startNumberChangeOtp, applyNumberChange, handleNumberChangeRequest, handleNumberChangeOtpReply, handleContactNumberChange, handlePrivacyRequest, handleRegistrationCancel, handleCancelRequest, missingEssentialInfo, numberedMissingMsg, sendMissingOnce, callFollowUp, insertLeadD1, notifyProvidersForRequest, handleProviderAccept, handleJobDecision, acceptProviderMessage, acceptCustomerMessage, ensureAcceptUpdateLine, ACCEPT_UPDATE_LINES, autoCancelStale, parseJobButton, jobButtonData, jobTelegramMarkup, jobQuickReplies, retireProposalMessages, scrubProposalFromSession, handleTextAI, escalateStale, ensureFeatures, askGotJob, handleGotJobReply, handleSalaryReply, markPayConfirmed, askPayBothSides, payFollowUp, payAskMsg, PAY_ASK_AFTER_MS, parseExpectedFollowupAt, completionMismatchReask, reopenCompletionWont, askProviderPlaces, handlePlaceAnswer, recordPlaceActual, scheduleAiRetry, processAiRetries, verifiedRegistration, guardVerifiedOtpReply, guardOtpOffReply, guardOutputReply, otpEnabled, otpRequiredFor, handleTelegramOtpReply, extractOtpCandidate, aiToolsFor, systemPromptFor, asksForOtpCode, extractKnownFields, verifyOtpCode, resendOtp, isOtpResendRequest, startOtpVerification, registrationContext, explicitOtpCodeRequest, guardCodeSentClaim, aiReply, __resetProviderCooldowns: () => providerCooldownUntil.clear(), sendSmart, appendSession, logChat, adminConversations, adminConversation, adminReply, onRealtimeEvent, emitRealtime, handleTelegramLinking, inboxRegistration, maskMobile, validPsid, parsePlaces, guessPlaces, CATEGORY_PLACES, PLACE_BN, WAITING_MSG, WAITING_MSGS, WAITING_AFTER_MS, FALLBACK_MSG, callAI, AI_PHASE1_TIMEOUT_MS, TYPING_REFRESH_MS, startTypingGuard, stopTypingGuard, typingPhaseCallbacks, __typingGuardActive: (psid: string) => typingGuards.has(psid), startWaitingGuard, enqueueText, lastMessageSentAt, lastRealMessageSentAt, getRegistrationData, getOrderData, getTaskData, getMessageHistory, fetchMetaConversation, fetchAllConversations, startSyncConversations, getSyncStatus, runAiTool, stripToolMarkup, webSearch, cleanSearchQuery, SUMMARY_PROMPT, neededDataTools, send, senderAction, isSendRestricted, fbCooldownUntil, isRestrictionError, isHardRestrictionError, parseFbRestrictionUntil, fbRestrictionState, clearFbRestriction,
  emailRestrictionAlert, maybeSmsFallback, isImportantReply,
  __resetFbRestriction: () => { fbGlobalCooldownUntil = 0; fbHardRestrictionUntil = 0;
    fbHardRestrictionInfo = null; fbPsidCooldownUntil.clear();
    senderActionCooldownUntil = 0; fbRestrictionEmailAt = 0; fbRestrictionLoaded = true; },
  channelWording, workLineFor, messengerReferralText, TG_REFERRAL_VARIANTS, MSG_WORK_LINE, TG_WORK_LINE, TG_CONTACT_KEYBOARD, setTgKeyboardState, handleNonTextInbound, enqueueNonText, NON_TEXT_REPLY, handleTelegramUpdate, handleTelegramUpdateInternal, handleMessengerEvent, storeReceipt, processReceipt, drainReceipts, receiptStats, cleanupRetention, drainQueue, processQueue, verifyRegistrationAddress, verifyPlaceName, verifyServiceArea, addressPrecheck, addressCorrectionMsg, normalizePlace, placeMentionSignal, telegramSend, telegramApi, isTelegramPsid, telegramConfigured, __resetTelegramCooldown: () => { telegramCooldownUntil = 0; telegramLastSendAt.clear(); telegramLastTypingAt.clear(); telegramRemoveKeyboardNext.clear(); telegramContactKeyboardPsids.clear(); telegramKeyboardDonePsids.clear(); }, NON_TEXT_RETRY_MARKER, __expireFbRestriction: () => { fbGlobalCooldownUntil = 0; fbHardRestrictionUntil = 0; fbHardRestrictionInfo = null; fbPsidCooldownUntil.clear(); senderActionCooldownUntil = 0; } };


// OTP mobile verification (Ira 2026-12-20, BulkSMSBD)
function normMobile(m: unknown){let d=String(m||'').replace(/\D/g,''); if(d.startsWith('880'))return d; if(d.startsWith('0'))return '88'+d; return d;}
// OTP hash: HMAC-SHA256 keyed with a server secret (APP_SECRET, else
// SYNC_TOKEN); code/hash never logged. Legacy sha256 pending codes (5-min
// expiry) simply fail once after deploy and the user re-requests.
async function otpHash(env: Env, code: string, psid: string){return hmacHex(env.APP_SECRET||env.SYNC_TOKEN||'kacher-seba-otp','otp:'+psid+':'+code);}
async function sendSms(env: Env, mobile: string, message: string) {
  if (!env.SMS_API_KEY) return false;
  // Outbound (non-OTP) SMS cap: 3 per mobile per Asia/Dhaka day.
  const capKey = 'sms-out:' + normMobile(mobile) + ':' + dhakaDay();
  if (env.STATE && Number(await env.STATE.get(capKey) || 0) >= 3) {
    await failLog(env, 'sms_outbound', { error: 'daily_cap' }); return false;
  }
  const body = new URLSearchParams({ api_key: env.SMS_API_KEY, senderid: env.SMS_SENDER_ID || '8809617613506', number: normMobile(mobile), message, type: 'unicode' });
  try {
    const r = await fetch('https://bulksmsbd.net/api/smsapi', { method: 'POST', body, signal: AbortSignal.timeout(15000) });
    const j = await r.json(); const ok = Number(j.response_code) === 202;
    if (!ok) await failLog(env, 'sms_outbound', { status: Number(j.response_code) || r.status, error: 'sms_rejected' });
    if (ok && env.STATE) await env.STATE.put(capKey, String(Number(await env.STATE.get(capKey) || 0) + 1), { expirationTtl: 48 * 60 * 60 });
    return ok;
  } catch (e: any) { await failLog(env, 'sms_outbound', { error: e.name + ': ' + e.message }); return false; }
}
async function sendOtpSms(env: Env, mobile: string, code: string) {
  if (!env.SMS_API_KEY) return false;
  const body = new URLSearchParams({ api_key: env.SMS_API_KEY, senderid: env.SMS_SENDER_ID || '8809617613506', number: normMobile(mobile), message: 'আপনার কাছের সেবা-র যাচাই কোড: ' + code + '\nমেয়াদ: ৫ মিনিট', type: 'unicode' });
  try { const r = await fetch('https://bulksmsbd.net/api/smsapi', { method: 'POST', body, signal: AbortSignal.timeout(15000) }); const j = await r.json(); const ok = Number(j.response_code) === 202; if (!ok) await failLog(env, 'sms_otp', { status: Number(j.response_code) || r.status, error: 'sms_rejected' }); return ok; } catch (e: any) { await failLog(env, 'sms_otp', { error: e.name + ': ' + e.message }); return false; }
}
function bnDigits(t: unknown){return String(t||'').replace(/[০-৯]/g,d=>String('০১২৩৪৫৬৭৮৯'.indexOf(d)));}
// SMS cost protection (prepared 2026-12-20 for the PostgreSQL deploy batch):
// every OTP is a paid BulkSMSBD SMS, so cap successful sends per mobile and
// per Messenger user per Asia/Dhaka day. One full cycle is 1 initial + 3
// resends = 4, so 5/mobile/day still lets a real user finish; 10/PSID/day
// stops one account bombing many numbers. Counters live in the kv table
// (48h TTL), mobile numbers are never logged.
const OTP_DAILY_PER_MOBILE=5, OTP_DAILY_PER_PSID=10;
function dhakaDay(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dhaka',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
function otpSendKeys(psid: string, mobile: string){const d=dhakaDay();return ['otp-send-mobile:'+normMobile(mobile)+':'+d,'otp-send-psid:'+psid+':'+d];}
async function otpSendAllowed(env: Env, psid: string, mobile: string){
  if(!env.STATE) return true;
  const [mk,pk]=otpSendKeys(psid,mobile);
  const mc=Number(await env.STATE.get(mk)||0), pc=Number(await env.STATE.get(pk)||0);
  return mc<OTP_DAILY_PER_MOBILE && pc<OTP_DAILY_PER_PSID;
}
async function otpSendRecord(env: Env, psid: string, mobile: string){
  if(!env.STATE) return;
  for(const k of otpSendKeys(psid,mobile)){
    const c=Number(await env.STATE.get(k)||0);
    await env.STATE.put(k,String(c+1),{expirationTtl:48*60*60});
  }
}
const OTP_LIMIT_MSG='আজ এই মোবাইল নম্বরে অনেকবার যাচাই কোড পাঠানো হয়েছে। অনুগ্রহ করে মোবাইল নম্বরটি ঠিক আছে কিনা যাচাই করুন, আগামীকাল আবার চেষ্টা করুন।';

// Ask provider places AFTER registration completes (never blocks OTP).
async function askProviderPlaces(env: Env, psid: string, providerId: number, categoryIds: number[]) {
  // Once per registration, never re-ask (Ira 2026-12-29 repeat bug):
  // DB places_known or KV asked-marker suppresses.
  try {
    const known = await env.DB.prepare('SELECT COUNT(*) c FROM provider_categories WHERE provider_id=? AND places_known=1').bind(providerId).first();
    if (known && Number(known.c) > 0) return false;
  } catch {}
  if (env.STATE && await env.STATE.get('placeasked:' + psid + ':' + providerId)) return false;
  const allowed: string[] = [];
  for (const id of categoryIds || []) for (const c of (CATEGORY_PLACES[id] || 'H')) if (!allowed.includes(c)) allowed.push(c);
  if (!allowed.length || allowed.length === 1) {
    if (allowed.length === 1) await recordProviderPlaces(env, providerId, categoryIds, allowed);
    return false;
  }
  if (env.STATE) { await env.STATE.put('placeasked:' + psid + ':' + providerId, '1', { expirationTtl: 60 * 60 * 24 * 365 });
    await env.STATE.put('placeask:' + psid, JSON.stringify({ provider_id: providerId, category_ids: categoryIds, allowed }), { expirationTtl: 60 * 60 * 24 * 30 }); }
  const list = allowed.map((c, i) => (i + 1) + '. ' + PLACE_BN[c]).join('\n');
  await send(env, psid, 'আপনি কোথায় সেবা দিবেন? একাধিক হলে সবগুলোর নম্বর লিখুন:\n' + list);
  return true;
}
async function recordProviderPlaces(env: Env, providerId: number, categoryIds: number[], places: string[]) {
  await ensureFeatures(env);
  for (const id of categoryIds || []) {
    const allowed = (CATEGORY_PLACES[id] || 'H').split('');
    const mine = places.filter(x => allowed.includes(x));
    if (!mine.length) continue;
    await env.DB.prepare('UPDATE provider_categories SET places=?, places_known=1 WHERE provider_id=? AND category_id=?')
      .bind(JSON.stringify(mine), providerId, id).run();
  }
}
async function handlePlaceAnswer(env: Env, psid: string, text: string) {
  if (!env.STATE || !env.DB) return false;
  let q = null; try { q = JSON.parse(await env.STATE.get('placeask:' + psid) || 'null'); } catch {}
  if (!q) return false;
  const places = parsePlaceAnswer(text, q.allowed || []);
  if (!places.length) return false; // not a place answer; let AI handle
  await recordProviderPlaces(env, q.provider_id, q.category_ids, places);
  await env.STATE.put('placeasked:' + psid + ':' + q.provider_id, '1', { expirationTtl: 60 * 60 * 24 * 365 });
  await env.STATE.delete('placeask:' + psid);
  await send(env, psid, 'ধন্যবাদ, আপনার সেবার জায়গা নোট করা হয়েছে: ' + places.map(c => PLACE_BN[c]).join(', ') + '। ' + workLineFor(psid));
  return true;
}

// Number change/update/add (Ira 2026-12-29): ANY user changing,
// updating or adding a mobile number must verify the NEW typed
// number by SMS OTP before DB update; own contact-share button is
// verified, no OTP. Other's contact rejected by caller. Applies to
// number-hold new number, registration number change, adding number.
async function numberClash(env: Env, psid: string, mobile: string, customerId?: number) {
  if (!env.DB) return false;
  const c = await env.DB.prepare("SELECT id,psid FROM customers WHERE mobile=?").bind(mobile).all().catch(() => ({ results: [] }));
  for (const r of (c.results || [])) if (r.psid !== psid && Number(r.id) !== Number(customerId || 0)) return true;
  const pr = await env.DB.prepare("SELECT id,psid FROM providers WHERE mobile=?").bind(mobile).all().catch(() => ({ results: [] }));
  for (const r of (pr.results || [])) if (r.psid !== psid) return true;
  return false;
}
async function applyNumberChange(env: Env, psid: string, mobileRaw: string, ctx: Row = {}, via = 'otp'): Promise<Row> {
  const mobile = '0' + normMobile(mobileRaw).slice(3);
  if (!/^01[3-9]\d{8}$/.test(mobile)) return { ok: false, status: 'invalid_mobile' };
  if (await numberClash(env, psid, mobile, ctx.customer_id)) return { ok: false, status: 'clash' };
  const now = new Date().toISOString();
  let updated = 0;
  if (env.DB) {
    await ensureFeatures(env);
    for (const tbl of ['customers', 'providers']) {
      try { const r = await env.DB.prepare(`UPDATE ${tbl} SET mobile=?, otp_bypass=0, updated_at=? WHERE psid=?`).bind(mobile, now, psid).run();
        updated += Number(r.meta?.changes || 0); } catch {}
      try { await env.DB.prepare(`UPDATE ${tbl} SET mobile_confirmed=1 WHERE psid=?`).bind(psid).run(); } catch {}
    }
    if (ctx.customer_id) {
      try { const r = await env.DB.prepare("UPDATE customers SET mobile=?, otp_bypass=0, updated_at=? WHERE id=?").bind(mobile, now, ctx.customer_id).run();
        if (!updated) updated = Number(r.meta?.changes || 0); } catch {}
      try { await env.DB.prepare("UPDATE customers SET mobile_confirmed=1 WHERE id=?").bind(ctx.customer_id).run(); } catch {}
    }
  }
  if (env.STATE) {
    await env.STATE.put('verified:' + psid + ':' + mobile, String(Date.now()), { expirationTtl: 60 * 60 * 24 * 365 });
    if (via === 'contact_share')
      await env.STATE.put('contactverified:' + psid + ':' + mobile, String(Date.now()), { expirationTtl: 60 * 60 * 24 * 365 });
    try { await env.STATE.delete('otp:' + psid); } catch {}
  }
  await setTgKeyboardState(env, psid, 'done');
  if (ctx.kind === 'number_hold' && ctx.match_id && env.DB) {
    await ensureMatches(env);
    await env.DB.prepare("UPDATE matches SET number_hold_at=NULL, number_hold_reminded_at=NULL, provider_called_at=NULL, customer_confirmed_call_at=NULL, mobile_released_at=? WHERE id=?")
      .bind(now, ctx.match_id).run();
    if (env.STATE) { try { await env.STATE.delete('callask:' + ctx.match_id); await env.STATE.delete('callswitch:' + ctx.match_id); } catch {} }
    await send(env, psid, 'ধন্যবাদ। আপনার নতুন মোবাইল নম্বর যাচাই সম্পন্ন হয়ে সংরক্ষণ করা হয়েছে, একই প্রোভাইডারকে এই নম্বরে কল করতে বলা হয়েছে। অনুগ্রহ করে ফোনের কাছে থাকবেন।');
    if (ctx.provider_psid) await send(env, ctx.provider_psid,
      'কাস্টমার নতুন মোবাইল নম্বর দিয়েছেন: ' + mobile + '\nঅনুগ্রহ করে এই নম্বরে কল করে এখানে আপডেট জানাবেন।');
  }
  return { ok: true, status: 'updated', mobile, updated };
}
async function startNumberChangeOtp(env: Env, psid: string, mobileRaw: string, ctx: Row = {}): Promise<Row> {
  const mobile = '0' + normMobile(mobileRaw).slice(3);
  if (!/^01[3-9]\d{8}$/.test(mobile)) {
    await send(env, psid, 'দেওয়া মোবাইল নম্বরটি সঠিক মনে হচ্ছে না। অনুগ্রহ করে ১১ সংখ্যার সঠিক মোবাইল নম্বরটি আবার পাঠান।');
    return { ok: false, status: 'invalid_mobile', sent: false };
  }
  if (await numberClash(env, psid, mobile, ctx.customer_id)) {
    await send(env, psid, 'দুঃখিত, এই মোবাইল নম্বরটি অন্য রেজিস্ট্রেশনে ব্যবহার করা আছে, তাই এটি নেওয়া যাচ্ছে না। আপনার নিজের অন্য সঠিক নম্বর থাকলে পাঠান।');
    return { ok: false, status: 'clash', sent: false };
  }
  await forceTgContactKeyboard(env, psid); // contact-share alternative stays visible
  if (!env.SMS_API_KEY || !env.STATE) {
    await failLog(env, 'sms_otp', { psid, error: 'number_change_sms_unavailable' });
    await send(env, psid, isTelegramPsid(psid)
      ? 'দুঃখিত, এই মুহূর্তে যাচাই কোড পাঠানো যাচ্ছে না, তাই নম্বরটি এখনো পরিবর্তন হয়নি। কিছুক্ষণ পর আবার চেষ্টা করুন, অথবা কন্টাক্ট বাটন চেপে নিজের নম্বর শেয়ার করুন, তাতে কোড লাগবে না।'
      : 'দুঃখিত, এই মুহূর্তে যাচাই কোড পাঠানো যাচ্ছে না, তাই নম্বরটি এখনো পরিবর্তন হয়নি। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।');
    return { ok: false, status: 'no_key', sent: false };
  }
  if (!(await otpSendAllowed(env, psid, mobile))) {
    await send(env, psid, OTP_LIMIT_MSG);
    return { ok: false, status: 'rate_limited', sent: false };
  }
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const pending = { mobile, hash: await otpHash(env, code, psid), exp: Date.now() + 5 * 60 * 1000,
    attempts: 0, resends: 0, lastSent: Date.now(), numChange: ctx };
  await env.STATE.put('otp:' + psid, JSON.stringify(pending), { expirationTtl: 300 });
  const sent = await sendOtpSms(env, mobile, code);
  if (!sent) {
    await env.STATE.delete('otp:' + psid);
    await send(env, psid, isTelegramPsid(psid)
      ? 'দুঃখিত, যাচাই কোড পাঠানো যায়নি, তাই নম্বরটি এখনো পরিবর্তন হয়নি। আবার চেষ্টা করুন, অথবা কন্টাক্ট বাটন চেপে নিজের নম্বর শেয়ার করুন, তাতে কোড লাগবে না।'
      : 'দুঃখিত, যাচাই কোড পাঠানো যায়নি, তাই নম্বরটি এখনো পরিবর্তন হয়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
    return { ok: false, status: 'send_failed', sent: false };
  }
  await otpSendRecord(env, psid, mobile);
  await send(env, psid, 'আপনার নতুন মোবাইল নম্বরে ৬ সংখ্যার যাচাই কোড SMS পাঠানো হয়েছে। কোডটি এখানে পাঠালে নম্বর পরিবর্তন সম্পন্ন হবে।');
  return { ok: true, status: 'sent', sent: true };
}
// Explicit registration number change / add new number (typed).
async function handleNumberChangeRequest(env: Env, psid: string, text: string): Promise<boolean> {
  const t = String(text || '').normalize('NFC');
  if (!/(নম্বর|নাম্বার|মোবাইল)[^।\n]{0,40}(পরিবর্তন|বদল|আপডেট|যোগ|নতুন)|নতুন[^।\n]{0,20}(নম্বর|নাম্বার|মোবাইল)|change (my )?(mobile|number)|update (my )?(mobile|number)|add (a )?(new )?(mobile|number)/i.test(t)) return false;
  if (!env.DB) return false;
  const prov = await env.DB.prepare('SELECT id,mobile FROM providers WHERE psid=? ORDER BY id DESC LIMIT 1').bind(psid).first().catch(() => null);
  const cust = await env.DB.prepare('SELECT id,mobile FROM customers WHERE psid=? ORDER BY id DESC LIMIT 1').bind(psid).first().catch(() => null);
  if (!prov && !cust) return false; // new registration flow handles it
  const found = findMobileInText(t);
  if (!found) {
    await forceTgContactKeyboard(env, psid);
    await send(env, psid, isTelegramPsid(psid)
      ? 'নতুন মোবাইল নম্বরটি লিখে পাঠান, সেই নম্বরে যাচাই কোড যাবে। অথবা কন্টাক্ট বাটন চেপে নিজের নম্বর শেয়ার করুন, তাতে কোড লাগবে না।'
      : 'নতুন মোবাইল নম্বরটি লিখে পাঠান, সেই নম্বরে যাচাই কোড যাবে। কোডটি পাঠালে নম্বর পরিবর্তন সম্পন্ন হবে।');
    return true;
  }
  const mobile = '0' + normMobile(found).slice(3);
  const current = [prov?.mobile, cust?.mobile].filter(Boolean).map((x: any) => '0' + normMobile(String(x)).slice(3));
  if (current.includes(mobile)) {
    await send(env, psid, 'এই মোবাইল নম্বরটিই আপনার রেজিস্ট্রেশনে আছে, পরিবর্তনের দরকার নেই।');
    return true;
  }
  await startNumberChangeOtp(env, psid, mobile, { kind: 'registration' });
  return true;
}
// Messenger code/resend for a pending number change (Telegram route
// is handleTelegramOtpReply). OTP required even while OTP_ENABLED=false.
async function handleNumberChangeOtpReply(env: Env, psid: string, text: string): Promise<boolean> {
  if (isTelegramPsid(psid) || !env.STATE) return false;
  let pend = null; try { pend = JSON.parse(await env.STATE.get('otp:' + psid) || 'null'); } catch {}
  if (!pend || !pend.numChange) return false;
  if (isOtpResendRequest(text)) {
    const r = await resendOtp(env, psid);
    await send(env, psid, r.sent ? 'নতুন যাচাই কোড আবার SMS পাঠানো হয়েছে। অনুগ্রহ করে কোডটি এখানে পাঠান।'
      : r.status === 'wait_one_minute' ? 'এক মিনিট পর আবার কোড পাঠানো যাবে। অনুগ্রহ করে একটু অপেক্ষা করুন।'
      : 'দুঃখিত, এই মুহূর্তে কোড পাঠানো যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।');
    return true;
  }
  const code = extractOtpCandidate(text);
  if (!code) return false;
  const r = await verifyOtpCode(env, psid, code);
  if (r.ok && r.num_change) {
    if (r.num_change.kind !== 'number_hold')
      await send(env, psid, 'ধন্যবাদ, নতুন মোবাইল নম্বর যাচাই সম্পন্ন হয়েছে এবং আপনার রেজিস্ট্রেশনে নম্বরটি পরিবর্তন করা হয়েছে।');
    return true;
  }
  await send(env, psid, r.status === 'wrong_code' ? 'কোডটি সঠিক নয়। অনুগ্রহ করে SMS-এর কোডটি আবার যাচাই করে পাঠান। নম্বরটি এখনো পরিবর্তন হয়নি।'
    : r.status === 'expired' ? 'কোডটির মেয়াদ শেষ, নম্বরটি পরিবর্তন হয়নি। নতুন কোড পেতে লিখুন: আসেনি'
    : 'দুঃখিত, যাচাই সম্পন্ন করা যায়নি, নম্বরটি পরিবর্তন হয়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
  return true;
}
// Own contact-share number change: immediate, NO OTP. Returns true
// when consumed (number-hold, pending change, or registered user
// sharing a different own number). Other's contact already rejected.
async function handleContactNumberChange(env: Env, psid: string, digits: string): Promise<boolean> {
  if (!env.DB) return false;
  const mobile = '0' + normMobile(digits).slice(3);
  let pend = null; try { pend = env.STATE ? JSON.parse(await env.STATE.get('otp:' + psid) || 'null') : null; } catch {}
  // Number-hold customer sharing own contact.
  await ensureMatches(env);
  const hold = await env.DB.prepare(`SELECT mt.id,mt.request_id,p.psid AS provider_psid,c.id AS customer_id,c.mobile AS customer_mobile
    FROM matches mt JOIN providers p ON p.id=mt.provider_id JOIN requests r ON r.id=mt.request_id
    JOIN customers c ON c.id=r.customer_id
    WHERE r.status='accepted' AND c.psid=? AND mt.number_hold_at IS NOT NULL ORDER BY mt.id DESC LIMIT 1`).bind(psid).first().catch(() => null);
  if (hold) {
    const old = '0' + normMobile(String(hold.customer_mobile || '')).slice(3);
    if (mobile === old) {
      await handleCallConfirmation(env, psid, 'নম্বর ঠিক আছে');
      return true;
    }
    const r = await applyNumberChange(env, psid, mobile,
      { kind: 'number_hold', match_id: hold.id, request_id: hold.request_id, customer_id: hold.customer_id, provider_psid: hold.provider_psid }, 'contact_share');
    if (!r.ok) await send(env, psid, 'দুঃখিত, এই মোবাইল নম্বরটি অন্য রেজিস্ট্রেশনে ব্যবহার করা আছে, তাই এটি নেওয়া যাচ্ছে না।');
    return true;
  }
  const prov = await env.DB.prepare('SELECT id,mobile FROM providers WHERE psid=? ORDER BY id DESC LIMIT 1').bind(psid).first().catch(() => null);
  const cust = await env.DB.prepare('SELECT id,mobile FROM customers WHERE psid=? ORDER BY id DESC LIMIT 1').bind(psid).first().catch(() => null);
  if (!prov && !cust) return false;
  const current = [prov?.mobile, cust?.mobile].filter(Boolean).map((x: any) => '0' + normMobile(String(x)).slice(3));
  if (current.includes(mobile) && !(pend && pend.numChange)) return false;
  if (current.includes(mobile)) {
    if (env.STATE) { try { await env.STATE.delete('otp:' + psid); } catch {} }
    await send(env, psid, 'এই মোবাইল নম্বরটিই আপনার রেজিস্ট্রেশনে আছে, পরিবর্তনের দরকার নেই।');
    return true;
  }
  const r = await applyNumberChange(env, psid, mobile, { kind: 'registration' }, 'contact_share');
  await send(env, psid, r.ok
    ? 'ধন্যবাদ, আপনার মোবাইল নম্বর পরিবর্তন করা হয়েছে। নিজের নম্বর শেয়ার করায় যাচাই কোড লাগেনি।'
    : 'দুঃখিত, এই মোবাইল নম্বরটি অন্য রেজিস্ট্রেশনে ব্যবহার করা আছে, তাই এটি নেওয়া যাচ্ছে না।');
  return true;
}

// Ira 2026-12-22: NO system OTP detection before AI. The AI decides
// whether a message contains an OTP (only code / full forwarded SMS /
// Bengali digits / code in a sentence) and calls verify_otp with ONLY
// the six-digit code. This function only validates that code against
// the pending hash, expiry and attempts, then inserts registration.
async function verifyOtpCode(env: Env, psid: string, codeRaw: string): Promise<Row> {
  let earlyPend = null; try { earlyPend = env.STATE ? JSON.parse(await env.STATE.get('otp:' + psid) || 'null') : null; } catch {}
  if (!otpRequiredFor(env, psid) && !(earlyPend && earlyPend.numChange)) return { ok: false, status: 'otp_disabled', sent: false };
  const code = bnDigits(String(codeRaw || '')).replace(/[\s-]/g, '');
  if (!/^\d{6}$/.test(code)) return { ok: false, status: 'invalid_code_format' };
  if (!env.STATE) return { ok: false, status: 'no_state' };
  let p = null; try { p = JSON.parse(await env.STATE.get('otp:' + psid) || 'null'); } catch {}
  if (!p) return { ok: false, status: 'no_pending_otp' };
  if (Date.now() > p.exp) { await env.STATE.delete('otp:' + psid); return { ok: false, status: 'expired' }; }
  if (!timingSafeEqual(await otpHash(env, code, psid), String(p.hash || ''))) {
    p.attempts = (p.attempts || 0) + 1;
    if (p.attempts >= 5) { await env.STATE.delete('otp:' + psid); return { ok: false, status: 'too_many_attempts' }; }
    await env.STATE.put('otp:' + psid, JSON.stringify(p), { expirationTtl: 300 });
    return { ok: false, status: 'wrong_code', attempts_left: 5 - p.attempts };
  }
  await env.STATE.delete('otp:' + psid);
  await env.STATE.put('verified:' + psid + ':' + normMobile(p.mobile), String(Date.now()), { expirationTtl: 60 * 60 * 24 * 365 });
  await setTgKeyboardState(env, psid, 'done'); // OTP verified: remove keyboard
  if (p.numChange) {
    const applied = await applyNumberChange(env, psid, p.mobile, p.numChange, 'otp');
    if (!applied.ok) return { ok: false, status: applied.status, num_change: p.numChange };
    return { ok: true, status: 'verified', num_change: p.numChange, mobile: applied.mobile, missing: [] };
  }
  if (p.lead) p.lead.verified = true;
  let res = null; try { res = await insertLeadD1(env, p.lead, p.parsed); } catch (e: any) { console.log('otp insert fail', e.message); }
  const missing = missingEssentialInfo(p.parsed || {}, (p.lead && p.lead.role) || 'unknown');
  const addrCheck = res && res.address_check ? res.address_check : null;
  if (addrCheck && !addrCheck.ok)
    missing.push('সঠিক এলাকা/গ্রামের নাম, সঙ্গে ইউনিয়ন/ওয়ার্ড বা কাছের পরিচিত জায়গা/বাজারের নাম');
  return { ok: true, status: addrCheck && !addrCheck.ok ? 'verified_address_unverified' : 'verified',
    registration: res ? res.status : null, address_check: addrCheck || undefined,
    provider_id: res && p.lead && p.lead.role === 'provider' ? res.id : null,
    category_ids: res ? (res.category_ids || [res.category_id]) : [],
    places_known: !!(res && res.places_known), notified: res ? (res.notified || 0) : 0,
    duplicate_request: !!(res && res.duplicate_request), missing };
}

// Ira 2026-12-21: user intent is enough — bare "আসেনি" (no SMS word)
// is a resend request. Never ask the user to repeat an exact phrase.
// NFC first (য় U+09DF vs য+় variant). Positives (কোড এসেছে/পেয়েছি)
// must not resend unless a not-received phrase is also present.
function isOtpResendRequest(text: string){
  const t=String(text||'').normalize('NFC');
  const notReceived=/আসেনি|আসে\s*নি|আসেনাই|আসে\s*নাই|আসে\s*নায়|পাইনি|পাই\s*নি|পাইনাই|পাই\s*নাই|পাই\s*নায়|আসছেনা|আসছে\s*না|পাচ্ছিনা|পাচ্ছি\s*না|আসে\s*না|পাই\s*না/i.test(t);
  const explicit=/resend|আবার\s*(?:পাঠান|পাঠাও|পাঠা)|didn'?t\s+(?:get|receive)|didnt\s+(?:get|receive)|not\s+received|no\s+(?:sms|code)/i.test(t);
  if(!notReceived&&!explicit) return false;
  const received=/এসেছে|পেয়েছি|পেয়েছি/i.test(t);
  if(received&&!notReceived) return false;
  return true;
}

// Ira 2026-12-21: OTP trigger must NOT depend on full AI parse success.
// AI does not call the OTP function; deterministic code does. When mobile
// is format-valid + provider/customer intent clear + enough registration
// context across history (service + location), or the user explicitly
// asks for a code/resend with a known mobile, create pending OTP and
// send via sendOtpSms even if aiParseLead is incomplete/null. Never
// claim a code was sent unless sendOtpSms returns true (provider 202).
function findMobileInText(text: unknown): string | null {
  const all = bnDigits(String(text || '')).replace(/[\s-]/g, '').match(/(\+?880|0)1[3-9]\d{8}/g);
  return all && all.length ? all[all.length - 1] : null;
}
function inferRoleFromConvo(convo: string): string {
  const lower = String(convo || '').toLowerCase();
  const provIdx = Math.max(...['সেবা দেবো','সেবা দেব','সেবা দিব','সেবা দিতে চাই','কাজ চাই','কাজ খুঁজছি','চাকরি চাই','চাকরি দরকার','মাসিক বেতন','seba dibo','seba debo','kaj chai','kaj khujchi','dite chai'].map(x => lower.lastIndexOf(x)));
  const custIdx = Math.max(...['সেবা নেবো','সেবা নেব','সেবা নিব','সেবা নিতে চাই','সেবা দরকার','সেবা লাগবে','সার্ভিস দরকার','সার্ভিস লাগবে','seba nibo','seba nebo','service needed','i need'].map(x => lower.lastIndexOf(x)));
  if (custIdx > provIdx && custIdx >= 0) return 'customer';
  if (provIdx >= 0) return 'provider';
  // Stating a profession / wanting a job = provider (Ira rule).
  if (/(ড্রাইভার|ইলেকট্রিশিয়ান|প্লাম্বার|মিস্ত্রি|মেকানিক|কেয়ারগিভার|গৃহশিক্ষক|সিকিউরিটি গার্ড).{0,30}(চাকরি|কাজ|job)/.test(lower) ||
      /(চাকরি|কাজ).{0,30}(ড্রাইভার|ইলেকট্রিশিয়ান|প্লাম্বার|মিস্ত্রি|মেকানিক)/.test(lower)) return 'provider';
  return 'unknown';
}
const SERVICE_KEYWORDS: [RegExp, string][] = [
  [/ড্রাইভ|গাড়ি চাল|গাড়ি চাল/, 'ড্রাইভার'], [/ইলেকট্রিশিয়ান|ইলেকট্রিক/, 'ইলেকট্রিশিয়ান'],
  [/প্লাম্বার|স্যানিটারি/, 'প্লাম্বার'], [/এসি সার্ভিস|এসি মেরামত/, 'এসি সার্ভিস ও মেরামত'],
  [/ফ্রিজ/, 'ফ্রিজ মেরামত'], [/রিং মিস্ত্রি/, 'রিং মিস্ত্রি'], [/ওয়েল্ডিং/, 'ওয়েল্ডিং'],
  [/কেয়ারগিভার/, 'কেয়ারগিভার'], [/গৃহশিক্ষক|টিউটর/, 'গৃহশিক্ষক'],
  [/সিকিউরিটি গার্ড|নিরাপত্তা প্রহরী/, 'সিকিউরিটি গার্ড'], [/মেকানিক/, 'মেকানিক'],
  [/রং মিস্ত্রি|পেইন্টার/, 'রং মিস্ত্রি'], [/কাঠমিস্ত্রি|কার্পেন্টার/, 'কাঠমিস্ত্রি'],
  [/রাজমিস্ত্রি/, 'রাজমিস্ত্রি'], [/বাবুর্চি|রান্না/, 'বাবুর্চি'], [/ক্লিনিং|পরিষ্কার/, 'ক্লিনিং'],
];
function serviceFromConvo(convo: string): string | null {
  const labelled = String(convo || '').match(/সেবা[ঃ:]\s*([^\n]+)/);
  if (labelled && labelled[1].trim()) return labelled[1].trim().slice(0, 80);
  for (const [re, name] of SERVICE_KEYWORDS) if (re.test(convo)) return name;
  return null;
}
async function deterministicParsedFromConvo(env: Env, convo: string, role: string, mobile: string): Promise<Row> {
  const g = (re: RegExp) => { const x = String(convo || '').match(re); return x ? x[1].trim().slice(0, 120) : null; };
  let district = g(/জেলা[ঃ:]\s*([^\n]+)/);
  if (!district && env.DB) {
    try {
      const d = await env.DB.prepare('SELECT name_bn,name_en FROM districts').all();
      for (const row of (d.results || [])) {
        if (row.name_bn && convo.includes(row.name_bn)) { district = row.name_bn; break; }
        if (row.name_en && new RegExp('\\b' + String(row.name_en).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(convo)) { district = row.name_bn; break; }
      }
    } catch {}
  }
  const det = extractKnownFields(convo);
  return { role, name: g(/নাম[ঃ:]\s*([^\n]+)/), mobile, district,
    upazila: g(/থানা[ঃ:]\s*([^\n,]+)/) || g(/([^\n,]{2,40})\s*থানা(?:\s|,|।|$)/), area: g(/(?:গ্রাম|এলাকা)[ঃ:]\s*([^\n]+)/),
    address: g(/ঠিকানা[ঃ:]\s*([^\n]+)/) || g(/((?:বাসা|হোল্ডিং|রোড|সড়ক)[^\n]{3,80})/), service: serviceFromConvo(convo),
    service_area: det.service_area || g(/(?:কাজের এলাকা|সেবার এলাকা|সার্ভিস এলাকা|কাজ করবো)[ঃ:]\s*([^\n]+)/) || null,
    experience: det.experience || g(/অভিজ্ঞতা[ঃ:]\s*([^\n]+)/),
    note: det.note || null,
    service_type: /চাকরি|মাসিক বেতন/.test(convo) ? 'job' : null,
    places: [], place: null, urgent: false };
}
function missingEssentialInfo(parsed: Row, role: string): string[] {
  const miss: string[] = [];
  if (role === 'unknown') miss.push('আপনি সেবা দিবেন, নাকি সেবা নিবেন');
  if (!parsed || !parsed.name) miss.push('নাম');
  if (!parsed || !parsed.service) miss.push(role === 'customer' ? 'কোন সেবা নিবেন' : 'কোন সেবা দিবেন');
  if (!parsed || !parsed.district) miss.push('জেলা');
  if (!parsed || !parsed.upazila) miss.push('থানা');
  if (!parsed || !parsed.area) miss.push('এলাকা/গ্রাম');
  if (role === 'customer' && (!parsed || (!parsed.address && !(parsed.area && parsed.upazila && parsed.district)))) miss.push('পুরো ঠিকানা');
  return miss;
}
async function sendMissingOnce(env: Env, psid: string, miss: string[], reply: string, alreadyRegistered: boolean) {
  if (!miss.length || alreadyRegistered) return false;
  if (/রেজিস্ট্রেশন সম্পূর্ণ|আর কোনো তথ্য[^।\n]*লাগবে না|সব তথ্য পেয়েছি|তথ্য সম্পূর্ণ/.test(reply || '')) return false;
  if (/^\s*[০-৯0-9]+[.।)]/m.test(reply || '')) return false;
  const key = 'followup:' + psid + ':' + miss.join('|');
  if (env.STATE && await env.STATE.get(key)) return false;
  if (env.STATE) await env.STATE.put(key, '1', { expirationTtl: 60 * 60 * 24 * 7 });
  await send(env, psid, numberedMissingMsg(miss));
  return true;
}
function numberedMissingMsg(miss: string[]): string {
  return 'রেজিস্ট্রেশন সম্পূর্ণ করতে এই তথ্যগুলো বাকি আছে:\n' +
    miss.map((x, i) => '১২৩৪৫৬৭৮৯'[i] + '. ' + x).join('\n');
}
async function registrationContext(env: Env, psid: string, currentText: string) {
  let hist: any[] = []; let lead: Row | null = null;
  if (env.STATE) {
    try { hist = JSON.parse(await env.STATE.get('hist:' + psid) || '[]'); } catch {}
    try { lead = JSON.parse(await env.STATE.get('lead:' + psid) || 'null'); } catch {}
  }
  const userTexts = (Array.isArray(hist) ? hist.filter(h => h.role === 'user').map(h => h.content || '') : []);
  const convo = [...userTexts, lead && lead.full_info ? String(lead.full_info) : '', String(currentText || '')]
    .filter(Boolean).join('\n');
  const mobile = findMobileInText(currentText) || findMobileInText(convo) ||
    (lead && lead.mobile ? findMobileInText(lead.mobile) : null);
  let role = inferRoleFromConvo(convo);
  if (role === 'unknown' && lead && (lead.role === 'provider' || lead.role === 'customer')) role = lead.role;
  const parsed = mobile ? await deterministicParsedFromConvo(env, convo, role, mobile) : null;
  const enough = !!(mobile && role !== 'unknown' && parsed && parsed.service &&
    (parsed.district || parsed.upazila || parsed.area));
  return { convo, mobile, role, parsed, lead, enough,
    missing: parsed ? missingEssentialInfo(parsed, role) : missingEssentialInfo({}, role) };
}
function explicitOtpCodeRequest(text: string): boolean {
  const t = String(text || '').normalize('NFC');
  return isOtpResendRequest(t) ||
    /(কোড|otp|ওটিপি).{0,20}(পাঠান|পাঠাও|দিন|চাই|লাগবে)/i.test(t) ||
    /(পাঠান|send).{0,20}(কোড|otp|code)/i.test(t);
}
// Strip any AI claim that a code was already sent; deterministic code
// sends that notice itself only after sendOtpSms returns true (202).
function guardCodeSentClaim(reply: string): string {
  if (!reply) return reply;
  const kept = String(reply).split('\n').filter(l =>
    !/(কোড|otp|ওটিপি|sms).{0,40}(পাঠানো হয়েছে|পাঠিয়ে দিয়েছি|পাঠানো হলো)/i.test(l) &&
    !/(code|sms).{0,30}(has been sent|was sent|sent to)/i.test(l));
  const body = kept.join('\n').trim();
  return body || 'ধন্যবাদ, আপনার তথ্য পেয়েছি।';
}
function otpFailNotice(psid: string): string {
  return isTelegramPsid(psid)
    ? 'দুঃখিত, এই মুহূর্তে যাচাই কোড পাঠানো যাচ্ছে না, তাই রেজিস্ট্রেশন/অনুরোধ এখনো সম্পূর্ণ হয়নি। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন, অথবা নিজের মোবাইল নম্বরটি কন্টাক্ট বাটন চেপে শেয়ার করুন।'
    : 'দুঃখিত, এই মুহূর্তে যাচাই কোড পাঠানো যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।';
}
async function stageOtpIncomplete(env: Env, lead: Row, parsed: Row, reason: string) {
  try {
    if (!env.DB || !lead?.key) return;
    await ensureFeatures(env);
    await env.DB.prepare('INSERT OR IGNORE INTO lead_staging(kv_key,psid,role,mobile,full_info,at,status,parsed,reason) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(lead.key, lead.psid, lead.role || parsed?.role || 'unknown', lead.mobile, lead.full_info || '',
        lead.at || new Date().toISOString(), 'needs_review', JSON.stringify(parsed || {}), reason).run();
  } catch (e: any) { console.log('stageOtpIncomplete fail', e.message); }
}
async function startOtpVerification(env: Env, psid: string, mobile: string, lead: Row, parsed: Row, opts: Row = {}): Promise<Row> {
  if (!otpRequiredFor(env, psid)) return { status: 'otp_disabled', sent: false };
  await setTgKeyboardState(env, psid, 'contact'); // typed mobile unverified: contact button stays
  const role = (lead && lead.role) || (parsed && parsed.role) || 'unknown';
  const verifiedAt = env.STATE ? Number(await env.STATE.get('verified:' + psid + ':' + normMobile(mobile)) || 0) : 0;
  const contactVerified = env.STATE ? !!(await env.STATE.get('contactverified:' + psid + ':' + normMobile(mobile))) : false;
  if (verifiedAt && (role !== 'customer' || contactVerified || Date.now() - verifiedAt < 7 * 24 * 60 * 60 * 1000))
    return { status: 'verified', sent: false };
  let pendingOtp = null;
  try { pendingOtp = JSON.parse(await env.STATE.get('otp:' + psid) || 'null'); } catch {}
  if (pendingOtp && normMobile(pendingOtp.mobile) === normMobile(mobile) && Date.now() < pendingOtp.exp)
    return { status: 'already_pending', sent: false };
  // Address gate before any OTP SMS is sent (Ira 2026-12-30).
  if (parsed && parsed.district && parsed.upazila && parsed.area) {
    const addrCheck = await verifyRegistrationAddress(env, parsed).catch(() => null);
    const svcCheck = addrCheck && addrCheck.ok && role === 'provider'
      ? await verifyServiceArea(env, parsed).catch(() => null) : null;
    const badCheck = addrCheck && !addrCheck.ok ? addrCheck : (svcCheck && !svcCheck.ok ? svcCheck : null);
    if (badCheck) {
      await stageOtpIncomplete(env, lead, { ...parsed, address_check: badCheck },
        badCheck.status === 'mismatch' ? 'address_mismatch' : 'area_unverified');
      if (!opts.noNotice) await send(env, psid, addressCorrectionMsg(badCheck, psid));
      return { status: 'address_unverified', sent: false, registration_complete: false, address_check: badCheck };
    }
  }
  if (!env.SMS_API_KEY) {
    await failLog(env, 'sms_otp', { psid, error: 'sms_api_key_missing' });
    await stageOtpIncomplete(env, lead, parsed, 'otp_sms_unavailable');
    if (!opts.noNotice) await send(env, psid, otpFailNotice(psid));
    return { status: 'no_key', sent: false, registration_complete: false };
  }
  if (!(await otpSendAllowed(env, psid, mobile))) {
    await failLog(env, 'otp_rate_limit', { psid, error: 'daily_limit_initial' });
    if (!opts.noNotice) await send(env, psid, OTP_LIMIT_MSG);
    return { status: 'rate_limited', sent: false };
  }
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const pending = { mobile, hash: await otpHash(env, code, psid), exp: Date.now() + 5 * 60 * 1000,
    attempts: 0, resends: 0, lastSent: Date.now(), lead, parsed };
  if (env.STATE) await env.STATE.put('otp:' + psid, JSON.stringify(pending), { expirationTtl: 300 });
  const sent = await sendOtpSms(env, mobile, code);
  if (sent) {
    await otpSendRecord(env, psid, mobile);
    if (!opts.noNotice) await send(env, psid, opts.resend
      ? 'নতুন যাচাই কোড আবার SMS পাঠানো হয়েছে। অনুগ্রহ করে কোডটি এখানে পাঠান।'
      : 'আপনার মোবাইল নম্বরে ৬ সংখ্যার যাচাই কোড SMS পাঠানো হয়েছে। অনুগ্রহ করে কোডটি এখানে পাঠান।');
    return { status: 'sent', sent: true };
  }
  // Provider did not accept (no 202): no pending record, no sent claim.
  if (env.STATE) await env.STATE.delete('otp:' + psid);
  await stageOtpIncomplete(env, lead, parsed, 'otp_sms_failed');
  if (!opts.noNotice) await send(env, psid, otpFailNotice(psid));
  return { status: 'send_failed', sent: false, registration_complete: false };
}
// Ira 2026-12-22: AI decides resend intent and calls resend_otp;
// no system resend detection before AI. This only sends/creates code.
async function resendOtp(env: Env, psid: string): Promise<Row> {
  if (!env.STATE) return { ok: false, status: 'no_state', sent: false };
  let p = null; try { p = JSON.parse(await env.STATE.get('otp:' + psid) || 'null'); } catch {}
  if (!otpRequiredFor(env, psid) && !(p && p.numChange)) return { ok: false, status: 'otp_disabled', sent: false };
  if (!p) {
    const ctx = await registrationContext(env, psid, '');
    if (!ctx.mobile) return { ok: false, status: 'mobile_missing', sent: false, missing: ['মোবাইল নম্বর'] };
    const svcKey = String((ctx.parsed && ctx.parsed.service) || 'service').toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]+/g, '-').slice(0, 40);
    const lead: Row = (ctx.lead && normMobile(ctx.lead.mobile || '') === normMobile(ctx.mobile)) ? ctx.lead :
      { key: 'lead:' + psid + ':' + ctx.mobile + ':' + ctx.role + ':' + svcKey, psid, role: ctx.role, full_info: ctx.convo, mobile: ctx.mobile, at: new Date().toISOString() };
    if (!lead.full_info) lead.full_info = ctx.convo;
    const r = await startOtpVerification(env, psid, ctx.mobile, lead, ctx.parsed || { role: ctx.role, mobile: ctx.mobile }, { noNotice: true });
    return { ok: !!r.sent || r.status === 'verified' || r.status === 'already_pending', ...r };
  }
  if ((p.resends || 0) >= 3) return { ok: false, status: 'resend_limit', sent: false };
  if (Date.now() - (p.lastSent || 0) < 60000) return { ok: false, status: 'wait_one_minute', sent: false };
  if (!(await otpSendAllowed(env, psid, p.mobile))) { await failLog(env, 'otp_rate_limit', { psid, error: 'daily_limit_resend' }); return { ok: false, status: 'rate_limited', sent: false }; }
  const code = String(Math.floor(100000 + Math.random() * 900000));
  p.hash = await otpHash(env, code, psid); p.exp = Date.now() + 5 * 60 * 1000; p.attempts = 0; p.resends = (p.resends || 0) + 1; p.lastSent = Date.now();
  await env.STATE.put('otp:' + psid, JSON.stringify(p), { expirationTtl: 300 });
  const sent = await sendOtpSms(env, p.mobile, code);
  if (sent) await otpSendRecord(env, psid, p.mobile);
  return { ok: sent, status: sent ? 'sent' : 'send_failed', sent };
}

// Deterministic Telegram OTP entry (Ira 2026-12-29, safest route):
// code/resend never reach the AI, session history or chat_messages.
// Returns true when consumed. Messenger keeps the AI-tool route.
function extractOtpCandidate(text: string): string | null {
  const t = bnDigits(String(text || '')).replace(/(\+?880|0)1[3-9]\d{8}/g, ' ');
  const m = t.match(/(?:^|\D)(\d{6})(?:\D|$)/);
  return m ? m[1] : null;
}
async function handleTelegramOtpReply(env: Env, psid: string, text: string): Promise<boolean> {
  if (!isTelegramPsid(psid) || !env.STATE) return false;
  let pend = null; try { pend = JSON.parse(await env.STATE.get('otp:' + psid) || 'null'); } catch {}
  const code = extractOtpCandidate(text);
  const reply = async (msg: string) => {
    await appendSession(env, psid, 'user', '[যাচাই কোড পাঠানো হয়েছে]');
    const sent: any = await send(env, psid, msg);
    if (sent && sent.ok) await appendSession(env, psid, 'assistant', msg);
    return true;
  };
  if (pend && isOtpResendRequest(text)) {
    const r = await resendOtp(env, psid);
    if (r.sent) return reply('নতুন যাচাই কোড আবার SMS পাঠানো হয়েছে। অনুগ্রহ করে কোডটি এখানে পাঠান।');
    if (r.status === 'wait_one_minute') return reply('এক মিনিট পর আবার কোড পাঠানো যাবে। অনুগ্রহ করে একটু অপেক্ষা করুন।');
    if (r.status === 'resend_limit' || r.status === 'rate_limited')
      return reply('আজ অনেকবার যাচাই কোড পাঠানো হয়েছে। অনুগ্রহ করে আগামীকাল আবার চেষ্টা করুন, অথবা নিজের মোবাইল নম্বরটি কন্টাক্ট বাটন চেপে শেয়ার করুন।');
    return reply(otpFailNotice(psid));
  }
  if (pend && code) {
    const r = await verifyOtpCode(env, psid, code);
    if (r.ok && r.num_change) {
      if (r.num_change.kind === 'number_hold') return reply('ধন্যবাদ, নতুন মোবাইল নম্বর যাচাই সম্পন্ন হয়েছে।');
      return reply('ধন্যবাদ, নতুন মোবাইল নম্বর যাচাই সম্পন্ন হয়েছে এবং আপনার রেজিস্ট্রেশনে নম্বরটি পরিবর্তন করা হয়েছে।');
    }
    if (r.ok && r.address_check && !r.address_check.ok) {
      return reply('ধন্যবাদ, মোবাইল নম্বর যাচাই সম্পন্ন হয়েছে। ' + addressCorrectionMsg(r.address_check, psid));
    }
    if (r.ok) {
      const miss: string[] = Array.isArray(r.missing) ? r.missing : [];
      const done = await reply(miss.length
        ? 'ধন্যবাদ, মোবাইল নম্বর যাচাই সম্পন্ন হয়েছে। রেজিস্ট্রেশন সম্পূর্ণ করতে এই তথ্যগুলো বাকি আছে:\n' +
          miss.map((x: string, i: number) => '১২৩৪৫৬৭৮৯'[i] + '. ' + x).join('\n')
        : 'ধন্যবাদ, মোবাইল নম্বর যাচাই সম্পন্ন হয়েছে এবং আপনার রেজিস্ট্রেশন সম্পূর্ণ হয়েছে। ' + workLineFor(psid));
      if (!miss.length && r.provider_id && !r.places_known)
        await askProviderPlaces(env, psid, r.provider_id, r.category_ids || []);
      return done;
    }
    if (r.status === 'wrong_code')
      return reply('কোডটি সঠিক নয়। অনুগ্রহ করে SMS-এর কোডটি আবার যাচাই করে পাঠান।');
    if (r.status === 'expired')
      return reply('কোডটির মেয়াদ শেষ। নতুন কোড পেতে লিখুন: আসেনি — অথবা নিজের মোবাইল নম্বরটি কন্টাক্ট বাটন চেপে শেয়ার করুন।');
    if (r.status === 'too_many_attempts')
      return reply('অনেকবার ভুল কোড দেওয়া হয়েছে। নতুন কোড পেতে মোবাইল নম্বরটি আবার পাঠান, অথবা কন্টাক্ট বাটন চেপে নিজের নম্বর শেয়ার করুন।');
    return reply('দুঃখিত, যাচাই সম্পন্ন করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
  }
  if (!pend && /^\d{6}$/.test(bnDigits(text).trim())) {
    const v = await verifiedRegistration(env, psid).catch(() => null);
    if (!v) return reply('এই মুহূর্তে কোনো যাচাই কোড অপেক্ষমাণ নেই, অথবা কোডটির মেয়াদ শেষ। মোবাইল নম্বরটি আবার পাঠালে নতুন কোড পাঠানো হবে, অথবা কন্টাক্ট বাটন চেপে নিজের নম্বর শেয়ার করুন।');
  }
  return false;
}

// User data deletion + notification opt-out (Meta policy pages promise
// these; implemented in app, not only written). Deletion is two-step:
// request -> explicit confirmation within 15 minutes, same Messenger
// account. Direct replies still work; proactive order/job notifications
// stop when opted out. OTP the user themselves starts is unaffected.
async function handlePrivacyRequest(env: Env, psid: string, text: string) {
  if (!env.DB || !env.STATE) return false;
  const t = text.trim();
  const stop = /^(নোটিফিকেশন বন্ধ করুন|নোটিফিকেশন বন্ধ করো|নোটিফিকেশন বন্ধ|stop notifications?|turn off notifications?|notifications? off)[।.! ]*$/i.test(t);
  const start = /^(নোটিফিকেশন চালু করুন|নোটিফিকেশন চালু করো|নোটিফিকেশন চালু|start notifications?|turn on notifications?|notifications? on)[।.! ]*$/i.test(t);
  if (stop || start) {
    await ensureFeatures(env);
    if (stop) await env.STATE.put('notify_off:' + psid, '1', { expirationTtl: 60 * 60 * 24 * 365 });
    else await env.STATE.delete('notify_off:' + psid);
    const val = stop ? 0 : 1;
    try { await env.DB.prepare('UPDATE providers SET notifications_enabled=? WHERE psid=?').bind(val, psid).run(); } catch {}
    try { await env.DB.prepare('UPDATE customers SET notifications_enabled=? WHERE psid=?').bind(val, psid).run(); } catch {}
    await send(env, psid, stop
      ? 'নোটিফিকেশন বন্ধ করা হয়েছে। এখন থেকে কাজ/অর্ডারের আপডেট পাঠানো হবে না। আবার চালু করতে লিখুন: নোটিফিকেশন চালু করুন'
      : 'নোটিফিকেশন চালু করা হয়েছে। এখন থেকে কাজ/অর্ডারের আপডেট পাঠানো হবে।');
    return true;
  }
  const confirm = /^(হ্যাঁ,? মুছে দিন|হ্যা,? মুছে দিন|yes,? delete|confirm delete|মুছে দিন নিশ্চিত)[।.! ]*$/i.test(t);
  if (confirm) {
    const pending = await env.STATE.get('deleteconfirm:' + psid);
    if (!pending) { await send(env, psid, 'তথ্য মুছে ফেলার কোনো অপেক্ষমাণ অনুরোধ পাওয়া যায়নি। মুছতে চাইলে লিখুন: আমার তথ্য মুছে দিন'); return true; }
    await ensureFeatures(env); await ensureMatches(env);
    const provs = (await env.DB.prepare('SELECT id FROM providers WHERE psid=?').bind(psid).all()).results || [];
    const custs = (await env.DB.prepare('SELECT id FROM customers WHERE psid=?').bind(psid).all()).results || [];
    for (const c of custs) {
      try { await env.DB.prepare('DELETE FROM matches WHERE request_id IN (SELECT id FROM requests WHERE customer_id=?)').bind(c.id).run(); } catch {}
      try { await env.DB.prepare('DELETE FROM requests WHERE customer_id=?').bind(c.id).run(); } catch {}
    }
    for (const pr of provs) {
      try { await env.DB.prepare('DELETE FROM matches WHERE provider_id=?').bind(pr.id).run(); } catch {}
      try { await env.DB.prepare('DELETE FROM provider_categories WHERE provider_id=?').bind(pr.id).run(); } catch {}
    }
    const deletes: Array<[string, any[]]> = [
      ['DELETE FROM providers WHERE psid=?', [psid]],
      ['DELETE FROM customers WHERE psid=?', [psid]],
      ['DELETE FROM lead_staging WHERE psid=?', [psid]],
      ['DELETE FROM ai_retry WHERE psid=?', [psid]], ['DELETE FROM chat_messages WHERE psid=?', [psid]], ['DELETE FROM channel_links WHERE psid=?', [psid]],
      ['DELETE FROM msg_queue WHERE psid=?', [psid]],
      ['UPDATE fail_logs SET psid=NULL WHERE psid=?', [psid]],
      ["DELETE FROM kv WHERE key LIKE ?", ['verified:' + psid + ':%']],
    ];
    for (const [sql, binds] of deletes) { try { await env.DB.prepare(sql).bind(...binds).run(); } catch {} }
    for (const key of ['hist:', 'summary:', 'session:', 'lastin:', 'otp:', 'notify_off:', 'deleteconfirm:', 'conv:', 'placeask:', 'placeactual:', 'salaryask:', 'gotjobask:'])
      { try { await env.STATE.delete(key + psid); } catch {} }
    await send(env, psid, 'আপনার কাছের সেবা-র তথ্য মুছে ফেলা হয়েছে। সেবাদাতা/কাস্টমার রেজিস্ট্রেশন, অপেক্ষমাণ OTP, নোটিফিকেশন সেটিং ও কথোপকথনের ইতিহাস আমাদের সিস্টেম থেকে মুছে দেওয়া হয়েছে। আবার সেবা দিতে বা নিতে চাইলে নতুন করে মেসেজ করুন।');
    return true;
  }
  const del = /(আমার তথ্য মুছে দিন|আমার তথ্য ডিলিট|তথ্য মুছে ফেলুন|delete my (information|data|account)|delete my info)/i.test(t);
  if (!del) return false;
  const prov = await env.DB.prepare('SELECT id,mobile FROM providers WHERE psid=?').bind(psid).first();
  const cust = await env.DB.prepare('SELECT id,mobile FROM customers WHERE psid=?').bind(psid).first();
  const lead = await env.DB.prepare('SELECT id FROM lead_staging WHERE psid=? LIMIT 1').bind(psid).first().catch(() => null);
  if (!prov && !cust && !lead) {
    await send(env, psid, (isTelegramPsid(psid) ? 'এই টেলিগ্রাম অ্যাকাউন্টে আপনার কোনো সেবাদাতা/কাস্টমার রেজিস্ট্রেশন পাওয়া যায়নি। অন্য মোবাইল নম্বর দিয়ে রেজিস্ট্রেশন করে থাকলে সেই নম্বরটি লিখে জানান।' : 'এই Messenger অ্যাকাউন্টে আপনার কোনো সেবাদাতা/কাস্টমার রেজিস্ট্রেশন পাওয়া যায়নি। অন্য মোবাইল নম্বর দিয়ে রেজিস্ট্রেশন করে থাকলে সেই নম্বরটি লিখে জানান।'));
    return true;
  }
  const mobileInText = (bnDigits(t).match(/01[3-9]\d{8}/) || [])[0];
  const knownMobiles = [prov?.mobile, cust?.mobile].filter(Boolean);
  if (mobileInText && knownMobiles.length && !knownMobiles.includes(mobileInText)) {
    await send(env, psid, (isTelegramPsid(psid) ? 'দেওয়া মোবাইল নম্বরটি এই টেলিগ্রাম অ্যাকাউন্টের রেজিস্ট্রেশনের সঙ্গে মিলছে না। নিরাপত্তার জন্য রেজিস্ট্রেশনের মোবাইল নম্বরটি ঠিকভাবে লিখুন।' : 'দেওয়া মোবাইল নম্বরটি এই Messenger অ্যাকাউন্টের রেজিস্ট্রেশনের সঙ্গে মিলছে না। নিরাপত্তার জন্য রেজিস্ট্রেশনের মোবাইল নম্বরটি ঠিকভাবে লিখুন।'));
    return true;
  }
  await env.STATE.put('deleteconfirm:' + psid, String(Date.now()), { expirationTtl: 900 });
  await send(env, psid, 'আপনি কি নিশ্চিত যে কাছের সেবা থেকে আপনার সব তথ্য মুছে ফেলতে চান? মুছে ফেললে রেজিস্ট্রেশন, কাজ/অর্ডারের আপডেট ও কথোপকথনের ইতিহাস থাকবে না। নিশ্চিত করতে ১৫ মিনিটের মধ্যে লিখুন: হ্যাঁ, মুছে দিন');
  return true;
}


// Registration cancellation (Ira 2026-12-29): user may cancel their
// registration. Distinct from full data deletion (আমার তথ্য মুছে দিন,
// hard delete) and নোটিফিকেশন বন্ধ (pause only): here provider/customer
// rows are deactivated (status='cancelled', history kept in DB),
// matching/notifications stop, open requests cancelled, proposals
// retired+scrubbed. Two-step typed-text confirm only (Ira: no buttons for cancel/delete/opt-out).
// Re-register later by messaging again (insert reactivates the row).
async function activeRegistrations(env: Env, psid: string) {
  await ensureFeatures(env);
  const provs = (await env.DB.prepare(
    "SELECT id FROM providers WHERE psid=? AND COALESCE(status,'active')<>'cancelled'").bind(psid).all()).results || [];
  const custs = (await env.DB.prepare(
    "SELECT id FROM customers WHERE psid=? AND COALESCE(status,'active')<>'cancelled'").bind(psid).all()).results || [];
  return { provs, custs };
}
async function handleRegistrationCancel(env: Env, psid: string, text: string) {
  if (!env.DB || !env.STATE) return false;
  const t = String(text || '').trim();
  const isYes = /^(হ্যাঁ,? বাতিল করুন|হ্যা,? বাতিল করুন|yes,? cancel( my)? registration)[।.! ]*$/i.test(t);
  const isNo = /^(না,? থাকুক|না,? বাতিল করবেন না|no,? keep( it)?)[।.! ]*$/i.test(t);
  const isRequest = /(রেজিস্ট্রেশন বাতিল|আমার রেজিস্ট্রেশন.*বাতিল|বাতিল.*রেজিস্ট্রেশন|cancel (my )?registration|registration cancel)/i.test(t)
    && !/মুছে|ডিলিট|delete/i.test(t);
  if (!isYes && !isNo && !isRequest) return false;
  const pending = await env.STATE.get('regcancel:' + psid).catch(() => null);
  if (isNo) {
    if (!pending) return false; // generic "না" is not ours
    await env.STATE.delete('regcancel:' + psid).catch(() => {});
    await send(env, psid, 'ঠিক আছে, আপনার রেজিস্ট্রেশন আগের মতোই থাকলো। কোনো পরিবর্তন করা হয়নি।');
    return true;
  }
  const { provs, custs } = await activeRegistrations(env, psid);
  if (isRequest && !isYes) {
    if (!provs.length && !custs.length) {
      await send(env, psid, 'এই অ্যাকাউন্টে বাতিল করার মতো কোনো সক্রিয় রেজিস্ট্রেশন পাওয়া যায়নি। সেবা দিতে বা নিতে চাইলে মেসেজ করে রেজিস্ট্রেশন করুন।');
      return true;
    }
    await env.STATE.put('regcancel:' + psid, String(Date.now()), { expirationTtl: 900 });
    const roles = [provs.length ? 'সেবাদাতা' : '', custs.length ? 'কাস্টমার' : ''].filter(Boolean).join(' ও ');
    await send(env, psid,
      'আপনি কি আপনার ' + roles + ' রেজিস্ট্রেশন বাতিল করতে চান? বাতিল করলে কাজের প্রস্তাব/ম্যাচিং ও নোটিফিকেশন বন্ধ হবে, খোলা সেবার অনুরোধ বাতিল হবে। আপনার তথ্যের ইতিহাস মুছে যাবে না; পরে আবার মেসেজ করে নতুন করে রেজিস্ট্রেশন করতে পারবেন। সব তথ্য মুছতে চাইলে লিখুন: আমার তথ্য মুছে দিন। নিশ্চিত করতে লিখুন: হ্যাঁ, বাতিল করুন। না চাইলে লিখুন: না, থাকুক');
    return true;
  }
  // Confirm (button or text). Wrong/duplicate confirm is safe.
  if (!pending) {
    await send(env, psid, (!provs.length && !custs.length)
      ? 'আপনার কোনো সক্রিয় রেজিস্ট্রেশন নেই, তাই বাতিল করার কিছু নেই। আবার সেবা দিতে বা নিতে চাইলে মেসেজ করুন।'
      : 'রেজিস্ট্রেশন বাতিলের কোনো অপেক্ষমাণ অনুরোধ পাওয়া যায়নি। বাতিল করতে চাইলে প্রথমে লিখুন: রেজিস্ট্রেশন বাতিল');
    return true;
  }
  await env.STATE.delete('regcancel:' + psid).catch(() => {});
  if (!provs.length && !custs.length) {
    await send(env, psid, 'আপনার রেজিস্ট্রেশন ইতিমধ্যে বাতিল আছে। আবার সেবা দিতে বা নিতে চাইলে মেসেজ করে নতুন করে রেজিস্ট্রেশন করুন।');
    return true;
  }
  await ensureMatches(env);
  const now = new Date().toISOString();
  // Customer side: cancel open/informed/accepted requests, retire proposals.
  for (const c of custs) {
    const open = (await env.DB.prepare(
      "SELECT id FROM requests WHERE customer_id=? AND status IN ('open','informed','accepted')").bind(c.id).all()).results || [];
    for (const req of open) {
      const upd = await env.DB.prepare(
        "UPDATE requests SET status='cancelled',updated_at=? WHERE id=? AND status IN ('open','informed','accepted')")
        .bind(now, req.id).run();
      if (upd.meta && upd.meta.changes > 0) {
        try { await env.DB.prepare("UPDATE matches SET provider_response='expired' WHERE request_id=? AND provider_response IS NULL").bind(req.id).run(); } catch {}
        try { await retireProposalMessages(env, req.id, { note: 'কাস্টমার রেজিস্ট্রেশন বাতিল করেছেন, তাই এই কাজের অনুরোধটি বন্ধ করা হয়েছে। পরের কাজ এলে জানানো হবে।' }); } catch {}
      }
    }
  }
  // Provider side: retire pending proposals; accepted job reopens for others.
  for (const pr of provs) {
    const mine = (await env.DB.prepare(
      `SELECT mt.id AS match_id, mt.request_id, r.status AS req_status, c.psid AS customer_psid
       FROM matches mt JOIN requests r ON r.id=mt.request_id JOIN customers c ON c.id=r.customer_id
       WHERE mt.provider_id=? AND r.status IN ('open','informed','accepted')`).bind(pr.id).all()).results || [];
    for (const m of mine) {
      try { await env.DB.prepare("UPDATE matches SET provider_response='expired' WHERE id=? AND provider_response IS NULL").bind(m.match_id).run(); } catch {}
      try { await retireProposalMessages(env, m.request_id, { onlyMatchId: m.match_id, note: 'আপনার রেজিস্ট্রেশন বাতিল করা হয়েছে, তাই এই কাজের প্রস্তাবটি আর প্রযোজ্য নয়।' }); } catch {}
      if (m.req_status === 'accepted') {
        const upd = await env.DB.prepare(
          "UPDATE requests SET status='informed',updated_at=? WHERE id=? AND status='accepted'").bind(now, m.request_id).run();
        if (upd.meta && upd.meta.changes > 0) {
          if (m.customer_psid) { try { await sendSmart(env, m.customer_psid, 'আপডেট: ওই সেবাদাতা আর available নন। আমরা অন্য কাছের সেবাদাতাদের জানাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।'); } catch {} }
          try { await notifyProvidersForRequest(env, m.request_id, 1); } catch {}
        }
      }
    }
  }
  for (const pr of provs) {
    try { await env.DB.prepare("UPDATE providers SET status='cancelled',notifications_enabled=0,cancelled_at=?,updated_at=? WHERE id=?").bind(now, now, pr.id).run(); } catch {}
  }
  for (const c of custs) {
    try { await env.DB.prepare("UPDATE customers SET status='cancelled',notifications_enabled=0,cancelled_at=?,updated_at=? WHERE id=?").bind(now, now, c.id).run(); } catch {}
  }
  try { await env.STATE.put('notify_off:' + psid, '1', { expirationTtl: 60 * 60 * 24 * 365 }); } catch {}
  try { await env.STATE.delete('tgkb:' + psid); } catch {}
  telegramKeyboardDonePsids.delete(psid); telegramContactKeyboardPsids.delete(psid);
  const done = 'আপনার রেজিস্ট্রেশন বাতিল করা হয়েছে। এখন থেকে কাজের প্রস্তাব/ম্যাচিং ও নোটিফিকেশন পাঠানো হবে না, খোলা অনুরোধ বন্ধ করা হয়েছে। আপনার তথ্যের ইতিহাস আমাদের কাছে সংরক্ষিত আছে; পরে আবার সেবা দিতে বা নিতে চাইলে মেসেজ করে নতুন করে রেজিস্ট্রেশন করতে পারবেন।';
  await send(env, psid, done);
  try { await appendSession(env, psid, 'assistant', done); } catch {}
  return true;
}

async function handleCancelRequest(env: Env, psid: string, text: string){
  if(!env.DB||text.length>40||!/^(বাতিল|cancel|কাজ বাতিল|অনুরোধ বাতিল|বাতিল করুন|বাতিল করো|বাতিল করেন)[।.! ]*$/i.test(text.trim())) return false;
  const cust=await env.DB.prepare('SELECT id FROM customers WHERE psid=?').bind(psid).first();
  if(!cust) return false;
  await ensureMatches(env);
  const open=(await env.DB.prepare("SELECT id FROM requests WHERE customer_id=? AND status IN ('open','informed','accepted')").bind(cust.id).all()).results||[];
  if(!open.length) return false;
  const r=await env.DB.prepare("UPDATE requests SET status='cancelled',updated_at=? WHERE customer_id=? AND status IN ('open','informed','accepted')").bind(new Date().toISOString(),cust.id).run();
  if(r.meta&&r.meta.changes>0){
    for(const req of open){
      const provs=(await env.DB.prepare("SELECT DISTINCT p.psid FROM matches mt JOIN providers p ON p.id=mt.provider_id WHERE mt.request_id=? AND p.psid<>''").bind(req.id).all()).results||[];
      for(const pr of provs) { try{ await sendSmart(env,pr.psid,'কাস্টমার সেবার অনুরোধটি বাতিল করেছেন। এই কাজটি আর করতে হবে না।'); }catch{} }
      try{ await retireProposalMessages(env,req.id,{note:'কাস্টমার সেবার অনুরোধটি বাতিল করেছেন। এই কাজটি আর করতে হবে না।'}); }catch{}
    }
    await send(env,psid,'আপনার সেবার অনুরোধ বাতিল করা হয়েছে। পরে দরকার হলে আবার জানাবেন।');return true;}
  return false;
}

async function handleTextAI(env: Env, psid: string, textRaw: string, receivedAt = Date.now(), turnKey?: string) {
  const turn = turnKey || ('t' + receivedAt);
  const text = String(textRaw || '').trim();
  if (!text) return;
  const otpCodeTurn = isTelegramPsid(psid) && !!extractOtpCandidate(text);
  await logChat(env, psid, 'user', otpCodeTurn ? '[যাচাই কোড পাঠানো হয়েছে]' : text);
  // Waiting timer from receipt (enqueue already started it; reuse).
  const guard = waitingGuardFor(env, psid, receivedAt, text, turn);
  await senderAction(env, psid, 'mark_seen');
  await senderAction(env, psid, 'typing_on');
  // Typing only during Phase 1 (refresh 10s); Phase 2 start stops it
  // and sends typing_off via typingPhaseCallbacks. Waiting msgs continue.
  startTypingGuard(env, psid);
  const handlerStartedAt = Date.now();
  let replySent = false;
  try {
    if (env.STATE) await env.STATE.put('lastin:' + psid, String(receivedAt), { expirationTtl: 60 * 60 * 24 * 365 });
    if (await handleTelegramOtpReply(env, psid, text)) {
      guard.stopped = true; guard.stoppedReason = 'done'; guard.awaitingRetry = false;
      if (guard.timer) clearTimeout(guard.timer);
      stopTypingGuard(psid);
      return;
    }
    const deterministic = [handleNumberChangeOtpReply, handleNumberChangeRequest, handlePrivacyRequest, handleRegistrationCancel, handleCancelRequest, handleSalaryReply,
      handleGotJobReply, handlePlaceActualReply, handlePlaceAnswer, handleCallConfirmation, handleProviderAccept];
    for (const handler of deterministic) {
      if (await handler(env, psid, text)) {
        replySent = (lastMessageSentAt.get(psid) || 0) >= receivedAt;
        if (!replySent) {
          // Handled but its send failed: waiting guard fires at 15s and a
          // retry row guarantees a later real reply/fallback. Generic text
          // so an OTP code is never stored in ai_retry.
          guard.awaitingRetry = true; // waiting sequence must survive handler return
          await failLog(env, 'deterministic_send', { psid, error: handler.name + ' handled but no outbound sent' });
          try { await scheduleAiRetry(env, psid, 'আমার রেজিস্ট্রেশন সম্পন্ন হয়েছে কিনা জানান', { turnKey: turn }); }
          catch (e: any) { await failLog(env, 'ai_retry_schedule', { psid, error: e.message }); }
          if (isSendRestricted(psid)) { try { await maybeSmsFallback(env, psid, text, true); } catch {} }
        }
        return;
      }
    }
    if (!isTelegramPsid(psid)) {
      // Ira 2026-12-29: NO registration on Messenger; refer to Telegram.
      // Deterministic rotating variants, zero AI, no insert/request.
      // Existing registered status question: status + referral.
      let statusLine: string | undefined;
      if (/রেজিস্ট্রেশন|স্ট্যাটাস|status|আমার তথ্য|কাজ পেয়েছি|আপডেট/i.test(text)) {
        const v = await verifiedRegistration(env, psid).catch(() => null);
        if (v) statusLine = 'আপনার রেজিস্ট্রেশন আমাদের কাছে আছে' + (v.service ? ' (' + v.service + ')' : '') + '। নতুন কাজ ও আপডেটের জন্য টেলিগ্রামে যুক্ত হোন।';
      }
      const referral = messengerReferralText(psid, statusLine);
      if (isSendRestricted(psid)) {
        guard.stopped = true; guard.stoppedReason = 'restricted'; guard.awaitingRetry = false;
        if (guard.timer) clearTimeout(guard.timer);
        stopTypingGuard(psid);
        try { await scheduleAiRetry(env, psid, text, { nextAt: fbCooldownUntil(psid), turnKey: turn }); } catch {}
        try { await maybeSmsFallback(env, psid, text); } catch {}
        return;
      }
      guard.stopped = true; guard.stoppedReason = 'done'; guard.awaitingRetry = false;
      if (guard.timer) clearTimeout(guard.timer);
      stopTypingGuard(psid);
      await appendSession(env, psid, 'user', text);
      const sentRef: any = await send(env, psid, referral);
      if (sentRef && sentRef.ok) await appendSession(env, psid, 'assistant', referral);
      else { try { await scheduleAiRetry(env, psid, text, { turnKey: turn }); } catch {} }
      return;
    }
    if (isSendRestricted(psid)) {
      // Restricted (incl. hard 2022): do not burn AI or Graph calls.
      // Queue ONE merged ai_retry for restriction end + SMS fallback.
      guard.stopped = true; guard.stoppedReason = 'restricted'; guard.awaitingRetry = false;
      if (guard.timer) clearTimeout(guard.timer);
      stopTypingGuard(psid);
      try { await scheduleAiRetry(env, psid, text, { nextAt: fbCooldownUntil(psid), turnKey: turn }); }
      catch (e: any) { await failLog(env, 'ai_retry_schedule', { psid, error: e.message }); }
      try { await maybeSmsFallback(env, psid, text); } catch {}
      return;
    }
    const now = Date.now();
    let session = null; let history = []; let summary = '';
    if (env.STATE) {
      try { session = JSON.parse(await env.STATE.get('session:' + psid) || 'null'); } catch {}
      try { history = JSON.parse(await env.STATE.get('hist:' + psid) || '[]'); } catch {}
      summary = await env.STATE.get('summary:' + psid) || '';
    }
    if (!Array.isArray(history)) history = [];
    // Ira: never reset/delete the session (not on শুরু/আবার শুরু/restart, not on idle) — always continue the previous session/history.
    if (!session || !session.lastActivity) {
      session = { id: now.toString(36) + Math.random().toString(36).slice(2, 8), started: now, lastActivity: now, turns: 0 };
    }
    history.push({ role: 'user', content: text });
    const chars = history.reduce((n, m) => n + (m.content || '').length, 0);
    // Ira 2026-12-21: keep last 20 messages. Summarize only messages
    // falling out of the 20 (or very long history), keep last 20 verbatim.
    if (history.length > 20 || chars > 20000) {
      const older = history.slice(0, Math.max(0, history.length - 20));
      const toSummarize = older.length ? older : history.slice(0, Math.ceil(history.length / 2));
      const keep = history.slice(-20);
      const s = await callAI(env, [
        { role: 'system', content: SUMMARY_PROMPT },
        { role: 'user', content: (summary ? 'আগের সারসংক্ষেপ: ' + summary + '\n\n' : '') + toSummarize.map(m => m.role + ': ' + m.content).join('\n') },
      ], psid, typingPhaseCallbacks(env, psid));
      if (s) { summary = s; history = keep; if (env.STATE) await env.STATE.put('summary:' + psid, summary, { expirationTtl: 60 * 60 * 24 * 365 }); }
      else { history = history.slice(-20);
        await failLog(env, 'summary_ai', { psid, error: 'summary models failed; continuing to reply' }); }
    }
    session.turns = (session.turns || 0) + 1; session.lastActivity = now;
    // Waiting guard (started at receipt) sends WAITING_MSG at 15s if no
    // outbound yet; AI keeps trying with no total time budget (Ira).
    const addressCheck = await addressPrecheck(env, history.slice(0, -1), text).catch(() => null);
    let reply = await aiReply(env, psid, text, { history, session, summary, addressCheck, typingCallbacks: typingPhaseCallbacks(env, psid) });
    let waitingSent = guard.waitingSent;
    // AI failed on all providers (any stage incl. summary): waiting alone
    // is not final — schedule retry 20m x3 then FALLBACK_MSG, guaranteed
    // delivery. Fast failure before 15s: send waiting now, once.
    if (!reply) {
      guard.awaitingRetry = true; // keep every-15s waiting until retry/fallback, not silence
      try { await scheduleAiRetry(env, psid, text, { turnKey: turn }); } catch (e: any) { await failLog(env, 'ai_retry_schedule', { psid, error: e.message }); }
      if (!waitingSent && (lastMessageSentAt.get(psid) || 0) < receivedAt) {
        const wSent = await send(env, psid, WAITING_MSG);
        waitingSent = !!(wSent && wSent.ok); guard.waitingSent = waitingSent; if (waitingSent && guard.stage < 1) guard.stage = 1;
        if (!waitingSent) { await failLog(env, 'waiting_send', { psid, status: wSent?.status || 0, error: 'waiting send failed (fast AI failure)' });
          if ((wSent as any)?.restricted) { try { await maybeSmsFallback(env, psid, text); } catch {} } }
      }
      reply = WAITING_MSG;
    }
    reply = stripMarkdown(reply);
    // Never claim a code was sent before deterministic OTP actually sends
    // it (provider 202). Pending/verified state is the only exception.
    if (!otpRequiredFor(env, psid)) reply = guardOtpOffReply(reply);
    try {
      const earlyMobile = findMobileInText(history.filter(h => h.role === 'user').map(h => h.content || '').join('\n'));
      let codeAlreadySent = false;
      if (earlyMobile && env.STATE) {
        let pend = null; try { pend = JSON.parse(await env.STATE.get('otp:' + psid) || 'null'); } catch {}
        codeAlreadySent = !!(pend && normMobile(pend.mobile) === normMobile(earlyMobile) && Date.now() < pend.exp) ||
          !!(await env.STATE.get('verified:' + psid + ':' + normMobile(earlyMobile)));
      }
      if (otpRequiredFor(env, psid) && !codeAlreadySent) reply = guardCodeSentClaim(reply);
    } catch {}
    try {
      if (isTelegramPsid(psid) && env.STATE && await env.STATE.get('otp:' + psid))
        reply = reply.replace(/রেজিস্ট্রেশন সম্পূর্ণ হয়েছে/g, 'রেজিস্ট্রেশন এখনো সম্পূর্ণ হয়নি, যাচাই বাকি আছে')
          .replace(/রেজিস্ট্রেশন সম্পন্ন হয়েছে/g, 'রেজিস্ট্রেশন এখনো সম্পন্ন হয়নি, যাচাই বাকি আছে');
    } catch {}
    if (waitingSent && !(history[history.length - 1] || {}).content?.includes(WAITING_MSG))
      history.push({ role: 'assistant', content: WAITING_MSG });
    if (reply !== WAITING_MSG) history.push({ role: 'assistant', content: reply });
    history = history.slice(-20);
    if (env.STATE) {
      await env.STATE.put('hist:' + psid, JSON.stringify(history), { expirationTtl: 60 * 60 * 24 * 365 });
      await env.STATE.put('session:' + psid, JSON.stringify(session), { expirationTtl: 60 * 60 * 24 * 365 });
    }
    // Send the reply first; lead saving must not delay the answer.
    // If the send itself fails, schedule a retry so the user still gets
    // a response (waiting/fallback guarantee), never mark it delivered.
    if (!(waitingSent && reply === WAITING_MSG)) {
      const sent = await send(env, psid, reply);
      replySent = !!(sent && sent.ok);
      if (!replySent) {
        guard.awaitingRetry = true;
        await failLog(env, 'reply_send', { psid, status: sent?.status || 0, error: 'reply send failed' });
        try { await scheduleAiRetry(env, psid, text, { turnKey: turn }); } catch (e: any) { await failLog(env, 'ai_retry_schedule', { psid, error: e.message }); }
        if ((sent as any)?.restricted) { try { await maybeSmsFallback(env, psid, text); } catch {} }
      }
    } else replySent = true;
    // Completed lead: single full-info message OR info spread across messages.
    const userConvo = history.filter(h => h.role === 'user').map(h => h.content || '').join('\n');
    const m = bnDigits(userConvo).replace(/[\s-]/g, '').match(/(\+?880|0)1[3-9]\d{8}/);
    if (!m) return;
    const lower = userConvo.toLowerCase();
    const provIdx = Math.max(...['সেবা দেবো','সেবা দেব','সেবা দিব','সেবা দিতে চাই','কাজ চাই','কাজ খুঁজছি','সার্ভিস দেবো','সার্ভিস দেব','seba dibo','seba debo','service dibo','kaj chai','kaj khujchi','dite chai'].map(s => lower.lastIndexOf(s)));
    const custIdx = Math.max(...['সেবা নেবো','সেবা নেব','সেবা নিব','সেবা নিতে চাই','সেবা দরকার','সেবা লাগবে','সার্ভিস দরকার','সার্ভিস লাগবে','লাগবে','দরকার','seba nibo','seba nebo','lagbe','lagbay','dorkar','korte hobe','kortay hobay','service needed','need a','i need'].map(s => lower.lastIndexOf(s)));
    const role = custIdx > provIdx ? 'customer' : (provIdx >= 0 ? 'provider' : 'unknown');
    // Verified + already registered: do not burn another AI parse/category
    // traversal per message. Reuse DB fields + deterministic extraction;
    // full AI parse only for a new opposite-role request.
    const verifiedRow = await verifiedRegistration(env, psid);
    const oppositeIntent = verifiedRow && ((verifiedRow.role === 'provider' && /সেবা নেবো|সেবা নিব|সেবা লাগবে|সেবা দরকার/.test(text)) ||
      (verifiedRow.role === 'customer' && /সেবা দেবো|সেবা দিব|কাজ চাই|চাকরি চাই/.test(text)));
    let parsedNow: Row;
    if (verifiedRow && !oppositeIntent && normMobile(verifiedRow.mobile) === normMobile(m[0])) {
      const det = extractKnownFields(userConvo);
      let catIds: number[] = [];
      if (verifiedRow.role === 'provider') {
        try { const cs = await env.DB.prepare('SELECT category_id FROM provider_categories WHERE provider_id=?').bind(verifiedRow.id).all();
          catIds = (cs.results || []).map((c: any) => Number(c.category_id)); } catch {}
      }
      parsedNow = { role: verifiedRow.role, name: verifiedRow.name, mobile: m[0],
        district: verifiedRow.district, upazila: verifiedRow.upazila, area: verifiedRow.area,
        address: verifiedRow.address || null, service: verifiedRow.service || null,
        service_area: det.service_area || verifiedRow.service_area || null,
        experience: det.experience || verifiedRow.experience || null,
        service_type: verifiedRow.service_type || (/চাকরি/.test(userConvo) ? 'job' : null),
        note: det.note || verifiedRow.note || null, places: [], place: null,
        category_ids: catIds, urgent: false };
    } else {
      parsedNow = await aiParseLead(env, userConvo, role, m[0]);
    }
    if(!parsedNow||!parsedNow.name){ const g=(re: RegExp)=>{const x=userConvo.match(re);return x?x[1].trim():null;};
      parsedNow={role:role==='unknown'?'provider':role,name:g(/নাম[ঃ:]\s*([^\n]+)/),mobile:m[0],district:g(/জেলা[ঃ:]\s*([^\n]+)/),upazila:g(/থানা[ঃ:]\s*([^\n]+)/),area:g(/(?:গ্রাম|এলাকা)[ঃ:]\s*([^\n]+)/),address:null,service:/ড্রাইভ|গাড়ি|গাড়ি/.test(userConvo)?'ড্রাইভার':g(/সেবা[ঃ:]\s*([^\n]+)/),service_area:g(/কাজ করতে চাই\s*\n?([^\n]+)/),experience:g(/অভিজ্ঞতা[ঃ:]\s*([^\n]+)/),note:g(/গাড়ি[ঃ:]\s*([^\n]+)/)||g(/গাড়ি[ঃ:]\s*([^\n]+)/),service_type:/চাকরি/.test(userConvo)?'job':'own_work',urgent:false};
    }
    // Fill parser-missed fields deterministically from chat history so an
    // incomplete/null AI parse does not block OTP (Ira 2026-12-21).
    const detParsed = await deterministicParsedFromConvo(env, userConvo, role, m[0]);
    if (parsedNow) for (const k of ['name','district','upazila','area','service','service_area','experience','note','service_type'])
      if (!parsedNow[k] && detParsed[k]) parsedNow[k] = detParsed[k];
    const complete = parsedNow && parsedNow.name && parsedNow.district && (parsedNow.upazila || parsedNow.area) && (parsedNow.role === 'customer' || parsedNow.service) && parsedNow.role !== 'unknown';
    const singleFull = text.split('\n').filter(l => l.trim()).length >= 4;
    const leadRole = (parsedNow && parsedNow.role && parsedNow.role !== 'unknown') ? parsedNow.role : role;
    // Enough context: clear intent + service + location across history,
    // mobile format-valid. Explicit code/resend ask with known mobile
    // also triggers, even if parse/registration is still incomplete.
    const contextEnough = leadRole !== 'unknown' && !!(parsedNow && (leadRole === 'customer' || parsedNow.service)) &&
      !!(parsedNow && (parsedNow.district || parsedNow.upazila || parsedNow.area));
    const explicitCode = false; // Ira 2026-12-22: AI handles OTP/resend via tools; no system OTP detection
    if (!(complete || singleFull || contextEnough || explicitCode)) {
      // Truly missing essential info: ask numbered missing list only
      // (when mobile was just supplied or a code was asked for), and
      // promise no code. Skip if AI reply already gave a numbered list.
      if (explicitCode || findMobileInText(text)) {
        const miss = missingEssentialInfo(parsedNow || {}, leadRole);
        await sendMissingOnce(env, psid, miss, reply, !!verifiedRow);
      }
      return;
    }
    if (leadRole === 'unknown' && !explicitCode) return;
    const svcKey = String((parsedNow && parsedNow.service) || 'service').toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]+/g, '-').slice(0, 40);
    const lead: Row = { key: 'lead:' + psid + ':' + m[0] + ':' + leadRole + ':' + svcKey, psid, role: leadRole, full_info: complete ? userConvo : text, mobile: m[0], at: new Date().toISOString() };
    if (env.STATE) { const leadVal = JSON.stringify(lead); await env.STATE.put(lead.key, leadVal); await env.STATE.put('lead:' + psid, leadVal); }

    // Address gate after parsing, before OTP/insert/request (Ira
    // 2026-12-30). insertLeadD1 re-checks as central safety net; here
    // we also make sure the user actually gets a correction message
    // (once) if the AI reply did not already ask for it.
    if (parsedNow && parsedNow.district && parsedNow.upazila && parsedNow.area) {
      let gateCheck: Row | null = (addressCheck && addressCheck.area &&
        normalizePlace(addressCheck.area) === normalizePlace(parsedNow.area) &&
        normalizePlace(addressCheck.district) === normalizePlace(parsedNow.district))
        ? addressCheck : await verifyRegistrationAddress(env, parsedNow).catch(() => null);
      if (gateCheck && gateCheck.ok && leadRole === 'provider' && parsedNow.service_area) {
        const svcCheck = await verifyServiceArea(env, parsedNow).catch(() => null);
        if (svcCheck && !svcCheck.ok) gateCheck = svcCheck;
      }
      if (gateCheck && !gateCheck.ok) {
        parsedNow.address_check = gateCheck;
        try { await insertLeadD1(env, lead, parsedNow); } catch (e: any) { await failLog(env, 'address_gate_stage', { psid, error: e.message }); }
        const alreadyAsked = /(সঠিক|যাচাই|মিল)[^\n]{0,80}(এলাকা|গ্রাম)|(এলাকা|গ্রাম)[^\n]{0,80}(সঠিক|যাচাই|মিল|ইউনিয়ন|ওয়ার্ড)/.test(reply || '');
        if (!alreadyAsked) {
          const correction = addressCorrectionMsg(gateCheck, psid);
          const sentCorr: any = await send(env, psid, correction);
          if (sentCorr && sentCorr.ok) {
            history.push({ role: 'assistant', content: correction });
            history = history.slice(-20);
            if (env.STATE) await env.STATE.put('hist:' + psid, JSON.stringify(history), { expirationTtl: 60 * 60 * 24 * 365 });
            await logChat(env, psid, 'assistant', correction).catch(() => {});
          }
        }
        return;
      }
      if (gateCheck) parsedNow.address_check = gateCheck;
    }
    // OTP gate: do not insert/count until mobile verified by SMS code.
    // Temporary OTP-off experiment (Ira 2026-12-22): when OTP_ENABLED is
    // false, complete essential information inserts immediately with
    // mobile_confirmed=0 and otp_bypass=1; no SMS and no code notice.
    const verifiedAt = env.STATE ? Number(await env.STATE.get('verified:'+psid+':'+normMobile(m[0]))||0) : 0;
    const contactVerified = env.STATE ? !!(await env.STATE.get('contactverified:'+psid+':'+normMobile(m[0]))) : false;
    const verified = verifiedAt && (leadRole!=='customer' || contactVerified || Date.now()-verifiedAt < 7*24*60*60*1000);
    if (!otpRequiredFor(env, psid) && !verified) {
      const miss = missingEssentialInfo(parsedNow || {}, leadRole)
        .filter(x => !(leadRole === 'customer' && x === 'কোন সেবা নিবেন'));
      if (miss.length && !verifiedRow) {
        await sendMissingOnce(env, psid, miss, reply, false);
        return;
      }
    }
    if (otpRequiredFor(env, psid) && !verified) {
      await startOtpVerification(env, psid, m[0], lead, parsedNow);
      return;
    }
    lead.verified = !!verified;
    lead.otp_bypass = !otpRequiredFor(env, psid) && !verified;
    let leadResult = null;
    try { leadResult = await insertLeadD1(env, lead, parsedNow); } catch (e: any) { await failLog(env,'d1_insert',{psid,error:e.message}); }
    if (leadResult && leadResult.address_check && !leadResult.address_check.ok)
      await send(env, psid, addressCorrectionMsg(leadResult.address_check, psid)).catch(() => null);
    if (leadResult && leadRole === 'provider' && leadResult.status === 'imported' && !leadResult.places_known)
      await askProviderPlaces(env, psid, leadResult.id, leadResult.category_ids || [leadResult.category_id]);
    if (leadResult && leadRole === 'customer' && leadResult.status === 'imported' && !leadResult.duplicate_request) {
      await send(env, psid, leadResult.notified > 0
        ? 'আপনার এলাকার সেবাদাতাকে জানানো হয়েছে। তিনি কাজটি করতে রাজি হলে আমরা আপনাকে জানাবো।'
        : 'আপনার তথ্য সংরক্ষণ করা হয়েছে। এখনো কোনো সেবাদাতা নিশ্চিত করেননি; উপযুক্ত সেবাদাতা পাওয়া গেলে বা কেউ রাজি হলে আমরা আপনাকে জানাবো।');
    }
  } catch (e: any) { await failLog(env,'handle_text_ai',{psid,error:e.message,msg_len:text.length});
    if (!replySent && (lastMessageSentAt.get(psid) || 0) < receivedAt) {
      const sent = await send(env, psid, FALLBACK_MSG).catch(() => null);
      if (!(sent && sent.ok)) { guard.awaitingRetry = true;
        try { await scheduleAiRetry(env, psid, text, { turnKey: turn }); } catch (e2: any) { await failLog(env, 'ai_retry_schedule', { psid, error: e2.message }); }
      }
    } }
  // Sending a message already clears the typing indicator; only spend a
  // typing_off call when this handler sent nothing (error paths).
  finally { const wasTyping = typingGuards.has(psid); stopTypingGuard(psid); completeWaitingTurn(psid, turn);
    if (wasTyping && (lastMessageSentAt.get(psid) || 0) < handlerStartedAt) await senderAction(env, psid, 'typing_off'); }
}

// --- Queue system (Ira 2026-12-21 rollback: "rollback to queue
// system, may be i was wrong") ---
// Restores pre-962d108 behavior: text messages arriving in a burst are
// held 2 seconds quiet (max 8 seconds hold under continuous messages)
// and coalesced/joined into ONE AI turn/reply. Messages spaced more
// than 2s apart, or beyond the 8s span, form separate batches/replies.
// Non-text (like/emoji/audio/video/pdf/photo) is never merged into a
// text batch: it keeps its own exact deterministic reply (no AI)
// in arrival order. Duplicate-mid guard, per-user lock, outbound
// serialization + pacing and restriction cooldown are unchanged.
const QUEUE_QUIET_MS = 2000;      // burst coalescing quiet window
const QUEUE_MAX_WAIT_MS = 8000;   // max hold from first message of a burst
const QUEUE_LOCK_MS = 60000;      // lock expiry; heartbeat extends it
const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

// Arrival sequence assigned synchronously at enqueue entry (before any
// await) so text/like order is exact even under concurrent webhook calls.
let inboundSeq = 0;
function nextInboundSeq() {
  const v = Date.now() * 1000;
  inboundSeq = Math.max(v, inboundSeq + 1);
  return inboundSeq;
}
async function ensureQueue(env: Env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS msg_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT, psid TEXT NOT NULL, mid TEXT UNIQUE,
    text TEXT NOT NULL, created_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending')`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS msg_lock (
    psid TEXT PRIMARY KEY, owner TEXT NOT NULL, expires_at INTEGER NOT NULL)`).run();
  try { await env.DB.prepare('ALTER TABLE msg_queue ADD COLUMN seq BIGINT').run(); } catch {}
}

async function acquireQueueLock(env: Env, psid: string, owner: string) {
  const now = Date.now();
  const ins = await env.DB.prepare('INSERT OR IGNORE INTO msg_lock(psid,owner,expires_at) VALUES (?,?,?)')
    .bind(psid, owner, now + QUEUE_LOCK_MS).run();
  if (ins.meta && ins.meta.changes) return true;
  // Take over only an expired lock (crashed/timed-out processor).
  const upd = await env.DB.prepare('UPDATE msg_lock SET owner=?, expires_at=? WHERE psid=? AND expires_at<?')
    .bind(owner, now + QUEUE_LOCK_MS, psid, now).run();
  return !!(upd.meta && upd.meta.changes);
}

async function processQueue(env: Env, psid: string) {
  const owner = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  if (!(await acquireQueueLock(env, psid, owner))) return; // another run owns this user; it loops until empty
  const heartbeat = setInterval(() => {
    env.DB.prepare('UPDATE msg_lock SET expires_at=? WHERE psid=? AND owner=?')
      .bind(Date.now() + QUEUE_LOCK_MS, psid, owner).run().catch(() => {});
  }, 20000);
  let batchFailed = false;
  const pendingRows = async () => (await env.DB.prepare(
    "SELECT id, mid, text, created_at FROM msg_queue WHERE psid=? AND status='pending' ORDER BY COALESCE(seq, created_at*1000), id LIMIT 100")
    .bind(psid).all()).results || [];
  try {
    // Recover rows a crashed processor left mid-batch.
    await env.DB.prepare("UPDATE msg_queue SET status='pending' WHERE psid=? AND status='processing'").bind(psid).run();
    for (;;) {
      let rows = await pendingRows();
      if (!rows.length) break;
      const first = rows[0];
      let batch: any[];
      if (String(first.text).startsWith(NON_TEXT_MARKER)) {
        batch = [first]; // non-text: own reply, never coalesced
      } else {
        // Debounce: wait until 2s quiet after the last burst fragment,
        // but never hold past 8s from the first fragment. A non-text
        // row, a >2s gap, or exceeding the 8s span ends the batch.
        for (;;) {
          rows = await pendingRows();
          if (!rows.length || rows[0].id !== first.id) break;
          batch = [rows[0]];
          let bounded = false;
          for (let i = 1; i < rows.length; i++) {
            const r = rows[i], prev = rows[i - 1];
            if (String(r.text).startsWith(NON_TEXT_MARKER)) { bounded = true; break; }
            if (Number(r.created_at) - Number(prev.created_at) > QUEUE_QUIET_MS) { bounded = true; break; }
            if (Number(r.created_at) - Number(first.created_at) > QUEUE_MAX_WAIT_MS) { bounded = true; break; }
            batch.push(r);
          }
          if (bounded) break;
          const lastAt = Number(batch[batch.length - 1].created_at) || Date.now();
          const flushAt = Math.min(lastAt + QUEUE_QUIET_MS,
            (Number(first.created_at) || Date.now()) + QUEUE_MAX_WAIT_MS);
          const waitMs = flushAt - Date.now();
          if (waitMs <= 0) break;
          await sleep(Math.min(waitMs, 100)); // poll for new fragments
        }
        batch = batch!;
        if (!batch.length) continue;
      }
      for (const row of batch)
        await env.DB.prepare("UPDATE msg_queue SET status='processing' WHERE id=?").bind(row.id).run();
      try {
        if (String(batch[0].text).startsWith(NON_TEXT_MARKER)) {
          await handleNonTextInbound(env, psid,
            String(batch[0].text).slice(NON_TEXT_MARKER.length) || 'attachment', batch[0].mid || undefined);
        } else {
          // Coalesced burst = one joined AI turn, one reply.
          const joined = batch.map(r => r.text).join('\n');
          await handleTextAI(env, psid, joined, Number(batch[0].created_at) || Date.now(), batch[0].mid || undefined);
        }
        // Keep rows as 'done' (7-day retention) so a duplicate webhook
        // delivery of the same mid can never produce a second reply.
        for (const row of batch) {
          await env.DB.prepare("UPDATE msg_queue SET status='done' WHERE id=?").bind(row.id).run();
          if (row.mid) completeWaitingTurn(psid, row.mid);
        }
      } catch (e: any) {
        await failLog(env,'queue_message',{psid,error:e.message,msg_len:batch.map(r => String(r.text||'').length).reduce((a,b)=>a+b,0)});
        for (const row of batch)
          await env.DB.prepare("UPDATE msg_queue SET status='pending' WHERE id=?").bind(row.id).run();
        batchFailed = true; break; // do not spin/reorder; next message/schedule retries this batch first
      }
    }
  } finally {
    clearInterval(heartbeat);
    await env.DB.prepare('DELETE FROM msg_lock WHERE psid=? AND owner=?').bind(psid, owner).run().catch(() => {});
  }
  // Race guard: a message may have landed between last check and lock release.
  const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM msg_queue WHERE psid=? AND status='pending'").bind(psid).first();
  if (!batchFailed && left && left.n > 0) await processQueue(env, psid);
}

// Ira 2026-12-21: "Don't give anything without text to AI, AI
// shouldn't proceed them." Supersedes AI-dynamic-first: non-text gets
// NO AI call, only exact NON_TEXT_REPLY immediately. Photo alone never
// counts as registration info, never inserted. Photo+caption text
// processed as text normally. Restriction cooldown still applies.
async function handleNonTextInbound(env: Env, psid: string, kind = 'attachment', turnKey?: string) {
  // Ira 2026-12-21: "Don't give anything without text to AI, AI
  // shouldn't proceed them." NO AI call at all for photo/like/emoji/
  // audio/video/PDF/sticker/attachment without text. Only the exact
  // deterministic reply, sent immediately. No DB insert, no waiting
  // sequence. Restriction cooldown: send() gate queues merged retry
  // (marker row -> exact reply after cooldown, still no AI).
  const receivedAt = Date.now();
  await logChat(env, psid, 'user', '[টেক্সট ছাড়া মেসেজ: ' + kind + ']');
  if (env.STATE) await env.STATE.put('lastin:' + psid, String(receivedAt), { expirationTtl: 60 * 60 * 24 * 365 });
  await senderAction(env, psid, 'mark_seen').catch(() => {});
  const sent: any = await send(env, psid, NON_TEXT_REPLY);
  if (sent && sent.ok) { await appendSession(env, psid, 'assistant', NON_TEXT_REPLY); return { ok: true, via: 'exact' }; }
  await failLog(env, 'nontext_send', { psid, status: sent?.status || 0, error: 'non-text reply send failed kind ' + kind });
  try { await scheduleAiRetry(env, psid, NON_TEXT_RETRY_MARKER, turnKey ? { turnKey } : undefined); } catch {}
  if (sent && sent.restricted && env.STATE && await env.STATE.get('otp:' + psid)) {
    try { await maybeSmsFallback(env, psid, 'রেজিস্ট্রেশন যাচাই', true); } catch {}
  }
  return { ok: false, restricted: !!(sent && sent.restricted) };
}
const NON_TEXT_MARKER = '\u0000NON_TEXT:';
async function enqueueNonText(env: Env, psid: string, kind: string, mid: string) {
  const seq = nextInboundSeq();
  const receivedAt = Date.now();
  const turnKey = mid || ('gen:' + receivedAt + ':' + Math.random().toString(36).slice(2, 10));
  if (!env.DB) { await handleNonTextInbound(env, psid, kind, turnKey); return; }
  await ensureQueue(env);
  const ins = await env.DB.prepare("INSERT OR IGNORE INTO msg_queue(psid,mid,text,created_at,status,seq) VALUES (?,?,?,?,'pending',?)")
    .bind(psid, turnKey, NON_TEXT_MARKER + kind, receivedAt, seq).run();
  if (!ins.meta || !ins.meta.changes) return; // duplicate delivery: no second reply
  await processQueue(env, psid);
}
async function enqueueText(env: Env, psid: string, text: string, mid: string) {
  const seq = nextInboundSeq();
  const clean = String(text || '').trim();
  if (!clean) return;
  const receivedAt = Date.now();
  const turnKey = mid || ('gen:' + receivedAt + ':' + Math.random().toString(36).slice(2, 10));
  startWaitingGuard(env, psid, receivedAt, clean, turnKey); // 15s from receipt
  if (!env.DB) { await handleTextAI(env, psid, clean, receivedAt, turnKey); return; }
  await ensureQueue(env);
  // Insert FIRST so row order = arrival order even when text and
  // like/sticker messages arrive together; sender actions after.
  const ins = await env.DB.prepare("INSERT OR IGNORE INTO msg_queue(psid,mid,text,created_at,status,seq) VALUES (?,?,?,?,'pending',?)")
    .bind(psid, turnKey, clean, receivedAt, seq).run();
  if (!ins.meta || !ins.meta.changes) {
    // Duplicate webhook delivery of the same message: already handled
    // or in progress, so no second processing/reply.
    completeWaitingTurn(psid, turnKey);
    return;
  }
  await senderAction(env, psid, 'mark_seen').catch(() => {});
  await senderAction(env, psid, 'typing_on').catch(() => {});
  await processQueue(env, psid);
}


async function drainQueue(env: Env){
  if(!env.DB) return;
  await ensureQueue(env);
  const rows=(await env.DB.prepare("SELECT DISTINCT psid FROM msg_queue WHERE status IN ('pending','processing')").all()).results||[];
  for(const r of rows){ try{await processQueue(env,r.psid);}catch (e: any){console.log('drain fail',e.message);} }
}


// ===== Durable inbound receipts (Ira 2026-12-30: app must not miss
// messages) =====
// Webhook handlers store a receipt row BEFORE acknowledging (200).
// Only then is processing started in the background. A crash/sleep/
// restart after ack therefore cannot lose the message: pending
// receipts are drained on schedule. Dedupe is the unique
// (channel,event_id) receipt, written durably first — never a
// pre-processing "seen" mark that could block a retry after a crash.
// Payload is short-lived: cleared (NULL) when processing completes;
// done receipts are retention-deleted after 7 days, pending receipts
// are NEVER retention-deleted. Payloads are never logged (they may
// contain a mobile number or an OTP code the user sent).
let receiptsReady = false;
async function ensureReceipts(env: Env) {
  if (!env.DB || receiptsReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS inbound_receipts(
    id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL,
    event_id TEXT NOT NULL, payload TEXT, status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0, next_at BIGINT NOT NULL DEFAULT 0,
    last_error TEXT, created_at BIGINT NOT NULL, processed_at BIGINT,
    UNIQUE(channel,event_id))`).run();
  try { await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_receipts_status_next ON inbound_receipts(status,next_at,id)').run(); } catch {}
  receiptsReady = true;
}
async function storeReceipt(env: Env, channel: string, eventId: string, payload: Row): Promise<Row> {
  if (!env.DB) throw new Error('DB binding missing: cannot store receipt');
  await ensureReceipts(env);
  const ins = await env.DB.prepare(`INSERT OR IGNORE INTO inbound_receipts
    (channel,event_id,payload,status,attempts,next_at,created_at)
    VALUES (?,?,?,'pending',0,0,?)`)
    .bind(channel, eventId, JSON.stringify(payload), Date.now()).run();
  const row = await env.DB.prepare('SELECT id,channel,event_id,status,attempts,next_at FROM inbound_receipts WHERE channel=? AND event_id=?')
    .bind(channel, eventId).first();
  if (!row) throw new Error('receipt store failed');
  return { ...row, inserted: !!(ins.meta && ins.meta.changes) };
}
async function processReceipt(env: Env, receiptId: number): Promise<Row> {
  await ensureReceipts(env);
  const claim = await env.DB.prepare(`UPDATE inbound_receipts
    SET status='processing', attempts=attempts+1
    WHERE id=? AND status='pending'`).bind(receiptId).run();
  if (!claim.meta || !claim.meta.changes) return { ok: true, skipped: true };
  const row = await env.DB.prepare('SELECT * FROM inbound_receipts WHERE id=?').bind(receiptId).first();
  if (!row) return { ok: false, missing: true };
  try {
    const payload = JSON.parse(String(row.payload || '{}'));
    if (row.channel === 'telegram') await handleTelegramUpdateInternal(env, payload);
    else if (row.channel === 'messenger') await handleMessengerEvent(env, payload);
    else throw new Error('unknown receipt channel');
    await env.DB.prepare(`UPDATE inbound_receipts
      SET status='done', payload=NULL, last_error=NULL, processed_at=? WHERE id=?`)
      .bind(Date.now(), receiptId).run();
    return { ok: true, done: true };
  } catch (e: any) {
    const attempts = Number(row.attempts || 0) + 1;
    const backoff = Math.min(3600000, 30000 * Math.pow(2, Math.min(7, attempts - 1)));
    const safeError = String(e && e.message || e).replace(/(?:\+?880|0)1[3-9]\d{8}/g, '[mobile]').slice(0, 300);
    await env.DB.prepare(`UPDATE inbound_receipts
      SET status='pending', next_at=?, last_error=? WHERE id=?`)
      .bind(Date.now() + backoff, safeError, receiptId).run().catch(() => {});
    await failLog(env, 'receipt_process', { error: row.channel + ' receipt ' + receiptId + ': ' + safeError }).catch(() => {});
    return { ok: false, retry_at: Date.now() + backoff };
  }
}
async function drainReceipts(env: Env): Promise<number> {
  if (!env.DB) return 0;
  await ensureReceipts(env);
  // Recover receipts a crashed processor left mid-flight (>10 min).
  await env.DB.prepare(`UPDATE inbound_receipts SET status='pending', next_at=0
    WHERE status='processing' AND created_at < ?`).bind(Date.now() - 10 * 60 * 1000).run().catch(() => {});
  const rows = (await env.DB.prepare(`SELECT id FROM inbound_receipts
    WHERE status='pending' AND next_at<=? ORDER BY id LIMIT 20`).bind(Date.now()).all()).results || [];
  let done = 0;
  for (const r of rows) { const out = await processReceipt(env, Number(r.id)).catch(() => null); if (out && out.done) done++; }
  return done;
}
async function receiptStats(env: Env): Promise<Row> {
  try {
    await ensureReceipts(env); await ensureQueue(env);
    const one = async (sql: string) => { const r = await env.DB.prepare(sql).first(); return r ? Number(Object.values(r)[0] || 0) : 0; };
    const oldest = await env.DB.prepare(`SELECT MIN(created_at) AS oldest FROM inbound_receipts WHERE status IN ('pending','processing')`).first().catch(() => null);
    return {
      receipts_pending: await one("SELECT COUNT(*) FROM inbound_receipts WHERE status='pending'"),
      receipts_processing: await one("SELECT COUNT(*) FROM inbound_receipts WHERE status='processing'"),
      receipts_done: await one("SELECT COUNT(*) FROM inbound_receipts WHERE status='done'"),
      receipts_oldest_pending_at: oldest && oldest.oldest ? new Date(Number(oldest.oldest)).toISOString() : null,
      msg_queue_pending: await one("SELECT COUNT(*) FROM msg_queue WHERE status='pending'"),
      msg_queue_processing: await one("SELECT COUNT(*) FROM msg_queue WHERE status='processing'"),
      msg_queue_done: await one("SELECT COUNT(*) FROM msg_queue WHERE status='done'"),
    };
  } catch (e: any) { return { error: String(e && e.message || e).slice(0, 200) }; }
}
// Messenger single-event dispatch (called only from a durable receipt).
async function handleMessengerEvent(env: Env, payload: Row): Promise<void> {
  const entryId = String(payload?.entry_id || '');
  const event = payload?.event || {};
  const psid = event.sender && event.sender.id;
  if (!psid || String(psid) === entryId) return;
  if (event.message && event.message.is_echo) return;
  const mid = (event.message && event.message.mid) || payload?.event_id || '';
  if (event.message && typeof event.message.text === 'string' && event.message.text.trim())
    await enqueueText(env, psid, event.message.text, mid);
  else if (event.message && event.message.quick_reply && (event.message.quick_reply.payload || event.message.quick_reply.title))
    await enqueueText(env, psid, parseJobButton(String(event.message.quick_reply.payload || '')) ? event.message.quick_reply.payload : (event.message.quick_reply.title || event.message.quick_reply.payload), mid);
  else if (event.message) {
    const atts = event.message.attachments || [];
    const kind = event.message.sticker_id ? 'sticker' : atts.length ? String(atts[0].type || 'attachment') : 'like';
    await enqueueNonText(env, psid, kind, mid);
  }
  else if (event.postback && (event.postback.title || event.postback.payload))
    await enqueueText(env, psid, ((event.postback.referral && event.postback.referral.ref) === 'DELETE_DATA') ? 'আমার তথ্য মুছে দিন' : (event.postback.title || event.postback.payload), mid);
  else if (event.referral && event.referral.ref === 'DELETE_DATA')
    await enqueueText(env, psid, 'আমার তথ্য মুছে দিন', mid);
}
async function messengerEventId(entryId: string, event: Row): Promise<string> {
  const mid = event?.message?.mid;
  if (mid) return 'mid:' + String(mid);
  const raw = entryId + '|' + JSON.stringify(event || {});
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return 'evt:' + [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}

// ===== Telegram webhook update handling (Ira 2026-12-27) =====
// Private chats only (group messages ignored: no group spam surface).
// Text/caption/contact/button all enter the SAME queue -> handleTextAI
// pipeline as Messenger, keyed by tg:<chat_id>. Non-text without caption
// gets the exact NON_TEXT_REPLY with zero AI (same rule as Messenger).
const TG_START_TEXT = 'কাছের সেবায় স্বাগতম। আপনি সেবা দিবেন, নাকি সেবা নিবেন? নিচের বোতাম চাপুন, অথবা লিখে জানান। রেজিস্ট্রেশন সম্পূর্ণ ফ্রি।';
const TG_KEYBOARD = { keyboard: [
  [{ text: 'সেবা দেবো' }, { text: 'সেবা নেবো' }],
  [{ text: 'আমার মোবাইল নম্বর পাঠান', request_contact: true }],
], resize_keyboard: true, one_time_keyboard: true };
async function handleTelegramUpdateInternal(env: Env, update: Row): Promise<void> {
  const updateId = Number(update?.update_id);
  if (!Number.isFinite(updateId)) return;
  const mid = 'tgupd:' + updateId;
  // Dedupe is the durable receipt unique key + msg_queue mid, both
  // written before/with processing — no pre-processing seen mark.
  const cb = update.callback_query;
  if (cb) {
    const chatId = cb.message?.chat?.id; const fromId = cb.from?.id;
    if (!chatId || cb.message?.chat?.type !== 'private' || cb.from?.is_bot) return;
    const jobBtn = parseJobButton(String(cb.data || ''));
    if (jobBtn) {
      if (Number(chatId) !== Number(fromId)) {
        await telegramApi(env, 'answerCallbackQuery', { callback_query_id: String(cb.id || ''), text: 'এই কাজটি আপনার জন্য নয়।', show_alert: true }).catch(() => {});
        return;
      }
      const psid = 'tg:' + chatId;
      const label = jobBtn.action === 'a' ? 'কাজটি করবো' : 'কাজটি করবো না';
      await logChat(env, psid, 'user', label + ' (কাজ নম্বর ' + jobBtn.requestId + ')');
      await appendSession(env, psid, 'user', label + ' (কাজ নম্বর ' + jobBtn.requestId + ')');
      const r = await handleJobDecision(env, psid, String(cb.data || ''));
      await telegramApi(env, 'answerCallbackQuery', { callback_query_id: String(cb.id || ''), text: r.toast || undefined, show_alert: r.outcome === 'wrong_provider' }).catch(() => {});
      // Remove buttons from the tapped message (no-op if the proposal
      // was already deleted by retireProposalMessages).
      if (cb.message?.message_id) await telegramApi(env, 'editMessageReplyMarkup',
        { chat_id: String(chatId), message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      return;
    }
    await telegramApi(env, 'answerCallbackQuery', { callback_query_id: String(cb.id || '') }).catch(() => {});
    const map: Record<string, string> = { seba_dibo: 'সেবা দেবো', seba_nibo: 'সেবা নেবো' };
    const text = map[String(cb.data || '')];
    if (text && Number(chatId) === Number(fromId)) {
      await setTgKeyboardState(env, 'tg:' + chatId, 'contact');
      await enqueueText(env, 'tg:' + chatId, text, 'tgcb:' + String(cb.id || updateId));
    }
    return;
  }
  const edited = !update.message && !!update.edited_message;
  const msg = update.message || update.edited_message;
  if (!msg || !msg.chat || msg.chat.type !== 'private' || !msg.from || msg.from.is_bot) return;
  const chatId = Number(msg.chat.id); const fromId = Number(msg.from.id);
  if (!Number.isFinite(chatId) || chatId !== fromId) return;
  const psid = 'tg:' + chatId;
  if (env.STATE) await env.STATE.put('lastin:' + psid, String(Date.now()), { expirationTtl: 60 * 60 * 24 * 365 });
  const rawText = typeof msg.text === 'string' ? msg.text
    : (typeof msg.caption === 'string' ? msg.caption : '');
  const text = rawText.trim().slice(0, 100000); // safety cap only; Telegram text max is far below this
  if (/^\/(start|help)(@\w+)?(\s|$)/.test(text)) {
    const kbState = env.STATE ? await env.STATE.get('tgkb:' + psid).catch(() => null) : null;
    const kb = kbState === 'done' || telegramKeyboardDonePsids.has(psid) ? { remove_keyboard: true }
      : kbState === 'contact' || telegramContactKeyboardPsids.has(psid) ? TG_CONTACT_KEYBOARD : TG_KEYBOARD;
    const sent: any = await telegramSend(env, psid, TG_START_TEXT, kb);
    if (sent && sent.ok) await appendSession(env, psid, 'assistant', TG_START_TEXT);
    return;
  }
  if (msg.contact) {
    // Only the user's OWN shared contact is accepted as their mobile.
    // Own contact-share is verified (Ira 2026-12-29): no OTP needed.
    if (Number(msg.contact.user_id) !== fromId) {
      await setTgKeyboardState(env, psid, 'contact');
      await telegramSend(env, psid, 'অনুগ্রহ করে নিজের মোবাইল নম্বর পাঠান, অথবা লিখে জানান।');
      return;
    }
    let digits = String(msg.contact.phone_number || '').replace(/\D/g, '');
    if (digits.startsWith('880')) digits = '0' + digits.slice(3);
    if (!/^01[3-9]\d{8}$/.test(digits)) {
      await setTgKeyboardState(env, psid, 'contact');
      await telegramSend(env, psid, 'অনুগ্রহ করে বাংলাদেশের সচল মোবাইল নম্বরটি লিখে জানান।');
      return;
    }
    await setTgKeyboardState(env, psid, 'done'); // own contact-share verified
    if (await handleContactNumberChange(env, psid, digits)) return;
    if (await handleTelegramLinking(env, psid, '', digits)) return;
    // Own contact-share = verified mobile, no OTP (Ira 2026-12-29).
    if (env.STATE) {
      await env.STATE.put('verified:' + psid + ':' + normMobile(digits), String(Date.now()), { expirationTtl: 60 * 60 * 24 * 365 });
      await env.STATE.put('contactverified:' + psid + ':' + normMobile(digits), String(Date.now()), { expirationTtl: 60 * 60 * 24 * 365 });
      try { await env.STATE.delete('otp:' + psid); } catch {}
    }
    await enqueueText(env, psid, 'আমার মোবাইল নম্বর: ' + digits, mid);
    return;
  }
  if (text) {
    if (edited) { await enqueueText(env, psid, 'সংশোধিত মেসেজ: ' + text, mid); return; }
    if (await handleTelegramLinking(env, psid, text)) return;
    if (/^(সেবা\s*(দেবো|দেব|দিবো|দিব|নেবো|নেব|নিবো|নিব)|seba\s*(dibo|debo|nibo|nebo))[\s।.!]*$/i.test(text))
      await setTgKeyboardState(env, psid, 'contact');
    await enqueueText(env, psid, text, mid); return;
  }
  if (edited) return; // edited non-text: no new exact reply, nothing to register
  const kind = msg.photo ? 'photo' : msg.voice ? 'voice' : msg.audio ? 'audio'
    : msg.video ? 'video' : msg.document ? 'document' : msg.sticker ? 'sticker'
    : msg.location ? 'location' : 'attachment';
  await enqueueNonText(env, psid, kind, mid);
}

// Public entry: durable receipt first, then process. Direct callers
// (chaos/admin) get the same no-miss guarantee as the webhook route.
async function handleTelegramUpdate(env: Env, update: Row): Promise<void> {
  const updateId = Number(update?.update_id);
  if (!Number.isFinite(updateId)) return;
  if (!env.DB) { await handleTelegramUpdateInternal(env, update); return; }
  const receipt = await storeReceipt(env, 'telegram', 'tgupd:' + updateId, update);
  if (receipt.status === 'pending') await processReceipt(env, Number(receipt.id));
}

const LANDING = `<!doctype html>
<html lang="bn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>কাছের সেবা — আপনার এলাকার সেবাদাতা খুঁজুন</title>
<meta name="description" content="কাছের সেবা আপনার এলাকার সেবাদাতাদের সঙ্গে আপনাকে যুক্ত করে। Messenger-এ লিখুন সেবা নেবো অথবা সেবা দেবো।">
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Bengali",sans-serif;background:#f0fdfa;color:#134e4a;line-height:1.7}
.wrap{max-width:720px;margin:0 auto;padding:24px 18px 40px}
.hero{background:linear-gradient(135deg,#0f766e,#115e59);color:#fff;border-radius:24px;padding:36px 26px;text-align:center;box-shadow:0 12px 30px rgba(15,118,110,.25)}
.brand{font-size:15px;letter-spacing:2px;font-weight:700;color:#99f6e4;margin:0 0 8px}
h1{margin:0 0 12px;font-size:34px;line-height:1.3}
.hero p{margin:0 auto;max-width:560px;color:#ccfbf1;font-size:17px}
.btns{display:flex;flex-wrap:wrap;gap:12px;justify-content:center;margin-top:24px}
.btn{display:inline-block;padding:14px 26px;border-radius:999px;font-weight:700;text-decoration:none;font-size:17px}
.btn-main{background:#f97316;color:#fff}.btn-alt{background:#fff;color:#0f766e}
.card{background:#fff;border-radius:20px;padding:24px 22px;margin-top:20px;box-shadow:0 6px 20px rgba(19,78,74,.08)}
h2{margin:0 0 14px;font-size:22px;color:#0f766e}
.chips{display:flex;flex-wrap:wrap;gap:10px}.chip{background:#ccfbf1;color:#115e59;border-radius:999px;padding:8px 16px;font-weight:600}
.chip.hot{background:#ffedd5;color:#9a3412}
ol{margin:0;padding-left:22px}li{margin:8px 0}
strong{color:#ea580c}
footer{text-align:center;margin-top:26px;font-size:15px}footer a{color:#0f766e;font-weight:600;text-decoration:none;margin:0 10px}
</style>
</head>
<body>
<main class="wrap">
<section class="hero">
<p class="brand">কাছের সেবা</p>
<h1>আপনার কাছের সেবাদাতা,<br>এক মেসেজেই</h1>
<p>কাছের সেবা আপনার এলাকার সেবাদাতাদের সঙ্গে আপনাকে যুক্ত করে। সেবা দরকার হলে Messenger-এ লিখুন <strong>“সেবা নেবো”</strong>, আর আপনি সেবা দিতে চাইলে লিখুন <strong>“সেবা দেবো”</strong>। রেজিস্ট্রেশন সম্পূর্ণ ফ্রি।</p>
<div class="btns">
<a class="btn btn-main" href="https://m.me/kacherseba">Chat</a>
<a class="btn btn-alt" href="/about">About</a>
<a class="btn btn-alt" href="/privacy">Privacy Policy</a>
<a class="btn btn-alt" href="/data-deletion">User Data Deletion</a>
<a class="btn btn-alt" href="/terms">Terms of Service</a>
</div>
</section>
<section class="card">
<h2>কোন কোন সেবা পাবেন?</h2>
<div class="chips">
<span class="chip">ইলেকট্রিশিয়ান</span>
<span class="chip">প্লাম্বার</span>
<span class="chip">কাজের বুয়া</span>
<span class="chip">ড্রাইভার</span>
<span class="chip hot">আরও বিভিন্ন ধরনের সেবা</span>
</div>
</section>
<section class="card">
<h2>কীভাবে শুরু করবেন?</h2>
<ol>
<li>Messenger-এ আমাদের পেজে মেসেজ করুন — <strong>“সেবা নেবো”</strong> অথবা <strong>“সেবা দেবো”</strong> লিখুন।</li>
<li>আপনার সব তথ্য একসাথে এক মেসেজে লিখে পাঠান।</li>
<li>আপনার এলাকায় উপযুক্ত সেবাদাতা বা কাজের সুযোগ তৈরি হলে আমরা জানিয়ে দেবো।</li>
</ol>
<div class="btns">
<a class="btn btn-main" href="https://m.me/kacherseba">এখনই শুরু করুন</a>
</div>
</section>
<footer>
<a href="/about">About</a>·<a href="/privacy">Privacy Policy</a>·<a href="/data-deletion">User Data Deletion</a>·<a href="/terms">Terms of Service</a>
<p>© কাছের সেবা</p>
</footer>
</main>
</body>
</html>`;
// Storage retention (Ira 2026-12-21): keep storage from growing forever.
// fail_logs 30 days, finished ai_retry 7 days, DONE msg_queue/receipts
// 7 days. Pending/processing queue+receipt rows are never deleted.
// Registration/order/match data is NEVER deleted here. Sessions keep the
// 1-year kv TTL rule. Runs at most once/day (kv guard), cheap deletes.
let lastRetentionCleanupAt = 0;
async function cleanupRetention(env: Env) {
  const now = Date.now();
  if (now - lastRetentionCleanupAt < 24 * 60 * 60 * 1000) return;
  try {
    if (env.STATE) {
      const last = Number(await env.STATE.get('cleanup:retention:last') || 0);
      if (now - last < 24 * 60 * 60 * 1000) { lastRetentionCleanupAt = last; return; }
    }
  } catch {}
  lastRetentionCleanupAt = now;
  const iso = (ms: number) => new Date(ms).toISOString();
  const day = 24 * 60 * 60 * 1000;
  try {
    const a = await env.DB.prepare('DELETE FROM fail_logs WHERE at < ?').bind(iso(now - 30 * day)).run();
    const b = await env.DB.prepare("DELETE FROM ai_retry WHERE status IN ('done','expired','fallback','superseded') AND created_at < ?").bind(iso(now - 7 * day)).run();
    const c = await env.DB.prepare("DELETE FROM msg_queue WHERE status='done' AND created_at < ?").bind(now - 7 * day).run().catch(() => null);
    const d = await env.DB.prepare("DELETE FROM inbound_receipts WHERE status='done' AND processed_at < ?").bind(now - 7 * day).run().catch(() => null);
    console.log('retention cleanup fail_logs', a?.meta?.changes ?? 0, 'ai_retry', b?.meta?.changes ?? 0, 'msg_queue_done', c?.meta?.changes ?? 0, 'receipts_done', d?.meta?.changes ?? 0);
    if (env.STATE) await env.STATE.put('cleanup:retention:last', String(now), { expirationTtl: 7 * 24 * 60 * 60 });
  } catch (e: any) { console.log('retention cleanup fail', e && e.message); }
}
// ===== Telegram linking of previously registered users (Ira 2026-12-29) =====
// Typed mobile alone NEVER links. Candidate lookup only, then verify:
// (a) own contact-share matching DB, (b) SMS OTP (separate from
// registration OTP-off), (c) no SMS route -> pending manual approval in
// admin inbox. Generic replies only: never reveal name/service/district
// to an unverified claimant. Rate limited by tg id + mobile (existing
// OTP daily caps + link attempt counters).
async function findByMobile(env: Env, mobile: string): Promise<Row | null> {
  if (!env.DB) return null;
  await ensureFeatures(env);
  const variants = [...new Set([mobile, normMobile(mobile), '0' + normMobile(mobile).slice(2)])];
  for (const v of variants) {
    const prov = await env.DB.prepare('SELECT id,psid FROM providers WHERE mobile=? ORDER BY id DESC LIMIT 1').bind(v).first();
    if (prov) return { role: 'provider', id: prov.id, psid: prov.psid };
    const cust = await env.DB.prepare('SELECT id,psid FROM customers WHERE mobile=? ORDER BY id DESC LIMIT 1').bind(v).first();
    if (cust) return { role: 'customer', id: cust.id, psid: cust.psid };
  }
  return null;
}
async function saveChannelLink(env: Env, psid: string, cand: Row, mobile: string, status: string, method: string) {
  await ensureFeatures(env);
  const now = new Date().toISOString();
  const existing = await env.DB.prepare('SELECT id,status FROM channel_links WHERE psid=?').bind(psid).first();
  if (existing) {
    await env.DB.prepare('UPDATE channel_links SET provider_id=?,customer_id=?,mobile=?,status=?,method=?,updated_at=? WHERE psid=?')
      .bind(cand.role === 'provider' ? cand.id : null, cand.role === 'customer' ? cand.id : null, mobile, status, method, now, psid).run();
  } else {
    await env.DB.prepare('INSERT INTO channel_links(psid,provider_id,customer_id,mobile,status,method,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(psid, cand.role === 'provider' ? cand.id : null, cand.role === 'customer' ? cand.id : null, mobile, status, method, now, now).run();
  }
  await setTgKeyboardState(env, psid, status === 'linked' ? 'done' : 'contact');
  emitRealtime({ type: status === 'pending_manual' ? 'pending_link' : 'link_update',
    psid, channel: 'telegram', mobile_masked: maskMobile(mobile), status, method, at: now });
}
// Returns true when the message was consumed by the linking flow.
async function handleTelegramLinking(env: Env, psid: string, text: string, contactMobile?: string): Promise<boolean> {
  if (!env.DB || !isTelegramPsid(psid)) return false;
  await ensureFeatures(env);
  const already = await env.DB.prepare("SELECT id FROM channel_links WHERE psid=? AND status='linked'").bind(psid).first();
  if (already) return false;
  const direct = await inboxRegistration(env, psid);
  if (direct && !direct.linked) return false; // registered on Telegram already
  const pendingKey = 'linkotp:' + psid;
  // OTP code entry
  const codeMatch = bnDigits(text).trim().match(/^(\d{6})$/);
  if (codeMatch && env.STATE) {
    const pend = JSON.parse(await env.STATE.get(pendingKey) || 'null');
    if (pend) {
      await logChat(env, psid, 'user', '[যাচাই কোড পাঠানো হয়েছে]');
      if (Date.now() > Number(pend.exp)) {
        await env.STATE.delete(pendingKey);
        await send(env, psid, 'কোডটির মেয়াদ শেষ। অনুগ্রহ করে মোবাইল নম্বরটি আবার পাঠান, নতুন কোড পাঠানো হবে।');
        return true;
      }
      if (Number(pend.attempts || 0) >= 5) {
        await env.STATE.delete(pendingKey);
        await send(env, psid, 'অনেকবার ভুল কোড দেওয়া হয়েছে। অনুগ্রহ করে পরে আবার চেষ্টা করুন।');
        return true;
      }
      const hash = await otpHash(env, codeMatch[1], psid);
      if (hash !== pend.hash) {
        pend.attempts = Number(pend.attempts || 0) + 1;
        await env.STATE.put(pendingKey, JSON.stringify(pend), { expirationTtl: 600 });
        await send(env, psid, 'কোডটি সঠিক নয়। অনুগ্রহ করে আবার যাচাই করে লিখুন।');
        return true;
      }
      const cand = await findByMobile(env, pend.mobile);
      await env.STATE.delete(pendingKey);
      if (!cand) { await send(env, psid, 'দুঃখিত, যাচাই সম্পন্ন করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'); return true; }
      await saveChannelLink(env, psid, cand, pend.mobile, 'linked', 'sms_otp');
      await send(env, psid, 'ধন্যবাদ, আপনার আগের রেজিস্ট্রেশনের সঙ্গে এই Telegram অ্যাকাউন্ট যুক্ত করা হয়েছে। এখন থেকে এখানেই আপডেট পাবেন।');
      return true;
    }
  }
  const mobile = contactMobile || findMobileInText(text);
  if (!mobile) return false;
  const cand = await findByMobile(env, mobile);
  if (!cand || cand.psid === psid) return false; // new user: normal flow
  // Candidate exists under another psid: verification required.
  if (contactMobile) {
    // Own contact-share already verified by caller (user_id == sender).
    await logChat(env, psid, 'user', '[নিজের মোবাইল নম্বর শেয়ার করেছেন]');
    await saveChannelLink(env, psid, cand, mobile, 'linked', 'contact_share');
    await send(env, psid, 'ধন্যবাদ, আপনার আগের রেজিস্ট্রেশনের সঙ্গে এই Telegram অ্যাকাউন্ট যুক্ত করা হয়েছে। এখন থেকে এখানেই আপডেট পাবেন।');
    return true;
  }
  await logChat(env, psid, 'user', text);
  // Rate limit: existing OTP daily caps per mobile + per psid.
  if (!(await otpSendAllowed(env, psid, mobile))) {
    await send(env, psid, 'আজ অনেকবার যাচাই কোড পাঠানো হয়েছে। অনুগ্রহ করে আগামীকাল আবার চেষ্টা করুন।');
    return true;
  }
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const sent = await sendOtpSms(env, mobile, code);
  if (!sent) {
    // No SMS route: pending manual approval, visible in admin inbox.
    await saveChannelLink(env, psid, cand, mobile, 'pending_manual', 'typed_mobile_no_sms');
    await send(env, psid, 'আপনার তথ্য পাওয়া গেছে। যাচাই সম্পন্ন হলে আমরা জানিয়ে দেবো। অনুগ্রহ করে অপেক্ষা করুন।');
    return true;
  }
  await otpSendRecord(env, psid, mobile);
  if (env.STATE) await env.STATE.put(pendingKey, JSON.stringify({
    mobile, hash: await otpHash(env, code, psid), exp: Date.now() + 5 * 60 * 1000, attempts: 0,
  }), { expirationTtl: 600 });
  await send(env, psid, 'আপনার মোবাইলে একটি যাচাই কোড পাঠানো হয়েছে। অনুগ্রহ করে কোডটি এখানে লিখুন। কোডটির মেয়াদ ৫ মিনিট।');
  return true;
}

// ===== Admin inbox (Ira 2026-12-29): see history, manual reply =====
function adminAuthed(env: Env, req: Request): boolean {
  const auth = req.headers.get('authorization') || '';
  return !!env.SYNC_TOKEN && timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN);
}
async function adminConversations(env: Env): Promise<Row> {
  await ensureFeatures(env);
  const rows = (await env.DB.prepare(
    'SELECT psid,channel,COUNT(*) AS n,MAX(id) AS last_id FROM chat_messages GROUP BY psid,channel ORDER BY last_id DESC LIMIT 200').all()).results || [];
  const out: Row[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    seen.add(r.psid);
    const last = await env.DB.prepare('SELECT role,text,at,deleted_at FROM chat_messages WHERE id=?').bind(r.last_id).first().catch(() => null);
    out.push({ psid: r.psid, channel: r.channel, message_count: Number(r.n),
      last_role: last?.role || null, last_text: last?.deleted_at ? '[মুছে দেওয়া প্রস্তাব]' : String(last?.text || '').slice(0, 200), last_at: last?.at || null,
      registration: await inboxRegistration(env, r.psid) });
  }
  // Registered users with no logged chat yet (history backfills on open).
  for (const t of ['providers', 'customers']) {
    const regs = (await env.DB.prepare(`SELECT psid FROM ${t} WHERE psid IS NOT NULL ORDER BY id DESC LIMIT 200`).all()).results || [];
    for (const r of regs) {
      if (!r.psid || seen.has(r.psid)) continue;
      seen.add(r.psid);
      out.push({ psid: r.psid, channel: isTelegramPsid(r.psid) ? 'telegram' : 'messenger', message_count: 0,
        last_role: null, last_text: null, last_at: null, registration: await inboxRegistration(env, r.psid) });
    }
  }
  const linkRequests = (await env.DB.prepare(
    "SELECT psid,mobile,status,method,created_at FROM channel_links WHERE status='pending_manual' ORDER BY id DESC LIMIT 50").all()).results || [];
  return { ok: true, conversations: out,
    link_requests: linkRequests.map((r: any) => ({ psid: r.psid, mobile_masked: maskMobile(r.mobile),
      status: r.status, method: r.method, created_at: r.created_at })) };
}
async function adminConversation(env: Env, psid: string): Promise<Row> {
  await ensureFeatures(env);
  const rows = (await env.DB.prepare(
    'SELECT id,role,text,at,deleted_at FROM chat_messages WHERE psid=? ORDER BY id ASC LIMIT 1000').bind(psid).all()).results || [];
  let messages: Row[] = rows.map((r: any) => r.deleted_at
    ? { id: r.id, role: r.role, text: '[মুছে দেওয়া প্রস্তাব]', at: r.at, approximate: false, deleted: true }
    : { id: r.id, role: r.role, text: r.text, at: r.at, approximate: false, deleted: false });
  let backfilled = false;
  if (!messages.length && env.STATE) {
    let hist: any[] = [];
    try { hist = JSON.parse(await env.STATE.get('hist:' + psid) || '[]'); } catch {}
    if (Array.isArray(hist) && hist.length) {
      backfilled = true;
      messages = hist.filter((h: any) => h && h.content && !WAITING_TEXTS.has(String(h.content).trim()))
        .map((h: any, i: number) => ({ id: null, role: h.role === 'user' ? 'user' : 'assistant',
          text: String(h.content), at: null, approximate: true, seq: i }));
    }
  }
  return { ok: true, psid, channel: isTelegramPsid(psid) ? 'telegram' : 'messenger',
    registration: await inboxRegistration(env, psid), backfilled, messages };
}
async function adminReply(env: Env, psid: string, text: string): Promise<Row> {
  await loadFbRestriction(env);
  if (!isTelegramPsid(psid) && isSendRestricted(psid)) {
    // Never retry into a Facebook restriction; queue for after it lifts
    // via ai_retry merged-reply path is for AI turns, so report blocked
    // and store the manual text as pending_manual_reply in ai_retry
    // only as a marker-free row the retry sender will deliver verbatim
    // is NOT guaranteed; safer: report blocked, do not queue silently.
    return { ok: false, blocked: true, error: 'messenger_restricted', fb_restriction: fbRestrictionState() };
  }
  manualSendPsids.add(psid);
  let res: any;
  try { res = await send(env, psid, text); } finally { manualSendPsids.delete(psid); }
  if (!res || !res.ok) return { ok: false, blocked: !!(res && res.restricted),
    error: (res && res.restricted) ? 'messenger_restricted' : 'send_failed', status: res?.status || 0 };
  await appendSession(env, psid, 'manual', text);
  return { ok: true, via: isTelegramPsid(psid) ? 'telegram' : 'messenger' };
}
const INBOX_HTML = `<!doctype html><html lang="bn"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>কাছের সেবা — Bot Inbox</title>
<style>*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Noto Sans Bengali",sans-serif;background:#f0fdfa;color:#134e4a}
header{background:#0f766e;color:#fff;padding:12px 16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
header h1{font-size:18px;margin:0;flex:1}input,textarea,button{font:inherit}
#token{padding:8px;border-radius:8px;border:0;min-width:200px}
button{background:#f97316;color:#fff;border:0;border-radius:8px;padding:9px 16px;font-weight:700;cursor:pointer}
main{display:flex;height:calc(100vh - 57px)}#list{width:340px;max-width:45vw;overflow:auto;border-right:1px solid #99f6e4;background:#fff}
.conv{padding:12px;border-bottom:1px solid #ccfbf1;cursor:pointer}.conv:hover,.conv.sel{background:#ccfbf1}
.conv b{display:block}.conv small{color:#115e59;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#chat{flex:1;display:flex;flex-direction:column;min-width:0}#msgs{flex:1;overflow:auto;padding:16px}
.msg{max-width:78%;padding:10px 14px;border-radius:16px;margin:8px 0;white-space:pre-wrap;word-break:break-word}
.user{background:#fff;margin-right:auto;border:1px solid #99f6e4}.assistant{background:#ccfbf1;margin-left:auto}
.manual{background:#ffedd5;margin-left:auto;border:1px solid #fdba74}.meta{font-size:12px;color:#115e59;margin-top:4px}
#replybar{display:flex;gap:8px;padding:12px;background:#fff;border-top:1px solid #99f6e4}
#reply{flex:1;padding:10px;border:1px solid #99f6e4;border-radius:10px;resize:vertical;min-height:44px}
#status{padding:8px 16px;font-size:14px}@media(max-width:700px){#list{width:42vw}.msg{max-width:92%}}</style></head>
<body><header><h1>কাছের সেবা — Bot Inbox</h1>
<input id="token" type="password" placeholder="Admin token" autocomplete="off">
<span id="wsdot" title="Realtime connection" style="width:12px;height:12px;border-radius:50%;background:#fca5a5;display:inline-block"></span><button id="load">Load</button><button id="refresh">Refresh</button></header>
<div id="status"></div><main><div id="list"></div>
<section id="chat"><div id="msgs">Token দিয়ে Load চাপুন।</div>
<div id="replybar"><textarea id="reply" maxlength="4000" placeholder="Manual reply লিখুন..."></textarea>
<button id="send">Send</button></div></section></main>
<script>
const $=id=>document.getElementById(id);let cur=null;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function tok(){return sessionStorage.getItem('inbox_token')||''}
async function api(path,opts){const r=await fetch(path,{...(opts||{}),headers:{'Content-Type':'application/json',Authorization:'Bearer '+tok()}});
const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j}
async function load(){const t=$('token').value.trim();if(t)sessionStorage.setItem('inbox_token',t);
try{const j=await api('/admin/conversations');$('status').textContent='';
let h='';for(const l of j.link_requests||[])h+='<div class="conv"><b>Link approval pending</b><small>'+esc(l.psid)+' '+esc(l.mobile_masked||'')+'</small><button data-approve="'+esc(l.psid)+'">Approve link</button></div>';
for(const c of j.conversations){const r=c.registration;
h+='<div class="conv'+(c.psid===cur?' sel':'')+'" data-psid="'+esc(c.psid)+'"><b>'+esc(r?r.name+' ('+r.role+')':c.psid)+'</b><small>'+esc(c.channel)+' · '+esc(c.message_count)+' msgs'+(r&&r.district?' · '+esc(r.district):'')+(r&&r.service?' · '+esc(r.service):'')+'</small><small>'+esc(c.last_text||'')+'</small><small>'+esc(c.last_at||'')+'</small></div>'}
$('list').innerHTML=h||'No conversations';
document.querySelectorAll('.conv[data-psid]').forEach(el=>el.onclick=()=>open(el.dataset.psid));
document.querySelectorAll('[data-approve]').forEach(el=>el.onclick=async()=>{await api('/admin/link-approve',{method:'POST',body:JSON.stringify({psid:el.dataset.approve})});load()});
}catch(e){$('status').textContent='Error: '+e.message}}
async function open(psid,skipLoad){cur=psid;try{const j=await api('/admin/conversation?psid='+encodeURIComponent(psid));
const r=j.registration;let h='<div class="meta">'+esc(psid)+' · '+esc(j.channel)+(r?' · '+esc(r.name)+' ('+esc(r.role)+') '+(r.mobile_masked?esc(r.mobile_masked):'')+' '+esc(r.district||'')+' '+esc(r.service||''):'')+(j.backfilled?' · পুরোনো history (approximate, no timestamp)':'')+'</div>';
for(const m of j.messages)h+='<div class="msg '+esc(m.role)+'">'+esc(m.text)+'<div class="meta">'+esc(m.role)+(m.at?' · '+esc(m.at):' · approximate')+'</div></div>';
$('msgs').innerHTML=h;$('msgs').scrollTop=$('msgs').scrollHeight;if(!skipLoad)load()}catch(e){$('status').textContent='Error: '+e.message}}
$('load').onclick=()=>{const t=$('token').value.trim();if(t)sessionStorage.setItem('inbox_token',t);load();connectWs()};$('refresh').onclick=()=>{load();if(cur)open(cur)};
$('send').onclick=async()=>{if(!cur)return alert('আগে conversation বেছে নিন');
const text=$('reply').value.trim();if(!text)return;
try{const j=await api('/admin/reply',{method:'POST',body:JSON.stringify({psid:cur,text})});
$('reply').value='';$('status').textContent='Sent via '+j.via;open(cur)}
catch(e){$('status').textContent='Send failed: '+e.message}};

// Realtime (Ira 2026-12-29): WebSocket /admin/ws, token sent as first
// message (never in URL), auto-reconnect with backoff, polling fallback.
let ws=null,wsBackoff=1000,wsTimer=null,loadTimer=null;
function wsDot(ok){$('wsdot').style.background=ok?'#4ade80':'#fca5a5'}
function scheduleLoad(openCur){clearTimeout(loadTimer);loadTimer=setTimeout(()=>{load();if(openCur&&cur)open(cur,true)},300)}
function connectWs(){if(!tok()||(ws&&(ws.readyState===0||ws.readyState===1)))return;
try{ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/admin/ws')}catch(e){return}
ws.onopen=()=>{ws.send(JSON.stringify({type:'auth',token:tok()}))};
ws.onmessage=e=>{let j;try{j=JSON.parse(e.data)}catch(_){return}
if(j.type==='auth_ok'){wsBackoff=1000;wsDot(true);return}
if(j.type==='message')scheduleLoad(j.psid===cur);
else if(j.type==='pending_link'||j.type==='link_update')scheduleLoad(false)};
ws.onclose=()=>{wsDot(false);ws=null;clearTimeout(wsTimer);
wsTimer=setTimeout(connectWs,wsBackoff);wsBackoff=Math.min(wsBackoff*2,30000)};
ws.onerror=()=>{try{ws.close()}catch(_){}}}
setInterval(()=>{if(tok()&&(!ws||ws.readyState!==1))scheduleLoad(!!cur)},15000);
if(tok()){load();connectWs()}
</script></body></html>`;
export default {
  async scheduled(event: unknown, env: Env, ctx: ExecutionContextLike) { return ctx.waitUntil((async()=>{ await ensureFeatures(env); await cleanupRetention(env); await drainReceipts(env); await processAiRetries(env); await gotJobFollowUp(env); await escalateStale(env); await callFollowUp(env); await drainQueue(env); })()); },
  async fetch(req: Request, env: Env, ctx: ExecutionContextLike) {
    const url = new URL(req.url);
    if (url.pathname === '/health') { await loadFbRestriction(env);
      return Response.json({ ok: true, service: 'kacher-seba-messenger', otp_enabled: otpEnabled(env), telegram_otp_required: true, telegram_configured: telegramConfigured(env), dl_configured: !!env.DL_API_KEY, tavily_configured: !!env.TAVILY_API_KEY, exa_configured: !!env.EXA_API_KEY,
        fb_restriction: fbRestrictionState() }); }
    if (url.pathname === '/admin/inbox' && req.method === 'GET') {
      return new Response(INBOX_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    if (url.pathname === '/admin/conversations' && req.method === 'GET') {
      if (!adminAuthed(env, req)) return new Response('Forbidden', { status: 403 });
      if (!env.DB) return Response.json({ ok: false, error: 'DB binding missing' }, { status: 500 });
      return Response.json(await adminConversations(env));
    }
    if (url.pathname === '/admin/conversation' && req.method === 'GET') {
      if (!adminAuthed(env, req)) return new Response('Forbidden', { status: 403 });
      const psid = url.searchParams.get('psid') || '';
      if (!validPsid(psid)) return Response.json({ ok: false, error: 'invalid psid' }, { status: 400 });
      return Response.json(await adminConversation(env, psid));
    }
    if (url.pathname === '/admin/reply' && req.method === 'POST') {
      if (!adminAuthed(env, req)) return new Response('Forbidden', { status: 403 });
      let body: any; try { body = await req.json(); } catch { return Response.json({ ok: false, error: 'Bad JSON' }, { status: 400 }); }
      const psid = String(body?.psid || ''); const text = String(body?.text || '').trim();
      if (!validPsid(psid)) return Response.json({ ok: false, error: 'invalid psid' }, { status: 400 });
      if (!text) return Response.json({ ok: false, error: 'text required' }, { status: 400 });
      if (text.length > 4000) return Response.json({ ok: false, error: 'text too long (max 4000)' }, { status: 400 });
      const known = await inboxRegistration(env, psid);
      const hasChat = await env.DB.prepare('SELECT id FROM chat_messages WHERE psid=? LIMIT 1').bind(psid).first().catch(() => null);
      if (!known && !hasChat) return Response.json({ ok: false, error: 'unknown user' }, { status: 404 });
      const result = await adminReply(env, psid, text);
      return Response.json(result, { status: result.ok ? 200 : (result.blocked ? 409 : 502) });
    }
    if (url.pathname === '/admin/link-approve' && req.method === 'POST') {
      if (!adminAuthed(env, req)) return new Response('Forbidden', { status: 403 });
      let body: any; try { body = await req.json(); } catch { return Response.json({ ok: false, error: 'Bad JSON' }, { status: 400 }); }
      const psid = String(body?.psid || '');
      if (!validPsid(psid)) return Response.json({ ok: false, error: 'invalid psid' }, { status: 400 });
      await ensureFeatures(env);
      const r = await env.DB.prepare("UPDATE channel_links SET status='linked',method='manual_approval',updated_at=? WHERE psid=? AND status='pending_manual'")
        .bind(new Date().toISOString(), psid).run();
      if (!r.meta?.changes) return Response.json({ ok: false, error: 'no pending link request' }, { status: 404 });
      emitRealtime({ type: 'link_update', psid, channel: 'telegram', status: 'linked',
        method: 'manual_approval', at: new Date().toISOString() });
      await send(env, psid, 'ধন্যবাদ, আপনার আগের রেজিস্ট্রেশনের সঙ্গে এই Telegram অ্যাকাউন্ট যুক্ত করা হয়েছে। এখন থেকে এখানেই আপডেট পাবেন।').catch(() => null);
      return Response.json({ ok: true });
    }

    if (url.pathname === '/admin/messenger-profile' && (req.method === 'POST' || req.method === 'GET')) {
      // Messenger persistent menu beside chat input + greeting + ice
      // breakers (Ira 2026-12-21). Flat buttons: About, Privacy Policy, User Data Deletion,
      // Terms of Service, stop/start notifications, delete data.
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      if (!env.PAGE_ACCESS_TOKEN) return Response.json({ ok: false, error: 'PAGE_ACCESS_TOKEN missing' }, { status: 500 });
      const profileUrl = GRAPH + '/me/messenger_profile?access_token=' + encodeURIComponent(env.PAGE_ACCESS_TOKEN);
      if (req.method === 'GET') {
        const r = await fetch(profileUrl + '&fields=persistent_menu,greeting,ice_breakers,get_started');
        return Response.json({ ok: r.ok, status: r.status, profile: await r.json().catch(() => null) });
      }
      const base = 'https://kacher-seba.fadehost.app';
      const body = {
        get_started: { payload: 'GET_STARTED' },
        greeting: [{ locale: 'default', text: 'কাছের সেবায় স্বাগতম। সেবা দিতে চাইলে লিখুন সেবা দেবো, সেবা দরকার হলে লিখুন সেবা নেবো।' }],
        ice_breakers: [{ locale: 'default', call_to_actions: [
          { question: 'সেবা দেবো', payload: 'সেবা দেবো' },
          { question: 'সেবা নেবো', payload: 'সেবা নেবো' },
          { question: 'আমার তথ্য মুছে দিন', payload: 'আমার তথ্য মুছে দিন' },
          { question: 'নোটিফিকেশন বন্ধ করুন', payload: 'নোটিফিকেশন বন্ধ করুন' },
        ] }],
        persistent_menu: [{ locale: 'default', composer_input_disabled: false, call_to_actions: [
          { type: 'web_url', title: 'About', url: base + '/about', webview_height_ratio: 'full' },
          { type: 'web_url', title: 'Privacy Policy', url: base + '/privacy', webview_height_ratio: 'full' },
          { type: 'web_url', title: 'User Data Deletion', url: base + '/data-deletion', webview_height_ratio: 'full' },
          { type: 'web_url', title: 'Terms of Service', url: base + '/terms', webview_height_ratio: 'full' },
          { type: 'postback', title: 'নোটিফিকেশন বন্ধ করুন', payload: 'নোটিফিকেশন বন্ধ করুন' },
          { type: 'postback', title: 'নোটিফিকেশন চালু করুন', payload: 'নোটিফিকেশন চালু করুন' },
          { type: 'web_url', title: 'আমার তথ্য মুছে দিন', url: base + '/data-deletion', webview_height_ratio: 'full' },
        ] }],
      };
      const r = await fetch(profileUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const out: any = await r.json().catch(() => null);
      return Response.json({ ok: r.ok && !!(out && out.result === 'success'), status: r.status, result: out && out.result, error: out && out.error ? { message: out.error.message, code: out.error.code, subcode: out.error.error_subcode } : null });
    }
    if (url.pathname === '/admin/clear-fb-restriction' && req.method === 'POST') {
      // Manual clear after Ira confirms identity / Facebook lifts it.
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      return Response.json({ ok: true, fb_restriction: await clearFbRestriction(env) });
    }
    if (url.pathname === '/admin/cleanup-otp' && req.method === 'POST') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      const r = await env.DB.prepare("DELETE FROM kv WHERE key LIKE 'otp:%' AND (expires_at IS NULL OR expires_at < ?)").bind(Date.now()).run();
      console.log('cleanup-otp deleted', r?.meta?.changes ?? 0);
      return Response.json({ ok: true, deleted: r?.meta?.changes ?? 0 });
    }

    if (url.pathname === '/admin/session-append' && req.method === 'POST') {
      // Manual replies must update AI session data (Ira 2026-12-21).
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      let body; try { body = await req.json(); } catch { return Response.json({ ok: false, error: 'Bad JSON' }, { status: 400 }); }
      const psid = String(body?.psid || ''); const role = body?.role === 'user' ? 'user' : 'assistant';
      const text = String(body?.text || '').trim();
      if (!psid || !text) return Response.json({ ok: false, error: 'psid and text required' }, { status: 400 });
      await appendSession(env, psid, role, text); // summary_note ignored: no DB-data duplication in session (Ira rule)
      if (role === 'user' && env.STATE) await env.STATE.put('lastin:' + psid, String(Date.now()), { expirationTtl: 60 * 60 * 24 * 365 });
      return Response.json({ ok: true });
    }

    if (url.pathname === '/admin/model-context-test' && req.method === 'POST') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      let body; try { body = await req.json(); } catch { return Response.json({ ok: false, error: 'Bad JSON' }, { status: 400 }); }
      const result = await modelContextTest(env, String(body?.provider || ''),
        Math.min(500, Math.max(0, Number(body?.messages || 10))),
        Math.min(5000, Math.max(50, Number(body?.chars_per_message || 200))));
      return Response.json(result);
    }

    if (url.pathname === '/admin/test-model-error-email' && req.method === 'POST') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      await emailModelErrors(env, [{ provider: 'TEST', model: 'test-model', stage: 'test', status: 0, latency_ms: 0, error: 'Test model error email from কাছের সেবা app. No AI used.' }]);
      return Response.json({ ok: true, email_api_configured: !!env.EMAIL_API_URL });
    }
    if (url.pathname === '/admin/test-sms' && req.method === 'POST') {
      // Ira chaos test: real OTP SMS through implemented sendOtpSms path.
      // Response/logs never contain code, key or mobile.
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      let body; try { body = await req.json(); } catch { return Response.json({ ok: false, sent: false }, { status: 400 }); }
      let mobile = bnDigits(body?.mobile).replace(/[\s-]/g, '');
      if (mobile.startsWith('+880')) mobile = '0' + mobile.slice(4);
      else if (mobile.startsWith('880')) mobile = '0' + mobile.slice(3);
      if (!/^01[3-9]\d{8}$/.test(mobile)) return Response.json({ ok: false, sent: false }, { status: 400 });
      // Ira 2026-12-21: no test rate guard (admin token auth remains).
      // Real OTP rate limits elsewhere are unchanged.
      const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
      const sent = await sendOtpSms(env, mobile, code);
      return Response.json({ ok: sent, sent }, { status: sent ? 200 : 502 });
    }
    if (url.pathname === '/admin/sync-conversations' && req.method === 'POST') {
      // Background sync: 202 immediately (live cap-25 run hit Cloudflare
      // 524 holding the request). Poll the status endpoint.
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      if (!env.DB) return Response.json({ ok: false, error: 'DB binding missing' }, { status: 500 });
      let body: any = {}; try { body = await req.json(); } catch {}
      const result = await startSyncConversations(env, Number(body?.cap || 5),
        ctx && typeof ctx.waitUntil === 'function' ? (pr) => ctx.waitUntil(pr) : undefined);
      return Response.json(result, { status: 202 });
    }
    if (url.pathname === '/admin/sync-conversations/status' && req.method === 'GET') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      return Response.json({ ok: true, status: await getSyncStatus(env) });
    }
    if (url.pathname === '/admin/counts' && req.method === 'GET') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      if (!env.DB) return Response.json({ ok: false, error: 'DB binding missing' }, { status: 500 });
      await ensureFeatures(env);
      const one = async (sql: string) => { const r = await env.DB.prepare(sql).first(); return r ? Object.values(r)[0] : 0; };
      const cells = await env.DB.prepare('SELECT category_id,district,provider_count,filled FROM category_district_counts ORDER BY provider_count DESC').all();
      await loadFbRestriction(env);
      return Response.json({ ok: true, otp_enabled: otpEnabled(env), telegram_otp_required: true, fb_restriction: fbRestrictionState(),
        providers: await one('SELECT COUNT(*) FROM providers'),
        providers_otp_bypass: await one('SELECT COUNT(*) FROM providers WHERE COALESCE(otp_bypass,0)=1'),
        customers: await one('SELECT COUNT(*) FROM customers'),
        customers_otp_bypass: await one('SELECT COUNT(*) FROM customers WHERE COALESCE(otp_bypass,0)=1'),
        requests: await one('SELECT COUNT(*) FROM requests'),
        needs_review: await one("SELECT COUNT(*) FROM lead_staging WHERE status='needs_review'"),
        category_district_counts: cells.results || [] });
    }

    if (url.pathname === '/admin/import-sql' && req.method === 'POST') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      if (!env.DB || typeof env.DB.exec !== 'function') return Response.json({ ok: false, error: 'DB exec unavailable' }, { status: 500 });
      let body; try { body = await req.json(); } catch { return Response.json({ ok: false, error: 'Bad JSON' }, { status: 400 }); }
      const sql = body && typeof body.sql === 'string' ? body.sql.trim() : '';
      if (!sql) return Response.json({ ok: false, error: 'sql required' }, { status: 400 });
      try { await env.DB.exec(sql); }
      catch (e: any) { return Response.json({ ok: false, error: String(e && e.message || e) }, { status: 400 }); }
      const one = async (q: string) => { const r = await env.DB.prepare(q).first(); return r ? Object.values(r)[0] : 0; };
      const counts: Record<string, any> = {};
      for (const t of ['providers','customers','requests','provider_categories','lead_staging','matches','categories','districts','fail_logs','msg_queue']) {
        try { counts[t] = await one('SELECT COUNT(*) FROM ' + t); } catch { counts[t] = null; }
      }
      return Response.json({ ok: true, counts });
    }
    if (url.pathname === '/admin/export-sql' && req.method === 'GET') {
      // Periodic backup export (free managed DB has no backups). SYNC_TOKEN only.
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      if (!env.DB) return Response.json({ ok: false, error: 'DB binding missing' }, { status: 500 });
      const lit = (v: any) => v === null || v === undefined ? 'NULL'
        : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'";
      const lines = ['-- kacher-seba export ' + new Date().toISOString()];
      await ensureFeatures(env);
      for (const t of ['categories','districts','category_places','providers','customers','requests','provider_categories','matches','lead_staging']) {
        const rows = (await env.DB.prepare('SELECT * FROM ' + t).all()).results || [];
        for (const r of rows) {
          const cols = Object.keys(r);
          lines.push(`INSERT INTO ${t}(${cols.join(',')}) VALUES (${cols.map(c => lit(r[c])).join(',')}) ON CONFLICT DO NOTHING;`);
        }
      }
      return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    if (url.pathname === '/admin/diag' && req.method === 'GET') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      if (!env.DB) return Response.json({ ok: false, error: 'DB binding missing' }, { status: 500 });
      await ensureMatches(env);
      const nr = await env.DB.prepare("SELECT role, reason, at, full_info, parsed FROM lead_staging ORDER BY at DESC LIMIT 10").all();
      const rq = await env.DB.prepare('SELECT r.id, r.category_id, r.district, r.status, r.created_at FROM requests r ORDER BY r.id DESC LIMIT 10').all();
      const pv = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN psid IS NOT NULL AND psid<>'' THEN 1 ELSE 0 END) AS with_psid FROM providers").first();
      const mt = await env.DB.prepare('SELECT COUNT(*) AS n FROM matches').first();
      await ensureFeatures(env);
      let aiRetry: any[] = [], failLogs: any[] = [];
      try { aiRetry = (await env.DB.prepare('SELECT status,attempts,send_attempts,next_at,created_at FROM ai_retry ORDER BY id DESC LIMIT 20').all()).results || []; } catch {}
      try { failLogs = (await env.DB.prepare('SELECT at,stage,provider,model,status,latency_ms,error FROM fail_logs ORDER BY id DESC LIMIT 30').all()).results || []; } catch {}
      const queueStats = await receiptStats(env);
      let telegramWebhook: Row | null = null;
      if (env.TELEGRAM_BOT_TOKEN) {
        try { const info: any = await telegramApi(env, 'getWebhookInfo', {});
          telegramWebhook = info && info.ok ? {
            url: info.result?.url || null,
            pending_update_count: info.result?.pending_update_count ?? null,
            last_error_date: info.result?.last_error_date || null,
            last_error_message: info.result?.last_error_message ? sanitizeTgError(env, String(info.result.last_error_message)) : null,
            allowed_updates: info.result?.allowed_updates || null,
          } : { error: sanitizeTgError(env, String(info?.error || info?.status || 'getWebhookInfo failed')) };
        } catch (e: any) { telegramWebhook = { error: sanitizeTgError(env, String(e && e.message || e)) }; }
      }
      return Response.json({ ok: true, needs_review: nr.results || [], requests: rq.results || [], providers: pv, matches: mt ? mt.n : 0, ai_retry: aiRetry, fail_logs: failLogs, queue: queueStats, telegram_webhook: telegramWebhook });
    }
    if (url.pathname === '/admin/reprocess-latest' && req.method === 'POST') {
      const auth = req.headers.get('authorization') || ''; const authed = !!env.SYNC_TOKEN && timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN);
      if (!authed) return new Response('forbidden', { status: 403 });
      const row = await env.DB.prepare("SELECT kv_key,psid,role,mobile,full_info,at FROM lead_staging WHERE status='needs_review' ORDER BY at DESC LIMIT 1").first();
      if (!row) return Response.json({ ok: true, result: 'none' });
      await env.DB.prepare('DELETE FROM lead_staging WHERE kv_key=?').bind(row.kv_key).run();
      const result = await insertLeadD1(env, { key: row.kv_key, psid: row.psid, role: row.role, mobile: row.mobile, full_info: row.full_info, at: row.at });
      return Response.json({ ok: true, result });
    }
    if (url.pathname === '/admin/notify-open' && req.method === 'POST') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      if (!env.DB) return Response.json({ ok: false, error: 'DB binding missing' }, { status: 500 });
      const open = await env.DB.prepare("SELECT id FROM requests WHERE status IN ('open','informed') ORDER BY id LIMIT 50").all();
      const out = [];
      for (const r of (open.results || [])) out.push({ request_id: r.id, notified: await notifyProvidersForRequest(env, r.id) });
      return Response.json({ ok: true, results: out });
    }
    if (url.pathname === '/admin/web-search-test' && req.method === 'POST') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      let body: any = {}; try { body = await req.json(); } catch {}
      const q = cleanSearchQuery(String(body.query || ''));
      const t0 = Date.now();
      const result = q ? await webSearch(env, q) : '';
      return Response.json({ ok: !!result, query: q, latency_ms: Date.now() - t0,
        tavily_configured: !!env.TAVILY_API_KEY, exa_configured: !!env.EXA_API_KEY,
        dl_configured: !!env.DL_API_KEY, result });
    }
    if (url.pathname === '/admin/telegram-setup' && req.method === 'POST') {
      // One-time/refresh: setWebhook with secret + report bot identity.
      // SYNC_TOKEN only; token/secret values are never returned or logged.
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      if (!env.TELEGRAM_BOT_TOKEN) return Response.json({ ok: false, error: 'TELEGRAM_BOT_TOKEN missing in env' }, { status: 400 });
      if (!env.TELEGRAM_WEBHOOK_SECRET) return Response.json({ ok: false, error: 'TELEGRAM_WEBHOOK_SECRET missing in env' }, { status: 400 });
      const me: any = await telegramApi(env, 'getMe', {});
      if (!me.ok) return Response.json({ ok: false, error: 'getMe failed: ' + sanitizeTgError(env, String(me.error || me.status)) }, { status: 502 });
      const hook: any = await telegramApi(env, 'setWebhook', {
        url: 'https://kacher-seba.fadehost.app/telegram-webhook',
        secret_token: env.TELEGRAM_WEBHOOK_SECRET,
        allowed_updates: ['message', 'edited_message', 'callback_query'],
        drop_pending_updates: false,
      });
      const info: any = await telegramApi(env, 'getWebhookInfo', {});
      return Response.json({ ok: !!hook.ok, bot_username: me.result?.username || null,
        bot_name: me.result?.first_name || null,
        webhook_url: info.result?.url || null,
        pending_update_count: info.result?.pending_update_count ?? null,
        last_error_message: info.result?.last_error_message ? sanitizeTgError(env, String(info.result.last_error_message)) : null });
    }
    if (url.pathname === '/telegram-webhook') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      // Inert + safe until Ira sets both env values in FadeHost.
      if (!env.TELEGRAM_BOT_TOKEN) return Response.json({ ok: false, error: 'telegram_not_configured' }, { status: 503 });
      if (!env.TELEGRAM_WEBHOOK_SECRET) return Response.json({ ok: false, error: 'telegram_webhook_secret_missing' }, { status: 503 });
      const secret = req.headers.get('x-telegram-bot-api-secret-token') || '';
      if (!timingSafeEqual(secret, env.TELEGRAM_WEBHOOK_SECRET)) return new Response('Forbidden', { status: 403 });
      let body; try { body = await req.json(); } catch { return new Response('Bad JSON', { status: 400 }); }
      const updateId = Number(body?.update_id);
      if (!Number.isFinite(updateId)) return Response.json({ ok: false, error: 'update_id missing' }, { status: 400 });
      let receipt: Row;
      try { receipt = await storeReceipt(env, 'telegram', 'tgupd:' + updateId, body); }
      catch (e: any) {
        // Not stored = NOT acknowledged: Telegram retries on non-200.
        console.log('RECEIPT_STORE_FAIL telegram ' + sanitizeTgError(env, String(e && e.message || e)));
        return Response.json({ ok: false, error: 'receipt_store_failed' }, { status: 503 });
      }
      if (receipt.status === 'pending')
        ctx.waitUntil(processReceipt(env, Number(receipt.id)).catch(() => {}));
      return Response.json({ ok: true });
    }
    if (url.pathname === '/about') return new Response(ABOUT, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (url.pathname === '/terms') return new Response(TERMS, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (url.pathname === '/privacy') return new Response(PRIVACY, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (url.pathname === '/data-deletion') return new Response(DELETION, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (url.pathname === '/' && req.method === 'GET') return new Response(LANDING, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (url.pathname !== '/webhook') return new Response('Not found', { status: 404 });
    if (req.method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge');
      if (mode === 'subscribe' && token === env.VERIFY_TOKEN) return new Response(challenge || '', { status: 200 });
      return new Response('Forbidden', { status: 403 });
    }
    if (req.method === 'POST') {
      const raw = await req.text();
      const sig = req.headers.get('x-hub-signature-256') || '';
      if (!env.APP_SECRET) console.log('WARN APP_SECRET missing: webhook signature not verified');
      if (env.APP_SECRET) {
        const expected = 'sha256=' + await hmacHex(env.APP_SECRET, raw);
        if (!timingSafeEqual(sig, expected)) return new Response('Bad signature', { status: 403 });
      }
      let body; try { body = JSON.parse(raw); } catch { return new Response('Bad JSON', { status: 400 }); }
      if (body.object === 'user') {
        for (const entry of body.entry || []) {
          if (env.STATE && entry.id) await env.STATE.put('userinfo:' + entry.id, JSON.stringify({ id: entry.id, changes: entry.changes || [], time: entry.time || Date.now() }));
        }
        return new Response('EVENT_RECEIVED', { status: 200 });
      }
      if (body.object === 'page') {
        // Durable receipt for EVERY actionable event BEFORE ack.
        // If any receipt cannot be stored, return 503 so Meta retries
        // the whole delivery; already-stored events dedupe by receipt.
        try {
          for (const entry of body.entry || []) {
            for (const event of entry.messaging || []) {
              const psid = event.sender && event.sender.id;
              if (!psid || String(psid) === String(entry.id)) continue;
              if (event.message && event.message.is_echo) continue;
              const actionable = !!(event.message || event.postback || event.referral);
              if (!actionable) continue;
              const eventId = await messengerEventId(String(entry.id || ''), event);
              const receipt = await storeReceipt(env, 'messenger', eventId,
                { entry_id: String(entry.id || ''), event_id: eventId, event });
              if (receipt.status === 'pending')
                ctx.waitUntil(processReceipt(env, Number(receipt.id)).catch(() => {}));
            }
          }
        } catch (e: any) {
          console.log('RECEIPT_STORE_FAIL messenger ' + String(e && e.message || e).slice(0, 200));
          return new Response('receipt_store_failed', { status: 503 });
        }
        return new Response('EVENT_RECEIVED', { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }
    return new Response('Method not allowed', { status: 405 });
  },
};
