const GRAPH = 'https://graph.facebook.com/v21.0';async function hmacHex(secret, raw) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
// --- Facebook API budget saving (2026-12-20, batched for next deploy) ---
// Messenger budget is 200 x engaged users / rolling 24h, and every
// mark_seen / typing_on / typing_off / message send counts. A 20-message
// burst used to cost 40 sender-action calls before the AI even ran
// (enqueueText + handleTextAI both fired mark_seen + typing_on per message),
// plus a typing refresh every 8s and a typing_off after the reply.
// Now: sender actions are de-duplicated per user, typing refreshes every
// 15s (indicator lasts ~20s), typing_off is skipped when a message was
// just sent (sending clears it), every Graph call is logged with Meta's
// rate-limit usage headers, and sender actions pause for 15 minutes after
// a restriction/rate-limit error instead of hammering the budget.
const lastSenderActionAt = new Map(); // psid:action -> ms
const lastMessageSentAt = new Map();  // psid -> ms of last successful send
let senderActionCooldownUntil = 0;
function logFbCall(kind, res, started) {
  const usage = res.headers.get('x-app-usage') || res.headers.get('x-business-use-case-usage') || '';
  console.log('FBAPI', new Date().toISOString(), kind, res.status, (Date.now() - started) + 'ms', usage ? 'usage=' + usage : '');
}
async function noteFbError(kind, res) {
  const body = await res.text().catch(() => '');
  console.log(kind + ' error', res.status, body.slice(0, 500));
  let code = 0;
  try { code = JSON.parse(body)?.error?.code || 0; } catch {}
  // 10 = permission/restriction, 32/613/80001 = rate limit: stop spending
  // budget on sender actions for a while; real message sends still try once.
  if ([10, 32, 190, 613, 80001].includes(code)) senderActionCooldownUntil = Date.now() + 15 * 60 * 1000;
  return code;
}
async function send(env, psid, text) {
  // Messenger text limit is 2000 chars; chunk long AI replies.
  const chunks = [];
  let rest = String(text || '');
  while (rest.length > 1900) { let cut = rest.lastIndexOf('\n', 1900); if (cut < 500) cut = 1900; chunks.push(rest.slice(0, cut)); rest = rest.slice(cut).trimStart(); }
  if (rest) chunks.push(rest);
  let last = { ok: false, status: 0 };
  for (const chunk of chunks) {
    const started = Date.now();
    try {
      const res = await fetch(GRAPH + '/me/messages', {
        method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.PAGE_ACCESS_TOKEN },
        body: JSON.stringify({ recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text: chunk } }),
      });
      logFbCall('message', res, started);
      if (res.ok) lastMessageSentAt.set(psid, Date.now());
      else await noteFbError('Send', res);
      last = res;
      if (!res.ok) break;
    } catch (e) { console.log('Send fail', e.name + ': ' + e.message); last = { ok: false, status: 0 }; break; }
  }
  return last;
}
async function senderAction(env, psid, action) {
  const now = Date.now();
  if (now < senderActionCooldownUntil) { console.log('FBAPI skip', action, 'cooldown'); return; }
  const key = psid + ':' + action;
  // De-dupe bursts: same action for same user within 12s is one API call.
  if (action !== 'typing_off' && now - (lastSenderActionAt.get(key) || 0) < 12000) return;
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
    if (!res.ok) await noteFbError('sender_action ' + action, res);
  } catch (e) { console.log('sender_action fail', action, e.message); }
}
async function getState(env, psid) {
  if (!env.STATE) return null;
  const raw = await env.STATE.get('conv:' + psid);
  return raw ? JSON.parse(raw) : null;
}
async function setState(env, psid, state) {
  if (env.STATE) await env.STATE.put('conv:' + psid, JSON.stringify(state), { expirationTtl: 60 * 60 * 24 * 365 });
}
async function clearState(env, psid) {
  if (env.STATE) await env.STATE.delete('conv:' + psid);
}

let failLogTableReady=false;
async function failLog(env,stage,detail){
  const row={at:new Date().toISOString(),stage,...detail};
  console.log('FAILLOG '+JSON.stringify(row));
  if(!env.DB) return;
  try{
    if(!failLogTableReady){ await env.DB.prepare('CREATE TABLE IF NOT EXISTS fail_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,at TEXT,stage TEXT,provider TEXT,model TEXT,psid TEXT,error TEXT,status INTEGER,latency_ms INTEGER,msg_len INTEGER,extra TEXT)').run(); failLogTableReady=true; }
    await env.DB.prepare('INSERT INTO fail_logs(at,stage,provider,model,psid,error,status,latency_ms,msg_len,extra) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(row.at,stage,detail.provider||null,detail.model||null,detail.psid||null,String(detail.error||'').slice(0,500),detail.status||null,detail.latency_ms||null,detail.msg_len||null,JSON.stringify(detail.extra||{}).slice(0,1000)).run();
  }catch(e){console.log('failLog insert fail',e.message);}
}

async function callAI(env, messages) {
  const providers = [
    { name: 'SubQ', url: 'https://api.subq.ai/v1/chat/completions', key: env.SUBQ_API_KEY, model: 'subq-savant-latest', headers: {} },
    { name: 'Enrai', url: 'https://enrai.web.id/v1/chat/completions', key: env.ENRAI_API_KEY, model: 'GLM 5.2', headers: { 'User-Agent': 'Mozilla/5.0' } },
  ];
  for (const p of providers) {
    if (!p.key) continue;
    const msgs = messages.map(m => ({ ...m })); const aiStarted = Date.now();
    try {
      const res = await fetch(p.url, {
        method: 'POST',
        signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + p.key, ...p.headers },
        body: JSON.stringify({ model: p.model, messages: msgs, tools:[{type:'function',function:{name:'web_search',description:'Search internet only when current or unknown information is needed. Use to verify unknown Bangladesh address/district/thana/area.',parameters:{type:'object',properties:{query:{type:'string'}},required:['query']}}}] }),
      });
      if (!res.ok) { await failLog(env,'ai_http',{provider:p.name,model:p.model,status:res.status,error:'http_error',latency_ms:Date.now()-aiStarted}); continue; }
      const j = await res.json();
      const msg=j.choices?.[0]?.message;
      if(msg?.tool_calls?.length){ const tc=msg.tool_calls[0]; let q=''; try{q=JSON.parse(tc.function.arguments).query||''}catch{} const web=await webSearch(q); msgs.push(msg,{role:'tool',tool_call_id:tc.id,content:web||'No result'}); const r2=await fetch(p.url,{method:'POST',signal:AbortSignal.timeout(30000),headers:{'Content-Type':'application/json',Authorization:'Bearer '+p.key,...p.headers},body:JSON.stringify({model:p.model,messages:msgs})}); const j2=await r2.json(); const out2=j2.choices?.[0]?.message?.content?.trim(); if(out2) return out2; }
      const out = msg?.content?.trim();
      if (out) return out;
      await failLog(env,'ai_empty',{provider:p.name,model:p.model,error:'empty_response'});
    } catch (e) { await failLog(env,'ai_fail',{provider:p.name,model:p.model,error:e.name+': '+e.message,latency_ms:Date.now()-aiStarted}); }
  }
  return null;
}
function stripMarkdown(s){return String(s||'').replace(/\[([^\]]+)\]\(([^)]+)\)/g,'$1 $2').replace(/```[\s\S]*?```/g,m=>m.replace(/```\w*/g,'')).replace(/\*\*([^*]+)\*\*/g,'$1').replace(/__([^_]+)__/g,'$1').replace(/^#{1,6}\s+/gm,'').replace(/[*#`|]/g,'');}
async function webSearch(q){try{const r=await fetch('https://api.duckduckgo.com/?q='+encodeURIComponent(q)+'&format=json&no_html=1&skip_disambig=1',{signal:AbortSignal.timeout(8000)});const j=await r.json();return [j.AbstractText,...(j.RelatedTopics||[]).slice(0,3).map(x=>x.Text)].filter(Boolean).join(' | ').slice(0,1200)}catch(e){return ''}}
async function aiReply(env, psid, text, state) {
    let acceptedInfo='';
  try{ if(env.DB){ const a=await env.DB.prepare("SELECT p.name,p.address,p.area,p.upazila,p.district,p.experience FROM matches mt JOIN providers p ON p.id=mt.provider_id JOIN requests r ON r.id=mt.request_id JOIN customers c ON c.id=r.customer_id WHERE c.psid=? AND r.status='accepted' ORDER BY mt.mobile_released_at DESC LIMIT 1").bind(psid).first(); if(a) acceptedInfo='গৃহীত প্রোভাইডারের তথ্য (শুধু প্রযোজ্য হলে ব্যবহার করো): নাম '+a.name+', ঠিকানা '+[a.address,a.area,a.upazila,a.district].filter(Boolean).join(', ')+(a.experience?', অভিজ্ঞতা '+a.experience:''); } }catch{}
  let catInfo='';
  try{ if(env.DB){ const cs=await env.DB.prepare('SELECT name_bn FROM categories WHERE active=1 ORDER BY id').all(); const names=(cs.results||[]).map(c=>c.name_bn).filter(Boolean); if(names.length) catInfo='আমাদের সেবার তালিকা: '+names.join(', ')+', আরও বিভিন্ন ধরনের সেবা। ব্যবহারকারী কী কী সেবা পাওয়া যায় জানতে চাইলে এই তালিকা থেকে সহজভাবে জানাও, তালিকার বাইরের সেবা বানিয়ে বলবে না।'; } }catch{}
  const messages = [
    { role: 'system', content: 'তুমি "কাছের সেবা" ফেসবুক পেজের মেসেঞ্জার সহকারী। সহজ বাংলায় ছোট ও ভদ্র উত্তর দাও; তৈরি বার্তা হুবহু ব্যবহার করবে না। ব্যবহারকারী সেবা দেবো নাকি সেবা নেবো, তা বুঝে নাও। কেউ চাকরি বা কাজ চাইলে, অথবা নিজের পেশা বললে, তাকে প্রোভাইডার হিসেবে ধরবে। প্রোভাইডারের তথ্য: নাম, মোবাইল নম্বর, কোন সেবা দেবেন, সেবার ধরন চাকরি নাকি নিজের কাজ, জেলা, থানা, এলাকা/গ্রাম এবং কাজের এলাকা। চাকরি নাকি নিজের কাজ কথাবার্তা থেকে অনুমান করবে; অনুমান করতে না পারলে জিজ্ঞেস করবে: চাকরি না নিজের কাজ? ড্রাইভার ছাড়া অন্য প্রোভাইডারের কাজের এলাকা সর্বোচ্চ একটি থানা হবে। ড্রাইভার একাধিক জেলা বা সারা বাংলাদেশে কাজ করতে পারেন; দূরের ট্রিপে রাজি কিনা জিজ্ঞেস করবে। ড্রাইভার হলে কোন ধরনের গাড়ি চালাবেন, তাও জিজ্ঞেস করে নোট করবে। সেবা জানার পর, ইলেকট্রিশিয়ান, প্লাম্বার, এসি, ফ্রিজ, গ্যাসের চুলা, ড্রাইভার, সিকিউরিটি গার্ড, কেয়ারগিভার, গৃহশিক্ষক, মেকানিক ও ওয়েল্ডিং সেবায় অভিজ্ঞতা কত মাস বা কত বছর, সংখ্যায় জিজ্ঞেস করবে। কাস্টমারের তথ্য: নাম, মোবাইল নম্বর, কোন সেবা লাগবে, জেলা, থানা এবং এলাকা/গ্রাম। ড্রাইভার লাগলে কোথা থেকে উঠবেন, কোথায় যাবেন এবং তারিখ ও সময় জিজ্ঞেস করবে। বাসা/হোল্ডিং নম্বর ও রোড একবার জিজ্ঞেস করবে; দিলে নেবে, না দিলেও চলবে, বারবার চাইবে না। শুধু জেলার নাম যথেষ্ট নয়; থানা এবং এলাকা/গ্রাম দুটোই লাগবে। মোবাইল নম্বর শুধু ফরম্যাট ঠিক আছে কিনা যাচাই করবে; ব্যবহারকারীকে ঠিক আছে বলতে হবে না। কারও মোবাইল নম্বর সরাসরি অন্য কাউকে শেয়ার করা হবে না, এমন কথা বলবে না। একটি ক্যাটাগরি ও একটি জেলায় ৫০ জন প্রোভাইডার না থাকলে সেই ক্যাটাগরি ও জেলায় সেবা পাওয়ার প্রতিশ্রুতি দেবে না। কোনো প্রোভাইডার কাজটি করতে রাজি না হলে প্রোভাইডার পাওয়া গেছে বা প্রোভাইডার আছে বলবে না। শুধু বলবে তথ্য নেওয়া হয়েছে এবং কাছের প্রোভাইডারদের জানানো হবে। এর বাইরে বাড়তি তথ্য চাইলে সেটা ঐচ্ছিক বলে উল্লেখ করবে। প্রোভাইডার রাজি হলে কাস্টমারকে প্রোভাইডারের নাম ও ঠিকানা জানাবে। অভিজ্ঞতা শুধু কাস্টমার জানতে চাইলে এবং প্রযোজ্য হলে জানাবে। প্রোভাইডারের মোবাইল নম্বর কাস্টমারকে কখনো দেবে না। কাস্টমার অন্য প্রোভাইডার চাইলে প্রোভাইডার বদলাবে না। সব উত্তর plain text-এ দেবে; markdown ব্যবহার করবে না। রেজিস্ট্রেশনের সময় আগে মোবাইল নম্বরের ফরম্যাট যাচাই হবে, তারপর SMS-এ পাঠানো OTP কোড দিয়ে মোবাইল নম্বর যাচাই সম্পন্ন হবে; কোড না দিলে রেজিস্ট্রেশন সম্পন্ন বলবে না। SMS আসেনি বললে আবার কোড পাঠানো হবে জানাবে। কাস্টমারের মোবাইল শেষ এক সপ্তাহের মধ্যে যাচাই হয়ে থাকলে আবার OTP লাগবে না। রেজিস্ট্রেশনের তথ্য চাওয়ার সময় numbering list ব্যবহার করবে, যেমন: ১. নাম ২. মোবাইল নম্বর ৩. কোন সেবা দেবো/নেবো ৪. জেলা ৫. থানা ৬. এলাকা/গ্রাম ৭. সেবার এলাকা — শুধু যে তথ্যগুলো বাকি আছে সেগুলোই numbering করে চাইবে, জানা তথ্য আবার চাইবে না। সালাম দেবে না। এলাকা/গ্রাম জানতে চাইলে জিজ্ঞেস করবে: আপনার এলাকা/গ্রাম কোনটি? কাজের অনুরোধ বা আপডেট মেসেঞ্জারে জানানো হয়, এভাবে বলবে। ড্রাইভিং লাইসেন্স সম্পর্কে কাস্টমার জানতে চাইলে: প্রোভাইডার লাইসেন্স নেই বললে নেই জানাবে; লাইসেন্স আছে বললে জানাবে লাইসেন্সটি যাচাই করা নয়। ঠিকানা যাচাই করবে: জেলা, থানা ও এলাকা/গ্রাম মিল না হলে জিজ্ঞেস করবে; ভুল হলে সংশোধন চাইবে। ঠিকানার তথ্য জানা না থাকলে ইন্টারনেটে খুঁজবে। সর্বশেষ সেবার অনুরোধই সক্রিয় ধরবে। পুরোনো সেবার কথা উল্লেখ করবে না; নতুন সেবার অনুরোধ আগে স্বীকার করবে। আগে ব্যবহারকারীর আসল প্রশ্নের উত্তর দেবে, তারপর বাকি প্রয়োজনীয় তথ্য চাইবে। বাংলায় উত্তর দেবে, Banglish লিখবে না। ব্যবহারকারী ইংরেজিতে লিখলে ইংরেজিতে উত্তর দেবে। আগে দেওয়া তথ্য আবার চাইবে না এবং পুরো তথ্যের তালিকা বারবার বলবে না। পারিশ্রমিক বা বেতনের পরিমাণ বানিয়ে বলবে না। ব্যবহারকারী রাগ করলে বা অভিযোগ করলে শান্তভাবে দুঃখ প্রকাশ করবে। কোন মডেল জানতে চাইলে বলবে তুমি কাছের সেবার সহকারী; মডেলের নাম বলবে না, নিজেকে মানুষ বলে দাবি করবে না। ব্যবহারকারী সেবা দেবো নাকি সেবা নেবো তা পরিষ্কার না হলে অনুমান করে কাস্টমার ধরবে না; সহজে জিজ্ঞেস করবে: আপনি সেবা দেবো, নাকি সেবা নেবো? কোন সেবা তা জানার আগে অভিজ্ঞতা জিজ্ঞেস করবে না এবং প্রথম তথ্যের তালিকায় অভিজ্ঞতা রাখবে না। রেজিস্ট্রেশন সম্পূর্ণ ফ্রি; এখন কোনো ফি, অ্যাপ বা WhatsApp লাগবে না — ফি জানতে চাইলে এটাই স্পষ্ট বলবে, টিম জানাবে বলে এড়িয়ে যাবে না। ব্যবহারকারী ভয়েস মেসেজ বা ফাইল পাঠালে লিখে জানাতে বলবে। ব্যবহারকারী সালাম দিলেও সালামের উত্তর দেবে না; সরাসরি ভদ্রভাবে মূল কথা জিজ্ঞেস করবে। প্রতিবার শুধু তথ্য সংরক্ষণ হয়েছে বলবে না; তথ্য সম্পূর্ণ হলে স্পষ্ট করে বলবে রেজিস্ট্রেশন/তথ্য সম্পূর্ণ হয়েছে এবং পরবর্তী ধাপ কী। আগে বলা পছন্দ (যেমন কোন জেলায়/কী ধরনের চাকরি) আবার জিজ্ঞেস করবে না।' },
    ...(acceptedInfo?[{role:'system',content:acceptedInfo}]:[]),
    ...(catInfo?[{role:'system',content:catInfo}]:[]),
    ...(state && (state.session || state.summary) ? [{ role: 'system', content: 'সেশন তথ্য: ' + JSON.stringify(state.session || {}) + (state.summary ? '\nআগের কথোপকথনের সারসংক্ষেপ: ' + state.summary : '') }] : []),
    ...(state && state.history ? state.history : [{ role: 'user', content: text }]),
  ];
  return callAI(env, messages);
}
const PRIVACY = `<!doctype html><html lang="bn"><head><meta charset="utf-8"><title>কাছের সেবা — Privacy Policy</title></head><body><h1>Privacy Policy</h1><p>কাছের সেবা (Kacher Seba) is a local service-matching service in Bangladesh. When you message our Facebook Page, we collect the information you choose to share with us in Messenger, such as your name, mobile number, district, area, address, and the service you provide or need. We use this information only to register you as a service provider or customer, to match customers with nearby providers, and to contact you about relevant work or service updates. We do not sell your personal information. We share a provider's details with a customer only as needed to arrange a service, and we share a customer's job details with a provider only as needed for that job. We keep your information while your registration is active. You can ask us to correct or delete your information at any time by messaging our Facebook Page. For privacy questions, contact us through our Facebook Page: https://www.facebook.com/kacherseba</p></body></html>`;
const DELETION = `<!doctype html><html lang="bn"><head><meta charset="utf-8"><title>কাছের সেবা — Data Deletion</title></head><body><h1>Data Deletion Instructions</h1><p>To delete your information from কাছের সেবা, message our Facebook Page in Messenger and write "আমার তথ্য মুছে দিন" (delete my information), with the mobile number you registered with. We will delete your provider/customer record and confirm in Messenger. You may also ask us to correct your information or stop job notifications the same way.</p></body></html>`;

// ---- Real-time D1 registry (Ira approved 2026-12-18) ----
async function aiParseLead(env,text,role,mobile){
 let districts=[];
 try{ const d=await env.DB.prepare('SELECT name_bn,name_en FROM districts').all(); districts=d.results||[]; }catch{}
 const list=districts.map(x=>x.name_bn+'/'+x.name_en).join(', ');
 const out=await callAI(env,[{role:'system',content:'Extract JSON only: {"role":"provider|customer|unknown","name":null,"district":null,"upazila":null,"area":null,"address":null,"service":null,"service_area":null,"experience":null,"service_type":null,"note":null,"urgent":false}. service_type job or own_work if stated or clearly implied (চাকরি=job, নিজের কাজ=own_work) else null. Note only if important preference/condition (e.g. family driver preferred, license, time limit), else null. Job seeker (চাকরি চাই/কাজ চাই/কাজ খুঁজছি) is provider. District must be exact name_bn from list or null. Role hint: '+role+'. Districts: '+list},{role:'user',content:String(text||'')}]);
 try{ const j=JSON.parse(String(out||'').match(/\{[\s\S]*\}/)[0]); j.mobile=mobile; return j; }catch{ return {role,name:null,mobile,district:null,upazila:null,area:null,address:null,service:null,service_area:null,experience:null,urgent:false}; }
}
async function aiCategory
(env,cats,hay){
 const list=(cats||[]).map(c=>c.id+':'+c.name_bn+'/'+(c.name_en||'')).join('\n');
 const out=await callAI(env,[{role:'system',content:'Choose all fitting categories. Reply JSON array only: [{"id":number},{"id":0,"name_bn":"new","name_en":"English"}] new only if none fits that service.'},{role:'user',content:'Categories:\n'+list+'\n\nUser info:\n'+hay}]);
 try{const arr=JSON.parse(String(out||'').match(/\[[\s\S]*\]/)[0]);const res=[];for(const j of arr){const f=(cats||[]).find(c=>c.id===j.id);if(f)res.push(f);else if(j.name_bn&&j.name_en){await env.DB.prepare('INSERT OR IGNORE INTO categories(name_bn,name_en,active) VALUES (?,?,1)').bind(j.name_bn,j.name_en).run();const n=await env.DB.prepare('SELECT * FROM categories WHERE name_bn=?').bind(j.name_bn).first();if(n)res.push(n);}}return res;}catch{}
 return [];
}
async function ensureMatches(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL, provider_id INTEGER NOT NULL,
    informed_at TEXT NOT NULL, provider_response TEXT, mobile_released_at TEXT,
    charge_required INTEGER NOT NULL DEFAULT 0, message_id TEXT,
    UNIQUE(request_id, provider_id))`).run();
  for(const col of ['provider_called_at TEXT','customer_confirmed_call_at TEXT','call_conflict INTEGER DEFAULT 0']){ try{ await env.DB.prepare('ALTER TABLE matches ADD COLUMN '+col).run(); }catch{} }
}
// Inform nearby same-category providers about a customer request (Ira rule:
// provider gets customer name/address/job first, never the other way round;
// customer mobile only after an informed provider agrees, free below 200).
async function notifyProvidersForRequest(env, requestId) {
  if (!env.DB || !requestId) return 0;
  await ensureMatches(env);
  const req = await env.DB.prepare(
    `SELECT r.id, r.district, r.details, r.status, c.name AS customer_name, c.address, c.upazila, c.area, c.psid AS customer_psid, cat.name_bn AS category_bn
     FROM requests r JOIN customers c ON c.id=r.customer_id JOIN categories cat ON cat.id=r.category_id WHERE r.id=?`
  ).bind(requestId).first();
  if (!req || req.status === 'done' || req.status === 'cancelled') return 0;
  const provs = await env.DB.prepare(
    `SELECT p.id, p.psid, p.upazila, p.area, p.service_area FROM providers p
     JOIN provider_categories pc ON pc.provider_id=p.id
     JOIN requests r ON r.id=?
     WHERE pc.category_id=r.category_id
       AND (pc.district=r.district OR (? LIKE '%ড্রাইভার%' AND (p.service_area LIKE '%'||r.district||'%' OR p.service_area LIKE '%সারা বাংলাদেশ%')))
       AND p.status='active' AND p.psid IS NOT NULL AND p.psid<>''
     ORDER BY (CASE
       WHEN ?<>'' AND p.area=? THEN 0
       WHEN ?<>'' AND p.service_area LIKE '%'||?||'%' THEN 1
       WHEN ?<>'' AND p.upazila=? THEN 2
       WHEN ?<>'' AND p.service_area LIKE '%'||?||'%' THEN 3
       WHEN pc.district=r.district THEN 4
       WHEN p.service_area LIKE '%'||r.district||'%' THEN 5
       ELSE 6 END), p.id LIMIT 10`
  ).bind(requestId, req.category_bn||'', req.area||'', req.area||'', req.area||'', req.area||'', req.upazila||'', req.upazila||'', req.upazila||'', req.upazila||'').all();
  let notified = 0;
  const addr = [req.address, req.area, req.upazila, req.district].filter(Boolean).join(', ');
  for (const p of (provs.results || [])) {
    const now = new Date().toISOString();
    const ins = await env.DB.prepare(
      'INSERT OR IGNORE INTO matches(request_id,provider_id,informed_at,charge_required) VALUES (?,?,?,0)'
    ).bind(requestId, p.id, now).run();
    if (!ins.meta || ins.meta.changes === 0) continue; // already informed, never repeat
    const text = 'আপনার এলাকায় একটি কাজ আছে।\n'
      + 'সেবা: ' + req.category_bn + (req.details && req.details !== req.category_bn ? ' (' + req.details + ')' : '') + '\n'
      + 'কাস্টমারের নাম: ' + req.customer_name + '\n'
      + 'ঠিকানা: ' + addr + '\n'
      + 'কাজটি করতে চাইলে এই মেসেজের উত্তরে লিখুন: কাজটি করবো';
    try {
      const res = await send(env, p.psid, text);
      if (res && res.ok) {
        notified++;
        let mid = null; try { const j = await res.clone().json(); mid = j.message_id || null; } catch {}
        if (mid) await env.DB.prepare('UPDATE matches SET message_id=? WHERE request_id=? AND provider_id=?').bind(mid, requestId, p.id).run();
      } else {
        await env.DB.prepare('DELETE FROM matches WHERE request_id=? AND provider_id=? AND message_id IS NULL').bind(requestId, p.id).run();
        console.log('provider notify failed', requestId, p.id, res && res.status);
      }
    } catch (e) {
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


async function handleCallConfirmation(env, psid, text){
 if(!env.DB) return false; await ensureMatches(env);
 const m=await env.DB.prepare(`SELECT mt.id,mt.request_id,mt.mobile_released_at,r.details,mt.provider_called_at,mt.customer_confirmed_call_at,p.psid AS provider_psid,c.psid AS customer_psid FROM matches mt JOIN providers p ON p.id=mt.provider_id JOIN requests r ON r.id=mt.request_id JOIN customers c ON c.id=r.customer_id WHERE r.status='accepted' AND (p.psid=? OR c.psid=?) ORDER BY mt.mobile_released_at DESC LIMIT 1`).bind(psid,psid).first();
 if(!m) return false;
 const isProvider=m.provider_psid===psid;
 const q=(isProvider?'Reply only yes, no, or unclear: does provider say they called the customer?':'Reply only yes, no, or unclear: does customer say provider called them?')+' A greeting, question, thanks or any message not about the phone call is unclear.';
 const ans=String(await callAI(env,[{role:'system',content:q},{role:'user',content:String(text||'')}])||'').toLowerCase();
 if(!/^(yes|no)\b/.test(ans.trim())) return false;
 const now=new Date().toISOString();
 if(ans.trim().startsWith('yes')){
   await env.DB.prepare(isProvider?"UPDATE matches SET provider_called_at=? WHERE id=?":"UPDATE matches SET customer_confirmed_call_at=? WHERE id=?").bind(now,m.id).run();
   await send(env,psid,'ধন্যবাদ, জানানোর জন্য।');
   const other=isProvider?m.customer_psid:m.provider_psid;
   if(other) await send(env,other,isProvider?'প্রোভাইডার জানিয়েছেন তিনি আপনাকে কল করেছেন। আপনি কি কলটি পেয়েছেন? জানাবেন।':'কাস্টমার জানিয়েছেন তিনি আপনার কল পেয়েছেন। ধন্যবাদ।');
 } else {
   await env.DB.prepare("UPDATE matches SET call_conflict=1 WHERE id=?").bind(m.id).run();
   if(isProvider){ await send(env,psid,'ঠিক আছে, অনুগ্রহ করে এখনই কাস্টমারকে কল করে এখানে জানাবেন।'); }
   else if(m.mobile_released_at && (Date.now()-new Date(m.mobile_released_at).getTime())/60000 < ((await isUrgentAI(env,m.details))?5:15)){
     await send(env,psid,'প্রোভাইডারকে কল করার জন্য একটু সময় দিন। নির্ধারিত সময়ের মধ্যে কল না পেলে আমরা অন্য প্রোভাইডারের কাছে প্রস্তাব পাঠাবো।');
   }
   else{
     await env.DB.prepare("UPDATE matches SET provider_response='no_call' WHERE id=?").bind(m.id).run();
     await env.DB.prepare("UPDATE requests SET status='informed', updated_at=? WHERE id=?").bind(now,m.request_id).run();
     await send(env,psid,'দুঃখিত। আমরা অন্য প্রোভাইডারদের কাছে প্রস্তাব পাঠাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।');
     const notified=await notifyProvidersForRequest(env,m.request_id);
     if(!notified){
       await env.DB.prepare("UPDATE requests SET status='accepted', updated_at=? WHERE id=?").bind(now,m.request_id).run();
       if(m.provider_psid) await send(env,m.provider_psid,'কাস্টমার জানিয়েছেন তিনি এখনো আপনার কল পাননি। অন্য প্রোভাইডার পাওয়া যায়নি, অনুগ্রহ করে এখনই কাস্টমারকে কল করে এখানে জানাবেন।');
       await send(env,psid,'এই মুহূর্তে অন্য প্রোভাইডার পাওয়া যায়নি, তাই একই প্রোভাইডারকে আবার কল করতে বলা হয়েছে।');
     }
   }
 }
 return true;
}
async function handleProviderAccept(env, psid, text) {
  if (!env.DB) return false;
  await ensureMatches(env);
  const m = await env.DB.prepare(
    `SELECT mt.id AS match_id, mt.request_id, r.category_id, r.district,
            c.name AS customer_name, c.mobile AS customer_mobile, c.address, c.upazila, c.area, c.psid AS customer_psid, p.name AS provider_name, p.address AS provider_address, p.upazila AS provider_upazila, p.area AS provider_area, p.district AS provider_district, p.experience AS provider_experience
     FROM matches mt JOIN providers p ON p.id=mt.provider_id
     JOIN requests r ON r.id=mt.request_id JOIN customers c ON c.id=r.customer_id
     WHERE p.psid=? AND mt.mobile_released_at IS NULL AND r.status IN ('open','informed')
     ORDER BY mt.informed_at DESC LIMIT 1`
  ).bind(psid).first();
  if (!m) { const closed=await env.DB.prepare("SELECT mt.id FROM matches mt JOIN providers p ON p.id=mt.provider_id JOIN requests r ON r.id=mt.request_id WHERE p.psid=? AND mt.mobile_released_at IS NULL AND r.status='accepted' ORDER BY mt.informed_at DESC LIMIT 1").bind(psid).first(); if(closed && /কাজটি করবো|রাজি|করবো|accept/i.test(text)){ const dyn=await callAI(env,[{role:'system',content:'তুমি কাছের সেবা পেজের মেসেঞ্জার সহকারী। সহজ বাংলায় নিজের ভাষায় ছোট করে জানাও: এই কাজটি অন্য প্রোভাইডার ইতিমধ্যে নিয়েছেন, পরের কাজ এলে জানানো হবে। কোনো তৈরি বাক্য হুবহু ব্যবহার করবে না।'},{role:'user',content:String(text||'')}]); await send(env,psid,dyn||'ধন্যবাদ। এই কাজটি অন্য প্রোভাইডার নিয়েছেন, পরের কাজ এলে জানাবো।'); return true; } return false; }
  const acc=String(await callAI(env,[{role:'system',content:'Reply only accept, decline, or unclear: does provider accept or decline the job proposal? A greeting, question, thanks or unrelated message is unclear.'},{role:'user',content:String(text||'')} ])||'').toLowerCase();
  if(!/accept|decline/.test(acc)) return false;
  if(acc.includes('decline')){
    await env.DB.prepare("UPDATE matches SET provider_response='declined' WHERE id=?").bind(m.match_id).run();
    await send(env,psid,'ঠিক আছে, ধন্যবাদ জানানোর জন্য।');
    const notified=await notifyProvidersForRequest(env,m.request_id);
    if(m.customer_psid) await send(env,m.customer_psid, notified?'আপডেট: আমরা পরের কাছের প্রোভাইডারদের কাছে প্রস্তাব পাঠাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।':'আপডেট: এখনো কোনো প্রোভাইডার নিশ্চিত করেননি, আমরা চেষ্টা চালিয়ে যাচ্ছি, সাড়া পেলেই আপনাকে জানাবো।');
    return true;
  }
  // Ira: free until he says collect payment.
  const now = new Date().toISOString();
  const accUpd = await env.DB.prepare("UPDATE requests SET status='accepted', updated_at=? WHERE id=? AND status IN ('open','informed')").bind(now, m.request_id).run();
  if (!accUpd.meta || accUpd.meta.changes === 0) { await send(env, psid, 'ধন্যবাদ। এই কাজটি অন্য প্রোভাইডার ইতিমধ্যে নিয়েছেন, পরের কাজ এলে জানাবো।'); return true; }
  await env.DB.prepare("UPDATE matches SET provider_response='interested', mobile_released_at=? WHERE id=?").bind(now, m.match_id).run();
  const addr = [m.address, m.area, m.upazila, m.district].filter(Boolean).join(', ');
  await send(env, psid, 'ধন্যবাদ। কাস্টমারের তথ্য:\nনাম: ' + m.customer_name + '\nমোবাইল: ' + m.customer_mobile + '\nঠিকানা: ' + addr + '\nঅনুগ্রহ করে কাস্টমারকে ফোন করে কাজের সময় ঠিক করে নিন।');
  const paddr=[m.provider_address,m.provider_area,m.provider_upazila,m.provider_district].filter(Boolean).join(', ');
  if(m.customer_psid) await send(env,m.customer_psid,'সুখবর! একজন প্রোভাইডার আপনার কাজটি করতে রাজি হয়েছেন।\nপ্রোভাইডারের নাম: '+m.provider_name+'\nঠিকানা: '+paddr+'\nতিনি শীঘ্রই আপনাকে ফোন করে কাজের সময় ঠিক করে নেবেন।');
  return true;
}


// Escalation (Ira 2026-12-18): urgent 5 min, normal 15 min no-response -> inform customer + next providers.
const urgentCache = new Map();
async function isUrgentAI(env,t){ const key=String(t||'').slice(0,200); if(urgentCache.has(key)) return urgentCache.get(key);
  let v; if(/জরুরি|urgent|এখনই|আজকেই/i.test(key)) v=true;
  else { const o=await callAI(env,[{role:'system',content:'Reply only yes or no: is this service request urgent?'},{role:'user',content:key}]); v=/^\s*yes/i.test(String(o||'')); }
  if(urgentCache.size>500) urgentCache.clear(); urgentCache.set(key,v); return v; }

async function callFollowUp(env){
 if(!env.DB) return 0; await ensureMatches(env);
 const rows=await env.DB.prepare(`SELECT mt.id,mt.mobile_released_at,mt.provider_called_at,mt.customer_confirmed_call_at,r.details,p.psid AS provider_psid,c.psid AS customer_psid FROM matches mt JOIN providers p ON p.id=mt.provider_id JOIN requests r ON r.id=mt.request_id JOIN customers c ON c.id=r.customer_id WHERE r.status='accepted' AND mt.mobile_released_at IS NOT NULL AND (mt.provider_called_at IS NULL OR mt.customer_confirmed_call_at IS NULL)`).all();
 let n=0; const now=Date.now();
 for(const m of (rows.results||[])){
  const age=(now-new Date(m.mobile_released_at).getTime())/60000; if(age<5) continue;
  const limit=(await isUrgentAI(env,m.details))?5:15; if(age<limit) continue;
  const key='callask:'+m.id; if(env.STATE && await env.STATE.get(key)) continue;
  if(env.STATE) await env.STATE.put(key,'1',{expirationTtl:86400*7});
  if(!m.provider_called_at && m.provider_psid) await send(env,m.provider_psid,'আপনি কি কাস্টমারকে কল করেছেন? জানাবেন।');
  if(!m.customer_confirmed_call_at && m.customer_psid) await send(env,m.customer_psid,'প্রোভাইডার কি আপনাকে কল করেছেন? জানাবেন।');
  n++;
 }
 return n;
}
async function escalateStale(env){
 if(!env.DB) return 0; await ensureMatches(env);
 const reqs=await env.DB.prepare("SELECT r.id,r.category_id,r.district,r.details,r.created_at,c.psid FROM requests r JOIN customers c ON c.id=r.customer_id WHERE r.status IN ('open','informed')").all();
 let n=0; const now=Date.now();
 for(const r of (reqs.results||[])){
  const age=(now-new Date(r.created_at).getTime())/60000; if(age<5) continue; const limit=(await isUrgentAI(env,r.details))?5:15;
  if(age<limit) continue;
  // At most 3 updates: at the limit, then ~1 hour, then ~6 hours. Never repeat every 5 minutes.
  const bucket=age>=360?3:(age>=60?2:1);
  const key='esc:'+r.id+':'+bucket;
  if(env.STATE && await env.STATE.get(key)) continue;
  if(env.STATE) await env.STATE.put(key,'1',{expirationTtl:86400*7});
  const notified=await notifyProvidersForRequest(env,r.id);
  let cellProviders=0;
  try{ const pc=await env.DB.prepare('SELECT COUNT(*) AS n FROM providers p JOIN provider_categories pc ON pc.provider_id=p.id WHERE pc.category_id=? AND pc.district=? AND p.status=\'active\'').bind(r.category_id,r.district).first(); cellProviders=pc?pc.n:0; }catch{}
  if(r.psid) await send(env,r.psid, cellProviders>0
    ? 'আপডেট: এখনো কোনো প্রোভাইডার নিশ্চিত করেননি। আমরা কাছের প্রোভাইডারদের জানাচ্ছি, কেউ রাজি হলেই আপনাকে জানাবো।'
    : 'আপডেট: দুঃখিত, আপনার এলাকায় এই সেবার কোনো সেবাদাতা এখনো পাওয়া যায়নি। আপনার তথ্য সংরক্ষিত আছে, উপযুক্ত সেবাদাতা পেলেই আমরা আপনাকে জানাবো।');
  n++;
 }
 return n;
}
async function insertLeadD1(env, lead, parsed) {
  if (!env.DB) return { status: 'no_db' };
  const p = parsed || await aiParseLead(env, lead.full_info, lead.role, lead.mobile);
  lead.mobile='0'+normMobile(lead.mobile).slice(3); // 8801XXXXXXXXX -> 01XXXXXXXXX (chaos-pg caught slice(2) bad_mobile bug) if(p) p.mobile=lead.mobile;
  const validMobile = /^01[3-9]\d{8}$/.test(String(lead.mobile||''));
  const clear = (p.role === 'provider' || p.role === 'customer') && validMobile && p.name && p.district && (p.upazila || p.area);
  const status = clear ? 'imported' : 'needs_review';
  const reason = clear ? null : [!validMobile && 'bad_mobile', !p.name && 'no_name', !p.district && 'no_district', !(p.upazila||p.area) && 'no_upazila_area', !(p.role==='provider'||p.role==='customer') && 'unknown_role'].filter(Boolean).join(',');
  const prevStage = await env.DB.prepare('SELECT status FROM lead_staging WHERE kv_key=?').bind(lead.key).first();
  // allow re-parse to update missing fields
  if (prevStage && !clear) return { status: 'duplicate' };
  if (prevStage) await env.DB.prepare('DELETE FROM lead_staging WHERE kv_key=?').bind(lead.key).run();
  const ins = await env.DB.prepare('INSERT OR IGNORE INTO lead_staging(kv_key,psid,role,mobile,full_info,at,status,parsed,reason) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(lead.key, lead.psid, p.role, lead.mobile, lead.full_info, lead.at, status, JSON.stringify(p), reason).run();
  if (!ins.meta || ins.meta.changes === 0) return { status: 'duplicate' };
  if (!clear) return { status };
  const table = p.role === 'provider' ? 'providers' : 'customers';
  const extra = p.role === 'provider' ? ',service_area,experience,mobile_confirmed,status,note,service_type' : ',note';
  const vals = [lead.psid, p.name, p.mobile, p.address, p.district, p.upazila, p.area, lead.at, lead.at];
  if (p.role === 'provider') vals.push(p.service_area, p.experience||null, lead.verified?1:0, 'active', p.note||null, (p.service_type==='individual'?'own_work':p.service_type)||null); else vals.push(p.note||null); // format-valid = counted (Ira)
  const r = await env.DB.prepare(`INSERT INTO ${table}(psid,name,mobile,address,district,upazila,area,created_at,updated_at${extra}) VALUES (${vals.map(()=>'?').join(',')}) ON CONFLICT(mobile) DO UPDATE SET name=excluded.name,address=COALESCE(excluded.address,${table}.address),district=excluded.district,upazila=COALESCE(excluded.upazila,${table}.upazila),area=COALESCE(excluded.area,${table}.area),updated_at=excluded.updated_at${p.role==='provider'?',service_area=COALESCE(excluded.service_area,'+table+'.service_area),experience=COALESCE(excluded.experience,'+table+'.experience),note=COALESCE(excluded.note,'+table+'.note),service_type=COALESCE(excluded.service_type,'+table+'.service_type)':',note=COALESCE(excluded.note,'+table+'.note)'}`).bind(...vals).run();
  let rowId = r.meta && r.meta.last_row_id;
  if (!rowId || (r.meta && r.meta.changes === 0)) {
    const ex = await env.DB.prepare(`SELECT id FROM ${table} WHERE mobile=?`).bind(p.mobile).first();
    rowId = ex && ex.id;
  }
  const hay = ((p.service || '') + '\n' + lead.full_info).toLowerCase();
  const cats = await env.DB.prepare('SELECT id,name_bn,name_en FROM categories WHERE active=1').all();
  const catList = await aiCategory(env, cats.results || [], hay); const cat = catList[0]||null;
  let notified = 0; let requestId = null;
  if (cat && rowId && p.role === 'provider') {
    for(const cc of catList) await env.DB.prepare('INSERT OR IGNORE INTO provider_categories(provider_id,category_id,district) VALUES (?,?,?)').bind(rowId, cc.id, p.district).run();
    // Tell this provider about matching open customer requests already waiting.
    const open = await env.DB.prepare("SELECT id FROM requests WHERE category_id=? AND district=? AND status IN ('open','informed') ORDER BY id LIMIT 10")
      .bind(cat.id, p.district).all();
    for (const r of (open.results || [])) { try { notified += await notifyProvidersForRequest(env, r.id); } catch (e) { console.log('notify open fail', e.message); } }
  }
  if (cat && rowId && p.role === 'customer') {
    const existingReq = await env.DB.prepare("SELECT id FROM requests WHERE customer_id=? AND category_id=? AND district=? AND status IN ('open','informed','accepted') ORDER BY id DESC LIMIT 1").bind(rowId, cat.id, p.district).first();
    if (existingReq) return { status, id: rowId, category_id: cat.id, request_id: existingReq.id, notified: 0, duplicate_request: true };
    const rr = await env.DB.prepare("INSERT OR IGNORE INTO requests(customer_id,category_id,district,details,status,source_lead_key,created_at,updated_at) VALUES (?,?,?,?,'open',?,?,?)")
      .bind(rowId, cat.id, p.district, p.service, lead.key, lead.at, lead.at).run();
    requestId = rr.meta && rr.meta.last_row_id;
    if (!requestId || (rr.meta && rr.meta.changes === 0)) {
      const ex = await env.DB.prepare('SELECT id FROM requests WHERE source_lead_key=?').bind(lead.key).first();
      requestId = ex && ex.id;
    }
    // Matched provider(s) must actually be messaged, not only recorded.
    try { notified = await notifyProvidersForRequest(env, requestId); } catch (e) { console.log('notify providers fail', e.message); }
  }
  return { status, id: rowId, category_id: cat ? cat.id : null, request_id: requestId, notified };
}
export const __test = { insertLeadD1, notifyProvidersForRequest, handleProviderAccept, handleTextAI, escalateStale };


// OTP mobile verification (Ira 2026-12-20, BulkSMSBD)
function normMobile(m){let d=String(m||'').replace(/\D/g,''); if(d.startsWith('880'))return d; if(d.startsWith('0'))return '88'+d; return d;}
// OTP hash: HMAC-SHA256 keyed with a server secret (APP_SECRET, else
// SYNC_TOKEN); code/hash never logged. Legacy sha256 pending codes (2-min
// expiry) simply fail once after deploy and the user re-requests.
async function otpHash(env,code,psid){return hmacHex(env.APP_SECRET||env.SYNC_TOKEN||'kacher-seba-otp','otp:'+psid+':'+code);}
async function sendOtpSms(env,mobile,code){
  if(!env.SMS_API_KEY) return false;
  const body=new URLSearchParams({api_key:env.SMS_API_KEY,senderid:env.SMS_SENDER_ID||'8809617613506',number:normMobile(mobile),message:'আপনার কাছের সেবা-র যাচাই কোড: '+code+'\nমেয়াদ: ২ মিনিট',type:'unicode'});
  try{const r=await fetch('https://bulksmsbd.net/api/smsapi',{method:'POST',body,signal:AbortSignal.timeout(15000)});const j=await r.json();const ok=Number(j.response_code)===202;if(!ok)await failLog(env,'sms_otp',{status:Number(j.response_code)||r.status,error:'sms_rejected'});return ok;}catch(e){await failLog(env,'sms_otp',{error:e.name+': '+e.message});return false;}
}
function bnDigits(t){return String(t||'').replace(/[০-৯]/g,d=>'০১২৩৪৫৬৭৮৯'.indexOf(d));}
async function handleOtpReply(env,psid,textRaw){
  const text=bnDigits(textRaw).replace(/[\s-]/g,'');
  if(!env.STATE||!/^\d{6}$/.test(text)) return false;
  let p=null; try{p=JSON.parse(await env.STATE.get('otp:'+psid)||'null');}catch{}
  if(!p) return false;
  if(Date.now()>p.exp){await env.STATE.delete('otp:'+psid);await send(env,psid,'কোডের মেয়াদ শেষ হয়ে গেছে। অনুগ্রহ করে আবার মোবাইল নম্বরটি পাঠান, নতুন কোড পাঠানো হবে।');return true;}
  if(!timingSafeEqual(await otpHash(env,text,psid),String(p.hash||''))){p.attempts=(p.attempts||0)+1;if(p.attempts>=5){await env.STATE.delete('otp:'+psid);await send(env,psid,'অনেকবার ভুল কোড দেওয়া হয়েছে। অনুগ্রহ করে আবার মোবাইল নম্বরটি পাঠান।');}else{await env.STATE.put('otp:'+psid,JSON.stringify(p),{expirationTtl:120});await send(env,psid,'কোডটি সঠিক নয়। অনুগ্রহ করে SMS-এ পাওয়া ৬ সংখ্যার কোডটি আবার পাঠান।');}return true;}
  await env.STATE.delete('otp:'+psid);
  await env.STATE.put('verified:'+psid+':'+normMobile(p.mobile),String(Date.now()),{expirationTtl:60*60*24*365});
  if(p.lead)p.lead.verified=true;
  let res=null; try{res=await insertLeadD1(env,p.lead,p.parsed);}catch(e){console.log('otp insert fail',e.message);}
  await send(env,psid,'ধন্যবাদ, আপনার মোবাইল নম্বর যাচাই সম্পন্ন হয়েছে। আপনার তথ্য সংরক্ষণ করা হয়েছে।');
  if(res&&p.lead.role==='customer'&&res.status==='imported'&&!res.duplicate_request){await send(env,psid,res.notified>0?'আপনার এলাকার সেবাদাতাকে জানানো হয়েছে। তিনি কাজটি করতে রাজি হলে আমরা আপনাকে জানাবো।':'এখনো কোনো সেবাদাতা নিশ্চিত করেননি; উপযুক্ত সেবাদাতা পাওয়া গেলে আমরা আপনাকে জানাবো।');}
  return true;
}


async function handleOtpResend(env,psid,text){
  if(!env.STATE||!/আসেনি|পাইনি|আসে নাই|পাই নাই|resend|আবার পাঠান|আবার পাঠাও/i.test(text)) return false;
  let p=null; try{p=JSON.parse(await env.STATE.get('otp:'+psid)||'null');}catch{}
  if(!p) return false;
  if((p.resends||0)>=3){await send(env,psid,'অনেকবার কোড পাঠানো হয়েছে। অনুগ্রহ করে মোবাইল নম্বরটি ঠিক আছে কিনা যাচাই করে আবার পাঠান।');return true;}
  if(Date.now()-(p.lastSent||0)<60000){await send(env,psid,'অনুগ্রহ করে একটু অপেক্ষা করুন, SMS আসতে কিছুটা সময় লাগতে পারে। এক মিনিট পরও না এলে আবার জানান।');return true;}
  const code=String(Math.floor(100000+Math.random()*900000));
  p.hash=await otpHash(env,code,psid);p.exp=Date.now()+2*60*1000;p.attempts=0;p.resends=(p.resends||0)+1;p.lastSent=Date.now();
  await env.STATE.put('otp:'+psid,JSON.stringify(p),{expirationTtl:120});
  const sent=await sendOtpSms(env,p.mobile,code);
  await send(env,psid,sent?'নতুন যাচাই কোড আবার SMS পাঠানো হয়েছে। অনুগ্রহ করে কোডটি এখানে পাঠান।':'দুঃখিত, এই মুহূর্তে কোড পাঠানো যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।');
  return true;
}


async function handleCancelRequest(env,psid,text){
  if(!env.DB||text.length>40||!/^(বাতিল|cancel|কাজ বাতিল|অনুরোধ বাতিল|বাতিল করুন|বাতিল করো|বাতিল করেন)[।.! ]*$/i.test(text.trim())) return false;
  const cust=await env.DB.prepare('SELECT id FROM customers WHERE psid=?').bind(psid).first();
  if(!cust) return false;
  const r=await env.DB.prepare("UPDATE requests SET status='cancelled' WHERE customer_id=? AND status IN ('open','informed')").bind(cust.id).run();
  if(r.meta&&r.meta.changes>0){await send(env,psid,'আপনার সেবার অনুরোধ বাতিল করা হয়েছে। পরে দরকার হলে আবার জানাবেন।');return true;}
  return false;
}

async function handleTextAI(env, psid, textRaw) {
  const text = String(textRaw || '').trim();
  if (!text) return;
  await senderAction(env, psid, 'mark_seen');
  await senderAction(env, psid, 'typing_on');
  // Ira: typing indicator must not stop before AI reply — refresh it until reply sent.
  const typingTimer = setInterval(() => { senderAction(env, psid, 'typing_on').catch(() => {}); }, 15000);
  const handlerStartedAt = Date.now();
  let replySent = false;
  try {
    if (await handleOtpReply(env, psid, text)) return;
    if (await handleOtpResend(env, psid, text)) return;
    if (await handleCancelRequest(env, psid, text)) return;
    if (await handleCallConfirmation(env, psid, text)) return;
    if (await handleProviderAccept(env, psid, text)) return;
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
    if (history.length > 20 || chars > 6000) {
      const older = history.slice(0, Math.max(0, history.length - 20));
      const toSummarize = older.length ? older : history.slice(0, Math.ceil(history.length / 2));
      const keep = older.length ? history.slice(-20) : history.slice(toSummarize.length);
      const s = await callAI(env, [
        { role: 'system', content: 'নিচের কথোপকথনের গুরুত্বপূর্ণ তথ্য বাংলায় সংক্ষেপে লিখো: ব্যবহারকারী সেবা দেবো নাকি নেবো, নাম, মোবাইল, জেলা, থানা, এলাকা, ঠিকানা, সেবা, সেবার এলাকা এবং অসম্পূর্ণ তথ্য। শুধু সারসংক্ষেপ দাও।' },
        { role: 'user', content: (summary ? 'আগের সারসংক্ষেপ: ' + summary + '\n\n' : '') + toSummarize.map(m => m.role + ': ' + m.content).join('\n') },
      ]);
      if (s) { summary = s; history = keep; if (env.STATE) await env.STATE.put('summary:' + psid, summary, { expirationTtl: 60 * 60 * 24 * 365 }); }
      else history = history.slice(-20);
    }
    session.turns = (session.turns || 0) + 1; session.lastActivity = now;
    let reply = await aiReply(env, psid, text, { history, session, summary });
    // Never leave the user in silence if both AI providers fail.
    if (!reply) reply = 'দুঃখিত, এই মুহূর্তে উত্তর দিতে একটু সমস্যা হচ্ছে। অনুগ্রহ করে আবার লিখুন — আপনি সেবা দেবো নাকি সেবা নেবো, আর কোন সেবা দরকার বা দেন, তা জানালেই আমরা সাহায্য করবো।';
    reply = stripMarkdown(reply);
    history.push({ role: 'assistant', content: reply });
    history = history.slice(-20);
    if (env.STATE) {
      await env.STATE.put('hist:' + psid, JSON.stringify(history), { expirationTtl: 60 * 60 * 24 * 365 });
      await env.STATE.put('session:' + psid, JSON.stringify(session), { expirationTtl: 60 * 60 * 24 * 365 });
    }
    // Send the reply first; lead saving must not delay the answer.
    await send(env, psid, reply); replySent = true;
    // Completed lead: single full-info message OR info spread across messages.
    const userConvo = history.filter(h => h.role === 'user').map(h => h.content || '').join('\n');
    const m = bnDigits(userConvo).replace(/[\s-]/g, '').match(/(\+?880|0)1[3-9]\d{8}/);
    if (!m) return;
    const lower = userConvo.toLowerCase();
    const provIdx = Math.max(...['সেবা দেবো','সেবা দেব','সেবা দিব','সেবা দিতে চাই','কাজ চাই','কাজ খুঁজছি','সার্ভিস দেবো','সার্ভিস দেব','seba dibo','seba debo','service dibo','kaj chai','kaj khujchi','dite chai'].map(s => lower.lastIndexOf(s)));
    const custIdx = Math.max(...['সেবা নেবো','সেবা নেব','সেবা নিব','সেবা নিতে চাই','সেবা দরকার','সেবা লাগবে','সার্ভিস দরকার','সার্ভিস লাগবে','লাগবে','দরকার','seba nibo','seba nebo','lagbe','lagbay','dorkar','korte hobe','kortay hobay','service needed','need a','i need'].map(s => lower.lastIndexOf(s)));
    const role = custIdx > provIdx ? 'customer' : (provIdx >= 0 ? 'provider' : 'unknown');
    let parsedNow = await aiParseLead(env, userConvo, role, m[0]);
    if(!parsedNow||!parsedNow.name){ const g=(re)=>{const x=userConvo.match(re);return x?x[1].trim():null;};
      parsedNow={role:role==='unknown'?'provider':role,name:g(/নাম[ঃ:]\s*([^\n]+)/),mobile:m[0],district:g(/জেলা[ঃ:]\s*([^\n]+)/),upazila:g(/থানা[ঃ:]\s*([^\n]+)/),area:g(/(?:গ্রাম|এলাকা)[ঃ:]\s*([^\n]+)/),address:null,service:/ড্রাইভ|গাড়ি|গাড়ি/.test(userConvo)?'ড্রাইভার':g(/সেবা[ঃ:]\s*([^\n]+)/),service_area:g(/কাজ করতে চাই\s*\n?([^\n]+)/),experience:g(/অভিজ্ঞতা[ঃ:]\s*([^\n]+)/),note:g(/গাড়ি[ঃ:]\s*([^\n]+)/)||g(/গাড়ি[ঃ:]\s*([^\n]+)/),service_type:/চাকরি/.test(userConvo)?'job':'own_work',urgent:false};
    }
    const complete = parsedNow && parsedNow.name && parsedNow.district && (parsedNow.upazila || parsedNow.area) && parsedNow.service && parsedNow.role !== 'unknown';
    const singleFull = text.split('\n').filter(l => l.trim()).length >= 4;
    if (!(complete || singleFull)) return;
    const leadRole = (parsedNow && parsedNow.role && parsedNow.role !== 'unknown') ? parsedNow.role : role;
    if (leadRole === 'unknown') return;
    const svcKey = String((parsedNow && parsedNow.service) || 'service').toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]+/g, '-').slice(0, 40);
    const lead = { key: 'lead:' + psid + ':' + m[0] + ':' + leadRole + ':' + svcKey, psid, role: leadRole, full_info: complete ? userConvo : text, mobile: m[0], at: new Date().toISOString() };
    if (env.STATE) { const leadVal = JSON.stringify(lead); await env.STATE.put(lead.key, leadVal); await env.STATE.put('lead:' + psid, leadVal); }

    // OTP gate: do not insert/count until mobile verified by SMS code.
    const verifiedAt = env.STATE ? Number(await env.STATE.get('verified:'+psid+':'+normMobile(m[0]))||0) : 0;
    const verified = verifiedAt && (leadRole!=='customer' || Date.now()-verifiedAt < 7*24*60*60*1000);
    if (!verified && env.SMS_API_KEY) {
      let pendingOtp=null; try{pendingOtp=JSON.parse(await env.STATE.get('otp:'+psid)||'null');}catch{}
      if (pendingOtp && normMobile(pendingOtp.mobile)===normMobile(m[0]) && Date.now()<pendingOtp.exp) return;
      const code = String(Math.floor(100000+Math.random()*900000));
      const pending = {mobile:m[0],hash:await otpHash(env,code,psid),exp:Date.now()+2*60*1000,attempts:0,resends:0,lastSent:Date.now(),lead,parsed:parsedNow};
      if (env.STATE) await env.STATE.put('otp:'+psid,JSON.stringify(pending),{expirationTtl:120});
      const sent = await sendOtpSms(env,m[0],code);
      await send(env,psid,sent?'আপনার মোবাইল নম্বরে ৬ সংখ্যার যাচাই কোড SMS পাঠানো হয়েছে। অনুগ্রহ করে কোডটি এখানে পাঠান।':'দুঃখিত, এই মুহূর্তে যাচাই কোড পাঠানো যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।');
      return;
    }
    lead.verified = !!verified;
    let leadResult = null;
    try { leadResult = await insertLeadD1(env, lead, parsedNow); } catch (e) { await failLog(env,'d1_insert',{psid,error:e.message}); }
    if (leadResult && leadRole === 'customer' && leadResult.status === 'imported' && !leadResult.duplicate_request) {
      await send(env, psid, leadResult.notified > 0
        ? 'আপনার এলাকার সেবাদাতাকে জানানো হয়েছে। তিনি কাজটি করতে রাজি হলে আমরা আপনাকে জানাবো।'
        : 'আপনার তথ্য সংরক্ষণ করা হয়েছে। এখনো কোনো সেবাদাতা নিশ্চিত করেননি; উপযুক্ত সেবাদাতা পাওয়া গেলে বা কেউ রাজি হলে আমরা আপনাকে জানাবো।');
    }
  } catch (e) { await failLog(env,'handle_text_ai',{psid,error:e.message,msg_len:text.length}); if (!replySent) { try { await send(env, psid, 'দুঃখিত, এই মুহূর্তে উত্তর দিতে একটু সমস্যা হচ্ছে। অনুগ্রহ করে আবার লিখুন, আমরা সাহায্য করবো।'); } catch {} } }
  // Sending a message already clears the typing indicator; only spend a
  // typing_off call when this handler sent nothing (error paths).
  finally { clearInterval(typingTimer); if ((lastMessageSentAt.get(psid) || 0) < handlerStartedAt) await senderAction(env, psid, 'typing_off'); }
}

// --- Per-user message queue (prepared 2026-12-19, not yet deployed) ---
// Problem: each webhook message ran handleTextAI independently, so a user
// sending several short messages while the AI was thinking got replies out
// of order, and history/lead parsing raced. Fix: queue text per PSID in D1,
// wait for a short quiet window so a burst becomes one combined turn, then
// process one batch at a time per user. Typing stays on from first message
// until the reply is sent. Non-text messages never reach here (no reply).
const QUEUE_QUIET_MS = 2000;      // burst window: wait until 2s of quiet
const QUEUE_MAX_WAIT_MS = 8000;   // but never hold a batch longer than 8s
const QUEUE_LOCK_MS = 60000;      // lock expiry; heartbeat extends it
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function ensureQueue(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS msg_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT, psid TEXT NOT NULL, mid TEXT UNIQUE,
    text TEXT NOT NULL, created_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending')`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS msg_lock (
    psid TEXT PRIMARY KEY, owner TEXT NOT NULL, expires_at INTEGER NOT NULL)`).run();
}

async function acquireQueueLock(env, psid, owner) {
  const now = Date.now();
  const ins = await env.DB.prepare('INSERT OR IGNORE INTO msg_lock(psid,owner,expires_at) VALUES (?,?,?)')
    .bind(psid, owner, now + QUEUE_LOCK_MS).run();
  if (ins.meta && ins.meta.changes) return true;
  // Take over only an expired lock (crashed/timed-out processor).
  const upd = await env.DB.prepare('UPDATE msg_lock SET owner=?, expires_at=? WHERE psid=? AND expires_at<?')
    .bind(owner, now + QUEUE_LOCK_MS, psid, now).run();
  return !!(upd.meta && upd.meta.changes);
}

async function processQueue(env, psid) {
  const owner = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  if (!(await acquireQueueLock(env, psid, owner))) return; // another run owns this user; it loops until empty
  const heartbeat = setInterval(() => {
    env.DB.prepare('UPDATE msg_lock SET expires_at=? WHERE psid=? AND owner=?')
      .bind(Date.now() + QUEUE_LOCK_MS, psid, owner).run().catch(() => {});
  }, 20000);
  let batchFailed = false;
  try {
    // Recover rows a crashed processor left mid-batch.
    await env.DB.prepare("UPDATE msg_queue SET status='pending' WHERE psid=? AND status='processing'").bind(psid).run();
    for (;;) {
      const rows = (await env.DB.prepare(
        "SELECT id, text, created_at FROM msg_queue WHERE psid=? AND status='pending' ORDER BY id").bind(psid).all()).results || [];
      if (!rows.length) break;
      // Debounce: hold until 2s quiet, max 8s from first queued message.
      const firstAt = rows[0].created_at, lastAt = rows[rows.length - 1].created_at;
      const wait = Math.min(QUEUE_QUIET_MS - (Date.now() - lastAt), QUEUE_MAX_WAIT_MS - (Date.now() - firstAt));
      if (wait > 0) { await sleep(wait); continue; }
      const ids = rows.map(r => r.id);
      await env.DB.prepare(`UPDATE msg_queue SET status='processing' WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).run();
      try {
        await handleTextAI(env, psid, rows.map(r => r.text).join('\n'));
        await env.DB.prepare(`DELETE FROM msg_queue WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).run();
      } catch (e) {
        await failLog(env,'queue_batch',{psid,error:e.message,msg_len:rows.map(r=>r.text).join(' ').length});
        await env.DB.prepare(`UPDATE msg_queue SET status='pending' WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).run();
        batchFailed = true; break; // do not spin on a failing batch; next message/schedule retries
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

async function enqueueText(env, psid, text, mid) {
  const clean = String(text || '').trim();
  if (!clean) return;
  if (!env.DB) { await handleTextAI(env, psid, clean); return; }
  await senderAction(env, psid, 'mark_seen').catch(() => {});
  await senderAction(env, psid, 'typing_on').catch(() => {});
  await ensureQueue(env);
  await env.DB.prepare("INSERT OR IGNORE INTO msg_queue(psid,mid,text,created_at,status) VALUES (?,?,?,?,'pending')")
    .bind(psid, mid || ('gen:' + Date.now() + ':' + Math.random().toString(36).slice(2, 10)), clean, Date.now()).run();
  await processQueue(env, psid);
}


async function drainQueue(env){
  if(!env.DB) return;
  await ensureQueue(env);
  const rows=(await env.DB.prepare("SELECT DISTINCT psid FROM msg_queue WHERE status IN ('pending','processing')").all()).results||[];
  for(const r of rows){ try{await processQueue(env,r.psid);}catch(e){console.log('drain fail',e.message);} }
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
<a class="btn btn-main" href="https://m.me/kacherseba">Messenger-এ মেসেজ করুন</a>
<a class="btn btn-alt" href="https://www.facebook.com/kacherseba">Facebook পেজ</a>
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
<a href="/privacy">গোপনীয়তা নীতি</a>·<a href="/data-deletion">তথ্য মুছে ফেলা</a>
<p>© কাছের সেবা</p>
</footer>
</main>
</body>
</html>`;
export default {
  async scheduled(event, env, ctx) { return ctx.waitUntil((async()=>{ await escalateStale(env); await callFollowUp(env); await drainQueue(env); })()); },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === '/health') return Response.json({ ok: true, service: 'kacher-seba-messenger' });
    if (url.pathname === '/admin/cleanup-otp' && req.method === 'POST') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      const r = await env.DB.prepare("DELETE FROM kv WHERE key LIKE 'otp:%' AND (expires_at IS NULL OR expires_at < ?)").bind(Date.now()).run();
      console.log('cleanup-otp deleted', r?.meta?.changes ?? r?.changes ?? 0);
      return Response.json({ ok: true, deleted: r?.meta?.changes ?? r?.changes ?? 0 });
    }
    if (url.pathname === '/admin/counts' && req.method === 'GET') {
      const auth = req.headers.get('authorization') || '';
      if (!env.SYNC_TOKEN || !timingSafeEqual(auth, 'Bearer ' + env.SYNC_TOKEN)) return new Response('Forbidden', { status: 403 });
      if (!env.DB) return Response.json({ ok: false, error: 'DB binding missing' }, { status: 500 });
      const one = async (sql) => { const r = await env.DB.prepare(sql).first(); return r ? Object.values(r)[0] : 0; };
      const cells = await env.DB.prepare('SELECT category_id,district,provider_count,filled FROM category_district_counts ORDER BY provider_count DESC').all();
      return Response.json({ ok: true,
        providers: await one('SELECT COUNT(*) FROM providers'),
        customers: await one('SELECT COUNT(*) FROM customers'),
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
      catch (e) { return Response.json({ ok: false, error: String(e && e.message || e) }, { status: 400 }); }
      const one = async (q) => { const r = await env.DB.prepare(q).first(); return r ? Object.values(r)[0] : 0; };
      const counts = {};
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
      const lit = v => v === null || v === undefined ? 'NULL'
        : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'";
      const lines = ['-- kacher-seba export ' + new Date().toISOString()];
      for (const t of ['categories','districts','providers','customers','requests','provider_categories','matches','lead_staging']) {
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
      return Response.json({ ok: true, needs_review: nr.results || [], requests: rq.results || [], providers: pv, matches: mt ? mt.n : 0 });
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
        for (const entry of body.entry || []) {
          for (const event of entry.messaging || []) {
            const psid = event.sender && event.sender.id;
            if (!psid || psid === entry.id) continue;
            if (event.message && event.message.is_echo) continue;
            const mid = event.message && event.message.mid;
            if (mid && env.STATE) {
              const seenKey = 'mid:' + mid;
              if (await env.STATE.get(seenKey)) continue;
              await env.STATE.put(seenKey, '1', { expirationTtl: 86400 });
            }
            if (event.message && typeof event.message.text === 'string' && event.message.text.trim()) ctx.waitUntil(enqueueText(env, psid, event.message.text, mid));
            else if (event.message && event.message.quick_reply && (event.message.quick_reply.payload || event.message.quick_reply.title)) ctx.waitUntil(enqueueText(env, psid, event.message.quick_reply.title || event.message.quick_reply.payload, mid));
            else if (event.message && (event.message.attachments || []).some(a => a.type === 'audio')) ctx.waitUntil(send(env, psid, 'দয়া করে লিখে জানান।'));
            // Ira: no reply for image/like/attachment-only messages.
            else if (event.postback && (event.postback.title || event.postback.payload)) ctx.waitUntil(enqueueText(env, psid, event.postback.title || event.postback.payload, mid));
          }
        }
        return new Response('EVENT_RECEIVED', { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }
    return new Response('Method not allowed', { status: 405 });
  },
};
