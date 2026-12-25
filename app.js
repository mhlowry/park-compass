/* Park Compass: what to do next at Walt Disney World, for two.
 *
 * Plain script, no build step. Pieces, in order:
 *   constants and helpers, the local store, the shared event log and its fold,
 *   encrypted sync through public Nostr relays, live data (themeparks.wiki, Open-Meteo,
 *   updates.json, quests.json), the recommendation engine, the views, the
 *   sheets (forms), onboarding, and start-up.
 *
 * Everything either person does is an event {i id, p person 'a'|'b', t time,
 * k kind, d data}. Each phone keeps every event in localStorage and folds them
 * into state, so each person's data lives on their own phone and syncs to the
 * other one. Nothing here ever recommends something that costs extra money.
 */
(() => {
'use strict';

// ---------- constants ----------
const TZ = 'America/New_York';
const PK = ['mk', 'ep', 'hs', 'ak'];
const PARK = {
  mk: { id: '75ea578a-adc8-4116-a54d-dccb60765ef9', name: 'Magic Kingdom', short: 'MK', c: '#ff5fa2', gate: [28.4162, -81.5812] },
  ep: { id: '47f90d2c-e191-4239-a466-5892ef59a88b', name: 'EPCOT', short: 'EPCOT', c: '#5aa9ff', gate: [28.3757, -81.5494] },
  hs: { id: '288747d1-8b4f-4a64-867e-ea7c9b27bad8', name: 'Hollywood Studios', short: 'HS', c: '#ff8a5b', gate: [28.3586, -81.5590] },
  ak: { id: '1c84a229-8862-4648-9c71-378ddd2c7693', name: 'Animal Kingdom', short: 'AK', c: '#34c77b', gate: [28.3572, -81.5900] },
};
const API = 'https://api.themeparks.wiki/v1/entity/';
// Public Nostr relays carry the two phones' encrypted messages. Any one of
// them is enough; each phone publishes to all and reads from all.
const RELAYS = ['wss://nos.lol', 'wss://relay.primal.net', 'wss://nostr.mom', 'wss://offchain.pub', 'wss://relay.snort.social', 'wss://relay.damus.io'];
const NKIND = 30078; // NIP-78: arbitrary app data
const WXQ = 'https://api.open-meteo.com/v1/forecast?latitude=28.385&longitude=-81.564&minutely_15=precipitation&forecast_minutely_15=12&timezone=America%2FNew_York';
const WX = 'https://api.open-meteo.com/v1/forecast?latitude=28.385&longitude=-81.564&hourly=temperature_2m,precipitation_probability&current=temperature_2m,weather_code&temperature_unit=fahrenheit&timezone=America%2FNew_York&daily=sunset&forecast_days=2';
const MIN = 60000, HR = 3600000;
const KINDS = new Set(['name', 'log', 'edit', 'unlog', 'pref', 'rate', 'plan', 'unplan', 'loc', 'trip', 'line', 'unline', 'skip', 'quest', 'qadd', 'qdel', 'hm']);
const CATW = [0, 0.55, 1, 1.4];
const RATE = { love: 1.5, like: 1.15, meh: 0.5, with: 1.15 };
const CATS = [['thrill', 'Thrill rides'], ['ride', 'Gentle rides'], ['show', 'Shows'], ['spectacular', 'Fireworks & nighttime'], ['parade', 'Parades'], ['meet', 'Character meets'], ['walk', 'Trails, animals & exhibits'], ['street', 'Street performers']];
const DEF = { thrill: 3, maxWait: 30, repeat: 1, walk: 1, cat: { thrill: 2, ride: 2, show: 3, spectacular: 3, parade: 2, meet: 1, walk: 1, street: 1 } };
const MAXW = [[15, '15'], [20, '20'], [30, '30'], [45, '45'], [60, '60'], [90, '90'], [999, 'No limit']];
// park looks: gradient and glow
const PG = { mk: ['var(--mk)', 'rgba(176,92,246,.75)'], ep: ['var(--ep)', 'rgba(106,108,246,.75)'], hs: ['var(--hs)', 'rgba(246,70,110,.7)'], ak: ['var(--ak)', 'rgba(39,168,92,.7)'] };
const pstyle = k => PG[k] ? `--pc:${PG[k][0]};--glow:${PG[k][1]}` : '';
// Park-to-park travel, door to door, in minutes (Disney transport) and the
// pieces of a drive: gate to your car, car to car, car to the next gate.
const TRANSIT = { 'ep-mk': [40, 'Monorail, changing at the Transportation & Ticket Center'], 'hs-mk': [45, 'Disney bus'], 'ak-mk': [45, 'Disney bus'], 'ep-hs': [25, 'Skyliner from the International Gateway, or a 25 min walk'], 'ak-ep': [40, 'Disney bus'], 'ak-hs': [35, 'Disney bus'] };
const DRIVE = { 'ep-mk': 12, 'hs-mk': 15, 'ak-mk': 20, 'ep-hs': 10, 'ak-ep': 15, 'ak-hs': 12 };
const TO_CAR = { mk: 20, ep: 12, hs: 10, ak: 12 };
const FROM_CAR = { mk: 25, ep: 15, hs: 12, ak: 15 };

const CAT = {};
for (const it of window.CATALOG || []) CAT[it.id] = it;

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ALPH = 'abcdefghijkmnpqrstuvwxyz23456789';
const uid = (n = 12) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ALPH[b % 32]).join('');
const now = () => Date.now();
const fmtT = ms => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(ms);
const PF = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function et(ms) {
  const o = {};
  for (const p of PF.formatToParts(ms)) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, date: `${o.year}-${o.month}-${o.day}` };
}
const today = () => et(now()).date;
function etMs(date, hhmm) {
  const [y, m, d] = date.split('-').map(Number), [h, mi] = hhmm.split(':').map(Number);
  const want = Date.UTC(y, m - 1, d, h, mi);
  let g = want;
  for (let i = 0; i < 2; i++) { const p = et(g); g += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi); }
  return g;
}
function addDays(date, n) { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
const fmtDay = date => { const [y, m, d] = date.split('-').map(Number); return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' }).format(Date.UTC(y, m - 1, d)); };
const shortDay = date => { const [y, m, d] = date.split('-').map(Number); return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(Date.UTC(y, m - 1, d)); };
const hhmm = ms => { const p = et(ms); return String(p.h).padStart(2, '0') + ':' + String(p.mi).padStart(2, '0'); };
const mins = m => m < 60 ? `${Math.max(0, Math.round(m))} min` : `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`;
const ago = ms => { const m = (now() - ms) / MIN; return m < 1 ? 'just now' : m < 60 ? `${Math.round(m)} min ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
function dist(a, b) {
  if (!a || !b) return 0;
  const R = 6371000, r = x => x * Math.PI / 180, dLa = r(b[0] - a[0]), dLo = r(b[1] - a[1]);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// Walking minutes between two points: path factor over straight-line
// distance, scaled by your own measured pace once there's enough of it.
let PACE = { f: 1, n: 0, raw: null };
const walkRaw = (a, b) => dist(a, b) * 1.35 / 75;
const walkMin = (a, b) => walkRaw(a, b) * PACE.f;
const pair = (a, b) => [a, b].sort().join('-');
const who = w => Array.isArray(w) ? w.filter(x => x === 'a' || x === 'b') : [];
const other = p => p === 'a' ? 'b' : 'a';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const median = xs => { const s = xs.filter(v => typeof v === 'number' && isFinite(v)).sort((a, b) => a - b); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---------- local store ----------
const LS = 'parkcompass.v1';
function readLS() { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; } }
const st = Object.assign({
  trip: null, me: null, events: [], outbox: [], lastTime: 0, lastBundle: 0, lastHello: 0,
  live: {}, sched: {}, liveAt: 0, schedAt: 0, hist: {}, wx: null, wxAt: 0,
  quests: null, updates: null, model: null, hm: null, wh: {},
  dev: { id: uid(8), mode: 'together', tab: 'next', wp: null, ws: 'best', jf: 'all' },
}, readLS());
st.dev = Object.assign({ id: uid(8), mode: 'together', tab: 'next', wp: null, ws: 'best', jf: 'all' }, st.dev);
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(LS, JSON.stringify(st)); }
    catch { try { st.live = {}; st.wh = {}; localStorage.setItem(LS, JSON.stringify(st)); } catch { /* storage unavailable */ } }
  }, 120);
}

// ---------- shared events ----------
const seen = new Set(st.events.map(e => e.i));
function valid(e) {
  return e && typeof e.i === 'string' && e.i.length <= 40 && typeof e.t === 'number' && KINDS.has(e.k) &&
    e.d && typeof e.d === 'object' && !Array.isArray(e.d) && (e.p === 'a' || e.p === 'b');
}
function ingest(list, fromNet) {
  let n = 0;
  for (const e of list) {
    if (!valid(e) || seen.has(e.i)) continue;
    seen.add(e.i); st.events.push(e); n++;
  }
  if (n) {
    st.events.sort((x, y) => x.t - y.t || (x.i < y.i ? -1 : 1));
    save(); fold();
    if (fromNet) { render(); checkQuests(); }
  }
  return n;
}
function emit(k, d) {
  const e = { i: uid(), p: st.me, t: now(), k, d };
  ingest([e]);
  st.outbox.push(e); save();
  queueFlush();
  render();
  return e;
}

let S;
function fold() {
  S = { names: { a: '', b: '' }, logs: new Map(), prefs: { a: {}, b: {} }, rate: { a: {}, b: {} }, plans: new Map(), locs: [], trip: {}, line: { a: null, b: null }, skip: { a: {}, b: {} }, skipN: { a: {}, b: {} }, quests: new Map(), custom: new Map(), hm: new Map() };
  for (const e of st.events) {
    const d = e.d;
    switch (e.k) {
      case 'name': if (d.p === 'a' || d.p === 'b') S.names[d.p] = String(d.name || '').slice(0, 30); break;
      case 'log': S.logs.set(d.id || e.i, { ...d, id: d.id || e.i, by: e.p, t: e.t }); break;
      case 'edit': { const l = S.logs.get(d.id); if (l && d.patch && typeof d.patch === 'object') S.logs.set(d.id, { ...l, ...d.patch, id: l.id }); break; }
      case 'unlog': S.logs.delete(d.id); break;
      case 'pref': if (S.prefs[d.p] && d.patch && typeof d.patch === 'object') S.prefs[d.p] = { ...S.prefs[d.p], ...d.patch }; break;
      case 'rate': if (S.rate[d.p]) { if (d.r) S.rate[d.p][d.item] = d.r; else delete S.rate[d.p][d.item]; if (S.skipN[d.p]) S.skipN[d.p][d.item] = 0; } break;
      case 'plan': if (d.id) S.plans.set(d.id, { ...d }); break;
      case 'unplan': S.plans.delete(d.id); break;
      case 'loc': S.locs.push({ ...d, t: e.t }); break;
      case 'trip': S.trip = { ...S.trip, ...d, party: { ...(S.trip.party || {}), ...(d.party || {}) } }; break;
      case 'line': for (const w of who(d.who)) S.line[w] = { item: d.item, t: e.t, who: who(d.who) }; break;
      case 'unline': for (const w of who(d.who)) S.line[w] = null; break;
      case 'skip': for (const w of who(d.who)) {
        S.skip[w][d.item] = d.until;
        const n = S.skipN[w][d.item] || 0;
        S.skipN[w][d.item] = d.keep ? 0 : d.undo ? Math.max(0, n - 1) : d.until > e.t ? n + 1 : n;
      } break;
      case 'quest': S.quests.set(d.id, { done: !!d.done, who: who(d.who), t: e.t }); break;
      case 'qadd': S.custom.set(d.id, { id: d.id, cat: 'custom', t: String(d.t || '').slice(0, 80), d: String(d.d || '').slice(0, 120), by: e.p }); break;
      case 'qdel': S.custom.delete(d.id); break;
      case 'hm': if (typeof d.id === 'string') S.hm.set(d.id, { done: !!d.done, who: who(d.who), t: e.t }); break;
    }
  }
  measurePace();
}
// Your real walking pace: time from logging a ride to tapping "We're in line"
// at the next one, against the estimate for that walk. Gaps too long to be a
// straight walk are ignored. Needs 3 walks before it changes anything.
function measurePace() {
  const obs = [];
  let last = null;
  for (const e of st.events) {
    const d = e.d || {};
    if (e.k === 'log' && d.type === 'ride' && d.item) last = { item: d.item, t: d.at || e.t, who: who(d.who) };
    else if (e.k === 'line' && d.item) {
      const a = last && CAT[last.item], b = CAT[d.item];
      if (a && b && a !== b && a.p === b.p && a.g && b.g && who(d.who).some(w => last.who.includes(w))) {
        const est = walkRaw(a.g, b.g), gap = (e.t - last.t) / MIN;
        if (est >= 3 && gap > 0 && gap <= est * 3 + 5) obs.push(gap / est);
      }
      last = null;
    }
  }
  const m = obs.length >= 3 ? median(obs) : null;
  PACE = { f: m ? clamp(m, 0.75, 1.6) : 1, n: obs.length, raw: m };
}
function paceNote() {
  if (!PACE.raw) return PACE.n ? `Learning your walking pace (${PACE.n} of 3 walks measured).` : '';
  const d = Math.round((PACE.f - 1) * 100);
  return Math.abs(d) < 5 ? `Your walking pace matches the estimates (${PACE.n} walks measured).` : `Walks are adjusted to your pace: ${Math.abs(d)}% ${d > 0 ? 'slower' : 'faster'} than the estimates (${PACE.n} walks measured).`;
}
const nm = p => S.names[p] || (p === 'a' ? 'Player 1' : 'Player 2');
const us = () => !st.me ? ['a', 'b'] : st.dev.mode === 'together' ? ['a', 'b'] : [st.me];
const usName = list => list.length > 1 ? 'you two' : (list[0] === st.me ? 'you' : nm(list[0]));
function pref(p) { const x = S.prefs[p] || {}; return { ...DEF, ...x, cat: { ...DEF.cat, ...(x.cat || {}) } }; }
const cat = it => it.k === 'ride' && it.t >= 2 ? 'thrill' : it.k;
const logsList = () => [...S.logs.values()].sort((a, b) => (b.at || b.t) - (a.at || a.t));
const dayOf = l => et(l.at || l.t).date;

// ---------- sync: encrypted messages through public Nostr relays ----------
// The trip code never leaves the phones except inside the invite link. The
// relays see a topic tag derived from it and AES-GCM ciphertext, signed with a
// throwaway key each phone makes for itself. (ntfy.sh, used before, now
// refuses posts from web pages.)
let KEY = null, TOPIC = null, syncState = 'off', syncNote = '', flushTimer = null, flushing = false;
let SECP = null, NSK = null, NPK = null, kicked = false;
const socks = new Map(), seenEv = new Set(), okWait = new Map();
const hex = u8 => Array.from(u8, b => b.toString(16).padStart(2, '0')).join('');
const unhex = h => Uint8Array.from(h.match(/../g) || [], x => parseInt(x, 16));
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function gz(u8, way) {
  if (typeof CompressionStream === 'undefined') return null;
  const s = new Blob([u8]).stream().pipeThrough(way === 'c' ? new CompressionStream('gzip') : new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function initSync() {
  if (!st.trip?.code || !crypto.subtle) return;
  const k = await crypto.subtle.digest('SHA-256', enc.encode('park-compass-key:' + st.trip.code));
  KEY = await crypto.subtle.importKey('raw', k, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('park-compass-topic:' + st.trip.code)));
  TOPIC = 'pc_' + hex(h.slice(0, 14));
  try {
    SECP = SECP || await import('./vendor/secp256k1.js');
    if (!/^[0-9a-f]{64}$/.test(st.dev.nk || '')) { st.dev.nk = hex(SECP.utils.randomSecretKey()); save(); }
    NSK = unhex(st.dev.nk); NPK = hex(SECP.schnorr.getPublicKey(NSK));
  } catch { syncState = 'off'; syncNote = 'This browser is too old to sync.'; renderStatus(); return; }
  // first run on the Nostr relays: resend everything and read from the start
  if (st.relay !== 'nostr') { st.relay = 'nostr'; st.lastTime = 0; st.lastBundle = 0; save(); }
  connect();
}
async function seal(obj) {
  let raw = enc.encode(JSON.stringify(obj)), z = 0;
  const c = await gz(raw, 'c').catch(() => null);
  if (c && c.length < raw.length) { raw = c; z = 1; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, KEY, raw));
  const all = new Uint8Array(13 + ct.length);
  all[0] = z; all.set(iv, 1); all.set(ct, 13);
  return b64(all);
}
async function unseal(str) {
  const all = unb64(str);
  let pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(1, 13) }, KEY, all.subarray(13)));
  if (all[0] === 1) pt = await gz(pt, 'd');
  return JSON.parse(dec.decode(pt));
}
// Keep each message well under what public relays accept (64 KB is common).
async function packs(evs, extra) {
  const out = [];
  let cur = [];
  for (const e of evs) {
    cur.push(e);
    const body = await seal({ v: 1, ...extra, e: cur });
    if (body.length > 12000) {
      if (cur.length === 1) { cur = []; continue; } // one oversized event: drop from sync
      cur.pop(); out.push(await seal({ v: 1, ...extra, e: cur })); cur = [e];
    }
  }
  if (cur.length) out.push(await seal({ v: 1, ...extra, e: cur }));
  return out;
}
async function signEv(content) {
  const t = Math.floor(now() / 1000);
  const ev = { pubkey: NPK, created_at: t, kind: NKIND, content,
    tags: [['d', TOPIC + ':' + uid(10)], ['t', TOPIC], ['expiration', String(t + 45 * 86400)]] };
  const id = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]))));
  ev.id = hex(id);
  ev.sig = hex(await SECP.schnorr.signAsync(id, NSK));
  return ev;
}
// Sent once any relay confirms it; the others get it too.
async function post(body) {
  const open = [...socks.values()].filter(s => s.ws.readyState === 1);
  if (!open.length) throw new Error('no relay');
  const ev = await signEv(body);
  seenEv.add(ev.id);
  try {
    await new Promise((res, rej) => {
      let left = open.length;
      const t = setTimeout(() => rej(new Error('timeout')), 12000);
      okWait.set(ev.id, good => { if (good) { clearTimeout(t); res(); } else if (--left <= 0) { clearTimeout(t); rej(new Error('refused')); } });
      for (const s of open) { try { s.ws.send(JSON.stringify(['EVENT', ev])); } catch { left--; } }
    });
  } finally { okWait.delete(ev.id); }
}
function queueFlush(ms = 1500) { clearTimeout(flushTimer); flushTimer = setTimeout(flush, ms); }
async function flush() {
  if (!KEY || flushing || !st.outbox.length) return;
  if (!navigator.onLine) { syncState = 'offline'; renderStatus(); return; }
  flushing = true;
  try {
    const batch = st.outbox.slice(0, 60);
    for (const body of await packs(batch, {})) await post(body);
    const sent = new Set(batch.map(e => e.i));
    st.outbox = st.outbox.filter(e => !sent.has(e.i)); save();
    if (syncState !== 'live') syncState = 'ok';
  } catch { queueFlush(30000); }
  finally { flushing = false; renderStatus(); if (st.outbox.length) queueFlush(3000); }
}
// Once a day, or when the other phone says hello, resend everything, so a
// phone that missed messages (or a relay that dropped them) catches up.
async function bundle(force) {
  if (!KEY || !navigator.onLine || !st.events.length) return;
  if (!force && now() - st.lastBundle < 24 * HR) return;
  if (force && now() - st.lastBundle < 2 * MIN) return;
  st.lastBundle = now(); save();
  try { for (const body of await packs(st.events, { b: 1 })) { await post(body); await new Promise(r => setTimeout(r, 300)); } } catch { /* next time */ }
}
async function hello() {
  if (!KEY || now() - st.lastHello < 10 * MIN) return;
  st.lastHello = now(); save();
  try { await post(await seal({ v: 1, hello: st.dev.id })); } catch { /* ignore */ }
}
async function onMsg(m) {
  if (!m || m.event !== 'message' || typeof m.message !== 'string') return;
  st.lastTime = Math.max(st.lastTime || 0, m.time || 0);
  let body;
  try { body = await unseal(m.message); } catch { return; }
  if (!body || body.v !== 1) return;
  if (body.b) st.lastBundle = Math.max(st.lastBundle, (m.time || 0) * 1000);
  if (body.hello && body.hello !== st.dev.id) bundle(true);
  if (Array.isArray(body.e)) ingest(body.e, true);
  save();
}
function liveNow() { return [...socks.values()].some(s => s.ws.readyState === 1 && s.eose); }
function syncStatus() {
  syncState = liveNow() ? 'live' : !navigator.onLine ? 'offline' : [...socks.values()].some(s => s.ws.readyState === 1) ? 'connecting' : 'retry';
  renderStatus();
}
// Runs once per connect, after the first relay has sent what it has stored.
function kickoff() {
  if (kicked) return;
  kicked = true;
  bundle(false);
  if (st.events.length < 3 || now() - (st.lastTime || 0) * 1000 > 10 * HR) hello();
  flush();
}
function openRelay(url) {
  const old = socks.get(url);
  if (old && old.ws.readyState <= 1) return;
  const s = { ws: null, eose: false, tries: old ? old.tries : 0, timer: null };
  try { s.ws = new WebSocket(url); } catch { return; }
  socks.set(url, s);
  s.ws.onopen = () => {
    s.tries = 0;
    const f = { kinds: [NKIND], '#t': [TOPIC], limit: 2000 };
    if (st.lastTime) f.since = st.lastTime - 300;
    s.ws.send(JSON.stringify(['REQ', 'pc', f]));
    syncStatus();
  };
  s.ws.onmessage = m => {
    let d; try { d = JSON.parse(m.data); } catch { return; }
    if (d[0] === 'EVENT' && d[2] && typeof d[2].content === 'string') {
      const ev = d[2];
      if (seenEv.has(ev.id) || ev.kind !== NKIND) return;
      seenEv.add(ev.id);
      onMsg({ event: 'message', message: ev.content, time: ev.created_at });
    } else if (d[0] === 'OK') okWait.get(d[1])?.(d[2] === true);
    else if (d[0] === 'EOSE') { s.eose = true; syncStatus(); kickoff(); }
  };
  s.ws.onerror = () => {};
  s.ws.onclose = () => {
    s.eose = false; syncStatus();
    if (!TOPIC) return;
    s.tries++;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => { if (document.visibilityState === 'visible') openRelay(url); }, Math.min(60000, 3000 * 2 ** Math.min(s.tries, 5)));
  };
}
function connect() {
  if (!TOPIC || !NSK) return;
  kicked = liveNow();
  for (const url of RELAYS) openRelay(url);
  if (kicked) { flush(); bundle(false); }
  syncStatus();
  // if no relay has answered in 15 s, still send what's waiting
  setTimeout(() => { if (!kicked && [...socks.values()].some(s => s.ws.readyState === 1)) kickoff(); }, 15000);
}

// ---------- live data ----------
async function getJSON(u, opts) { const r = await fetch(u, { cache: 'no-store', ...opts }); if (!r.ok) throw new Error(r.status); return r.json(); }
let liveBusy = false, liveErr = false;
function compact(list) {
  const o = {};
  for (const x of list) {
    if (x.entityType === 'RESTAURANT') continue;
    const q = x.queue || {};
    o[x.id] = {
      n: x.name, ty: x.entityType, s: x.status, w: q.STANDBY?.waitTime ?? null, sr: !!q.SINGLE_RIDER,
      fc: (x.forecast || []).map(f => [Date.parse(f.time), f.waitTime]).filter(f => !isNaN(f[0])),
      oh: (x.operatingHours || []).map(h => [Date.parse(h.startTime), Date.parse(h.endTime)]).filter(h => !isNaN(h[0])),
      sh: (x.showtimes || []).map(h => [Date.parse(h.startTime), Date.parse(h.endTime)]).filter(h => !isNaN(h[0])),
    };
  }
  return o;
}
async function refreshLive(force) {
  if (liveBusy || (!force && now() - st.liveAt < 150000)) return;
  liveBusy = true; spin();
  try {
    const res = await Promise.allSettled(PK.map(k => getJSON(API + PARK[k].id + '/live')));
    let ok = 0;
    res.forEach((r, i) => { if (r.status === 'fulfilled' && Array.isArray(r.value.liveData)) { st.live[PK[i]] = { at: now(), items: compact(r.value.liveData) }; ok++; } });
    if (ok) { st.liveAt = now(); trackStatus(); recordWaits(); }
    liveErr = !ok;
    if (force || now() - st.schedAt > 30 * MIN) {
      const lo = addDays(today(), -1), hi = addDays(today(), 10);
      const sc = await Promise.allSettled(PK.map(k => getJSON(API + PARK[k].id + '/schedule')));
      sc.forEach((r, i) => {
        if (r.status !== 'fulfilled') return;
        st.sched[PK[i]] = (r.value.schedule || []).filter(s => s.date >= lo && s.date <= hi)
          .map(s => ({ date: s.date, type: s.type, desc: s.description || '', o: Date.parse(s.openingTime), c: Date.parse(s.closingTime) }));
      });
      if (sc.some(r => r.status === 'fulfilled')) st.schedAt = now();
    }
  } catch { liveErr = true; }
  finally { liveBusy = false; save(); render(); checkQuests(); }
}
function trackStatus() {
  const keep = {};
  for (const k of PK) {
    for (const [id, x] of Object.entries(st.live[k]?.items || {})) {
      const h = st.hist[id];
      keep[id] = (!h || h.s !== x.s) ? { s: x.s, since: now(), prev: h?.s || null } : h;
      if (h && h.s !== x.s && x.s === 'OPERATING' && (h.s === 'DOWN' || h.s === 'REFURBISHMENT')) reopened.push(id);
    }
  }
  st.hist = keep;
}
const reopened = [];
// The last few hours of readings for each attraction, for the dip and
// reopening predictions. [time, posted wait, status]
function recordWaits() {
  const t = now(), keep = {};
  for (const k of PK) for (const [id, x] of Object.entries(st.live[k]?.items || {})) {
    if (x.ty !== 'ATTRACTION') continue;
    const prev = (st.wh[id] || []).filter(r => t - r[0] < 3 * HR);
    const last = prev[prev.length - 1];
    if (!last || t - last[0] > 90000) prev.push([t, x.w, x.s === 'OPERATING' ? 1 : x.s === 'DOWN' ? 2 : 0]);
    keep[id] = prev.slice(-90);
  }
  st.wh = keep;
}
async function refreshWx() {
  // every 30 min, or every 15 when rain is around
  const wet = st.wx?.hours?.some(h => h[0] > now() && h[0] < now() + 3 * HR && (h[2] ?? 0) >= 30);
  if (now() - st.wxAt < (wet ? 15 : 30) * MIN) return;
  try {
    const [hr, qr] = await Promise.allSettled([getJSON(WX), getJSON(WXQ)]);
    if (hr.status !== 'fulfilled' || !hr.value.hourly) return;
    const j = hr.value, m = qr.status === 'fulfilled' ? qr.value.minutely_15 : null;
    const sun = {};
    (j.daily?.time || []).forEach((d, i) => { const s = j.daily.sunset?.[i]; if (typeof s === 'string') sun[d] = s.slice(11, 16); });
    st.wx = { temp: j.current?.temperature_2m, sun, hours: j.hourly.time.map((t, i) => [etMs(t.slice(0, 10), t.slice(11, 16)), j.hourly.temperature_2m[i], j.hourly.precipitation_probability[i]]),
      q15: Array.isArray(m?.time) && Array.isArray(m.precipitation) ? m.time.map((t, i) => [etMs(t.slice(0, 10), t.slice(11, 16)), m.precipitation[i]]) : null };
    st.wxAt = now(); save(); render();
  } catch { /* weather is optional */ }
}
// When rain starts and stops, from the 15-minute forecast (each value is the
// rain in the 15 minutes before its time). Falls back to the hourly chance.
function rainSoon() {
  const w = st.wx, n = now();
  if (!w || n - st.wxAt > 2 * HR) return null;
  if (Array.isArray(w.q15) && w.q15.length) {
    const q = w.q15.filter(r => r[0] > n && r[0] - 15 * MIN < n + 2 * HR && typeof r[1] === 'number');
    const i = q.findIndex(r => r[1] >= 0.2);
    if (i < 0) return null;
    const j = q.findIndex((r, k) => k > i && r[1] < 0.1);
    const mm = Math.max(...q.slice(i, j < 0 ? undefined : j).map(r => r[1]));
    return { in: Math.max(0, Math.round((q[i][0] - 15 * MIN - n) / MIN)), until: j < 0 ? null : Math.max(1, Math.round((q[j][0] - 15 * MIN - n) / MIN)), heavy: mm >= 1.5 };
  }
  const h = (w.hours || []).find(x => x[0] + HR > n && x[0] < n + 2 * HR && (x[2] ?? 0) >= 60);
  return h ? { in: Math.max(0, Math.round((h[0] - n) / MIN)), until: null, heavy: false, prob: h[2] } : null;
}
function sunsetMs(date = today()) {
  const s = st.wx?.sun?.[date];
  if (s) return etMs(date, s);
  return etMs(date, ['17:50', '18:15', '19:35', '19:55', '20:10', '20:25', '20:25', '20:05', '19:35', '19:05', '17:35', '17:35'][+date.slice(5, 7) - 1]);
}
function wxNow() {
  const w = st.wx;
  if (!w || now() - st.wxAt > 4 * HR) return null;
  const n = now(), next = w.hours.filter(h => h[0] >= n - HR && h[0] <= n + 2 * HR);
  return { temp: w.temp ?? next[0]?.[1], rain: Math.max(0, ...next.map(h => h[2] ?? 0)), q15ok: Array.isArray(w.q15) && w.q15.length > 0 };
}
async function loadFiles() {
  for (const [f, key] of [['quests.json', 'quests'], ['updates.json', 'updates'], ['model.json', 'model'], ['hm.json', 'hm'], ['viewing.json', 'view']]) {
    try { const j = await getJSON(f + '?t=' + Math.floor(now() / 600000)); if (j && typeof j === 'object') { st[key] = j; save(); } } catch { /* keep last copy */ }
  }
  render(); checkQuests();
}

// ---------- park hours, events, travel ----------
function hours(k, date = today()) {
  const sc = (st.sched[k] || []).filter(s => s.date === date);
  return {
    op: sc.find(s => s.type === 'OPERATING'),
    early: sc.find(s => /early/i.test(s.desc)),
    extra: sc.find(s => s.type === 'EXTRA_HOURS' || /extended|evening/i.test(s.desc)),
    party: sc.find(s => s.type === 'TICKETED_EVENT' && !/early|extended|evening/i.test(s.desc)),
  };
}
function partyName(k, date = today()) {
  const m = +date.slice(5, 7);
  if (k === 'mk') return m >= 8 && m <= 10 ? "Mickey's Not-So-Scary Halloween Party" : m >= 11 ? "Mickey's Very Merry Christmas Party" : 'a special ticketed event';
  if (k === 'hs' && m >= 11) return 'Disney Jollywood Nights';
  return 'a special ticketed event';
}
const partyKey = (k, date = today()) => date + '-' + k;
const hasParty = (k, date = today()) => !!(S.trip.party || {})[partyKey(k, date)];
function closeFor(k, date = today()) {
  const h = hours(k, date);
  if (!h.op) return null;
  let c = h.op.c;
  if (h.party && hasParty(k, date)) c = Math.max(c, h.party.c);
  if (h.extra && S.trip.deluxe) c = Math.max(c, h.extra.c);
  return c;
}
function openFor(k, date = today()) {
  const h = hours(k, date);
  if (!h.op) return null;
  return h.early && S.trip.resort ? Math.min(h.op.o, h.early.o) : h.op.o;
}
function route(from, to) {
  if (!from || !to || from === to || !PK.includes(from)) return { min: 0, label: '', mode: 'here', note: '' };
  const key = pair(from, to), car = S.trip.car;
  const tr = { mode: 'transit', min: TRANSIT[key][0], label: TRANSIT[key][1] };
  const back = car === from ? TRANSIT[key][0] + TO_CAR[from] : 0; // trip back to the car tonight
  tr.cost = tr.min + back * 0.5;
  const opts = [tr];
  if (car === from) opts.push({ mode: 'drive', min: TO_CAR[from] + DRIVE[key] + FROM_CAR[to], cost: TO_CAR[from] + DRIVE[key] + FROM_CAR[to], label: from === 'mk' ? 'Ferry or monorail to the lot, then drive' : 'Walk to your car and drive' });
  opts.sort((x, y) => x.cost - y.cost);
  const best = opts[0];
  let note = '';
  if (best.mode === 'transit' && car === from) note = `Your car stays at ${PARK[from].short}. Getting back to it tonight takes about ${back} min.`;
  else if (car === to) note = 'Your car is already parked there.';
  else if (car && PK.includes(car) && car !== from) note = `Your car is parked at ${PARK[car].short}.`;
  return { ...best, opts, note };
}

// ---------- where are we ----------
function where(list = us()) {
  let best = null;
  for (const l of S.logs.values()) {
    if (!PK.includes(l.park) || !who(l.who).some(w => list.includes(w))) continue;
    if (!best || l.at > best.t) best = { park: l.park, t: l.at, item: l.item || null };
  }
  for (const c of S.locs) {
    if (!who(c.who).some(w => list.includes(w))) continue;
    if (!best || c.t > best.t) best = { park: c.park, t: c.t, item: c.near || null };
  }
  if (best) best.today = et(best.t).date === today();
  return best;
}
function curPark() { const w = where(); return w && w.today && PK.includes(w.park) ? w.park : null; }
// Where walking times start from: this phone's location when it's on and
// inside the park, else the ride you're in line for, else the last thing
// either of you logged here in the past 3 hours, else the entrance.
function origin(k) {
  if (gpsPark() === k) return { g: gps.g, n: 'where you are' };
  const list = us(), mine = w => who(w).some(x => list.includes(x));
  for (const p of list) { const l = S.line[p]; if (l && CAT[l.item]?.p === k && CAT[l.item].g) return { g: CAT[l.item].g, n: CAT[l.item].n }; }
  let best = null, arrive = 0;
  for (const l of S.logs.values()) if (l.item && CAT[l.item]?.p === k && CAT[l.item].g && mine(l.who) && (!best || l.at > best.t)) best = { t: l.at, id: l.item };
  for (const c of S.locs) {
    if (!mine(c.who)) continue;
    if (c.near && CAT[c.near]?.p === k && (!best || c.t > best.t)) best = { t: c.t, id: c.near };
    else if (!c.near && c.park === k) arrive = Math.max(arrive, c.t);
  }
  if (best && now() - best.t < 3 * HR && best.t >= arrive) return { g: CAT[best.id].g, n: CAT[best.id].n };
  return { g: PARK[k].gate, n: 'the entrance' };
}
function position(k) { return origin(k).g; }
let gps = null, gpsWatch = null;
const ZONE = {};
function zones() {
  for (const k of PK) {
    const pts = Object.values(CAT).filter(c => c.p === k && c.g).map(c => c.g);
    if (!pts.length) continue;
    const c = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
    const ds = pts.map(p => dist(c, p)).sort((a, b) => a - b);
    ZONE[k] = { c, r: ds[Math.floor(ds.length * 0.9)] + 400 };
  }
}
function gpsPark() {
  if (!gps || now() - gps.t > 5 * MIN || gps.acc > 250) return null;
  return PK.find(k => ZONE[k] && dist(gps.g, ZONE[k].c) < ZONE[k].r) || null;
}
function startGps() {
  if (!st.dev.gps || !navigator.geolocation || gpsWatch != null) return;
  gpsWatch = navigator.geolocation.watchPosition(p => {
    const before = gpsPark();
    gps = { g: [p.coords.latitude, p.coords.longitude], acc: p.coords.accuracy, t: now() };
    if (gpsPark() !== before) render();
  }, () => { /* no fix: keep using logs */ }, { enableHighAccuracy: true, maximumAge: 60000, timeout: 30000 });
}
function stopGps() { if (gpsWatch != null) navigator.geolocation.clearWatch(gpsWatch); gpsWatch = null; gps = null; }

// ---------- items and live lookups ----------
const live = id => st.live[CAT[id]?.p]?.items?.[id];
const fresh = k => !!st.live[k] && now() - st.live[k].at < 20 * MIN;
const shows = x => (x?.sh || []).filter(([s, e]) => e - s <= 90 * MIN);
const nextShow = (x, after) => shows(x).map(s => s[0]).filter(s => s >= after).sort((a, b) => a - b)[0] ?? null;
function forecastAt(x, t) { let b = null; for (const [ts, w] of x?.fc || []) if (ts <= t) b = w; return b; }
// Minutes to arrive before a show: your chosen viewing spot's claim time,
// or a rule of thumb.
const earlyFor = it => { const sp = spotFor(it); return sp?.spot ? sp.claim(sp.spot) : it.k === 'spectacular' ? 25 : it.k === 'parade' ? 15 : it.a >= 4 ? 15 : 8; };
// Where you'll actually be for it: the chosen viewing spot, or the show itself.
const goal = it => { const sp = spotFor(it); return (sp?.spot && byPre(sp.spot.near)?.g) || it.g; };

// ---------- viewing spots ----------
let vwRef = null, vwIdx = new Map(), preIdx = new Map(), crowdMemo = {};
function byPre(p8) {
  if (!p8) return null;
  let it = preIdx.get(p8);
  if (!it) { for (const id in CAT) preIdx.set(id.slice(0, 8), CAT[id]); it = preIdx.get(p8); }
  return it || null;
}
function viewFor(id) {
  if (vwRef !== st.view) { vwRef = st.view; vwIdx = new Map((Array.isArray(st.view?.list) ? st.view.list : []).filter(v => v && Array.isArray(v.spots) && v.spots.length).map(v => [v.show, v])); }
  return vwIdx.get(String(id).slice(0, 8)) || null;
}
// How busy the park is right now, 0 (quiet) to 1 (packed), from the median
// posted wait at its big rides: 25 min or less reads quiet, 55+ packed.
function crowd(k) {
  const key = k + ':' + st.liveAt;
  if (crowdMemo.key === key) return crowdMemo.v;
  const ws = itemsIn(k).filter(it => it.k === 'ride' && it.a >= 4).map(it => live(it.id)).filter(x => x?.s === 'OPERATING' && typeof x.w === 'number' && !shows(x).length).map(x => x.w);
  const m = ws.length >= 3 ? median(ws) : null;
  crowdMemo = { key, v: m == null ? null : { f: clamp((m - 25) / 30, 0, 1), m: Math.round(m) } };
  return crowdMemo.v;
}
function spotFor(it) {
  if (!it || (it.k !== 'spectacular' && it.k !== 'parade')) return null;
  const v = viewFor(it.id);
  if (!v) return null;
  const ch = (S.trip.spots || {})[v.show], i = Number.isInteger(ch) && v.spots[ch] ? ch : null;
  const cr = crowd(v.p), f = cr ? cr.f : 0.6;
  return { v, i, spot: i == null ? null : v.spots[i], cr, claim: x => Math.round(x.light + (x.claim - x.light) * f) };
}
const maxWaitFor = list => Math.min(...list.map(p => +pref(p).maxWait || 30));
// Interpolate a per-lag curve from model.json at `lag` minutes.
function curve(arr, lag, L = st.model?.lags) {
  if (!Array.isArray(arr) || !Array.isArray(L) || arr.length !== L.length) return null;
  if (lag <= L[0]) return arr[0];
  for (let i = 1; i < L.length; i++) if (lag <= L[i]) { const f = (lag - L[i - 1]) / (L[i] - L[i - 1]); return arr[i - 1] + f * (arr[i] - arr[i - 1]); }
  return arr[arr.length - 1];
}
// model.json's validation: mean error in minutes on held-out days, for the
// posted wait vs the model, per case and lag. A case's point estimate is used
// only where it measured better than simply trusting the posted number;
// otherwise the posted wait stands and the model only supplies a range.
function beats(kind, lag) {
  const V = st.model?.validation, v = V?.[kind];
  if (!v || !Array.isArray(V.lags)) return false;
  const p = curve(v.posted, lag, V.lags), m = curve(v.model, lag, V.lags);
  return p != null && m != null && m < p;
}
// The posted wait we expect when we'd actually get there, `lag` minutes from
// now. Every number comes from model.json, measured from historical waits by
// tools/analyze_waits.py, or from today's forecast; with no data for a case it
// returns null and the app uses the posted wait.
function predictWait(id, x, lag) {
  const M = st.model;
  if (!x || x.w == null || x.s !== 'OPERATING') return null;
  const fcNow = forecastAt(x, now()), fcThen = forecastAt(x, now() + lag * MIN);
  if (!M || !Array.isArray(M.lags)) return null;
  const R = M.rides?.[id.slice(0, 8)] || null, G = M.global || {};
  const ev = name => (R?.[name]?.n >= 8 ? { ...R[name], own: true } : G[name]?.n >= 8 ? { ...G[name], own: false } : null);
  const hist = st.wh[id] || [], hr = String(et(now()).h);
  const typical = R?.hourly?.[hr] ?? fcNow ?? null;
  const h = st.hist[id];
  // 1. it just came back from being down
  if (h && h.s === 'OPERATING' && h.prev === 'DOWN' && now() - h.since < 60 * MIN) {
    const e = ev('reopen');
    const before = hist.filter(r => r[2] === 1 && r[0] < h.since - 5 * MIN && r[0] > h.since - 3 * HR).slice(-24).map(r => r[1]);
    const ref = before.length >= 3 ? median(before) : typical;
    if (e && ref >= 15) {
      const t = (now() - h.since) / MIN + lag, q = curve(e.q50, t);
      if (q != null) { const lo = Math.round(ref * (curve(e.q25, t) ?? q)), hi = Math.round(ref * (curve(e.q75, t) ?? q)), sure = beats('reopen', lag); return { w: sure ? Math.round(ref * q) : x.w, lo: Math.min(lo, x.w), hi: Math.max(hi, x.w), n: e.n, own: e.own, kind: 'reopen', ref: Math.round(ref), sure }; }
    }
  }
  // 2. a sudden drop far below the recent level
  const recent = hist.filter(r => r[2] === 1 && now() - r[0] < 70 * MIN && now() - r[0] > 4 * MIN).map(r => r[1]);
  const ref = recent.length >= 4 ? median(recent) : typical;
  if (ref >= 20 && x.w <= ref * 0.5) {
    const e = ev('dip');
    let since = now();
    for (let i = hist.length - 1; i >= 0 && hist[i][2] === 1 && hist[i][1] != null && hist[i][1] <= ref * 0.5; i--) since = hist[i][0];
    const t = (now() - since) / MIN + lag;
    if (e) { const q = curve(e.q50, t); if (q != null) { const sure = beats('dip', lag); return { w: sure ? Math.max(x.w, Math.round(ref * q)) : x.w, lo: sure ? Math.max(x.w, Math.round(ref * (curve(e.q25, t) ?? q))) : x.w, hi: Math.max(x.w, Math.round(ref * (curve(e.q75, t) ?? q))), n: e.n, own: e.own, kind: 'dip', ref: Math.round(ref), sure }; } }
    return null;
  }
  // 3. normal drift: today's forecast shape plus how much of today's
  //    difference from it tends to persist (rho, measured per ride)
  const rho = R?.rho || G.rho;
  if (fcNow != null && fcThen != null && Array.isArray(rho) && lag >= 5 && beats('normal', lag)) {
    const r = curve(rho, lag);
    if (r != null) return { w: Math.max(0, Math.round(fcThen + (x.w - fcNow) * clamp(r, 0, 1))), n: R?.samples || 0, own: !!R?.rho, kind: 'trend' };
  }
  return null;
}
// Your own posted-vs-actual from the journal (needs a few logged waits).
// Your real waits against the posted ones: for one ride once you've logged it
// twice, otherwise across all rides once you've logged three.
function actualRatio(id) {
  const ls = [...S.logs.values()].filter(l => l.type === 'ride' && typeof l.posted === 'number' && l.posted >= 10 && typeof l.actual === 'number');
  const mine = id ? ls.filter(l => l.item === id) : [];
  if (mine.length >= 2) return { r: median(mine.map(l => l.actual / l.posted)), n: mine.length, own: true };
  return ls.length >= 3 ? { r: median(ls.map(l => l.actual / l.posted)), n: ls.length, own: false } : null;
}
function ratioNote(ar, name) {
  if (!ar) return '';
  const d = Math.round((1 - ar.r) * 100);
  if (Math.abs(d) < 10) return `Posted waits ${ar.own ? 'here' : ''} have been about right for you (${ar.n} logged).`.replace('  ', ' ');
  return `Posted waits ${ar.own ? `at ${name}` : 'overall'} have run ${Math.abs(d)}% ${d > 0 ? 'high' : 'low'} for you (${ar.n} logged)${d > 0 ? ': the real wait is usually shorter' : ''}.`;
}
function dropTime(x, c) {
  if (!x?.fc?.length) return null;
  const f0 = forecastAt(x, now()), ratio = x.w != null && f0 ? clamp(x.w / f0, 0.6, 1.6) : 1;
  const f = x.fc.find(([ts, w]) => ts > c.t + 20 * MIN && (!c.close || ts < c.close - 30 * MIN) && w != null && w * ratio <= c.maxWait);
  return f ? f[0] : null;
}
// Hidden Mickeys
let hmRef = null, hmCache = [], hmIdx = new Map();
function hmList() {
  if (hmRef !== st.hm) {
    hmRef = st.hm; hmIdx = new Map();
    hmCache = Array.isArray(st.hm?.list) ? st.hm.list.filter(h => h && typeof h.id === 'string' && PK.includes(h.p) && h.where) : [];
    for (const h of hmCache) if (typeof h.item === 'string' && h.item.length === 8) { if (!hmIdx.has(h.item)) hmIdx.set(h.item, []); hmIdx.get(h.item).push(h); }
  }
  return hmCache;
}
const hmFor = id => { hmList(); return hmIdx.get(id.slice(0, 8)) || []; };
const hmDone = h => !!S.hm.get(h.id)?.done;
function itemsIn(k) {
  for (const [id, x] of Object.entries(st.live[k]?.items || {})) {
    if (CAT[id]) continue;
    const name = String(x.n || '').replace(/[™®]/g, '').trim();
    const kind = x.ty === 'ATTRACTION' ? 'ride' : /firework/i.test(name) ? 'spectacular' : /parade|cavalcade/i.test(name) ? 'parade' : /^meet /i.test(name) ? 'meet' : 'street';
    CAT[id] = { id, p: k, n: name, k: kind, l: '', t: 0, a: kind === 'ride' ? 3 : kind === 'spectacular' ? 4 : 1, d: 10, i: 0, f: /party|jollywood|after hours/i.test(name) ? 'p' : '', x: '', g: null, isNew: true };
  }
  return Object.values(CAT).filter(c => c.p === k);
}
function refurbFor(id) {
  const list = st.updates?.refurbs;
  if (!Array.isArray(list)) return null;
  return list.find(r => typeof r.id === 'string' && r.id.length >= 8 && id.startsWith(r.id)) || null;
}
function tripEnd() { return S.trip.end || addDays(today(), 14); }

// ---------- the recommendation engine ----------
function restDue(list) {
  const t0 = etMs(today(), '00:00');
  const ls = [...S.logs.values()].filter(l => l.at >= t0 && who(l.who).some(w => list.includes(w)));
  if (ls.length < 3) return false;
  const rests = ls.filter(l => l.type === 'food' || (CAT[l.item] && (CAT[l.item].k === 'show' || CAT[l.item].k === 'spectacular')));
  const last = rests.length ? Math.max(...rests.map(l => l.at)) : Math.min(...ls.map(l => l.at));
  return now() - last > 150 * MIN;
}
function planStart(pl) {
  if (pl.opens && pl.item) {
    const x = live(pl.item), oh = x?.oh || [];
    const todays = oh.filter(([s]) => et(s).date === pl.date);
    if (todays.length) return { t: todays[0][0], src: 'posted' };
    if (oh.length) return { t: etMs(pl.date, hhmm(oh[oh.length - 1][0])), src: 'usual' };
  }
  if (pl.time) return { t: etMs(pl.date, pl.time), src: 'set' };
  return { t: etMs(pl.date, '12:00'), src: 'none' };
}
function upcoming(list = us()) {
  return [...S.plans.values()]
    .filter(p => who(p.who).some(w => list.includes(w)))
    .map(p => ({ ...p, start: planStart(p) }))
    .filter(p => p.start.t + (p.dur || 30) * MIN > now())
    .sort((a, b) => a.start.t - b.start.t);
}
function nextBlock(k, list = us()) {
  const b = upcoming(list).find(p => et(p.start.t).date === today() && p.start.t > now() - 10 * MIN);
  if (!b) return null;
  const tgt = b.item && CAT[b.item]?.g;
  let travel, r = null;
  if (!k || b.park === k || !PK.includes(b.park)) travel = k && tgt && b.park === k ? walkMin(position(k), tgt) : 0;
  else { r = route(k, b.park); travel = r.min + (tgt ? walkMin(PARK[b.park].gate, tgt) : 5); }
  const buffer = b.park === k ? 5 : 10;
  return { ...b, travel, route: r, leaveBy: b.start.t - (travel + buffer) * MIN };
}
function context(k, opts = {}) {
  const list = us(), prefs = { a: pref('a'), b: pref('b') };
  const logsBy = { a: [], b: [] };
  for (const l of S.logs.values()) if (l.type === 'ride' && l.item) for (const w of who(l.who)) logsBy[w].push(l);
  const blk = opts.noBlock ? null : nextBlock(k, list);
  const c = {
    us: list, solo: list.length === 1, prefs, logsBy,
    maxWait: maxWaitFor(list),
    walkW: Math.min(...list.map(p => [7, 14, 28][prefs[p].walk] ?? 14)),
    pos: opts.pos || position(k), close: closeFor(k), block: blk, deadline: blk?.leaveBy ?? null,
    wx: wxNow(), rain: rainSoon(), hour: et(now()).h, restDue: restDue(list), t: now(), used: null, chainKinds: null,
  };
  c.anchor = opts.noAnchor || !k ? null : anchorShow(k, c);
  return c;
}
// How much these people want an item, before waits: null if anyone vetoes it.
function wantFor(it, c, p) {
  const P = c.prefs[p], r = S.rate[p][it.id], cv = P.cat[cat(it)] ?? 2;
  if (r === 'never') return null;
  if ((r === 'with' || cv === 4) && !c.us.includes(other(p))) return null;
  const cw = CATW[cv === 4 ? 2 : cv];
  return cw ? { cw, r } : null;
}
// The show worth protecting: the best upcoming show here in the next 2.5
// hours that you can still reach in time, that you'd love and haven't seen today.
function anchorShow(k, c) {
  const T = c.t, t0 = etMs(today(), '00:00');
  let best = null;
  for (const it of itemsIn(k)) {
    if (!['show', 'spectacular', 'parade'].includes(it.k) || it.a < 3 || it.f.includes('x') || (it.f.includes('p') && !hasParty(k))) continue;
    const x = live(it.id);
    if (!x || x.s !== 'OPERATING' || c.used?.has(it.id)) continue;
    if (c.us.every(p => c.logsBy[p].some(l => l.item === it.id && l.at >= t0))) continue;
    const lead = earlyFor(it), gg = goal(it), wk = gg ? walkMin(c.pos, gg) : 8;
    const times = shows(x).map(s => s[0]).filter(s => (s - T) / MIN >= wk + lead && s - T < 150 * MIN && (!c.close || s < c.close)).sort((a, b) => a - b);
    if (!times.length) continue;
    let v = 1;
    for (const p of c.us) { const w = wantFor(it, c, p); if (!w) { v = 0; break; } v *= it.a * w.cw * (RATE[w.r] || 1); }
    v = Math.pow(v, 1 / c.us.length) * (it.k === 'spectacular' ? 1.3 : 1);
    if (v < 4.2) continue;
    const more = shows(x).some(s => s[0] > times[0] && (!c.close || s[0] < c.close));
    if (!best || v > best.v || (v === best.v && times[0] < best.at)) best = { it, at: times[0], v, lead, more };
  }
  return best;
}
function score(it, c) {
  if (it.a <= 0 || it.f.includes('x') || c.used?.has(it.id)) return null;
  const k = it.p, x = live(it.id), T = c.t;
  if (it.f.includes('p')) { const h = hours(k); if (!(h.party && hasParty(k) && T > h.party.o - 3 * HR)) return null; }
  if (x) { if (x.s !== 'OPERATING') return null; } else if (fresh(k)) return null;
  for (const p of c.us) { const u = S.skip[p][it.id]; if (u && u > T) return null; }
  const timed = shows(x).length > 0, gg = timed ? goal(it) : it.g;
  const why = [], walk = gg ? walkMin(c.pos, gg) : 6;
  let wait = null, posted = null, showAt = null, idle = 0, pred = null;
  if (timed) {
    const early = earlyFor(it);
    showAt = nextShow(x, T + walk * MIN);
    if (!showAt) return null;
    const lead = (showAt - T) / MIN;
    if (lead > walk + early + 30) return { later: true, it, showAt, walk, leaveBy: showAt - (walk + early) * MIN };
    wait = Math.max(0, lead - walk); idle = Math.max(0, wait - early);
    why.push({ t: `Showtime ${fmtT(showAt)}`, c: 'w' });
    if (wait < early - 3 && it.a >= 3) why.push({ t: 'Head over now for good seats', c: 'w' });
  } else {
    if (it.k === 'street' || it.k === 'spectacular' || it.k === 'parade') return null;
    const lag = (T - now()) / MIN + walk;
    posted = x?.w ?? null;
    pred = x ? predictWait(it.id, x, lag) : null;
    if (pred) wait = pred.w;
    else if (posted != null && lag >= 60 && x.fc?.length) { const f = forecastAt(x, now() + lag * MIN), f0 = forecastAt(x, now()); wait = f != null ? (f0 ? Math.round(f * clamp(posted / f0, 0.6, 1.6)) : f) : posted; }
    else wait = posted;
    if (wait == null) wait = (it.k === 'walk' || it.k === 'meet' || !x) ? (forecastAt(x, T) ?? (it.k === 'walk' ? 0 : 10)) : 0;
    if (pred && T - now() < MIN && posted != null) {
      if ((pred.kind === 'dip' || pred.kind === 'reopen') && pred.sure && pred.w > posted) why.push({ t: `Posted ${posted}, likely ~${pred.w} by the time you're there`, c: 'w' });
      else if (pred.kind === 'dip' && pred.hi - posted >= 10) why.push({ t: `Dropped from ~${pred.ref}: could be ${pred.lo}–${pred.hi} by then`, c: 'w' });
      else if (pred.w - posted >= 10) why.push({ t: `Climbing: ~${pred.w} when you arrive`, c: 'w' });
      else if (posted - pred.w >= 10) why.push({ t: `Easing: ~${pred.w} when you arrive`, c: 'g' });
    }
  }
  let eff = wait;
  if (c.solo && x?.sr && wait >= 20 && it.k === 'ride') { eff = Math.round(wait * 0.5); why.push({ t: 'Single rider line', c: 'g' }); }
  if (!timed) {
    idle = eff;
    if (eff > c.maxWait) return { over: true, it, wait: eff, posted, walk, pred, drop: dropTime(x, c) };
  }
  const ar = actualRatio(it.id), useAr = !timed && ar && (ar.own || ar.n >= 5), inLine = useAr ? eff * clamp(ar.r, 0.4, 1.3) : eff;
  if (useAr && ar.own && T - now() < MIN && eff >= 15 && Math.abs(1 - ar.r) >= 0.2) why.push({ t: ar.r < 1 ? `Really ~${Math.round(inLine)} min for you` : `Runs long for you (~${Math.round(inLine)} min)`, c: ar.r < 1 ? 'g' : 'w' });
  const total = timed ? (showAt - T) / MIN + it.d : walk + inLine + it.d;
  if (c.deadline && T + total * MIN > c.deadline) return { nofit: true, it };
  if (c.close && (timed ? showAt : T + (walk + eff) * MIN) > c.close) return null;
  const parts = [], counts = [], kc = cat(it);
  for (const p of c.us) {
    const P = c.prefs[p], want = wantFor(it, c, p);
    if (!want) return null;
    if (it.k === 'ride' && it.t > P.thrill) return null;
    const times = c.logsBy[p].filter(l => l.item === it.id).map(l => l.at);
    let nov;
    if (!times.length) nov = it.k === 'ride' || it.k === 'show' ? 1.3 : 1.1;
    else {
      const tau = [48, 18, 6][P.repeat] * HR, kk = want.r === 'love' ? 0.7 : 1.6;
      nov = 1 / (1 + kk * times.reduce((s, t) => s + Math.exp(-Math.max(0, T - t) / tau), 0));
      if (T - Math.max(...times) < 90 * MIN) nov *= 0.35;
    }
    const same = c.logsBy[p].filter(l => T - l.at < 75 * MIN && CAT[l.item] && cat(CAT[l.item]) === kc).length + (c.chainKinds || []).filter(q => q === kc).length;
    parts.push(it.a * want.cw * (RATE[want.r] || 1) * nov / (1 + 0.35 * same));
    counts.push(times.length);
    if (want.r === 'love') why.push({ t: `${p === st.me ? 'Your' : nm(p) + "'s"} favorite`, c: 'g' });
    if (want.r === 'with' && c.us.length > 1) why.push({ t: `${nm(p)} only does this with ${nm(other(p))}`, c: 'g' });
  }
  let s = Math.pow(parts.reduce((a, b) => a * b, 1), 1 / parts.length);
  if (counts.every(n => n === 0)) why.unshift({ t: c.us.length > 1 ? 'New for you both' : 'New for you', c: 'g' });
  else if (counts.some(n => n === 0)) why.unshift({ t: `New for ${c.us[counts.indexOf(0)] === st.me ? 'you' : nm(c.us[counts.indexOf(0)])}`, c: 'g' });
  else why.push({ t: `Done ${Math.max(...counts)}× already`, c: '' });
  s *= 1 / (1 + Math.pow(idle / (Math.min(c.maxWait, 60) * 1.15), 1.6));
  if (x?.fc?.length && wait >= 10 && !timed && !(pred && pred.kind !== 'trend')) {
    const vals = x.fc.map(f => f[1]).filter(v => v > 0), typ = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    const later = x.fc.filter(f => f[0] > T + 30 * MIN && f[0] < T + 4 * HR && (!c.close || f[0] < c.close - HR));
    const lo = later.length ? Math.min(...later.map(f => f[1])) : null, hi = later.length ? Math.max(...later.map(f => f[1])) : null;
    if (typ) {
      const r = wait / typ;
      if (r <= 0.7 && wait >= 15) { s *= 1.3; why.push({ t: 'Shorter than usual', c: 'g' }); }
      else if (r >= 1.3 && lo != null && lo <= wait * 0.65) { s *= 0.75; why.push({ t: `Drops to ~${lo} min by ${fmtT(later.find(f => f[1] === lo)[0])}`, c: 'w' }); }
      else if (hi != null && hi >= wait * 1.5 && hi - wait >= 15) { s *= 1.15; why.push({ t: 'Gets busier later', c: 'g' }); }
    }
  }
  s *= 1 / (1 + walk / c.walkW);
  if (walk <= 4) why.push({ t: 'Right nearby', c: 'g' });
  const w = c.wx;
  if (w) {
    const rs = c.rain, ahead = (T - now()) / MIN;
    if (rs && !(rs.until != null && ahead >= rs.until)) {
      // minutes until rain from when we'd set off, and how long we'd be outdoors
      // rain due during the visit (walk + line + ride), or soon after it
      const rin = rs.in - ahead, visit = walk + (wait || 0) + it.d;
      if (rin <= visit + (it.i ? 10 : 5)) {
        if (it.i && (rin <= 0 || walk <= rin + 2)) { s *= rs.heavy ? 1.45 : 1.35; why.unshift({ t: rin > 0 ? `Inside before the rain (~${Math.round(rin)} min)` : 'Indoors, out of the rain', c: 'g' }); }
        else if (!it.i) { s *= rin > 0 ? 0.65 : rs.heavy ? 0.4 : 0.55; why.unshift({ t: rin > 0 ? `Rain in ~${Math.round(rin)} min` : 'Outdoors in the rain', c: 'w' }); }
      }
    } else if (!rs && w.rain >= 50 && !w.q15ok) { if (it.i) { s *= 1.3; why.push({ t: 'Indoors, rain coming', c: 'g' }); } else s *= 0.75; }
    if (w.temp >= 88 && it.i && c.hour >= 11 && c.hour <= 17) { s *= 1.12; why.push({ t: 'Air-conditioned', c: 'g' }); }
    if (w.temp <= 62 && it.f.includes('w')) { s *= 0.5; why.push({ t: 'Chilly for a splash', c: 'w' }); }
  }
  const h = st.hist[it.id];
  if (h && h.s === 'OPERATING' && now() - h.since < 25 * MIN && h.prev === 'DOWN' && T - now() < MIN && (!pred || pred.w <= c.maxWait)) { s *= 1.3; why.push({ t: 'Just reopened', c: 'g' }); }
  const rf = refurbFor(it.id);
  if (rf) {
    const days = rf.from && rf.to ? (Date.parse(rf.to) - Date.parse(rf.from)) / 864e5 : null;
    const long = rf.permanent || !rf.to || days > 30;
    if (rf.from && rf.from > today() && (rf.from <= tripEnd() || (long && rf.from <= addDays(today(), 60)))) {
      s *= long ? 1.5 : 1.3;
      why.push({ t: rf.permanent ? `Last day ${shortDay(addDays(rf.from, -1))}` : long ? `Closes ${shortDay(rf.from)}${days ? ` for ~${Math.max(1, Math.round(days / 30))} months` : ''}: ride it now` : `Closes ${shortDay(rf.from)} for refurb`, c: 'w' });
    }
    else if (rf.to && rf.to <= today() && rf.to >= addDays(today(), -21)) { s *= 1.2; why.push({ t: 'Fresh from refurbishment', c: 'g' }); }
  } else if (h && h.prev === 'REFURBISHMENT' && now() - h.since < 3 * 24 * HR) { s *= 1.2; why.push({ t: 'Back from refurbishment', c: 'g' }); }
  if (c.restDue && it.k === 'show' && it.i) { s *= 1.35; why.push({ t: 'Sit down in the AC', c: 'g' }); }
  if (it.isNew) { s *= 1.15; why.push({ t: 'New to the parks', c: 'g' }); }
  if (showAt && (it.k === 'spectacular' || it.k === 'parade')) s *= 1.2;
  const A = c.anchor;
  if (A && A.it.id !== it.id && !timed) {
    const ag = goal(A.it), back = it.g && ag ? walkMin(it.g, ag) : 8;
    const slack = (A.at - A.lead * MIN - (T + (total + back) * MIN)) / MIN;
    if (slack < 0) { if (A.more) s *= 0.85; else { s *= 0.5; why.push({ t: `Would miss ${A.it.n} (${fmtT(A.at)})`, c: 'w' }); } }
    else if (slack < 30) { s *= 1.1; why.push({ t: `Back in time for ${A.it.n}`, c: 'g' }); }
  }
  const hm = hmFor(it.id).filter(x => !hmDone(x)).length;
  if (hm) why.push({ t: `${hm} Hidden Mickey${hm > 1 ? 's' : ''} to find here`, c: 'g' });
  return { it, s, wait: eff, posted: timed ? null : posted, pred, walk, total, why, showAt };
}
// A loose path for the next couple of hours: each step starts from where
// the last one ends, so walking time between them counts.
function chain(k, first, c0) {
  const out = [], used = new Set(), kinds = [];
  let pos = c0.pos, t = now(), from = origin(k).n;
  for (let i = 0; i < 4; i++) {
    let r = null;
    if (i === 0) r = first;
    else {
      const c = { ...c0, pos, t, used, chainKinds: kinds };
      c.anchor = anchorShow(k, c);
      for (const it of itemsIn(k)) { const x = score(it, c); if (x && x.s && (!r || x.s > r.s)) r = x; }
    }
    if (!r) break;
    const arrive = t + r.walk * MIN, start = r.showAt || arrive + r.wait * MIN;
    out.push({ r, from, arrive, start, end: start + r.it.d * MIN });
    used.add(r.it.id); kinds.push(cat(r.it));
    t = start + r.it.d * MIN; pos = (r.showAt ? goal(r.it) : r.it.g) || pos; from = r.it.n;
    if (t > now() + 150 * MIN) break;
  }
  return out;
}
function recommend(k, opts = {}) {
  const c = context(k, opts), all = itemsIn(k).map(it => score(it, c)).filter(Boolean);
  return {
    c,
    top: all.filter(r => r.s).sort((a, b) => b.s - a.s),
    later: all.filter(r => r.later).sort((a, b) => a.showAt - b.showAt),
    nofit: all.filter(r => r.nofit),
    over: all.filter(r => r.over && r.it.a >= 3).sort((a, b) => b.it.a - a.it.a || a.wait - b.wait),
  };
}
function outlook() {
  const cur = curPark(), out = {};
  for (const k of PK) {
    const o = openFor(k), c = closeFor(k), r = cur ? route(cur, k) : { min: 0 };
    const arrive = now() + r.min * MIN, left = c ? (c - Math.max(arrive, o || arrive)) / HR : 0;
    let val = 0, avg = null;
    if (c && left > 0.75) {
      const { top } = recommend(k, { pos: PARK[k].gate, noBlock: true, noAnchor: true });
      const t6 = top.slice(0, 6);
      val = t6.length ? t6.reduce((a, b) => a + b.s, 0) / t6.length : 0;
      const heads = itemsIn(k).filter(it => it.a >= 5 && it.k === 'ride').map(it => live(it.id)).filter(x => x && x.s === 'OPERATING' && x.w != null);
      avg = heads.length ? Math.round(heads.reduce((a, x) => a + x.w, 0) / heads.length) : null;
    }
    out[k] = { k, o, c, r, left, val, util: val * Math.min(1, left / 3) * Math.exp(-r.min / 80), avg, h: hours(k) };
  }
  return out;
}
function hopAdvice(O) {
  const cur = curPark();
  if (!cur || !S.trip.hopper) return null;
  const c = O[cur], closing = c.c && c.c - now() < 90 * MIN;
  const best = PK.filter(k => k !== cur && O[k].util > 0).sort((a, b) => O[b].util - O[a].util)[0];
  if (!best) return null;
  const blk = nextBlock(cur);
  if (blk && PK.includes(blk.park) && blk.park !== best && blk.park !== cur) {
    const leave = blk.start.t - (route(best, blk.park).min + 10) * MIN;
    if ((leave - (now() + O[best].r.min * MIN)) / MIN < 75) return null;
  }
  if (closing || O[best].util > c.util * 1.3) return { to: best, from: cur, closing, route: O[best].r };
  return null;
}

// ---------- quests ----------
function questDefs() {
  const m = et(now()).m;
  const base = (st.quests?.quests || []).filter(q => q && q.id && q.t && (!q.season || q.season.includes(m)));
  const extra = [];
  for (const k of PK) for (const it of Object.values(CAT)) if (it.p === k && it.isNew && it.k === 'ride' && !it.f.includes('p')) extra.push({ id: 'new-' + it.id.slice(0, 8), cat: 'rides', t: `New: ${it.n}`, d: 'Just showed up in the live feed', auto: { any: [it.id.slice(0, 8)] } });
  return [...base, ...extra, ...[...S.custom.values()]];
}
function qProgress(q) {
  const a = q.auto;
  if (!a) { const s = S.quests.get(q.id); return { have: s?.done ? 1 : 0, need: 1, done: !!s?.done, who: s?.who || [], manual: true }; }
  const rides = [...S.logs.values()].filter(l => l.type === 'ride' && l.item);
  const finds = [...S.logs.values()].filter(l => l.type === 'food' && l.find);
  const hit = id => rides.filter(l => l.item.startsWith(id));
  let have = 0, need = 1, ws = new Set();
  const add = ls => ls.forEach(l => who(l.who).forEach(w => ws.add(w)));
  if (a.all) { need = a.all.length; for (const id of a.all) { const h = hit(id); if (h.length) { have++; add(h); } } }
  else if (a.any) { const h = a.any.flatMap(hit); have = h.length ? 1 : 0; add(h); }
  else if (a.fourPark) { const by = {}; for (const l of [...S.logs.values()]) if (PK.includes(l.park)) (by[dayOf(l)] ||= new Set()).add(l.park); have = Math.max(0, ...Object.values(by).map(s => s.size)); need = 4; }
  else if (a.before != null) { const h = rides.filter(l => et(l.at).h < a.before); have = h.length ? 1 : 0; add(h); }
  else if (a.after != null) { const h = rides.filter(l => et(l.at).h >= a.after); have = h.length ? 1 : 0; add(h); }
  else if (a.walkon != null) { const h = rides.filter(l => CAT[l.item]?.a >= 5 && CAT[l.item]?.k === 'ride' && typeof l.posted === 'number' && l.posted <= a.walkon); have = h.length ? 1 : 0; add(h); }
  else if (a.beat != null) { const h = rides.filter(l => typeof l.posted === 'number' && typeof l.actual === 'number' && l.posted - l.actual >= a.beat); have = h.length ? 1 : 0; add(h); }
  else if (a.kindCount) { const h = rides.filter(l => CAT[l.item]?.k === a.kindCount[0]); need = a.kindCount[1]; have = Math.min(need, h.length); add(h); }
  else if (a.itemAfter) { const h = hit(a.itemAfter[0]).filter(l => et(l.at).h >= a.itemAfter[1]); have = h.length ? 1 : 0; add(h); }
  else if (a.veganFinds) { need = a.veganFinds; have = Math.min(need, finds.length); add(finds); }
  else if (a.moments) { const h = [...S.logs.values()].filter(l => l.type === 'moment'); need = a.moments; have = Math.min(need, h.length); add(h); }
  else if (a.hm) { const h = [...S.hm.entries()].filter(([, v]) => v.done); need = a.hm; have = Math.min(need, h.length); h.forEach(([, v]) => v.who.forEach(w => ws.add(w))); }
  else if (a.veganParks) { need = a.veganParks; have = new Set(finds.filter(l => PK.includes(l.park)).map(l => l.park)).size; add(finds); }
  return { have: Math.min(have, need), need, done: have >= need, who: [...ws] };
}
function checkQuests() {
  if (!st.trip) return;
  const done = new Set(st.dev.qdone || []);
  const fresh = [];
  for (const q of questDefs()) if (qProgress(q).done && !done.has(q.id)) { done.add(q.id); fresh.push(q); }
  const first = !st.dev.qdone;
  st.dev.qdone = [...done]; save();
  if (!first && fresh.length) setTimeout(() => celebrate(fresh.length > 1 ? `${fresh.length} quests complete!` : 'Quest complete!', fresh.map(q => q.t).join(' · ')), 400);
  checkMilestones();
}
// Big moments get the full fireworks. Each phone celebrates once.
function checkMilestones() {
  if (!st.trip || !S) return;
  const logs = [...S.logs.values()], rides = logs.filter(l => l.type === 'ride');
  const parks = new Set(logs.filter(l => PK.includes(l.park) && l.type === 'ride').map(l => l.park));
  const n = { together: rides.filter(l => who(l.who).length > 1).length, rides: rides.length, moments: logs.filter(l => l.type === 'moment').length, finds: logs.filter(l => l.type === 'food' && l.find).length, hm: [...S.hm.values()].filter(v => v.done).length };
  const list = [
    ['first-together', n.together >= 1, 'Your first ride together!', 'The story of this trip officially begins.'],
    ['hm-1', n.hm >= 1, 'Your first Hidden Mickey!', 'Once you start seeing them, you never stop.'],
    ['hm-10', n.hm >= 10, 'Ten Hidden Mickeys!', 'Your eyes are officially Imagineer-grade.'],
    ['hm-25', n.hm >= 25, 'Twenty-five Hidden Mickeys!', 'Legendary spotting. Ears up!'],
    ['rides-10', n.rides >= 10, '10 adventures!', 'Ten rides and shows in the book. The magic is building.'],
    ['rides-25', n.rides >= 25, '25 adventures!', 'A quarter-century of wonder. Your feet have earned a sit-down show.'],
    ['rides-50', n.rides >= 50, '50 adventures!', 'Fifty! Legends will speak of this trip.'],
    ['rides-100', n.rides >= 100, '100 adventures!', 'One hundred. Truly, completely, magically unstoppable.'],
    ['parks-4', parks.size >= 4, 'All four parks!', 'Castle, sphere, tower and tree: you have seen them all.'],
    ['finds-5', n.finds >= 5, 'Five vegan finds!', 'Plant-powered park explorers.'],
    ['moments-5', n.moments >= 5, 'Five magical moments!', 'Collecting little bits of wonder, together.'],
  ];
  const seen = new Set(st.dev.ms || []), first = !st.dev.ms;
  let show = null;
  for (const [id, ok, t, d] of list) if (ok && !seen.has(id)) { seen.add(id); if (!show) show = [t, d]; }
  st.dev.ms = [...seen]; save();
  if (!first && show) setTimeout(() => celebrate(show[0], show[1]), 700);
}

// ---------- UI shell ----------
const ICON = {
  next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z" fill="currentColor"/></svg>',
  plan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  waits: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/></svg>',
  quests: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
  journal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11M9 8h6"/></svg>',
};
const SV = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const CI = {
  thrill: `<svg ${SV}><path d="M2 18c3 0 4-11 8-11s4 11 7 11 3-5 5-5"/><path d="M2 21h20"/><rect x="7.6" y="3.4" width="5" height="2.8" rx="1" fill="currentColor"/></svg>`,
  ride: `<svg ${SV}><path d="M4 9h13v2.5a6.5 6.5 0 0 1-13 0z"/><path d="M17 10.5h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M3 21h15M8 5.5c0-1 1-1.5 1-2.5M12 5.5c0-1 1-1.5 1-2.5"/></svg>`,
  show: `<svg ${SV}><path d="M3 3h18M4 3v18M20 3v18M2 21h20"/><path d="M4 3c0 6 3 9 6 9.5M20 3c0 6-3 9-6 9.5"/><path d="m12 14 .9 1.8 2 .3-1.4 1.4.3 2-1.8-1-1.8 1 .3-2-1.4-1.4 2-.3z" fill="currentColor" stroke="none"/></svg>`,
  spectacular: `<svg ${SV}><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/></svg>`,
  parade: `<svg ${SV}><circle cx="8.5" cy="8" r="4.5"/><circle cx="16" cy="6.5" r="3.5"/><path d="M8.5 12.5 10 22M16 10l-2.5 12"/></svg>`,
  meet: `<svg ${SV}><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/></svg>`,
  walk: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="6.5" cy="9.5" r="2.2"/><circle cx="10.5" cy="5.5" r="2.2"/><circle cx="15.5" cy="5.8" r="2.2"/><circle cx="19" cy="10" r="2.2"/><path d="M12.5 11c-3 0-6 3.8-6 6.6 0 1.8 1.3 2.9 3 2.9 1.2 0 2-.7 3-.7s1.8.7 3 .7c1.7 0 3-1.1 3-2.9 0-2.8-3-6.6-6-6.6z"/></svg>',
  street: `<svg ${SV}><path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>`,
  leaf: `<svg ${SV}><path d="M5 20c-1-9 5-15 15-15 0 10-6 16-15 15z"/><path d="M5 20 14 11"/></svg>`,
  pen: `<svg ${SV}><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>`,
  clock: `<svg ${SV}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  moon: `<svg ${SV}><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>`,
  pin: `<svg ${SV}><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>`,
  rain: `<svg ${SV}><path d="M7 15a4 4 0 0 1-.6-8 5.5 5.5 0 0 1 10.6 1.5A3.5 3.5 0 0 1 17 15z"/><path d="M8 18l-1 2M12 18l-1 2M16 18l-1 2"/></svg>`,
  bell: `<svg ${SV}><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 21h4"/></svg>`,
  sparkle: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2c.6 4.6 2.4 7.4 7 8-4.6.6-6.4 3.4-7 8-.6-4.6-2.4-7.4-7-8 4.6-.6 6.4-3.4 7-8z"/><path d="M19 15c.3 2 1 3 3 3.3-2 .3-2.7 1.3-3 3.3-.3-2-1-3-3-3.3 2-.3 2.7-1.3 3-3.3z"/></svg>',
  wand: `<svg ${SV}><path d="M4 20 14.5 9.5"/><path d="M17 2.5l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z" fill="currentColor" stroke="none"/><path d="M20.5 12l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5z" fill="currentColor" stroke="none"/><path d="M10.5 3l.4 1.1 1.1.4-1.1.4-.4 1.1-.4-1.1L9 4.5l1.1-.4z" fill="currentColor" stroke="none"/></svg>`,
  steps: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 3c1.7 0 2.7 1.9 2.7 4.4S9.7 11.5 8 11.5 5.3 10 5.3 7.4 6.3 3 8 3zM5.6 13.2h4.8l-.4 3a2.4 2.4 0 0 1-4 0zM16 7.5c1.7 0 2.7 1.9 2.7 4.4S17.7 16 16 16s-2.7-1.5-2.7-4.1 1-4.4 2.7-4.4zM13.6 17.7h4.8l-.4 2.2a2.4 2.4 0 0 1-4 0z"/></svg>',
  ears: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="14.5" r="6.5"/><circle cx="5.2" cy="6.2" r="4.2"/><circle cx="18.8" cy="6.2" r="4.2"/></svg>',
  chart: `<svg ${SV}><path d="M3 20h18"/><path d="M6 16l4-5 3 3 5-7"/></svg>`,
};
const catIcon = it => CI[cat(it)] || CI.ride;
const n1 = v => Math.round(v * 10) / 10;
const sparkleAt = (x, y, s, col = '#fff') => `<path d="M${x} ${n1(y - s)}q${n1(s * .18)} ${n1(s * .82)} ${s} ${s}q-${n1(s * .82)} ${n1(s * .18)}-${s} ${s}q-${n1(s * .18)}-${n1(s * .82)}-${s}-${s}q${n1(s * .82)}-${n1(s * .18)} ${s}-${s}z" fill="${col}"/>`;
function burst(cx, cy, r, col, cls = '') {
  let s = `<g class="burst ${cls}" stroke="${col}" stroke-width="2" stroke-linecap="round">`;
  for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5; s += `<line x1="${n1(cx + Math.cos(a) * r * .35)}" y1="${n1(cy + Math.sin(a) * r * .35)}" x2="${n1(cx + Math.cos(a) * r)}" y2="${n1(cy + Math.sin(a) * r)}"/>`; }
  return s + `<circle cx="${cx}" cy="${cy}" r="1.8" fill="${col}" stroke="none"/></g>`;
}
const castleShape = fill => `<g fill="${fill}"><rect x="58" y="92" width="84" height="58" rx="2"/><rect x="46" y="78" width="18" height="72"/><path d="M44 80 55 46 66 80z"/><rect x="136" y="78" width="18" height="72"/><path d="M134 80 145 46 156 80z"/><rect x="68" y="70" width="16" height="40"/><path d="M66 72 76 46 86 72z"/><rect x="116" y="70" width="16" height="40"/><path d="M114 72 124 46 134 72z"/><rect x="86" y="52" width="28" height="98"/><path d="M83 54 100 10 117 54z"/></g><g fill="#ff9ccf"><path d="M100 10V1l9 4z"/><path d="M55 46v-8l7 3z"/><path d="M145 46v-8l7 3z"/></g><path d="M91 150v-20a9 9 0 0 1 18 0v20z" fill="#2b1150" fill-opacity=".35"/><g fill="#2b1150" fill-opacity=".22"><rect x="95" y="66" width="10" height="14" rx="5"/><rect x="72" y="84" width="8" height="10" rx="4"/><rect x="120" y="84" width="8" height="10" rx="4"/></g>`;
let sceneN = 0;
function lattice(cx, cy, r) {
  let s = '';
  for (const ang of [0, 60, 120]) {
    const a = ang * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a);
    for (let i = -5; i <= 5; i++) { const ox = cx - dy * i * 9, oy = cy + dx * i * 9; s += `<line x1="${n1(ox - dx * r)}" y1="${n1(oy - dy * r)}" x2="${n1(ox + dx * r)}" y2="${n1(oy + dy * r)}"/>`; }
  }
  return s;
}
const SCENE = {
  mk: (cls = 'scene') => `<svg class="${cls}" viewBox="0 0 200 150" aria-hidden="true">${burst(36, 32, 18, '#ffe9a8', 'b1')}${burst(168, 24, 14, '#ffd1ec', 'b2')}${sparkleAt(124, 14, 5)}${sparkleAt(16, 74, 4)}${castleShape('#fff')}</svg>`,
  ep: (cls = 'scene') => { const id = 'sph' + (++sceneN); return `<svg class="${cls}" viewBox="0 0 200 150" aria-hidden="true"><defs><clipPath id="${id}"><circle cx="110" cy="66" r="46"/></clipPath></defs>${sparkleAt(30, 24, 5)}${sparkleAt(182, 46, 4)}${burst(172, 18, 12, '#cfe8ff', 'b2')}<circle cx="110" cy="66" r="46" fill="#fff"/><g clip-path="url(#${id})" stroke="#6a6cf6" stroke-opacity=".3" stroke-width="1.2">${lattice(110, 66, 50)}</g><g fill="#fff"><path d="M92 106 84 150h7l8-40z"/><path d="M128 106l8 44h-7l-8-40z"/><path d="M107 111h6l1 39h-8z"/></g><g fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"><path d="M14 150c4-30 14-38 24-38s14 14 16 38"/><path d="M26 150c2-18 8-24 13-24s9 8 10 24"/><path d="M158 150c3-26 10-32 17-32s11 12 13 32"/></g></svg>`; },
  hs: (cls = 'scene') => `<svg class="${cls}" viewBox="0 0 200 150" aria-hidden="true"><g fill="#fff" fill-opacity=".35"><path d="M104 64 34 0h22z"/><path d="M114 64 180 0h-22z"/></g>${sparkleAt(28, 34, 4)}${sparkleAt(186, 74, 4)}<g fill="#fff"><rect x="98" y="38" width="22" height="112"/><rect x="93" y="62" width="32" height="88"/><rect x="86" y="88" width="46" height="62"/><path d="M98 38h22l-11-18z"/><rect x="107.5" y="6" width="3" height="16"/><rect x="38" y="112" width="48" height="38"/><rect x="132" y="104" width="34" height="46"/></g><g fill="#741446" fill-opacity=".28"><rect x="104" y="48" width="10" height="8" rx="4"/><rect x="99" y="72" width="8" height="8" rx="2"/><rect x="111" y="72" width="8" height="8" rx="2"/><rect x="46" y="122" width="10" height="10" rx="2"/><rect x="64" y="122" width="10" height="10" rx="2"/></g><path d="M176 150c-1-20 1-36-3-54" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round"/><g fill="#fff"><path d="M173 96c-10-7-22-5-29 3 9-2 19-2 29-3z"/><path d="M173 96c4-10 15-14 25-11-8 2-17 6-25 11z"/><path d="M173 96c-4-10-2-20 6-26-2 8-4 18-6 26z"/><path d="M173 96c10-2 19 4 23 12-8-4-15-8-23-12z"/></g></svg>`,
  ak: (cls = 'scene') => `<svg class="${cls}" viewBox="0 0 200 150" aria-hidden="true">${sparkleAt(26, 22, 4)}<g fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"><path d="M26 54q5-5 10 0q5-5 10 0"/><path d="M56 36q4-4 8 0q4-4 8 0"/><path d="M168 30q4-4 8 0q4-4 8 0"/></g><g fill="#fff"><path d="M98 150c4-20 6-40 4-62h16c-2 22 0 42 6 62z"/><path d="M82 150c10-6 16-10 22-20l4 20zM138 150c-10-6-16-10-22-20l-4 20z"/><path d="M104 94c-10-8-22-12-34-12l2 6c10 0 20 4 30 12zM116 94c10-8 22-12 34-12l-2 6c-10 0-20 4-30 12z"/><circle cx="70" cy="70" r="18"/><circle cx="96" cy="56" r="24"/><circle cx="126" cy="58" r="22"/><circle cx="150" cy="72" r="16"/><circle cx="110" cy="74" r="18"/><circle cx="84" cy="80" r="14"/></g><g fill="none" stroke="#0f4a35" stroke-opacity=".28" stroke-width="1.6" stroke-linecap="round"><path d="M104 140c0-10 4-14 8-14s6 4 4 8"/><path d="M107 112c2-6 6-8 9-6"/><path d="M90 60c4-4 10-4 12 0"/><path d="M120 54c3-3 8-2 9 2"/></g></svg>`,
};
const scene = (k, cls) => SCENE[k] ? SCENE[k](cls) : '';
const twinkles = () => [[14, 18, 0], [62, 10, 1.1], [30, 70, 2.1]].map(([r, t, d]) => `<svg class="tw2" style="right:${r}%;top:${t}%;animation-delay:${d}s" viewBox="0 0 20 20" aria-hidden="true">${sparkleAt(10, 10, 9)}</svg>`).join('');
const clock = ms => fmtT(ms).replace(/ (AM|PM)/, '');
const walkTxt = w => `${Math.max(1, Math.round(w))} min walk`;
const waitNum = (w, mw) => `<span class="wt ${w <= Math.min(15, mw / 2) ? 'lo' : w > mw ? 'hi' : ''}">${Math.round(w)}<small>min</small></span>`;
const isPlanned = (id, at) => [...S.plans.values()].some(p => p.item === id && p.date === et(at || now()).date);
const planBtn = (id, at, opens) => isPlanned(id, at) ? '<span class="badge ok">Planned</span>' : `<button class="btn s" data-a="addplan" data-id="${id}" ${at ? `data-at="${at}"` : ''} ${opens ? 'data-opens="1"' : ''}>Plan it</button>`;
const qstar = on => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3l-5.9 3.2 1.2-6.5-4.8-4.6 6.6-.9z" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
const LOGO = '<svg viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset=".5" stop-color="#ffcf5a"/><stop offset="1" stop-color="#ff9f43"/></linearGradient></defs><circle cx="20" cy="20" r="18" fill="url(#lg)"/><circle cx="20" cy="20" r="13.5" fill="#3b1a6e"/><g fill="#fff" opacity=".7"><circle cx="13" cy="14" r=".9"/><circle cx="27" cy="25" r=".8"/><circle cx="25" cy="12" r=".6"/></g><g class="needle"><path d="M20 7.5 23.5 20h-7z" fill="#ff5fa2"/><path d="M20 32.5 16.5 20h7z" fill="#fff"/></g><circle cx="20" cy="20" r="2.4" fill="#ffcf5a"/><path d="M34 1.5l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9z" fill="#fff"/></svg>';
const TABS = [['next', 'Next'], ['plan', 'Plan'], ['waits', 'Waits'], ['quests', 'Quests'], ['journal', 'Journal']];
const pdot = k => `<i class="pd" style="background:${PARK[k]?.c || '#b05cf6'}"></i>`;
const pdots = list => `<span class="dots">${who(list).map(w => `<i style="background:var(--${w})" title="${esc(nm(w))}"></i>`).join('')}</span>`;
const avatar = p => `<span class="dot" style="background:var(--${p})">${esc((nm(p)[0] || '?').toUpperCase())}</span>`;

function spin() { const l = $('.logo'); if (!l) return; l.classList.remove('spin'); void l.offsetWidth; l.classList.add('spin'); }
function renderStatus() {
  const el = $('#status');
  if (!el) return;
  const age = st.liveAt ? (now() - st.liveAt) / MIN : 999;
  const lc = liveErr && age > 10 ? 'off' : age > 10 ? 'stale' : '';
  const sync = { live: 'Synced', ok: 'Synced', retry: 'Reconnecting', offline: 'Offline', limit: 'Sync busy', off: 'Not synced', connecting: 'Connecting' }[syncState] || 'Sync';
  const w = wxNow();
  el.innerHTML = `${w ? `<span>${Math.round(w.temp)}°${w.rain >= 30 ? ` · ${w.rain}% rain` : ''}</span>` : ''}<span><i class="live ${lc}"></i>${st.liveAt ? (age < 1 ? 'Live now' : `Live ${Math.round(age)}m`) : 'Loading'}</span><span>${esc(sync)}${st.outbox.length ? ` (${st.outbox.length})` : ''}</span>`;
}

let moreIdeas = false, spotOpen = null;
let heroPick = null; // a "pixie dust" pick that stays on top for a few minutes
function render() {
  if (!S) fold();
  paintSky();
  const app = $('#app');
  if (!st.trip || !st.me) { if (!app.dataset.onb) renderWelcome(); return; }
  delete app.dataset.onb;
  const ae = document.activeElement;
  if (ae && app.contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName) && app.querySelector('header')) { renderStatus(); return; }
  const cur = curPark(), tab = st.dev.tab, mw = maxWaitFor(us());
  app.innerHTML = `
  <header><div class="wrap">
    <div class="hd"><div class="logo">${LOGO}<b>Park Compass</b></div>
      <button class="chip park" data-a="parkpick">${cur ? pdot(cur) + esc(PARK[cur].name) : 'Where are you?'} ▾</button><div class="sp"></div>
      <button class="me" data-a="settings" aria-label="Settings">${avatar(st.me)}<span>${esc(nm(st.me))}</span></button></div>
    <div class="ctx">
      <div class="seg" role="group" aria-label="Together or solo">
        <button data-a="mode" data-v="together" aria-pressed="${st.dev.mode === 'together'}">Together</button>
        <button data-a="mode" data-v="solo" aria-pressed="${st.dev.mode === 'solo'}">Just me</button></div>
      <button class="chip" data-a="maxwait" aria-label="Longest wait">${CI.clock}${mw >= 999 ? 'Any wait' : `${mw} min max`}</button>
    </div>
    <div class="stat" id="status"></div></div></header>
  <main><div class="wrap" id="view">${({ next: viewNext, plan: viewPlan, waits: viewWaits, quests: viewQuests, journal: viewJournal }[tab] || viewNext)()}</div></main>
  <nav class="tabs" aria-label="Sections"><div class="wrap">${TABS.map(([k, l]) => `<button data-a="tab" data-v="${k}" ${tab === k ? 'aria-current="page"' : ''}>${ICON[k]}${l}</button>`).join('')}</div></nav>`;
  renderStatus();
  tick();
}
function paintSky() {
  const sky = $('#sky');
  if (!sky || sky.dataset.done) return;
  sky.dataset.done = '1';
  let h = '';
  for (let i = 0; i < 70; i++) { const sz = 1.5 + Math.random() * 2; h += `<i class="star" style="left:${(Math.random() * 100).toFixed(1)}%;top:${(Math.random() * 80).toFixed(1)}%;width:${sz.toFixed(1)}px;height:${sz.toFixed(1)}px;animation-delay:${(Math.random() * 3.2).toFixed(2)}s;animation-duration:${(2.4 + Math.random() * 2.4).toFixed(1)}s"></i>`; }
  for (let i = 0; i < 4; i++) h += `<i class="cloud" style="top:${6 + i * 21}%;animation-duration:${70 + i * 30}s;animation-delay:-${i * 23}s;opacity:${(0.45 + 0.12 * i).toFixed(2)}"></i>`;
  sky.innerHTML = h;
}
function greet() {
  const h = et(now()).h, list = us();
  const part = h < 4 ? 'Still up' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return `<p class="hello">${part}, ${esc(list.map(nm).join(' & '))}</p>`;
}

// ---------- Next ----------
function viewNext() {
  const cur = curPark(), list = us(), w = where();
  let h = greet() + alertsHtml(cur);
  if (!cur) {
    h += `<section><div class="sh"><h2>${w && !w.today ? 'A brand new day! Which park?' : 'Where are you?'}</h2></div>${parkButtons()}${gpsOffer()}</section>`;
    h += momentHtml(null) + outlookHtml();
    return h;
  }
  const lineP = list.map(p => S.line[p]).find(Boolean);
  const R = recommend(cur);
  let top = null;
  if (lineP && CAT[lineP.item]) h += lineCard(lineP);
  else {
    const pick = heroPick && heroPick.until > now() ? R.top.find(r => r.it.id === heroPick.id) : null;
    top = pick || R.top[0];
    const blk = R.c.block;
    if (blk && blk.leaveBy - now() < 20 * MIN) h += blockCard(blk, cur);
    else if (top) h += heroCard(top, R, !!pick) + trailHtml(chain(cur, top, R.c), R.c);
    else h += emptyHero(R);
  }
  h += skipAsk(list);
  const vw = viewCard(cur, R.c);
  if (vw.soon) h += vw.h;
  h += momentHtml(cur);
  if (!lineP) {
    const rest = R.top.filter(r => r !== top), n = moreIdeas ? 6 : 3;
    if (rest.length) h += `<section><div class="sh"><h2>Also magical right now</h2><button class="btn s wand" data-a="pixie">${CI.wand}Pixie dust pick</button></div><div class="list">${rest.slice(0, n).map(recRow).join('')}</div>${rest.length > n ? `<button class="more" data-a="moreideas">More ideas</button>` : ''}</section>`;
  }
  if (!vw.soon) h += vw.h;
  if (R.later.length) h += showsSoon(R);
  if (R.over.length) h += `<section><div class="sh"><h2>Worth the wait later</h2><small>Over your ${R.c.maxWait} min max now</small></div><div class="list">${R.over.slice(0, 3).map(r => overRow(r, R.c.maxWait)).join('')}</div></section>`;
  // the park outlook only when it has something to say: a better park, or closing time
  const cl = closeFor(cur);
  if (hopAdvice(outlook()) || (cl && cl - now() < 2 * HR)) h += outlookHtml();
  return h;
}
// Where to watch the next fireworks or parade, and when to go claim the spot.
function viewCard(k, c) {
  const n = now(), t0 = etMs(today(), '00:00');
  let best = null;
  for (const v of Array.isArray(st.view?.list) ? st.view.list : []) {
    const it = v && v.p === k && byPre(v.show);
    if (!it || it.a <= 0) continue;
    const x = live(it.id);
    if (!x || x.s !== 'OPERATING' || c.us.some(p => !wantFor(it, c, p))) continue;
    if (c.us.every(p => c.logsBy[p].some(l => l.item === it.id && l.at >= t0))) continue;
    const at = shows(x).map(s => s[0]).filter(t => t > n + 5 * MIN && t - n < 5 * HR && (!c.close || t <= c.close)).sort((a, b) => a - b)[0];
    if (at && (!best || at < best.at)) best = { v, it, at };
  }
  if (!best) return { h: '' };
  const { v, it, at } = best, sp = spotFor(it), cr = sp.cr;
  const rows = v.spots.map((s, i) => {
    const g = byPre(s.near)?.g, wk = g ? walkMin(c.pos, g) : 8, by = at - sp.claim(s) * MIN;
    return { s, i, wk, by, leave: by - wk * MIN };
  });
  const mine = sp.i != null ? rows[sp.i] : null, open = !mine || spotOpen === v.show;
  const busy = cr ? (cr.f >= 0.67 ? 'expect a busy night' : cr.f <= 0.33 ? 'looks like a quieter night' : 'expect a fair crowd') : null;
  const timeTxt = r => r.by <= n ? 'Fills up already: go now if you want it' : r.leave <= n + MIN ? `Be there by ${fmtT(r.by)}: leave now` : `Be there by ${fmtT(r.by)} · leave ${fmtT(r.leave)}`;
  const row = r => `<div class="spot${r === mine ? ' on' : ''}"><div><b>${esc(r.s.name)}</b><small>${timeTxt(r)} · ${walkTxt(r.wk)}</small><p>${esc(r.s.view)}</p></div>
    ${r === mine ? '<span class="tag g">Your spot</span>' : `<button class="btn s" data-a="spot" data-v="${v.show}" data-i="${r.i}">Watch here</button>`}</div>`;
  const soon = mine ? mine.leave - n < 45 * MIN : rows.some(r => r.leave > n && r.leave - n < 45 * MIN);
  const h = `<section><div class="sh"><h2>Where to watch</h2><small>${esc(it.n)} · ${fmtT(at)}</small></div><div class="spots">
    ${mine ? `<div class="mine"><div class="kick">${CI.pin}Your spot</div><b>${esc(mine.s.name)}</b><p class="big">${timeTxt(mine)} (${walkTxt(mine.wk)})</p><p>${esc(mine.s.where)}</p>${mine.s.exit ? `<p class="exit">After: ${esc(mine.s.exit)}</p>` : ''}
      <div class="acts"><button class="btn s" data-a="spotopen" data-v="${open ? '' : v.show}">${open ? 'Hide other spots' : 'Other spots'}</button></div></div>` : ''}
    ${open ? rows.filter(r => r !== mine).map(row).join('') : ''}
    <p class="help">${busy ? `Big rides are averaging ~${cr.m} min, so ${busy}: times are set for that.` : 'Times assume a fairly busy night.'}</p>
    <details class="tips"><summary>Tips from fan guides</summary><p>${v.route ? esc(v.route.replace(/\.*$/, '')) + '. ' : ''}${esc(v.tips)} Claim times are typical guidance, not guarantees.</p></details></div></section>`;
  return { h, soon };
}
// After three "Not now"s on the same thing, ask whether it should be a veto.
function skipAsk(list) {
  let best = null;
  for (const p of list) for (const [id, n] of Object.entries(S.skipN[p])) {
    if (n >= 3 && CAT[id] && !S.rate[p][id] && (!best || n > best.n)) best = { id, n };
  }
  if (!best) return '';
  const it = CAT[best.id], who2 = list.filter(p => (S.skipN[p][best.id] || 0) >= 3 && !S.rate[p][best.id]);
  const btns = who2.map(p => `<button class="btn s" data-a="skipveto" data-id="${best.id}" data-p="${p}">${who2.length > 1 ? `${esc(nm(p))} only` : 'Stop suggesting it'}</button>`);
  if (who2.length > 1) btns.unshift(`<button class="btn s p" data-a="skipveto" data-id="${best.id}" data-p="${who2.join(',')}">Neither of us</button>`);
  return `<div class="alert info ask"><div class="ai">${CI.sparkle}</div><div><b>${usName(who2) === 'you' ? 'You' : esc(usName(who2)).replace(/^./, m => m.toUpperCase())} skipped ${esc(it.n)} ${best.n} times</b><p>Should I stop suggesting it? You can undo this on its page anytime.</p>
    <div class="acts">${btns.join('')}<button class="btn s" data-a="skipkeep" data-id="${best.id}">Keep suggesting</button></div></div></div>`;
}
function emptyHero(R) {
  const c = R.c, blk = c.block;
  if (R.nofit.length && blk) return `<div class="empty"><b>Almost time!</b>Nothing fits before ${esc(blk.title)}. Head over a little early and soak in the atmosphere.</div>`;
  if (R.over.length && c.maxWait < 999) {
    const nx = [45, 60, 90, 999].find(v => v > c.maxWait);
    return `<div class="empty"><b>The lines are long right now</b>Everything good is over your ${c.maxWait} min max. Catch a show below, or stretch it a little.<div class="acts" style="justify-content:center;margin-top:12px"><button class="btn p" data-a="setmax" data-v="${nx}">Allow ${nx >= 999 ? 'any wait' : nx + ' min'}</button></div></div>`;
  }
  return '<div class="empty"><b>A quiet moment</b>Nothing open fits right now. Peek at the park outlook below.</div>';
}
function gpsOffer() {
  return !st.dev.gps && navigator.geolocation ? `<p class="help" style="margin-top:10px"><button class="linkish" data-a="gps">Use my location</button> to find the park and time walks from where you stand.</p>` : '';
}
function parkButtons() {
  return `<div class="parks">${PK.map(k => { const o = openFor(k), c = closeFor(k), hp = hours(k); return `<button class="pcard" style="${pstyle(k)}" data-a="setpark" data-k="${k}">${scene(k, 'mini')}<div class="pn">${esc(PARK[k].name)}</div><div class="pm">${o ? `${fmtT(o)} – ${fmtT(c)}` : 'Hours loading'}${hp.party ? `<br>${esc(partyName(k))} ${fmtT(hp.party.o)}` : ''}</div></button>`; }).join('')}</div>`;
}
function whyHtml(why) { return why.slice(0, 5).map(x => `<span class="${x.c}">${esc(x.t)}</span>`).join(''); }
function heroCard(r, R, pix) {
  const it = r.it, show = !!r.showAt, o = origin(it.p);
  const leave = show ? r.showAt - (r.walk + earlyFor(it)) * MIN : null;
  const kick = pix ? `${CI.wand}Pixie dust pick` : show ? `${CI.show}Showtime for ${esc(usName(R.c.us))}` : `${CI.sparkle}Next up for ${esc(usName(R.c.us))}`;
  const pr = r.pred, moved = pr && r.posted != null && Math.abs(pr.w - r.posted) >= 5;
  const nums = show
    ? [[clock(r.showAt), 'showtime'], [Math.max(1, Math.round(r.walk)), 'min walk'], [leave <= now() + MIN ? 'Now' : clock(leave), 'leave by']]
    : [[Math.round(r.wait), r.wait === 0 ? 'walk right on' : moved ? `min when you get there (${r.posted} now)` : 'min wait'], [Math.max(1, Math.round(r.walk)), 'min walk'], [clock(now() + r.total * MIN), 'done by']];
  return `<div class="hero" style="${pstyle(it.p)}">${scene(it.p)}${twinkles()}
    <div class="kick">${kick}</div>
    <h1>${esc(it.n)}</h1>
    <div class="land">${esc(it.l || PARK[it.p].name)} · ${Math.max(1, Math.round(r.walk))} min from ${esc(o.n)}</div>
    <div class="nums">${nums.map(([b, s]) => `<div class="num"><b>${b}</b><span>${s}</span></div>`).join('')}</div>
    <div class="why">${whyHtml(r.why)}</div>
    ${it.x ? `<p class="fun">${esc(it.x)}</p>` : ''}
    <div class="acts">
      ${show ? '' : `<button class="btn w" data-a="inline" data-id="${it.id}">We're in line</button>`}
      <button class="btn p" data-a="done" data-id="${it.id}" data-w="${r.posted ?? ''}">${show ? 'We saw it!' : 'Done it!'}</button>
      <button class="btn g" data-a="notnow" data-id="${it.id}">Not now</button>
      <button class="btn g" data-a="detail" data-id="${it.id}">More</button>
    </div></div>`;
}
function trailHtml(steps, c) {
  if (steps.length < 2) return '';
  let h = '';
  for (const s of steps) {
    const it = s.r.it, sp = s.r.showAt && spotFor(it);
    const meta = [walkTxt(s.r.walk), s.r.showAt ? `be ${sp?.spot ? 'at ' + esc(sp.spot.name) : 'there'} by ${fmtT(s.r.showAt - earlyFor(it) * MIN)}` : s.r.wait >= 1 ? `~${Math.round(s.r.wait)} min line` : 'walk right on', `${it.d} min`];
    h += `<li class="stop" style="${pstyle(it.p)}"><span class="tm">${fmtT(s.r.showAt || s.arrive)}</span><span><b>${esc(it.n)}</b><small>${meta.join(' · ')}</small></span></li>`;
  }
  const b = c.block, end = steps[steps.length - 1].end;
  if (b && b.leaveBy < end + 90 * MIN) h += `<li class="leg">${CI.clock}Then off to ${esc(b.title)}: leave by ${fmtT(b.leaveBy)}</li>`;
  return `<section><div class="sh"><h2>Your next couple of hours</h2><small>Re-plans as waits change</small></div><div class="trail-card"><ol class="trail">${h}</ol></div></section>`;
}
function showsSoon(R) {
  const A = R.c.anchor;
  return `<section><div class="sh"><h2>Showtimes coming up</h2><small>Walk included</small></div>${A ? `<p class="help" style="margin:-4px 0 10px">Saving room for <b>${esc(A.it.n)}</b> at ${fmtT(A.at)}. I'll keep suggestions that get you back in time.</p>` : ''}<div class="list">${R.later.slice(0, 3).map(laterRow).join('')}</div>${R.later.length > 3 ? `<button class="more" data-a="allshows">All showtimes</button>` : ''}</section>`;
}
function overRow(r, mw) {
  const it = r.it;
  return `<button class="row" data-a="detail" data-id="${it.id}" style="${pstyle(it.p)}"><span class="ic">${catIcon(it)}</span><span class="t">${esc(it.n)}</span><span class="r">${waitNum(r.wait, mw)}</span><span class="m">${r.pred && r.posted != null && r.pred.w !== r.posted ? `Posted ${r.posted}, ~${r.pred.w} by arrival · ` : ''}${r.drop ? `Usually under ${mw} by ${fmtT(r.drop)}` : 'Busy for the rest of today'}</span></button>`;
}
function recRow(r) {
  const it = r.it, mw = maxWaitFor(us());
  return `<button class="row" data-a="detail" data-id="${it.id}" style="${pstyle(it.p)}"><span class="ic">${catIcon(it)}</span>
    <span class="t">${esc(it.n)}</span>
    <span class="r">${r.showAt ? `<span class="wt">${clock(r.showAt)}<small>showtime</small></span>` : waitNum(r.wait, mw)}</span>
    <span class="m">${esc(it.l || '')}${it.l ? ' · ' : ''}${walkTxt(r.walk)}<span class="tags">${r.why.slice(0, 1).map(x => `<span class="tag ${x.c}">${esc(x.t)}</span>`).join('')}</span></span></button>`;
}
function laterRow(r) {
  const it = r.it;
  return `<div class="row" style="${pstyle(it.p)}"><span class="ic">${catIcon(it)}</span><span class="t">${esc(it.n)}</span><span class="r">${planBtn(it.id, r.showAt)}</span><span class="m"><b>${fmtT(r.showAt)}</b> · leave by ${fmtT(r.leaveBy)} · ${walkTxt(r.walk)}</span></div>`;
}
function lineCard(l) {
  const it = CAT[l.item], x = live(l.item);
  const hm = hmFor(it.id);
  return `<div class="hero" style="${pstyle(it.p)}">${scene(it.p)}${twinkles()}
    <div class="kick">${CI.clock}${l.who.length > 1 ? 'You two are' : `${l.who[0] === st.me ? 'You are' : esc(nm(l.who[0])) + ' is'}`} in line</div>
    <h1>${esc(it.n)}</h1>
    <div class="nums"><div class="num"><b data-since="${l.t}">0:00</b><span>in line so far</span></div>${x?.w != null ? `<div class="num"><b>${x.w}</b><span>posted now</span></div>` : ''}</div>
    ${hm.length ? `<div class="why"><span class="g">${hm.filter(hmDone).length}/${hm.length} Hidden Mickeys found here</span></div>` : ''}
    ${it.x ? `<p class="fun">${esc(it.x)}</p>` : ''}
    <div class="acts"><button class="btn p" data-a="done" data-id="${it.id}" data-line="${l.t}">We rode it!</button>${hm.length ? `<button class="btn w" data-a="hmsheet" data-id="${it.id}">${CI.ears}Hunt Mickeys</button>` : ''}<button class="btn g" data-a="unline">We left the line</button></div></div>`;
}
function blockCard(b, cur) {
  const late = b.leaveBy < now(), r = b.route, k = PK.includes(b.park) ? b.park : null;
  return `<div class="hero" style="${k ? pstyle(k) : ''}">${k ? scene(k) : ''}${twinkles()}
    <div class="kick">${CI.clock}${late ? 'Time to go!' : `Leave by ${fmtT(b.leaveBy)}`}</div>
    <h1>${esc(b.title)}</h1>
    <div class="land">${esc(PARK[b.park]?.name || '')} · ${fmtT(b.start.t)}${b.start.src === 'usual' ? ' (usual time)' : ''}</div>
    ${r && r.min ? `<div class="why"><span class="w">${esc(r.label)} · ~${r.min} min</span>${r.note ? `<span>${esc(r.note)}</span>` : ''}</div>` : `<div class="why"><span>${walkTxt(b.travel)}</span></div>`}
    <div class="acts">${b.park !== cur && k ? `<button class="btn w" data-a="arrive" data-k="${b.park}">We're at ${esc(PARK[b.park].short)}</button>` : ''}${b.item ? `<button class="btn p" data-a="done" data-id="${b.item}">Done it!</button>` : ''}<button class="btn g" data-a="editplan" data-id="${b.id}">Edit plan</button></div></div>`;
}
function alertsHtml(cur) {
  const a = [], list = us();
  const gp = gpsPark();
  if (gp && gp !== cur && !(st.dev.gpsNo > now())) a.push({ c: 'info', i: 'pin', b: `Looks like you're at ${PARK[gp].name}`, p: 'Your location says so.', acts: `<button class="btn s p" data-a="setpark" data-k="${gp}">Yes, we're here</button><button class="btn s" data-a="gpsno">Not now</button>` });
  if (cur) {
    const hp = hours(cur), c = closeFor(cur);
    if (hp.party && !(S.trip.partyAsked || {})[partyKey(cur)]) a.push({ c: 'warn', i: 'moon', b: `${PARK[cur].short} has ${partyName(cur)} tonight, ${fmtT(hp.party.o)} to ${fmtT(hp.party.c)}`, p: `Regular guests leave by ${fmtT(hp.op.c)}. Do you two have party tickets?`, acts: `<button class="btn s" data-a="party" data-k="${cur}" data-v="1">We have tickets</button><button class="btn s" data-a="party" data-k="${cur}" data-v="0">No tickets</button>` });
    if (c && c - now() < 90 * MIN && c > now()) {
      const O = outlook(), hop = hopAdvice(O);
      a.push({ c: 'bad', i: 'moon', b: `${PARK[cur].name} closes at ${fmtT(c)}${hp.party && !hasParty(cur) ? ` for ${partyName(cur)}` : ''}`, p: hop ? `Next best: ${PARK[hop.to].name}, ${hop.route.min} min by ${hop.route.label.toLowerCase()}. ${hop.route.note}` : S.trip.hopper ? '' : 'Add Park Hopper in settings if you have it, and I will suggest where to go next.' });
    }
  }
  const blk = nextBlock(cur, list);
  if (blk && blk.leaveBy - now() >= 20 * MIN && blk.start.t - now() < 6 * HR) a.push({ c: 'info', i: 'clock', b: `${blk.title} at ${fmtT(blk.start.t)}${blk.start.src === 'usual' ? ' (usual time)' : ''}`, p: `${PK.includes(blk.park) ? PARK[blk.park].name + ' · ' : ''}leave by ${fmtT(blk.leaveBy)}${blk.route?.min ? ` · ${blk.route.label} ~${blk.route.min} min` : ''}. I'll only suggest things that finish in time.` });
  const fresh = reopened.filter(id => CAT[id] && (!cur || CAT[id].p === cur) && st.hist[id]?.s === 'OPERATING' && now() - st.hist[id].since < 25 * MIN);
  for (const id of [...new Set(fresh)].slice(0, 2)) {
    const x = live(id), pr = predictWait(id, x, CAT[id].g && cur ? walkMin(position(cur), CAT[id].g) : 10);
    a.push({ c: 'good', i: 'sparkle', b: `${CAT[id].n} just reopened`, p: `Posted ${x?.w ?? '?'} min.${pr && pr.kind === 'reopen' ? ` Past reopenings put it at ${pr.lo}–${pr.hi} min by the time you'd get there (${pr.n} measured).` : ''}`, acts: `<button class="btn s" data-a="detail" data-id="${id}">Look</button>` });
  }
  if (st.dev.mode === 'solo') { const o = other(st.me), l = S.line[o]; if (l && CAT[l.item]) a.push({ c: 'info', i: 'clock', b: `${nm(o)} is in line for ${CAT[l.item].n}`, p: `For ${mins((now() - l.t) / MIN)} so far.` }); }
  const rs = rainSoon();
  if (rs) a.push({ c: 'warn', i: 'rain', b: rs.in <= 0 ? `Raining now${rs.until ? `, easing in ~${rs.until} min` : ''}` : rs.prob ? `${rs.prob}% chance of rain within the hour` : `${rs.heavy ? 'Heavy rain' : 'Rain'} likely in ~${rs.in} min`, p: 'Indoor rides and shows are moving up the list. Lines often shorten in the rain.' });
  if (!st.liveAt || now() - st.liveAt > 15 * MIN) a.push({ c: 'warn', i: 'clock', b: liveErr ? "Can't reach live wait times" : 'Getting live wait times…', p: liveErr ? 'Using the last waits I saw and typical patterns.' : '', acts: `<button class="btn s" data-a="refresh">Try again</button>` });
  return a.map(x => `<div class="alert ${x.c}"><div class="ai">${CI[x.i] || CI.sparkle}</div><div><b>${esc(x.b)}</b>${x.p ? `<p>${esc(x.p)}</p>` : ''}${x.acts ? `<div class="acts">${x.acts}</div>` : ''}</div></div>`).join('');
}
function outlookHtml() {
  const O = outlook(), cur = curPark(), hop = hopAdvice(O);
  const mx = Math.max(0.001, ...PK.map(k => O[k].util));
  const best = hop ? hop.to : cur;
  return `<section><div class="sh"><h2>Park outlook</h2><small>${S.trip.hopper ? 'With Park Hopper' : 'Park Hopper off'}</small></div>
  ${hop ? `<div class="alert good"><div class="ai">${CI.sparkle}</div><div><b>Consider ${esc(PARK[hop.to].name)}</b><p>${hop.closing ? `${esc(PARK[cur].short)} is closing soon. ` : 'Better waits for the things you still want. '}${esc(hop.route.label)}, about ${hop.route.min} min.${hop.route.note ? ' ' + esc(hop.route.note) : ''}</p></div></div>` : ''}
  <div class="parks">${PK.map(k => { const o = O[k]; return `<button class="pcard ${k === best ? 'best' : ''}" style="${pstyle(k)}" data-a="setpark" data-k="${k}">${scene(k, 'mini')}${k === best && o.util > 0 ? '<span class="ribbon">Best bet</span>' : ''}
    <div class="pn">${esc(PARK[k].name)}</div>
    <div class="pm">${o.c ? `Until ${fmtT(o.c)}` : 'Hours loading'}${o.avg != null ? ` · big rides ~${o.avg}m` : ''}${k !== cur && cur ? `<br>${o.r.min} min away` : ''}${o.h.party ? `<br>${hasParty(k) ? 'Party night (you have tickets)' : 'Party night'}` : ''}</div>
    <div class="bar"><i style="width:${Math.round(100 * o.util / mx)}%"></i></div></button>`; }).join('')}</div></section>`;
}

// ---------- magical moments ----------
// Small, free things to do together, picked for the time, place and weather.
const LANDMARK = { mk: 'the castle', ep: 'Spaceship Earth', hs: 'the Chinese Theater', ak: 'the Tree of Life' };
const MOMENTS = [
  { id: 'golden', t: 'Golden hour', d: k => `The light is perfect right now. Find ${LANDMARK[k] || 'a landmark'} and take a photo together with the glow on your faces.`, ok: m => m.k && m.toSun > 0 && m.toSun < 75, pri: 2 },
  { id: 'star', t: 'Wish on the first star', d: () => 'Whoever spots the first star tonight picks the next ride. Make a wish and keep it secret.', ok: m => m.sinceSun > 5 && m.sinceSun < 75, pri: 2 },
  { id: 'hidden', t: 'Hidden Mickey hunt', d: () => 'First one to spot a hidden three-circle Mickey in your next queue wins. The loser does their best character voice.', ok: m => m.k },
  { id: 'swap', t: 'Swap phones', d: () => 'Trade phones for ten minutes and take candid photos of each other. No retakes allowed!', ok: m => m.together },
  { id: 'bench', t: 'Bench break', d: () => 'Find a bench, close your eyes for one song of the background music, and guess which land it belongs to.', ok: m => m.k && m.rides >= 3 },
  { id: 'favorite', t: 'Favorite so far', d: () => "Each of you name your favorite moment of the day. Tap We did it! and write them in the journal.", ok: m => m.rides >= 4 && m.hour >= 14 },
  { id: 'rain', t: 'Rain magic', d: () => 'Rain means shorter lines and shiny reflections. Take a puddle-reflection photo of something beautiful.', ok: m => m.rain, pri: 1 },
  { id: 'castle-glow', t: 'Castle glow', d: () => 'Stand in front of the castle for a minute and watch the lights change colors. Hold hands for extra credit.', ok: m => m.k === 'mk' && m.sinceSun > 0 },
  { id: 'train', t: 'Wave at the train', d: () => 'Wave at the next steam train that chugs by. Bonus magic if the engineer waves back.', ok: m => m.k === 'mk' && m.sinceSun < 0 },
  { id: 'hello', t: 'Hello, World Showcase', d: () => "Learn to say hello in three languages from cast members around World Showcase. Their name tags say where they're from.", ok: m => m.k === 'ep' && m.hour >= 11 },
  { id: 'fountain', t: 'Fountain dance', d: () => 'Find a dancing fountain and wait for the water to jump. Get your photo mid-splash.', ok: m => m.k === 'ep' },
  { id: 'sunset', t: 'Sunset Boulevard stroll', d: () => "Walk Sunset Boulevard slowly and read the shop signs. Pick the one you'd open together.", ok: m => m.k === 'hs' },
  { id: 'carvings', t: 'Tree of Life carvings', d: () => 'Each of you find five animals carved into the giant tree. First to five picks the next show.', ok: m => m.k === 'ak' && m.sinceSun < 0 },
  { id: 'naturalist', t: 'Ask a naturalist', d: () => 'Find a cast member at an animal exhibit and ask their favorite animal fact. Save it in the journal.', ok: m => m.k === 'ak' && m.hour < 18 },
  { id: 'holiday-tree', t: 'Holiday tree selfie', d: k => `Find the big holiday tree at ${PARK[k]?.name || 'the park'} and take a selfie together.`, ok: m => m.k && m.month === 12 },
  { id: 'morning', t: 'Morning glow', d: () => 'Take a photo at the entrance before the crowds arrive. Future you will love it.', ok: m => m.k && m.hour < 10, pri: 1 },
  { id: 'hum', t: 'Hum-a-ride', d: () => "Hum a few notes of a ride's music. Your partner has three guesses.", ok: m => m.together && m.inLine, pri: 1 },
  { id: 'thanks', t: 'Spread some magic', d: () => "Tell a cast member something they did that made your day. It's free and it's the best.", ok: m => m.k && m.rides >= 2 },
  { id: 'detail', t: 'Notice something new', d: () => "On your next ride, each look for one detail you've never noticed. Compare after and add it to the journal.", ok: m => m.k },
];
function momentCtx(k) {
  const t = now(), sun = sunsetMs(), list = us();
  const todays = [...S.logs.values()].filter(l => dayOf(l) === today() && who(l.who).some(w => list.includes(w)));
  return { k, hour: et(t).h, month: +today().slice(5, 7), toSun: (sun - t) / MIN, sinceSun: (t - sun) / MIN, together: list.length > 1, rides: todays.filter(l => l.type === 'ride').length, rain: (wxNow()?.rain || 0) >= 50, inLine: list.some(p => S.line[p]), done: new Set(todays.filter(l => l.type === 'moment').map(l => l.mid)) };
}
function pickMoment(k) {
  const m = momentCtx(k), list = [];
  if (k) for (const it of itemsIn(k)) {
    if (it.k !== 'spectacular' || it.a < 4 || it.f.includes('x') || (it.f.includes('p') && !hasParty(k))) continue;
    const n = nextShow(live(it.id), now()), id = 'fw-' + it.id.slice(0, 8);
    if (n && n - now() < 60 * MIN && n - now() > 10 * MIN && !m.done.has(id)) list.push({ id, t: `${it.n} at ${fmtT(n)}`, d: `Find your spot by ${fmtT(n - 25 * MIN)}. Pick somewhere you can see the whole sky, hold hands, and make a memory.`, pri: 3 });
  }
  for (const x of MOMENTS) if (!m.done.has(x.id) && x.ok(m)) list.push({ id: x.id, t: x.t, d: x.d(k, m), pri: x.pri || 0 });
  if (!list.length) return null;
  list.sort((a, b) => b.pri - a.pri);
  const skip = st.dev.mskip || 0, pri = list.filter(x => x.pri >= 2);
  const pool = pri.length && !skip ? pri : list;
  return pool[(Math.floor(now() / (45 * MIN)) + skip) % pool.length];
}
function momentHtml(k) {
  const mo = pickMoment(k);
  if (!mo) return '';
  return `<div class="moment"><svg class="dust" viewBox="0 0 100 100" aria-hidden="true">${sparkleAt(30, 30, 14, '#ffcf5a')}${sparkleAt(70, 62, 9, '#ff9ccf')}${sparkleAt(48, 86, 6, '#b05cf6')}</svg>
    <div class="kick">${CI.sparkle}Magical moment</div><h3>${esc(mo.t)}</h3><p>${esc(mo.d)}</p>
    <div class="acts"><button class="btn pk" data-a="moment" data-id="${esc(mo.id)}" data-t="${esc(mo.t)}">We did it!</button><button class="btn s" data-a="mnext">Show me another</button></div></div>`;
}

// ---------- Plan ----------
function viewPlan() {
  return planBody() + outlookHtml();
}
function planBody() {
  const list = upcoming(['a', 'b']);
  let h = `<section><div class="sh"><h2>Your plan</h2><button class="btn s p" data-a="addplan">Add a block</button></div>`;
  if (!list.length) h += `<div class="empty"><b>A blank page</b>Add the things you're sure about, like a nighttime show or a dinner reservation, and every suggestion will work around them.</div>`;
  let lastDay = '';
  for (const p of list) {
    const d = et(p.start.t).date;
    if (d !== lastDay) { h += `<div class="day">${d === today() ? 'Today' : esc(fmtDay(d))}</div>`; lastDay = d; }
    const cur = curPark(), b = d === today() ? nextBlock(cur, who(p.who)) : null, isNext = b && b.id === p.id;
    h += `<div class="entry"><div class="eh"><b>${esc(p.title)}</b>${pdots(p.who)}</div>
      <div class="em">${pdot(p.park)} ${esc(PARK[p.park]?.name || p.place || '')} · ${fmtT(p.start.t)}${p.start.src === 'usual' ? ' (usual opening, updates when Disney posts it)' : p.start.src === 'posted' ? " (Disney's posted time)" : ''} · ${p.dur || 30} min</div>
      ${isNext ? `<div class="em">Leave by <b>${fmtT(b.leaveBy)}</b>${b.route?.min ? ` · ${esc(b.route.label)} ~${b.route.min} min` : ''}${b.route?.note ? ` · ${esc(b.route.note)}` : ''}</div>` : ''}
      ${p.note ? `<p class="note">${esc(p.note)}</p>` : ''}
      <div class="acts" style="margin-top:8px"><button class="btn s" data-a="editplan" data-id="${esc(p.id)}">Edit</button><button class="btn s" data-a="delplan" data-id="${esc(p.id)}">Remove</button></div></div>`;
  }
  h += '</section>';
  h += `<section><div class="sh"><h2>Special today</h2><small>Free with admission</small></div><div class="list">${specialList().map(s => `<div class="row" style="${pstyle(s.k)}"><span class="ic">${s.id ? catIcon(CAT[s.id]) : CI.moon}</span><span class="t">${esc(s.n)}</span><span class="r">${s.id ? planBtn(s.id, s.at, s.opens) : ''}</span><span class="m">${esc(PARK[s.k].short)} · ${esc(s.m)}</span></div>`).join('') || '<div class="empty">Loading today\'s events…</div>'}</div></section>`;
  const news = (st.updates?.news || []).filter(n => n && n.t && (!n.until || n.until >= today()));
  if (news.length) h += `<section><div class="sh"><h2>Park news</h2><small>${st.updates?.checked ? 'Checked ' + esc(shortDay(st.updates.checked)) : ''}</small></div><div class="list">${news.slice(0, 10).map(n => `<div class="row" style="${pstyle(n.p)}"><span class="ic">${CI.bell}</span><span class="t">${esc(n.t)}</span><span class="m">${PK.includes(n.p) ? esc(PARK[n.p].short) + ' · ' : ''}${esc(n.d || '')}</span></div>`).join('')}</div></section>`;
  return h;
}
function specialList(date = today()) {
  const out = [];
  for (const k of PK) {
    const hp = hours(k, date);
    if (hp.party) out.push({ k, n: partyName(k, date), m: `${fmtT(hp.party.o)} – ${fmtT(hp.party.c)} · separate ticket${hasParty(k, date) ? ', you have tickets' : ''}` });
    if (hp.early) out.push({ k, n: 'Early Entry', m: `${fmtT(hp.early.o)} for resort guests` });
    if (hp.extra) out.push({ k, n: 'Extended Evening Hours', m: `until ${fmtT(hp.extra.c)} for deluxe and DVC guests` });
    for (const it of itemsIn(k)) {
      if (it.f.includes('p')) continue;
      const x = live(it.id);
      const lto = /limited time/i.test(it.n);
      if (lto && x) {
        const oh = x.oh || [], todays = oh.filter(([s]) => et(s).date === date);
        const t = todays.length ? todays[0][0] : oh.length ? etMs(date, hhmm(oh[oh.length - 1][0])) : null;
        out.push({ k, id: it.id, n: it.n, m: t ? `${todays.length ? 'Opens' : 'Usually opens'} ${fmtT(t)}` : 'Limited time', at: t, opens: 1 });
      } else if ((it.k === 'spectacular' || it.k === 'parade') && it.a >= 4) {
        const times = shows(x).map(s => s[0]).filter(s => et(s).date === date && s > now());
        if (times.length) out.push({ k, id: it.id, n: it.n, m: times.map(fmtT).join(', '), at: times[0] });
      }
    }
  }
  return out;
}

// ---------- Waits ----------
function viewWaits() {
  const k = st.dev.wp || curPark() || 'mk';
  return `<section><div class="pill-row">${PK.map(p => `<button class="opt" data-a="wp" data-k="${p}" aria-pressed="${p === k}">${esc(PARK[p].short)}</button>`).join('')}</div>
  <div class="search"><input type="text" id="wq" placeholder="Search ${esc(PARK[k].name)}" autocomplete="off" aria-label="Search attractions"></div>
  <div class="pill-row">${[['best', 'Best now'], ['wait', 'Shortest wait'], ['shows', 'Showtimes'], ['near', 'Nearest'], ['az', 'A to Z']].map(([v, l]) => `<button class="opt" data-a="ws" data-v="${v}" aria-pressed="${st.dev.ws === v}">${l}</button>`).join('')}</div>
  <div class="list" id="wl">${waitRows(k, '')}</div>
  <p class="help">Live data from ThemeParks.wiki, refreshed every few minutes. ${st.live[k]?.at ? `Updated ${esc(ago(st.live[k].at))}.` : ''} Walks are timed from ${esc(origin(k).n)}. ${esc(paceNote())}</p></section>`;
}
function waitRows(k, q) {
  const c = context(k, { noBlock: true }), o = origin(k), mw = c.maxWait;
  let items = itemsIn(k).filter(it => it.a > 0 && !it.f.includes('x') && (!it.f.includes('p') || hasParty(k)));
  if (q) items = items.filter(it => it.n.toLowerCase().includes(q.toLowerCase()) || (it.l || '').toLowerCase().includes(q.toLowerCase()));
  if (st.dev.ws === 'shows') {
    const rows = items.map(it => ({ it, x: live(it.id) })).filter(r => r.x && r.x.s === 'OPERATING' && shows(r.x).some(s => s[0] > now()))
      .map(r => { const wk = r.it.g ? walkMin(o.g, r.it.g) : 6; return { ...r, wk, times: shows(r.x).map(s => s[0]).filter(t => t > now() + wk * MIN).sort((a, b) => a - b) }; })
      .filter(r => r.times.length).sort((a, b) => a.times[0] - b.times[0]);
    return rows.map(({ it, times, wk }) => { const lb = times[0] - (wk + earlyFor(it)) * MIN; return `<button class="row" data-a="detail" data-id="${it.id}" style="${pstyle(k)}"><span class="ic">${catIcon(it)}</span><span class="t">${esc(it.n)}</span><span class="r"><span class="wt">${clock(times[0])}<small>${lb < now() ? 'go now' : 'leave ' + clock(lb)}</small></span></span><span class="m">${esc(it.l || '')}${it.l ? ' · ' : ''}${walkTxt(wk)}${times.length > 1 ? ` · then ${times.slice(1, 4).map(fmtT).join(', ')}` : ''}</span></button>`; }).join('') || '<div class="empty"><b>Curtain down</b>No more showtimes here today.</div>';
  }
  items = items.filter(it => it.k !== 'street');
  const rows = items.map(it => { const x = live(it.id), r = score(it, c); return { it, x, r, walk: it.g ? walkMin(o.g, it.g) : 99 }; });
  const ok = r => r.x?.s === 'OPERATING';
  const sorters = {
    best: (a, b) => (b.r?.s || 0) - (a.r?.s || 0) || (ok(b) - ok(a)),
    wait: (a, b) => (ok(b) - ok(a)) || ((a.x?.w ?? 999) - (b.x?.w ?? 999)),
    near: (a, b) => a.walk - b.walk,
    az: (a, b) => a.it.n.localeCompare(b.it.n),
  };
  rows.sort(sorters[st.dev.ws] || sorters.best);
  const done = id => { const ws = new Set(); for (const l of S.logs.values()) if (l.item === id) who(l.who).forEach(w => ws.add(w)); return [...ws]; };
  return rows.map(({ it, x, r }) => {
    const s = x?.s, rf = refurbFor(it.id);
    let right;
    if (!x) right = `<span class="badge closed">No data</span>`;
    else if (s === 'DOWN') right = `<span class="badge down">Down</span>`;
    else if (s === 'REFURBISHMENT') right = `<span class="badge closed">Refurb</span>`;
    else if (s !== 'OPERATING') right = `<span class="badge closed">Closed</span>`;
    else if (shows(x).length) { const n = nextShow(x, now()); right = n ? `<span class="wt">${clock(n)}<small>next</small></span>` : `<span class="badge closed">Done today</span>`; }
    else right = x.w != null ? waitNum(x.w, mw) : `<span class="badge ok">Open</span>`;
    const d = done(it.id), tr = trend(it.id);
    const note = s === 'REFURBISHMENT' && rf?.to ? `Back ${shortDay(rf.to)}` : rf?.from && rf.from > today() ? `Closes ${shortDay(rf.from)}` : '';
    const veto = ['a', 'b'].filter(p => S.rate[p][it.id] === 'never').map(p => `${nm(p)} vetoed`).concat(['a', 'b'].filter(p => S.rate[p][it.id] === 'with').map(p => `${nm(p)}: only together`));
    return `<button class="row" data-a="detail" data-id="${it.id}" style="${pstyle(k)}"><span class="ic">${catIcon(it)}</span><span class="t">${esc(it.n)}${d.length ? pdots(d) : ''}</span><span class="r">${right}</span>
      <span class="m">${esc(it.l || it.k)}${tr ? ` · <b class="${tr > 0 ? 'up' : 'dn'}">${tr > 0 ? '▲' : '▼'}${Math.abs(tr)} in 30 min</b>` : ''}${note ? ` · <b>${esc(note)}</b>` : ''}${veto.length ? ` · ${esc(veto.join(', '))}` : ''}${r?.over && r.drop ? ` · under ${mw} by ${fmtT(r.drop)}` : r?.why?.[0] && r.s ? ` · ${esc(r.why[0].t)}` : ''}</span></button>`;
  }).join('') || '<div class="empty">Nothing matches.</div>';
}
// Change in posted wait over the last ~30 minutes, from readings this phone saw.
function trend(id) {
  const h = (st.wh[id] || []).filter(r => r[2] === 1 && r[1] != null);
  if (h.length < 3) return 0;
  const last = h[h.length - 1], old = h.find(r => last[0] - r[0] <= 35 * MIN && last[0] - r[0] >= 20 * MIN);
  if (!old) return 0;
  const d = last[1] - old[1];
  return Math.abs(d) >= 10 ? d : 0;
}

// ---------- Quests & passport ----------
function viewQuests() {
  const qs = questDefs().map(q => ({ q, p: qProgress(q) }));
  const done = qs.filter(x => x.p.done).length;
  const rides = [...S.logs.values()].filter(l => l.type === 'ride');
  const waited = rides.reduce((s, l) => s + (typeof l.actual === 'number' ? l.actual : typeof l.posted === 'number' ? l.posted : 0), 0);
  const finds = [...S.logs.values()].filter(l => l.type === 'food' && l.find).length;
  const moments = [...S.logs.values()].filter(l => l.type === 'moment').length;
  const ar = actualRatio();
  const sec = (c, title, sub) => {
    const xs = qs.filter(x => (x.q.cat || 'fun') === c);
    if (!xs.length && c !== 'custom') return '';
    return `<section><div class="sh"><h2>${title}</h2><small>${esc(sub)}</small></div>${xs.map(({ q, p }) => `
      <div class="q ${p.done ? 'done' : ''}">${p.manual ? `<button class="box" data-a="quest" data-id="${esc(q.id)}" aria-label="Mark ${esc(q.t)}">${qstar(p.done)}</button>` : `<span class="box">${qstar(p.done)}</span>`}
        <div><div class="qt">${esc(q.t)}</div>${q.d ? `<div class="qd">${esc(q.d)}${q.park ? ` · ${esc(PARK[q.park]?.short || '')}` : ''}</div>` : ''}</div>
        <div class="prog">${p.done ? pdots(p.who.length ? p.who : ['a', 'b']) : p.need > 1 ? `${p.have}/${p.need}` : ''}${q.cat === 'custom' ? `<button class="linkish" data-a="qdel" data-id="${esc(q.id)}" aria-label="Remove">×</button>` : ''}</div></div>`).join('')}
      ${c === 'custom' ? `<form class="search" data-f="qadd"><input type="text" id="qnew" maxlength="80" placeholder="Add your own quest" aria-label="New quest"><button class="btn p">Add</button></form>` : ''}</section>`;
  };
  return `<section><div class="kpis">
      <div class="kpi"><div class="big">${done}</div><span>quests done</span></div>
      <div class="kpi"><div class="big">${rides.length}</div><span>adventures</span></div>
      <div class="kpi"><div class="big">${[...S.hm.values()].filter(v => v.done).length}</div><span>Hidden Mickeys</span></div></div>
      <p class="help">${rides.length ? `About ${mins(waited)} in line so far. ` : ''}${finds ? `${finds} vegan find${finds > 1 ? 's' : ''}. ` : ''}${moments ? `${moments} magical moment${moments > 1 ? 's' : ''}. ` : ''}${ar ? `You usually wait about ${Math.round(ar.r * 100)}% of the posted time (from ${ar.n} rides). ` : ''}Quests check themselves off from your journal.</p></section>
    ${hmSection()}
    ${sec('rides', 'Ride quests', 'Checked off automatically')}
    ${sec('vegan', 'Vegan finds', 'Log food to check these off')}
    ${sec('fun', 'Just for fun', 'Free, and better together')}
    ${sec('custom', 'Your own', 'Add anything')}
    <section><div class="sh"><h2>Passport</h2><small>Every ride and show you log</small></div>${PK.map(k => passport(k)).join('')}</section>`;
}
function hmSection() {
  const all = hmList();
  if (!all.length) return `<section><div class="sh"><h2>Hidden Mickeys</h2></div><div class="empty"><b>The hunt is loading</b>The Hidden Mickey list arrives with the next update.</div></section>`;
  const k = st.dev.hp || curPark() || 'mk', list = all.filter(h => h.p === k);
  const found = all.filter(hmDone).length, here = list.filter(hmDone).length;
  const o = origin(k);
  const groups = new Map();
  for (const h of list) { const key = h.where; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(h); }
  const dist2 = hs => { for (const h of hs) { if (!h.item) continue; const id = Object.keys(CAT).find(x => x.startsWith(h.item)); if (id && CAT[id].g) return walkMin(o.g, CAT[id].g); } return 99; };
  const gl = [...groups.entries()].map(([w, hs]) => ({ w, hs, d: dist2(hs), left: hs.filter(h => !hmDone(h)).length })).sort((a, b) => (b.left > 0) - (a.left > 0) || a.d - b.d || a.w.localeCompare(b.w));
  return `<section><div class="sh"><h2>Hidden Mickeys</h2><small>${found} of ${all.length} found together</small></div>
    <div class="pill-row">${PK.map(p => { const n = all.filter(h => h.p === p); return `<button class="opt" data-a="hp" data-k="${p}" aria-pressed="${p === k}">${esc(PARK[p].short)} ${n.filter(hmDone).length}/${n.length}</button>`; }).join('')}</div>
    <div class="hm-bar" style="${pstyle(k)}"><i style="width:${list.length ? Math.round(100 * here / list.length) : 0}%"></i></div>
    ${gl.map(g => `<details class="hmg" ${g.d < 6 && g.left ? 'open' : ''}><summary><span class="ic" style="${pstyle(k)}">${CI.ears}</span><span><b>${esc(g.w)}</b><small>${g.hs.length - g.left}/${g.hs.length} found${g.d < 99 ? ` · ${walkTxt(g.d)}` : ''}</small></span></summary>
      ${g.hs.map(hmRow).join('')}</details>`).join('')}
    <p class="help">Tap the ears when you spot one. It checks off on both phones. Hints first, the exact spot hides behind Reveal.</p></section>`;
}
function hmRow(h) {
  const s = S.hm.get(h.id), on = !!s?.done;
  return `<div class="hm ${on ? 'done' : ''}"><button class="hmb" data-a="hm" data-id="${esc(h.id)}" aria-pressed="${on}" aria-label="${on ? 'Found' : 'Mark found'}">${CI.ears}</button>
    <div><div class="qt">${esc(h.hint || 'Look closely!')}</div>${h.spot ? `<details class="rev"><summary>Reveal</summary><p>${esc(h.spot)}</p></details>` : ''}${on ? `<div class="qd">Found ${s.t ? esc(fmtDay(et(s.t).date)) : ''} ${pdots(s.who)}</div>` : ''}</div></div>`;
}
function hmSheet(id) {
  const it = CAT[id], hs = hmFor(id);
  openSheet(`<h2>Hidden Mickeys</h2><p class="sub">${esc(it?.n || '')}: ${hs.filter(hmDone).length} of ${hs.length} found. Perfect for passing the time in line.</p>${hs.map(hmRow).join('')}`, { kind: 'hm', id });
}
function passport(k) {
  const items = itemsIn(k).filter(it => (it.k === 'ride' || it.k === 'show' || it.k === 'spectacular') && it.a >= 2 && !it.f.includes('x') && !it.f.includes('p'));
  const got = new Set([...S.logs.values()].filter(l => l.item).map(l => l.item));
  const n = items.filter(it => got.has(it.id)).length;
  const rot = id => (parseInt(id.slice(0, 2), 16) % 17) - 8;
  return `<details ${k === curPark() ? 'open' : ''} style="margin-bottom:10px"><summary class="f" style="font-size:18px;cursor:pointer;min-height:44px;display:flex;align-items:center;gap:8px">${pdot(k)} ${esc(PARK[k].name)} <span class="prog">${n}/${items.length}</span></summary>
    <div class="stamps" style="margin-top:8px">${items.sort((a, b) => got.has(b.id) - got.has(a.id) || b.a - a.a).map(it => `<div class="stamp ${got.has(it.id) ? 'on' : ''}" ${got.has(it.id) ? `style="${pstyle(k)};--rot:${rot(it.id)}deg"` : ''}>${esc(it.n)}</div>`).join('')}</div></details>`;
}

// ---------- Journal ----------
function viewJournal() {
  const f = st.dev.jf;
  const logs = logsList().filter(l => f === 'all' || who(l.who).includes(f));
  let h = `<section><div class="sh"><h2>Trip journal</h2></div>
    <div class="acts" style="margin-bottom:12px"><button class="btn p" data-a="note">${CI.pen}Write a note</button><button class="btn tl" data-a="food">${CI.leaf}Log vegan food</button></div>
    <div class="pill-row">${[['all', 'Everyone'], ['a', nm('a')], ['b', nm('b')]].map(([v, l]) => `<button class="opt" data-a="jf" data-v="${v}" aria-pressed="${f === v}">${esc(l)}</button>`).join('')}</div>`;
  if (!logs.length) h += `<div class="empty"><b>Once upon a time…</b>Your trip story starts here. Every ride you log lands in this journal, with room for what you noticed, what made you laugh and what was different this time.</div>`;
  let day = '';
  for (const l of logs) {
    const d = dayOf(l);
    if (d !== day) { h += `<div class="day">${d === today() ? 'Today' : esc(fmtDay(d))}</div>`; day = d; }
    const title = l.type === 'note' ? 'A note' : l.type === 'moment' ? `✦ ${l.name || 'Magical moment'}` : l.type === 'food' ? `${l.what || 'Vegan food'}${l.place ? ' at ' + l.place : ''}` : (CAT[l.item]?.n || l.name || 'Ride');
    const meta = [fmtT(l.at), PK.includes(l.park) ? PARK[l.park].short : l.place && l.type !== 'food' ? l.place : (l.area || ''),
      typeof l.posted === 'number' && l.type === 'ride' ? `posted ${l.posted}` : '', typeof l.actual === 'number' ? `waited ${l.actual}` : '',
      l.find ? 'new vegan find' : '', l.type === 'moment' ? 'magical moment' : ''].filter(Boolean).join(' · ');
    h += `<div class="entry ${l.type === 'moment' ? 'mm' : ''}"><div class="eh"><b>${esc(title)}</b><span>${l.stars ? '★'.repeat(clamp(l.stars | 0, 0, 5)) + ' ' : ''}${pdots(l.who)}</span></div>
      <div class="em">${esc(meta)}</div>${l.note ? `<p class="note">${esc(l.note)}</p>` : ''}
      <div class="acts" style="margin-top:6px"><button class="linkish" data-a="editlog" data-id="${esc(l.id)}">${l.note ? 'Edit' : 'Add a story'}</button></div></div>`;
  }
  return h + '</section>';
}

// ---------- sheets ----------
let sheetCtx = null;
function openSheet(html, ctx = null) {
  sheetCtx = ctx;
  const s = $('#sheet');
  s.innerHTML = `<div class="wrap" style="position:relative"><div class="grab"></div><button class="x" data-a="close" aria-label="Close">×</button>${html}</div>`;
  s.classList.add('on'); $('#scrim').classList.add('on');
  setTimeout(() => s.querySelector('input:not([type=hidden]),textarea,select,button.btn')?.focus({ preventScroll: true }), 50);
}
function closeSheet() { $('#sheet').classList.remove('on'); $('#scrim').classList.remove('on'); sheetCtx = null; }
const opts = (name, list, val) => `<div class="opts" data-group="${name}">${list.map(([v, l]) => `<button type="button" class="opt" data-opt="${name}" data-v="${esc(v)}" aria-pressed="${String(v) === String(val)}">${esc(l)}</button>`).join('')}</div>`;
const optVal = name => ($(`#sheet.on [data-opt="${name}"][aria-pressed=true]`) || $(`#app [data-opt="${name}"][aria-pressed=true]`))?.dataset.v ?? null;
const whoOpts = def => opts('who', [['ab', 'Both of us'], [st.me, `Just ${nm(st.me)}`], [other(st.me), `Just ${nm(other(st.me))}`]], def);
const whoVal = () => { const v = optVal('who') || 'ab'; return v === 'ab' ? ['a', 'b'] : [v]; };
const defWho = () => st.dev.mode === 'together' ? 'ab' : st.me;
const starsHtml = v => `<div class="stars" data-stars="${v || 0}">${[1, 2, 3, 4, 5].map(i => `<button type="button" data-a="star" data-v="${i}" class="${i <= (v || 0) ? 'on' : ''}" aria-label="${i} stars">★</button>`).join('')}</div>`;

function detailSheet(id) {
  const it = CAT[id];
  if (!it) return;
  const x = live(id), c = context(it.p), r = score(it, c), rf = refurbFor(id), o = origin(it.p);
  const hist = logsList().filter(l => l.item === id);
  const fc = (x?.fc || []).filter(f => et(f[0]).date === today());
  const mx = Math.max(10, ...fc.map(f => f[1] || 0));
  const chart = fc.length ? `<svg class="chart" viewBox="0 0 ${fc.length * 30} 120" preserveAspectRatio="none" role="img" aria-label="Forecast waits today">${fc.map((f, i) => { const hgt = Math.round(90 * (f[1] || 0) / mx), isNow = Math.abs(f[0] - now()) < 30 * MIN; return `<rect x="${i * 30 + 4}" y="${100 - hgt}" width="22" height="${hgt}" rx="5" fill="${isNow ? '#ff5fa2' : 'var(--line)'}"/><text x="${i * 30 + 15}" y="116" font-size="10" text-anchor="middle" fill="var(--mute)">${et(f[0]).h % 12 || 12}</text>${f[1] ? `<text x="${i * 30 + 15}" y="${96 - hgt}" font-size="10" text-anchor="middle" fill="var(--ink)">${f[1]}</text>` : ''}`; }).join('')}</svg><p class="help">Forecast wait by hour today (ThemeParks.wiki)</p>` : '';
  const st8 = !x ? 'No live data' : x.s === 'OPERATING' ? (shows(x).length ? 'Showtimes below' : x.w != null ? `${x.w} min posted wait` : 'Open') : x.s === 'DOWN' ? 'Temporarily down' : x.s === 'REFURBISHMENT' ? 'Closed for refurbishment' : 'Closed';
  const wk = goal(it) ? walkMin(o.g, goal(it)) : 6, early = earlyFor(it);
  const times = shows(x).map(s => s[0]).filter(t => t > now() - 5 * MIN).sort((a, b) => a - b);
  const showList = times.length ? `<label class="fl">Showtimes today</label><div class="tags">${times.slice(0, 12).map(t => { const lb = t - (wk + early) * MIN; return `<span class="tag ${lb > now() ? 'g' : ''}">${fmtT(t)}${lb > now() ? ` · leave ${fmtT(lb)}` : t > now() ? ' · go now' : ''}</span>`; }).join('')}</div><p class="help">${walkTxt(wk)} from ${esc(o.n)}, plus ${early} min to settle in for a good spot.</p>` : '';
  const pr = !shows(x).length && x ? predictWait(id, x, wk) : null;
  const predHtml = pr ? `<div class="alert info"><div class="ai">${CI.chart}</div><div><b>${pr.sure === false ? `Likely ${pr.lo}–${pr.hi} min when you'd get there` : `~${pr.w} min when you'd get there${pr.lo != null && pr.hi != null && pr.hi > pr.lo ? ` (likely ${pr.lo}–${pr.hi})` : ''}`}</b><p>${pr.kind === 'dip' ? `It just dropped well below its recent ~${pr.ref} min.` : pr.kind === 'reopen' ? `It just reopened; it was ~${pr.ref} min before going down.` : 'Today\'s forecast plus how long today\'s difference tends to last.'} Measured from ${pr.kind === 'trend' ? (pr.own ? 'this ride\'s' : 'pooled headliner') + ' history' : `${pr.n} past ${pr.kind === 'dip' ? 'sudden drops' : 'reopenings'} ${pr.own ? 'at this ride' : 'across big rides'}`}${st.model?.source ? ` (${esc(st.model.source)})` : ''}.</p></div></div>` : '';
  const hms = hmFor(id);
  const rateRow = p => `<label class="fl">${esc(nm(p))}</label>${opts('rate-' + p, [['love', 'Love it'], ['like', 'Like'], ['meh', 'Meh'], ['never', 'Veto'], ['with', `Only with ${nm(other(p))}`]], S.rate[p][id] || '')}`;
  openSheet(`<h2>${esc(it.n)}</h2><p class="sub">${pdot(it.p)} ${esc(PARK[it.p].name)}${it.l ? ' · ' + esc(it.l) : ''} · ${esc(st8)}${x?.sr ? ' · single rider line' : ''} · ${walkTxt(wk)}</p>
    ${rf ? `<div class="alert warn"><div class="ai">${CI.bell}</div><div><b>Refurbishment ${rf.from ? 'from ' + esc(shortDay(rf.from)) : ''}${rf.to ? ' until ' + esc(shortDay(rf.to)) : ''}</b>${rf.note ? `<p>${esc(rf.note)}</p>` : ''}</div></div>` : ''}
    ${predHtml}
    ${(() => { const ar = !shows(x).length ? actualRatio(id) : null; return ar && ar.own ? `<p class="help">${esc(ratioNote(ar, it.n))}</p>` : ''; })()}
    ${it.x ? `<p class="fun" style="font-style:italic">${esc(it.x)}</p>` : ''}
    ${r?.why ? `<div class="tags" style="margin-bottom:12px">${r.why.map(w => `<span class="tag ${w.c}">${esc(w.t)}</span>`).join('')}</div>` : r?.over ? `<div class="tags" style="margin-bottom:12px"><span class="tag w">Over your ${c.maxWait} min max${r.drop ? `, usually under by ${fmtT(r.drop)}` : ''}</span></div>` : ''}
    ${showList}${chart}
    <div class="acts" style="margin-top:16px"><button class="btn p" data-a="done" data-id="${id}" data-w="${x?.w ?? ''}">Log it</button>${times.length ? '' : `<button class="btn" data-a="inline" data-id="${id}">We're in line</button>`}${planBtn(id, times.find(t => t > now()) || null)}<button class="btn" data-a="near" data-id="${id}">We're near here</button>${hms.length ? `<button class="btn" data-a="hmsheet" data-id="${id}">${CI.ears}${hms.filter(hmDone).length}/${hms.length} Mickeys</button>` : ''}</div>
    <h3 style="margin-top:22px">How do you two feel about it?</h3><p class="help">A veto only counts when that person is with you. "Only with" means it's suggested only when you're together.</p>
    ${rateRow('a')}${rateRow('b')}
    ${hist.length ? `<label class="fl">Your history</label>${hist.slice(0, 8).map(l => `<div class="em" style="padding:4px 0">${pdots(l.who)} ${esc(fmtDay(dayOf(l)))} ${fmtT(l.at)}${typeof l.actual === 'number' ? ` · waited ${l.actual}` : ''}${l.note ? ` · “${esc(l.note.slice(0, 80))}”` : ''}</div>`).join('')}` : ''}`, { kind: 'detail', id });
}
function vetoSheet() {
  const rows = [];
  for (const p of ['a', 'b']) for (const [id, r] of Object.entries(S.rate[p])) if ((r === 'never' || r === 'with') && CAT[id]) rows.push({ p, id, r });
  const cats = ['a', 'b'].flatMap(p => Object.entries(pref(p).cat).filter(([, v]) => v === 0 || v === 4).map(([k, v]) => ({ p, k, v })));
  openSheet(`<h2>Vetoes & together-only</h2><p class="sub">Set these from any ride's page (tap it on the Waits tab) or by category in Settings.</p>
    ${rows.length || cats.length ? '' : '<div class="empty"><b>No vetoes yet</b>Open any ride and choose Veto, or "Only with" for things you only do together.</div>'}
    <div class="list">${rows.sort((a, b) => a.p.localeCompare(b.p) || CAT[a.id].n.localeCompare(CAT[b.id].n)).map(x => `<button class="row" data-a="detail" data-id="${x.id}" style="${pstyle(CAT[x.id].p)}"><span class="ic">${catIcon(CAT[x.id])}</span><span class="t">${esc(CAT[x.id].n)}</span><span class="r">${avatar(x.p)}</span><span class="m">${esc(nm(x.p))}: ${x.r === 'never' ? 'veto' : `only with ${esc(nm(other(x.p)))}`} · ${esc(PARK[CAT[x.id].p].short)}</span></button>`).join('')}
    ${cats.map(x => `<div class="row"><span class="ic">${CI[x.k] || CI.ride}</span><span class="t">${esc(CATS.find(c => c[0] === x.k)?.[1] || x.k)}</span><span class="r">${avatar(x.p)}</span><span class="m">${esc(nm(x.p))}: ${x.v === 0 ? 'skip the whole category' : `only with ${esc(nm(other(x.p)))}`}</span></div>`).join('')}</div>`, { kind: 'veto' });
}
function logSheet(id, posted, lineStart, edit) {
  const it = id ? CAT[id] : null, l = edit ? S.logs.get(edit) : null;
  const actual = l?.actual ?? (lineStart ? Math.max(0, Math.round((now() - lineStart) / MIN - (it?.d || 0))) : '');
  const p = l?.posted ?? (posted === '' || posted == null ? '' : posted);
  const title = l ? (l.type === 'food' ? (l.what || 'Vegan food') : l.type === 'note' ? 'Note' : CAT[l.item]?.n || l.name) : it.n;
  const wasShow = it && shows(live(it.id)).length > 0;
  openSheet(`<h2>${l ? 'Edit' : 'Nice!'} ${esc(title)}</h2><p class="sub">${l ? esc(fmtDay(dayOf(l)) + ' · ' + fmtT(l.at)) : 'Logged for the journal, the passport and smarter suggestions.'}</p>
    <form data-f="log">
    ${l ? '' : `<label class="fl">${wasShow ? 'Who watched?' : 'Who rode?'}</label>${whoOpts(defWho())}`}
    ${(!l && !wasShow) || l?.type === 'ride' ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div><label class="fl" for="lp">Posted wait</label><input type="number" id="lp" inputmode="numeric" min="0" max="300" value="${esc(p)}"></div><div><label class="fl" for="la">Actual wait</label><input type="number" id="la" inputmode="numeric" min="0" max="300" value="${esc(actual)}" placeholder="optional"></div></div>` : ''}
    <label class="fl">Rating (optional)</label>${starsHtml(l?.stars)}
    <label class="fl" for="ln">Anything different? A story? (optional)</label><textarea id="ln" maxlength="1500" placeholder="The Hatbox Ghost winked at us…">${esc(l?.note || '')}</textarea>
    <div class="acts" style="margin-top:16px"><button class="btn p">${l ? 'Save' : 'Log it'}</button>${l ? `<button type="button" class="btn" data-a="dellog" data-id="${esc(l.id)}">Delete</button>` : ''}</div></form>`, { kind: 'log', id, edit, posted: p });
}
function foodSheet() {
  const vg = veganList(), cur = curPark();
  const areas = [...PK.map(k => [k, PARK[k].short]), ['wdw', 'Resorts & Disney Springs']];
  const area = cur || 'wdw';
  openSheet(`<h2>Log vegan food</h2><p class="sub">Only places with marked plant-based options. Menus change, so look for the green leaf or ask a cast member.</p>
    <form data-f="food"><label class="fl">Where</label>${opts('area', areas, area)}
    <label class="fl" for="fp">Restaurant</label><select id="fp">${placeOpts(vg, area)}</select>
    <label class="fl" for="fw">What did you have?</label><input type="text" id="fw" maxlength="80" placeholder="Dole Whip">
    <label class="check"><input type="checkbox" id="ff" checked> New vegan find for us</label>
    <label class="fl">Who ate?</label>${whoOpts(defWho())}
    <label class="fl">Rating (optional)</label>${starsHtml(0)}
    <label class="fl" for="fn">Notes (optional)</label><textarea id="fn" maxlength="1500" placeholder="Better than last time, ask for extra sauce…"></textarea>
    <div class="acts" style="margin-top:16px"><button class="btn p">Log it</button></div>
    <p class="help">${st.updates?.checked ? `Vegan list checked ${esc(st.updates.checked)}.` : 'Vegan list from the app; a daily check keeps it current.'}</p></form>`, { kind: 'food' });
  fillWhat();
}
function veganList() {
  const up = st.updates?.vegan;
  if (Array.isArray(up) && up.length) return up.filter(v => v && v.r && v.p).map(v => ({ p: String(v.p), n: String(v.r).slice(0, 80), l: String(v.where || '').slice(0, 60), w: Array.isArray(v.items) ? v.items.slice(0, 6).map(s => String(s).slice(0, 60)).join(', ') : String(v.w || '') }));
  return (window.VEGAN || []).map(v => ({ ...v }));
}
function placeOpts(vg, area) {
  return vg.filter(v => v.p === area).map(v => `<option value="${esc(v.n)}" data-w="${esc(v.w)}">${esc(v.n)}${v.l ? ' (' + esc(v.l) + ')' : ''}</option>`).join('') + '<option value="">Somewhere else…</option>';
}
function fillWhat() {
  const sel = $('#fp'), w = $('#fw');
  if (!sel || !w) return;
  const o = sel.selectedOptions[0];
  w.placeholder = o?.dataset.w || 'What was it?';
}
function noteSheet() {
  const cur = curPark();
  openSheet(`<h2>Write a note</h2><p class="sub">Anything at all: a story, a funny moment, something you noticed.</p>
    <form data-f="note"><textarea id="nn" maxlength="1500" placeholder="We saw…"></textarea>
    <label class="fl">Where</label>${opts('area', [...PK.map(k => [k, PARK[k].short]), ['wdw', 'Resort or Disney Springs']], cur || 'wdw')}
    <label class="fl">Whose memory?</label>${whoOpts(defWho())}
    <div class="acts" style="margin-top:16px"><button class="btn p">Save</button></div></form>`, { kind: 'note' });
}
function planSheet(pid, itemId, at, opensFlag) {
  const p = pid ? S.plans.get(pid) : null;
  const it = itemId ? CAT[itemId] : p?.item ? CAT[p.item] : null;
  const park = p?.park || it?.p || curPark() || 'mk';
  const date = p?.date || (at ? et(+at).date : today());
  const time = p?.time || (at ? hhmm(+at) : '');
  const opens = p ? !!p.opens : !!opensFlag;
  const items = itemsIn(park).filter(x => x.a > 0 && !x.f.includes('x') && (!x.f.includes('p') || hasParty(park))).sort((a, b) => a.n.localeCompare(b.n));
  openSheet(`<h2>${p ? 'Edit block' : 'Plan a block'}</h2><p class="sub">Suggestions will make sure you can get here on time.</p>
    <form data-f="plan">
    <label class="fl">Park</label>${opts('park', [...PK.map(k => [k, PARK[k].short]), ['wdw', 'Resort / Springs']], park)}
    <label class="fl" for="pi">Attraction or show (optional)</label><select id="pi"><option value="">Something else</option>${items.map(x => `<option value="${x.id}" ${it && x.id === it.id ? 'selected' : ''}>${esc(x.n)}</option>`).join('')}</select>
    <label class="fl" for="pt">Title</label><input type="text" id="pt" maxlength="80" value="${esc(p?.title || it?.n || '')}" placeholder="Dinner at Sanaa">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div><label class="fl" for="pd">Day</label><input type="date" id="pd" value="${esc(date)}"></div><div><label class="fl" for="ptm">Time</label><input type="time" id="ptm" value="${esc(time)}"></div></div>
    <label class="check"><input type="checkbox" id="po" ${opens ? 'checked' : ''}> When it opens (uses Disney's posted hours when they're out)</label>
    <label class="fl" for="pl">How long (minutes)</label><input type="number" id="pl" inputmode="numeric" min="5" max="600" value="${esc(p?.dur || it?.d || 30)}">
    <label class="fl">Who</label>${whoOpts(p ? (who(p.who).length > 1 ? 'ab' : who(p.who)[0]) : 'ab')}
    <label class="fl" for="pn">Note (optional)</label><input type="text" id="pn" maxlength="200" value="${esc(p?.note || '')}" placeholder="Confirmation number, who's paying, anything">
    <div class="acts" style="margin-top:16px"><button class="btn p">${p ? 'Save' : 'Add to plan'}</button></div></form>`, { kind: 'plan', pid });
}
function parkSheet() {
  openSheet(`<h2>Where are ${st.dev.mode === 'together' ? 'you two' : 'you'}?</h2><p class="sub">I switch on my own when you log something in a different park.</p>${parkButtons()}
    <div class="acts" style="margin-top:14px"><button class="btn" data-a="setpark" data-k="off">Not in a park right now</button></div>`, { kind: 'park' });
}
function arriveSheet(k) {
  const car = S.trip.car;
  openSheet(`<h2>Welcome to ${esc(PARK[k].name)}!</h2><p class="sub">How did you get here? This keeps travel advice honest.</p>
    <div class="list">
    <button class="btn" data-a="arrived" data-k="${k}" data-v="drove">We drove, the car is parked here</button>
    <button class="btn" data-a="arrived" data-k="${k}" data-v="transit">Disney transport or walked${car && PK.includes(car) && car !== k ? ` (car stays at ${esc(PARK[car].short)})` : ''}</button>
    <button class="btn" data-a="arrived" data-k="${k}" data-v="same">Same as before, just tell me what's next</button></div>`, { kind: 'arrive' });
}
function settingsSheet() {
  const P = pref(st.me), T = S.trip;
  const link = inviteLink();
  const catOpts = (k, v) => `<select id="c-${k}">${[[0, 'Skip'], [1, 'Meh'], [2, 'Like'], [3, 'Love'], [4, `Only with ${nm(other(st.me))}`]].map(([n, l]) => `<option value="${n}" ${n === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  openSheet(`<h2>Settings</h2><p class="sub">Your own preferences only change your suggestions. In Together mode I blend both of yours.</p>
    <label class="fl">This phone belongs to</label>${opts('me', [['a', nm('a')], ['b', nm('b')]], st.me)}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div><label class="fl" for="na">Name 1</label><input type="text" id="na" maxlength="30" value="${esc(S.names.a)}"></div><div><label class="fl" for="nb">Name 2</label><input type="text" id="nb" maxlength="30" value="${esc(S.names.b)}"></div></div>
    <h3 style="margin-top:22px">${esc(nm(st.me))}'s preferences</h3>
    <label class="fl">Longest line ${esc(nm(st.me))} will wait in (minutes)</label>${opts('maxw', MAXW, P.maxWait)}
    <p class="help">Rides over this move to "Worth the wait later", with the time they usually drop under it. Shows don't count: you're sitting down.</p>
    <label class="fl" for="sth">Thrill limit: <span id="sthv">${['Gentle only', 'Small drops', 'Coasters', 'Everything'][P.thrill]}</span></label><input type="range" id="sth" min="0" max="3" step="1" value="${P.thrill}">
    <label class="fl">Repeats</label>${opts('repeat', [[0, 'Always something new'], [1, 'Balanced'], [2, 'I love repeats']], P.repeat)}
    <label class="fl">Walking</label>${opts('walk', [[0, 'Stay close'], [1, 'Normal'], [2, 'Anywhere']], P.walk)}
    <div class="catgrid">${CATS.map(([k, l]) => `<label class="fl" for="c-${k}">${l}</label>${catOpts(k, P.cat[k])}`).join('')}</div>
    <div class="acts" style="margin-top:12px"><button class="btn s" data-a="vetoes">See all vetoes</button></div>
    <h3 style="margin-top:22px">The trip</h3>
    <label class="check"><input type="checkbox" id="thop" ${T.hopper ? 'checked' : ''}> We have Park Hopper</label>
    <label class="check"><input type="checkbox" id="tres" ${T.resort ? 'checked' : ''}> Staying at a Disney resort (Early Entry)</label>
    <label class="check"><input type="checkbox" id="tdlx" ${T.deluxe ? 'checked' : ''}> Deluxe or DVC resort (Extended Evening Hours)</label>
    <label class="check"><input type="checkbox" id="tgps" ${st.dev.gps ? 'checked' : ''}> Use this phone's location for walking times</label>
    <label class="fl">Where's the car?</label>${opts('car', [['none', 'No car'], ['resort', 'At the resort'], ...PK.map(k => [k, PARK[k].short + ' lot'])], T.car || 'none')}
    <label class="fl" for="tend">Last park day</label><input type="date" id="tend" value="${esc(T.end || '')}">
    <div class="acts" style="margin-top:16px"><button class="btn p" data-a="savesettings">Save settings</button></div>
    <h3 style="margin-top:26px">Invite & sync</h3>
    <p class="help">Send this link to ${esc(nm(other(st.me)))} (text it or show the QR code). It opens the same trip on their phone, no account needed. Anyone with the link can join, so keep it between you two.</p>
    <div class="acts" style="margin-top:8px"><button class="btn tl" data-a="copy" data-v="${esc(link)}">Copy invite link</button></div><div class="qr" id="qr"></div>
    <p class="help">Sync: ${esc({ live: 'connected live', ok: 'working', retry: 'reconnecting', offline: 'offline, will catch up', limit: 'relay busy, retrying', connecting: 'connecting', off: 'off' }[syncState] || syncState)}. ${st.outbox.length ? `${st.outbox.length} change(s) waiting to send.` : 'Everything sent.'} ${syncNote ? esc(syncNote) : ''} Data is encrypted with your trip code and passed between your phones through public Nostr relays, which only ever see scrambled text. Each phone keeps a full copy.</p>
    <div class="acts"><button class="btn s" data-a="sync">Sync now</button><button class="btn s" data-a="backup">Copy a backup</button><button class="btn s" data-a="restore">Restore a backup</button></div>
    <p class="help" style="margin-top:18px">Live waits and schedules: ThemeParks.wiki · Weather: Open-Meteo${st.model?.source ? ` · Wait predictions: ${esc(st.model.source)}` : ''} · Not affiliated with Disney.</p>`, { kind: 'settings' });
  setTimeout(() => { try { if (window.QRCode) new QRCode($('#qr'), { text: link, width: 168, height: 168 }); else $('#qr').remove(); } catch { /* ignore */ } }, 30);
}
function inviteLink() {
  const u = new URL(location.href);
  u.hash = `join=${st.trip.code}&a=${encodeURIComponent(S.names.a)}&b=${encodeURIComponent(S.names.b)}`;
  return u.toString();
}

// ---------- onboarding ----------
function welcomeArt() {
  let stars = '';
  for (let i = 0; i < 28; i++) stars += `<g class="twk" style="animation-delay:${(i % 7) * 0.45}s">${sparkleAt(8 + (i * 97) % 404, 6 + (i * 53) % 118, n1(1.5 + (i % 3) * 1.2))}</g>`;
  return `<svg class="castle" viewBox="0 0 420 230" aria-hidden="true"><defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe3f3"/><stop offset="1" stop-color="#b9a3ff"/></linearGradient><mask id="mn"><rect width="420" height="230" fill="#fff"/><circle cx="368" cy="40" r="22" fill="#000"/></mask></defs>
    ${stars}<circle cx="356" cy="50" r="24" fill="#fff4d6" mask="url(#mn)"/>
    ${burst(64, 56, 30, '#ffcf5a', 'b1')}${burst(318, 92, 24, '#ff9ccf', 'b2')}${burst(190, 34, 20, '#8ef0dc', 'b3')}
    <g transform="translate(110 70)">${castleShape('url(#cg)')}</g>
    <path d="M0 230c50-34 120-44 210-40s160 14 210 40z" fill="#1b0f45"/></svg>`;
}
function renderWelcome() {
  const app = $('#app');
  app.dataset.onb = '1';
  const j = parseJoin();
  if (j) { renderJoin(j); return; }
  app.innerHTML = `<div class="welcome"><div class="wrap">${welcomeArt()}<h1>Park Compass</h1>
    <p class="lead">Live waits, your favorite rides, tonight's plans and a sprinkle of pixie dust, turned into one happy answer: what should we do next?</p>
    <div class="panel"><form data-f="start">
      <h2>Let the adventure begin</h2>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div><label class="fl" for="o1">You</label><input type="text" id="o1" maxlength="30" required autocomplete="given-name" value="Michael"></div><div><label class="fl" for="o2">Your partner</label><input type="text" id="o2" maxlength="30" required value="Audrey"></div></div>
      <label class="fl">Longest line you two will wait in</label>${opts('omax', MAXW.map(([v, l]) => [v, l === 'No limit' ? l : l + ' min']), 30)}
      <label class="check"><input type="checkbox" id="ohop" checked> We have Park Hopper</label>
      <label class="check"><input type="checkbox" id="ores"> Staying at a Disney resort (Early Entry)</label>
      <label class="fl">Car today?</label>${opts('car', [['none', 'No car'], ['resort', 'At the resort'], ...PK.map(k => [k, PARK[k].short + ' lot'])], 'none')}
      <div id="ospec"></div>
      <div class="acts" style="margin-top:16px"><button class="btn p">${CI.sparkle}Start our trip</button></div>
    </form>
    <p class="help" style="margin-top:14px">Got an invite link? Just open it on this phone. Or paste it: <input type="text" id="ojoin" placeholder="Paste invite link" aria-label="Invite link"></p></div></div></div>`;
  fillSpecials();
}
function fillSpecials() {
  const el = $('#ospec');
  if (!el || !S) return;
  const sp = specialList().filter(s => s.id);
  el.innerHTML = sp.length ? `<label class="fl">Add to today's plan?</label>${sp.slice(0, 8).map((s, i) => `<label class="check"><input type="checkbox" class="ospec" data-i="${i}" data-id="${s.id}" data-at="${s.at || ''}" data-k="${s.k}" data-opens="${s.opens || ''}" ${s.opens ? 'checked' : ''}> ${esc(s.n)} (${esc(PARK[s.k].short)}, ${esc(s.m)})</label>`).join('')}` : '';
}
function parseJoin() {
  const h = location.hash.slice(1);
  if (!h.startsWith('join=')) return null;
  const q = new URLSearchParams(h);
  const code = q.get('join');
  if (!code || !/^[a-z0-9]{12,40}$/.test(code)) return null;
  return { code, a: (q.get('a') || '').slice(0, 30), b: (q.get('b') || '').slice(0, 30) };
}
function renderJoin(j) {
  $('#app').innerHTML = `<div class="welcome"><div class="wrap">${welcomeArt()}<h1>You're invited!</h1><p class="lead">${esc(j.a || 'Your partner')} started a Park Compass trip for you two. Which one are you?</p>
  <div class="panel"><div class="list"><button class="btn p" data-a="joinas" data-v="b">${CI.sparkle}I'm ${esc(j.b || 'the partner')}</button><button class="btn" data-a="joinas" data-v="a">I'm ${esc(j.a || 'the organizer')}</button></div>
  <p class="help">Your rides, ratings, Hidden Mickeys and notes are saved on this phone and shared with ${esc(j.a || 'your partner')}.</p></div></div></div>`;
  window.__join = j;
}

// ---------- interactions ----------
let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button data-a="undo">Undo</button>' : ''}`;
  t.classList.add('on');
  window.__undo = undo || null;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), undo ? 6000 : 3500);
}
let lastTap = null;
document.addEventListener('pointerdown', e => { lastTap = { x: e.clientX, y: e.clientY }; }, true);
function pixie(x, y, n = 22) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (x == null) ({ x, y } = lastTap || { x: innerWidth / 2, y: innerHeight / 2 });
  const cols = ['#ffcf5a', '#ff9ccf', '#c9b6ff', '#8ef0dc', '#fff'];
  for (let i = 0; i < n; i++) {
    const s = document.createElement('i'), a = Math.random() * Math.PI * 2, d = 40 + Math.random() * 110;
    s.className = 'pix';
    s.style.cssText = `left:${x - 7}px;top:${y - 7}px;--dx:${(Math.cos(a) * d).toFixed(0)}px;--dy:${(Math.sin(a) * d - 30).toFixed(0)}px;background:${cols[i % cols.length]};animation-duration:${(0.7 + Math.random() * 0.6).toFixed(2)}s`;
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 1500);
  }
}
function confetti() { pixie(); }
function celebrate(title, sub) {
  if ($('.celebrate')) return;
  const el = document.createElement('div');
  el.className = 'celebrate';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', title);
  el.innerHTML = `<div class="cele"><div class="cele-ic">${CI.sparkle}</div><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}<button class="btn p" style="margin-top:22px" data-a="unceleb">Magical!</button></div>`;
  document.body.appendChild(el);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const cols = ['#ffcf5a', '#ff5fa2', '#b05cf6', '#5aa9ff', '#22d3b6', '#fff'];
    let b = 0;
    const fire = () => {
      if (!el.isConnected || b++ > 8) return;
      const cx = 12 + Math.random() * 76, cy = 10 + Math.random() * 38, col = cols[b % cols.length];
      for (let i = 0; i < 28; i++) {
        const p = document.createElement('i'), a = i / 28 * Math.PI * 2, d = 60 + Math.random() * 60;
        p.className = 'fw';
        p.style.cssText = `left:${cx}%;top:${cy}%;background:${col};box-shadow:0 0 10px ${col};--dx:${(Math.cos(a) * d).toFixed(0)}px;--dy:${(Math.sin(a) * d).toFixed(0)}px`;
        el.appendChild(p); setTimeout(() => p.remove(), 1400);
      }
      setTimeout(fire, 420);
    };
    fire();
  }
  setTimeout(() => el.remove(), 7000);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied!'); }
  catch { openSheet(`<h2>Copy this</h2><textarea readonly style="min-height:160px">${esc(text)}</textarea>`); }
}
function tick() {
  for (const el of document.querySelectorAll('[data-since]')) {
    const s = Math.max(0, Math.floor((now() - +el.dataset.since) / 1000));
    el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
}

const ACT = {
  tab: b => { st.dev.tab = b.dataset.v; save(); render(); scrollTo(0, 0); },
  mode: b => { st.dev.mode = b.dataset.v; save(); render(); },
  parkpick: () => parkSheet(),
  setpark: b => {
    const k = b.dataset.k;
    if (k === 'off') { emit('loc', { who: us(), park: 'off' }); closeSheet(); return; }
    if (curPark() === k) { closeSheet(); return; }
    arriveSheet(k);
  },
  arrive: b => arriveSheet(b.dataset.k),
  arrived: b => {
    const k = b.dataset.k, v = b.dataset.v;
    if (v === 'drove') emit('trip', { car: k });
    emit('loc', { who: us(), park: k, via: v });
    closeSheet(); toast(`Welcome to ${PARK[k].name}!`); spin();
  },
  detail: b => detailSheet(b.dataset.id),
  inline: b => { emit('line', { who: us(), item: b.dataset.id }); closeSheet(); toast('Timer started. Have fun in line!'); },
  unline: () => { emit('unline', { who: us() }); },
  done: b => { const l = us().map(p => S.line[p]).find(x => x && x.item === b.dataset.id); logSheet(b.dataset.id, b.dataset.w, b.dataset.line || l?.t); },
  notnow: b => { emit('skip', { who: us(), item: b.dataset.id, until: now() + 45 * MIN }); const id = b.dataset.id, w = us(); toast('Hidden for 45 minutes', () => emit('skip', { who: w, item: id, until: 0, undo: 1 })); render(); },
  pixie: () => {
    const cur = curPark();
    if (!cur) return;
    const top = recommend(cur).top.slice(0, 12);
    if (!top.length) return;
    const tot = top.reduce((a, r) => a + Math.sqrt(r.s), 0);
    let x = Math.random() * tot;
    const pick = top.find(r => (x -= Math.sqrt(r.s)) <= 0) || top[0];
    heroPick = { id: pick.it.id, until: now() + 10 * MIN };
    pixie(); render(); scrollTo({ top: 0, behavior: 'smooth' });
  },
  refresh: () => refreshLive(true),
  food: () => foodSheet(),
  note: () => noteSheet(),
  addplan: b => planSheet(null, b.dataset.id, b.dataset.at, b.dataset.opens),
  editplan: b => planSheet(b.dataset.id),
  delplan: b => { const p = S.plans.get(b.dataset.id); emit('unplan', { id: b.dataset.id }); toast('Removed from the plan', p ? () => emit('plan', p) : null); },
  quest: b => { const s = S.quests.get(b.dataset.id); const done = !s?.done; emit('quest', { id: b.dataset.id, done, who: us() }); if (done) { pixie(); checkQuests(); } },
  qdel: b => emit('qdel', { id: b.dataset.id }),
  party: b => { const k = b.dataset.k, key = partyKey(k); emit('trip', { party: { [key]: b.dataset.v === '1' }, partyAsked: { ...(S.trip.partyAsked || {}), [key]: 1 } }); },
  wp: b => { st.dev.wp = b.dataset.k; save(); render(); },
  ws: b => { st.dev.ws = b.dataset.v; save(); render(); },
  jf: b => { st.dev.jf = b.dataset.v; save(); render(); },
  editlog: b => { const l = S.logs.get(b.dataset.id); if (l) logSheet(l.item, l.posted, null, l.id); },
  dellog: b => { const l = S.logs.get(b.dataset.id); emit('unlog', { id: b.dataset.id }); closeSheet(); toast('Deleted', l ? () => emit('log', { ...l }) : null); },
  near: b => { const it = CAT[b.dataset.id]; emit('loc', { who: us(), park: it.p, near: it.id }); closeSheet(); toast(`Got it, you're near ${it.n}`); },
  settings: () => settingsSheet(),
  savesettings: () => saveSettings(),
  copy: b => copy(b.dataset.v),
  sync: () => { connect(); bundle(true); toast('Syncing…'); },
  backup: () => copy(JSON.stringify({ app: 'park-compass', v: 1, code: st.trip.code, events: st.events })),
  restore: () => openSheet(`<h2>Restore a backup</h2><p class="sub">Paste a backup copied from either phone. It merges with what's here; nothing is lost.</p><form data-f="restore"><textarea id="rb" placeholder="Paste here"></textarea><div class="acts" style="margin-top:12px"><button class="btn p">Merge it in</button></div></form>`),
  close: () => closeSheet(),
  maxwait: () => {
    const list = us(), mw = maxWaitFor(list);
    openSheet(`<h2>How long will you wait?</h2><p class="sub">${list.length > 1 ? 'For both of you right now.' : `Just for ${esc(nm(st.me))}.`} Longer lines move to "Worth the wait later", with the time they usually drop.</p><div class="opts">${MAXW.map(([v, l]) => `<button class="opt" data-a="setmax" data-v="${v}" aria-pressed="${v === mw}">${l === 'No limit' ? l : l + ' min'}</button>`).join('')}</div>`, { kind: 'maxwait' });
  },
  setmax: b => { const v = +b.dataset.v; for (const p of us()) if (+pref(p).maxWait !== v) emit('pref', { p, patch: { maxWait: v } }); closeSheet(); toast(v >= 999 ? 'No wait limit. Brave!' : `Max wait: ${v} min`); },
  moment: b => { const cur = curPark(); emit('log', { id: uid(), type: 'moment', mid: b.dataset.id, name: b.dataset.t, park: cur || 'wdw', who: us(), at: now(), note: '' }); st.dev.mskip = 0; save(); pixie(); toast('Saved to your journal. Add the story anytime!'); checkQuests(); render(); },
  mnext: () => { st.dev.mskip = (st.dev.mskip || 0) + 1; save(); render(); },
  unceleb: () => $('.celebrate')?.remove(),
  gps: () => { st.dev.gps = true; save(); startGps(); toast("Location on. I'll use it for walking times."); },
  gpsno: () => { st.dev.gpsNo = now() + 2 * HR; save(); render(); },
  hp: b => { st.dev.hp = b.dataset.k; save(); render(); },
  hm: b => { const id = b.dataset.id, s = S.hm.get(id), done = !s?.done; emit('hm', { id, done, who: us() }); if (done) { pixie(); toast('Found one! Ears up!'); checkQuests(); } if (sheetCtx?.kind === 'hm') hmSheet(sheetCtx.id); },
  hmsheet: b => hmSheet(b.dataset.id),
  vetoes: () => vetoSheet(),
  moreideas: () => { moreIdeas = true; render(); },
  allshows: () => { st.dev.tab = 'waits'; st.dev.ws = 'shows'; st.dev.wp = curPark() || st.dev.wp; save(); render(); scrollTo(0, 0); },
  spot: b => { const v = b.dataset.v, i = +b.dataset.i, sh = viewFor(v); emit('trip', { spots: { ...(S.trip.spots || {}), [v]: i } }); spotOpen = null; toast(`${sh?.spots[i]?.name || 'Spot'} it is. Suggestions will get you there in time.`); render(); },
  spotopen: b => { spotOpen = b.dataset.v || null; render(); },
  skipveto: b => { const id = b.dataset.id, ps = b.dataset.p.split(',').filter(p => p === 'a' || p === 'b'); for (const p of ps) emit('rate', { p, item: id, r: 'never' }); toast(`Vetoed ${CAT[id]?.n || ''}`, () => { for (const p of ps) emit('rate', { p, item: id, r: null }); }); render(); },
  skipkeep: b => { emit('skip', { who: us(), item: b.dataset.id, until: 0, keep: 1 }); toast('Okay, it stays on the list'); render(); },
  undo: () => { const u = window.__undo; window.__undo = null; $('#toast').classList.remove('on'); if (u) u(); },
  star: b => { const box = b.closest('.stars'), v = +b.dataset.v, cur = +box.dataset.stars; const nv = cur === v ? 0 : v; box.dataset.stars = nv; box.querySelectorAll('button').forEach((x, i) => x.classList.toggle('on', i < nv)); },
  joinas: b => {
    const j = window.__join;
    if (!j) return;
    st.trip = { code: j.code, joined: now() }; st.me = b.dataset.v; save();
    history.replaceState(null, '', location.pathname + location.search);
    if (j.a && !S.names.a) ingest([{ i: 'n-a-' + j.code.slice(0, 8), p: 'a', t: 1, k: 'name', d: { p: 'a', name: j.a } }]);
    if (j.b && !S.names.b) ingest([{ i: 'n-b-' + j.code.slice(0, 8), p: 'b', t: 1, k: 'name', d: { p: 'b', name: j.b } }]);
    delete $('#app').dataset.onb;
    st.dev.ms = []; save();
    initSync(); render(); toast(`Welcome, ${nm(st.me)}!`); pixie(innerWidth / 2, innerHeight / 3, 40);
  },
};
function saveSettings() {
  const me = optVal('me');
  if (me && me !== st.me) { st.me = me; save(); }
  const na = $('#na').value.trim(), nb = $('#nb').value.trim();
  if (na && na !== S.names.a) emit('name', { p: 'a', name: na });
  if (nb && nb !== S.names.b) emit('name', { p: 'b', name: nb });
  const P = pref(st.me), cats = {};
  for (const [k] of CATS) cats[k] = +$('#c-' + k).value;
  const patch = { thrill: +$('#sth').value, maxWait: +(optVal('maxw') ?? P.maxWait), repeat: +(optVal('repeat') ?? P.repeat), walk: +(optVal('walk') ?? P.walk), cat: cats };
  if (JSON.stringify(patch) !== JSON.stringify({ thrill: P.thrill, maxWait: P.maxWait, repeat: P.repeat, walk: P.walk, cat: P.cat })) emit('pref', { p: st.me, patch });
  const T = S.trip, tp = { hopper: $('#thop').checked, resort: $('#tres').checked, deluxe: $('#tdlx').checked, car: optVal('car') || 'none', end: $('#tend').value || '' };
  if (Object.keys(tp).some(k => (T[k] ?? (k === 'car' ? 'none' : k === 'end' ? '' : false)) !== tp[k])) emit('trip', tp);
  const g = $('#tgps').checked;
  if (g !== !!st.dev.gps) { st.dev.gps = g; save(); if (g) startGps(); else stopGps(); }
  closeSheet(); toast('Saved');
}

const FORMS = {
  start: () => {
    // Read the whole form first: the first emit re-draws the screen.
    const n1 = $('#o1').value.trim(), n2 = $('#o2').value.trim();
    if (!n1 || !n2) return;
    const trip = { hopper: $('#ohop').checked, resort: $('#ores').checked, car: optVal('car') || 'none', vegan: true };
    const picks = [...document.querySelectorAll('.ospec:checked')].map(c => ({ id: c.dataset.id, at: +c.dataset.at || null, k: c.dataset.k, opens: !!c.dataset.opens }));
    const mx = +(optVal('omax') || 30);
    st.trip = { code: uid(20), created: now() }; st.me = 'a'; st.dev.ms = []; save();
    emit('name', { p: 'a', name: n1 });
    emit('name', { p: 'b', name: n2 });
    emit('trip', trip);
    if (mx !== 30) for (const p of ['a', 'b']) emit('pref', { p, patch: { maxWait: mx } });
    for (const c of picks) {
      const it = CAT[c.id];
      if (!it) continue;
      emit('plan', { id: uid(), title: it.n, park: c.k, item: it.id, date: today(), time: c.at ? hhmm(c.at) : '', opens: c.opens, dur: it.d || 30, who: ['a', 'b'] });
    }
    delete $('#app').dataset.onb;
    initSync(); render(); pixie(innerWidth / 2, innerHeight / 3, 40); setTimeout(settingsSheet, 600);
  },
  log: () => {
    const c = sheetCtx, stars = +($('#sheet .stars')?.dataset.stars || 0);
    const num = id => { const el = $(id); if (!el || el.value === '') return null; const n = Math.round(+el.value); return isFinite(n) ? clamp(n, 0, 300) : null; };
    const note = $('#ln').value.trim();
    if (c.edit) {
      const patch = { note, stars: stars || null };
      if ($('#lp')) { patch.posted = num('#lp'); patch.actual = num('#la'); }
      emit('edit', { id: c.edit, patch }); closeSheet(); toast('Saved'); return;
    }
    const it = CAT[c.id], list = whoVal();
    emit('log', { id: uid(), type: 'ride', item: it.id, name: it.n, park: it.p, who: list, at: now(), posted: num('#lp'), actual: num('#la'), stars: stars || null, note });
    if (list.some(p => S.line[p])) emit('unline', { who: list });
    heroPick = null; closeSheet(); pixie();
    const p = num('#lp'), a = num('#la');
    toast(p != null && a != null && p - a >= 5 ? `Posted ${p}, you waited ${a}. Beat the sign by ${p - a}!` : `${it.n}: stamped!`);
    checkQuests();
  },
  food: () => {
    const area = optVal('area') || 'wdw', place = $('#fp').value, what = $('#fw').value.trim() || $('#fp').selectedOptions[0]?.dataset.w?.split(',')[0] || '';
    const stars = +($('#sheet .stars')?.dataset.stars || 0);
    const v = veganList().find(x => x.n === place && x.p === area);
    emit('log', { id: uid(), type: 'food', park: PK.includes(area) ? area : 'wdw', area: v?.l || (area === 'wdw' ? 'Resort or Disney Springs' : PARK[area].name), place: place || 'Somewhere else', what: what.slice(0, 80), find: $('#ff').checked, vegan: true, who: whoVal(), at: now(), stars: stars || null, note: $('#fn').value.trim() });
    closeSheet(); pixie(); toast('Vegan find logged!'); checkQuests();
  },
  note: () => {
    const t = $('#nn').value.trim();
    if (!t) return;
    const area = optVal('area') || 'wdw';
    emit('log', { id: uid(), type: 'note', park: PK.includes(area) ? area : 'wdw', area: area === 'wdw' ? 'Resort or Disney Springs' : PARK[area].name, who: whoVal(), at: now(), note: t });
    closeSheet(); toast('Saved to the journal');
  },
  plan: () => {
    const c = sheetCtx, park = optVal('park') || 'mk', item = $('#pi').value || null;
    const title = $('#pt').value.trim() || (item ? CAT[item]?.n : '') || 'Plan';
    const date = $('#pd').value || today(), time = $('#ptm').value || '';
    const opens = $('#po').checked && !!item;
    if (!time && !opens) { toast('Pick a time, or tick "when it opens"'); return; }
    let id = c.pid;
    if (!id && item) id = [...S.plans.values()].find(p => p.item === item && p.date === date)?.id;
    emit('plan', { id: id || uid(), title: title.slice(0, 80), park, item, date, time, opens, dur: clamp(+$('#pl').value || 30, 5, 600), who: whoVal(), note: $('#pn').value.trim().slice(0, 200) });
    closeSheet(); toast(c.pid ? 'Plan updated' : id ? 'Already in the plan, updated it' : 'Added to the plan'); pixie();
  },
  qadd: () => { const v = $('#qnew').value.trim(); if (!v) return; emit('qadd', { id: 'c-' + uid(8), t: v }); },
  restore: () => {
    try {
      const j = JSON.parse($('#rb').value);
      if (j.app !== 'park-compass' || !Array.isArray(j.events)) throw new Error('bad');
      const n = ingest(j.events, true);
      st.outbox.push(...j.events.filter(e => valid(e))); save(); queueFlush();
      closeSheet(); toast(`Merged ${n} new entries`);
    } catch { toast("That doesn't look like a Park Compass backup"); }
  },
};

document.addEventListener('click', e => {
  const o = e.target.closest('[data-opt]');
  if (o) {
    const g = o.dataset.opt;
    o.closest('.opts').querySelectorAll(`[data-opt="${g}"]`).forEach(x => x.setAttribute('aria-pressed', String(x === o)));
    if (g.startsWith('rate-') && sheetCtx?.kind === 'detail') { const p = g.slice(5), v = o.dataset.v, id = sheetCtx.id; const same = S.rate[p][id] === v; emit('rate', { p, item: id, r: same ? null : v }); if (same) o.setAttribute('aria-pressed', 'false'); toast(same ? 'Cleared' : v === 'never' ? `Vetoed for ${nm(p)}. Only when ${nm(p)} is with you.` : v === 'with' ? `Only when ${nm(p)} and ${nm(other(p))} are together` : 'Noted!'); }
    if (g === 'area' && sheetCtx?.kind === 'food') { $('#fp').innerHTML = placeOpts(veganList(), o.dataset.v); fillWhat(); }
    if (g === 'park' && sheetCtx?.kind === 'plan') {
      const k = o.dataset.v, sel = $('#pi');
      sel.innerHTML = '<option value="">Something else</option>' + (PK.includes(k) ? itemsIn(k).filter(x => x.a > 0 && !x.f.includes('x')).sort((a, b) => a.n.localeCompare(b.n)).map(x => `<option value="${x.id}">${esc(x.n)}</option>`).join('') : '');
    }
    return;
  }
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const f = ACT[b.dataset.a];
  if (f) { e.preventDefault(); f(b, e); }
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-f]');
  if (!f) return;
  e.preventDefault();
  FORMS[f.dataset.f]?.();
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'wq') { const k = st.dev.wp || curPark() || 'mk'; $('#wl').innerHTML = waitRows(k, t.value); }
  if (t.id === 'sth') $('#sthv').textContent = ['Gentle only', 'Small drops', 'Coasters', 'Everything'][+t.value];
  if (t.id === 'ojoin' && t.value.includes('#join=')) { try { location.hash = new URL(t.value.trim()).hash; } catch { location.hash = t.value.slice(t.value.indexOf('#')); } }
});
document.addEventListener('change', e => {
  if (e.target.id === 'fp') fillWhat();
  if (e.target.id === 'pi') { const it = CAT[e.target.value], t = $('#pt'); if (it && t && !t.value) t.value = it.n; if (it) $('#pl').value = it.d || 30; }
});
$('#scrim').addEventListener('click', closeSheet);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
addEventListener('hashchange', () => { if (parseJoin() && !st.trip) { delete $('#app').dataset.onb; renderWelcome(); } else if (parseJoin() && st.trip && parseJoin().code !== st.trip.code) toast('You already have a trip on this phone. Settings → backup first, then clear it to join another.'); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { refreshLive(); refreshWx(); if (TOPIC) { connect(); } render(); } });
addEventListener('online', () => { connect(); flush(); refreshLive(true); });

// ---------- start ----------
fold();
zones();
if (st.dev.gps) startGps();
if (st.trip && parseJoin() && parseJoin().code === st.trip.code) history.replaceState(null, '', location.pathname + location.search);
render();
initSync();
refreshLive(true).then(() => { if ($('#ospec')) fillSpecials(); });
refreshWx();
loadFiles();
setInterval(() => { if (document.visibilityState === 'visible') refreshLive(); }, 60000);
setInterval(() => { if (document.visibilityState === 'visible' && !$('#sheet').classList.contains('on')) render(); }, 30000);
setInterval(tick, 1000);
setInterval(refreshWx, 30 * MIN);
})();
