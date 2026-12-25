// Two-phone end-to-end test for Park Compass with mocked network.
// Usage: node e2e.js <site-dir> <data-dir> <out-dir>
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const [site, dataDir, out] = process.argv.slice(2).map(p => path.resolve(p));
fs.mkdirSync(out, { recursive: true });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(site, p);
  if (!f.startsWith(site) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(8765);

// The test runs on a fake clock: yesterday afternoon, with the overnight
// feed turned into a plausible open park (posted waits by appeal, a
// forecast shaped like a normal day, showtimes as published).
const FAKE = Date.parse(process.env.FAKE_TIME || '2026-12-21T19:30:00Z');
const realStart = Date.now();
const fakeNow = () => FAKE + (Date.now() - realStart);
const win = {}; new Function('window', fs.readFileSync(path.join(site, 'data.js'), 'utf8'))(win);
const APPEAL = {}; for (const c of win.CATALOG) APPEAL[c.id] = c;
const hash = s => { let h = 7; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
const shape = h => h < 9 ? 0.3 : h < 11 ? 0.7 : h < 16 ? 1 : h < 19 ? 0.8 : 0.55;
const etHour = ms => +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(ms);
function openPark(buf) {
  const j = JSON.parse(buf), t = fakeNow();
  for (const x of j.liveData || []) {
    if (x.status === 'REFURBISHMENT') continue;
    const c = APPEAL[x.id];
    const cover = [...(x.showtimes || []), ...(x.operatingHours || [])].some(s => Date.parse(s.startTime) - 3 * 3600e3 <= t && Date.parse(s.endTime) >= t);
    if (x.entityType === 'ATTRACTION' && !(x.showtimes || []).length) {
      const a = c ? c.a : 2, hh = hash(x.id);
      const base = a >= 5 ? 55 + hh % 40 : a >= 4 ? 30 + hh % 25 : a >= 3 ? 12 + hh % 18 : 5 + hh % 8;
      const day = new Date(t - 5 * 3600e3).toISOString().slice(0, 10);
      x.forecast = []; for (let h = 9; h <= 22; h++) x.forecast.push({ time: `${day}T${String(h).padStart(2, '0')}:00:00-05:00`, waitTime: Math.round(base * shape(h) / 5) * 5 });
      x.status = 'OPERATING';
      x.queue = { ...(x.queue || {}), STANDBY: { waitTime: Math.max(0, Math.round(base * shape(etHour(t)) / 5) * 5) } };
      if (/^Space Mountain/.test(x.name)) x.status = 'DOWN';
    } else if (cover || (x.showtimes || []).some(s => Date.parse(s.startTime) > t && Date.parse(s.startTime) - t < 10 * 3600e3)) x.status = 'OPERATING';
  }
  return JSON.stringify(j);
}

// Fake Nostr relays, all sharing one store, like real relays that each got
// the same events. Signatures and ids are checked the way real relays do.
const relay = [];
const subs = new Set();
const crypto = require('crypto');
let secp = null;
async function fakeRelay(ws, label, errors) {
  secp = secp || await import(path.join(site, 'vendor', 'secp256k1.js'));
  const url = ws.url();
  if (/damus/.test(url)) { ws.close(); return; } // one relay is down
  const mine = new Map();
  ws.onMessage(async raw => {
    const d = JSON.parse(raw);
    if (d[0] === 'EVENT') {
      const ev = d[1];
      const ser = JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]);
      const id = crypto.createHash('sha256').update(ser).digest('hex');
      const good = id === ev.id && await secp.schnorr.verifyAsync(Buffer.from(ev.sig, 'hex'), Buffer.from(id, 'hex'), Buffer.from(ev.pubkey, 'hex'));
      if (!good) errors.push(`${label}: bad event signature/id`);
      if (ev.content.length > 60000) errors.push(`${label}: event too large ${ev.content.length}`);
      if (good && !relay.some(e => e.id === ev.id)) {
        relay.push(ev);
        for (const sb of subs) if (sb.match(ev)) sb.ws.send(JSON.stringify(['EVENT', sb.id, ev]));
      }
      ws.send(JSON.stringify(['OK', ev.id, good, good ? '' : 'invalid: bad signature']));
    } else if (d[0] === 'REQ') {
      const f = d[2] || {};
      const match = ev => (!f.kinds || f.kinds.includes(ev.kind)) && (!f['#t'] || ev.tags.some(t => t[0] === 't' && f['#t'].includes(t[1]))) && (!f.since || ev.created_at >= f.since);
      for (const ev of relay) if (match(ev)) ws.send(JSON.stringify(['EVENT', d[1], ev]));
      ws.send(JSON.stringify(['EOSE', d[1]]));
      const sb = { ws, id: d[1], match: ev => (!f.kinds || f.kinds.includes(ev.kind)) && (!f['#t'] || ev.tags.some(t => t[0] === 't' && f['#t'].includes(t[1]))) };
      subs.add(sb); mine.set(d[1], sb);
    } else if (d[0] === 'CLOSE') { const sb = mine.get(d[1]); if (sb) subs.delete(sb); }
  });
  ws.onClose(() => { for (const sb of mine.values()) subs.delete(sb); });
}
async function mock(ctx, label, errors) {
  await ctx.routeWebSocket(/^wss:\/\//, ws => fakeRelay(ws, label, errors));
  await ctx.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com|cdnjs\.cloudflare\.com/.test(u.hostname)) return route.continue();
    if (u.hostname === 'api.themeparks.wiki') {
      const m = u.pathname.match(/entity\/([^/]+)\/(live|schedule)/);
      const f = m && path.join(dataDir, `${m[2] === 'live' ? 'live' : 'sched'}_${m[1]}.json`);
      if (f && fs.existsSync(f)) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: m[2] === 'live' ? openPark(fs.readFileSync(f, 'utf8')) : fs.readFileSync(f) });
      return route.fulfill({ status: 404, body: '' });
    }
    if (u.hostname === 'api.open-meteo.com') {
      const t0 = new Date(fakeNow()); t0.setUTCMinutes(0, 0, 0);
      const times = [], temps = [], pr = [];
      for (let i = -12; i < 36; i++) { const d = new Date(t0.getTime() + i * 3600e3 - 5 * 3600e3); times.push(d.toISOString().slice(0, 16)); temps.push(74); pr.push(i >= 0 && i < 3 ? 20 : 10); }
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ current: { temperature_2m: 76, weather_code: 1 }, hourly: { time: times, temperature_2m: temps, precipitation_probability: pr } }) });
    }
    return route.abort();
  });
}

(async () => {
  const errors = [];
  const browser = await chromium.launch();
  const mk = async label => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'America/New_York', colorScheme: 'light' });
    await mock(ctx, label, errors);
    await ctx.clock.install({ time: fakeNow() });
    await ctx.clock.resume();
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`${label} pageerror: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::|Failed to load resource/.test(m.text())) errors.push(`${label} console: ${m.text()}`); });
    return page;
  };
  const shot = async (page, name) => page.screenshot({ path: path.join(out, name + '.png'), fullPage: false });
  const full = async (page, name) => page.screenshot({ path: path.join(out, name + '.png'), fullPage: true });
  const dismiss = async page => { await page.waitForTimeout(900); if (await page.$('.celebrate')) { console.log('celebration:', await page.$eval('.celebrate h2', e => e.textContent)); await page.click('[data-a=unceleb]'); await page.waitForTimeout(200); } };

  // phone A starts a trip
  const A = await mk('A');
  await A.goto('http://localhost:8765/');
  await A.waitForTimeout(1500);
  await shot(A, '01-welcome');
  const spec = await A.$$eval('.ospec', els => els.map(e => e.parentElement.textContent.trim()));
  console.log('specials offered:', spec.length, spec.slice(0, 6));
  console.log('prefilled names:', await A.$eval('#o1', e => e.value), await A.$eval('#o2', e => e.value));
  await A.click('[data-opt=car][data-v=mk]');
  await A.click('form[data-f=start] button.btn.p');
  await A.waitForTimeout(1200);
  await shot(A, '02-settings-after-start');
  const link = await A.$eval('[data-a=copy]', b => b.dataset.v);
  console.log('invite link:', link.replace(/join=[a-z0-9]+/, 'join=<code>'));
  await A.click('[data-a=close]');
  await A.waitForTimeout(400);
  await shot(A, '03-home-no-park');
  // set park MK
  await A.click('.pcard[data-k=mk]');
  await A.waitForTimeout(300);
  await A.click('[data-a=arrived][data-v=drove]');
  await A.waitForTimeout(800);
  await shot(A, '04-home-mk');
  await full(A, '04b-home-mk-full');
  const hero = await A.$eval('.hero h1', e => e.textContent).catch(() => null);
  console.log('hero at MK:', hero);
  const alerts = await A.$$eval('.alert b', els => els.map(e => e.textContent));
  console.log('alerts:', alerts);
  console.log('max chip:', await A.$eval('[data-a=maxwait]', e => e.textContent.trim()));
  console.log('trail stops:', await A.$$eval('.trail .stop b', els => els.map(e => e.textContent)));
  console.log('trail legs:', await A.$$eval('.trail .leg', els => els.map(e => e.textContent.trim())));
  console.log('moment:', await A.$eval('.moment h3', e => e.textContent).catch(() => null));
  console.log('worth the wait later:', await A.$$eval('section', ss => ss.filter(s => /Worth the wait/.test(s.textContent)).map(s => s.querySelectorAll('.row').length)));
  console.log('hero why:', await A.$$eval('.hero .why span', els => els.map(e => e.textContent)));
  // party answer if asked
  if (await A.$('[data-a=party][data-v="0"]')) { await A.click('[data-a=party][data-v="0"]'); await A.waitForTimeout(400); }
  // log the hero
  await A.click('.hero [data-a=done]');
  await A.waitForTimeout(400);
  await A.fill('#la', '12');
  await A.fill('#ln', 'Front row! The bats were new to us.');
  await A.click('#sheet .stars [data-v="5"]');
  await A.click('form[data-f=log] button.btn.p');
  await dismiss(A);
  const hero2 = await A.$eval('.hero h1', e => e.textContent).catch(() => null);
  console.log('hero after logging:', hero2);
  await shot(A, '05-after-log');
  // in line flow
  await A.click('.hero [data-a=inline]');
  await A.waitForTimeout(1500);
  await shot(A, '06-in-line');
  await A.click('.hero [data-a=unline]');
  await A.waitForTimeout(400);
  // magical moment
  if (await A.$('[data-a=moment]')) { await A.click('[data-a=moment]'); await dismiss(A); }
  // Audrey vetoes the current hero ride; together mode should drop it
  const vetoed = await A.$eval('.hero h1', e => e.textContent).catch(() => null);
  await A.click('.hero [data-a=detail]');
  await A.waitForTimeout(300);
  await shot(A, '06b-detail-ratings');
  await A.click('#sheet [data-opt=rate-b][data-v=never]');
  await A.waitForTimeout(300);
  await A.click('[data-a=close]');
  await A.waitForTimeout(300);
  const afterVeto = await A.$eval('.hero h1', e => e.textContent).catch(() => null);
  console.log('veto test:', vetoed, '->', afterVeto, afterVeto !== vetoed ? 'OK' : 'FAIL');
  await A.click('[data-a=mode][data-v=solo]');
  await A.waitForTimeout(300);
  console.log('solo (Michael only) hero:', await A.$eval('.hero h1', e => e.textContent).catch(() => null));
  await A.click('[data-a=mode][data-v=together]');
  // max wait chip
  await A.click('[data-a=maxwait]');
  await A.waitForTimeout(200);
  await A.click('#sheet [data-a=setmax][data-v="45"]');
  await A.waitForTimeout(300);
  console.log('max chip after:', await A.$eval('[data-a=maxwait]', e => e.textContent.trim()));

  // phone B joins
  const B = await mk('B');
  await B.goto(link);
  await B.waitForTimeout(800);
  await shot(B, '07-join');
  await B.click('[data-a=joinas][data-v=b]');
  await dismiss(B);
  await B.waitForTimeout(1500);
  await dismiss(B);
  await shot(B, '08-B-home');
  const bNames = await B.$eval('.me span:last-child', e => e.textContent);
  const bPark = await B.$eval('.chip.park', e => e.textContent.trim());
  console.log('B sees me =', bNames, '| park chip =', bPark);
  // B: journal shows A's log?
  await B.click('[data-a=tab][data-v=journal]');
  await B.waitForTimeout(400);
  const bJournal = await B.$$eval('.entry b', els => els.map(e => e.textContent));
  console.log('B journal entries:', bJournal);
  await full(B, '09-B-journal');
  // B logs vegan food solo
  await B.click('[data-a=mode][data-v=solo]');
  await B.click('[data-a=food]');
  await B.waitForTimeout(300);
  await shot(B, '10-B-food');
  await B.click('[data-opt=area][data-v=mk]');
  await B.selectOption('#fp', { index: 0 });
  await B.fill('#fw', 'Dole Whip float');
  await B.click('form[data-f=food] button.btn.p');
  await dismiss(B);
  // B finds a Hidden Mickey on the Quests tab
  await B.click('[data-a=tab][data-v=quests]');
  await B.waitForTimeout(400);
  const hmOpen = await B.$$eval('details', ds => { const d = ds.find(x => x.querySelector('.hmb')); if (d) d.open = true; return !!d; });
  const hmCount = await B.$$eval('.hm', e => e.length);
  console.log('B hidden mickey rows:', hmCount, 'group open', hmOpen);
  await B.click('.hm .hmb');
  await B.waitForTimeout(300);
  await dismiss(B);
  await full(B, '10b-B-hidden-mickeys');

  // A plans a block at AK (Twilight Tales style)
  await A.click('[data-a=tab][data-v=plan]');
  await A.waitForTimeout(300);
  await full(A, '11-A-plan');
  await A.click('[data-a=addplan]');
  await A.waitForTimeout(300);
  await A.click('#sheet [data-opt=park][data-v=ak]');
  await A.waitForTimeout(200);
  const tw = await A.$$eval('#pi option', os => os.filter(o => /Twilight/.test(o.textContent)).map(o => o.value));
  if (tw[0]) await A.selectOption('#pi', tw[0]);
  await A.check('#po');
  await A.fill('#ptm', '18:00');
  await A.click('form[data-f=plan] button.btn.p');
  await A.waitForTimeout(500);
  await dismiss(A);
  await full(A, '12-A-plan-added');
  // wait for poll to sync B's food
  await A.waitForTimeout(31000);
  await dismiss(A);
  await A.click('[data-a=tab][data-v=quests]');
  await A.waitForTimeout(500);
  const finds = await A.$eval('.kpis + .help', e => e.textContent);
  console.log('A quests help:', finds);
  const hmKpi = await A.$$eval('.kpis > *', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  console.log('A kpis:', hmKpi);
  await full(A, '13-A-quests');
  await A.click('[data-a=tab][data-v=waits]');
  await A.waitForTimeout(400);
  await full(A, '14-A-waits');
  await A.click('[data-a=ws][data-v=shows]');
  await A.waitForTimeout(300);
  console.log('showtimes rows:', await A.$$eval('#wl .row .t', els => els.slice(0, 5).map(e => e.textContent)));
  await full(A, '14b-A-showtimes');
  await A.click('[data-a=ws][data-v=best]');
  await A.waitForTimeout(200);
  await A.click('.row[data-a=detail]');
  await A.waitForTimeout(400);
  await shot(A, '15-A-detail');
  await A.click('[data-a=close]');
  await A.click('[data-a=tab][data-v=next]');
  await A.waitForTimeout(400);
  await full(A, '16-A-next-with-block');
  // B sees the plan?
  await B.waitForTimeout(1000);
  await dismiss(B);
  await B.click('[data-a=tab][data-v=plan]');
  await B.waitForTimeout(31000);
  await dismiss(B);
  await B.click('[data-a=tab][data-v=plan]');
  const bPlans = await B.$$eval('.entry b', els => els.map(e => e.textContent));
  console.log('B plans:', bPlans);
  // dark mode check
  await A.emulateMedia({ colorScheme: 'dark' });
  await A.waitForTimeout(300);
  await full(A, '17-A-dark');
  await A.click('[data-a=tab][data-v=next]');
  await A.waitForTimeout(300);
  await full(A, '18-A-dark-next');
  console.log('relay events:', relay.length, 'max content', Math.max(...relay.map(m => m.content.length)));
  console.log('ERRORS:', errors.length ? errors : 'none');
  await browser.close();
  srv.close();
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });
