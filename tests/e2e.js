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
const SMART = process.env.SCENARIO === 'smart';
const FAKE = Date.parse(process.env.FAKE_TIME || (SMART ? new Date().toISOString().slice(0, 10) + 'T19:30:00Z' : '2026-12-21T19:30:00Z'));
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
    if (u.hostname === 'api.open-meteo.com' && u.searchParams.has('minutely_15')) {
      // SCENARIO=smart: rain from about 10 to 70 minutes from now
      const q0 = Math.floor(fakeNow() / 900e3) * 900e3, time = [], precipitation = [];
      for (let i = 0; i < 12; i++) { const t = q0 + (i + 1) * 900e3; time.push(new Date(t - 5 * 3600e3).toISOString().slice(0, 16)); precipitation.push(SMART && i >= 1 && i <= 4 ? 1.2 : 0); }
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ minutely_15: { time, precipitation } }) });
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

  if (SMART) { await smartFlow(mk, dismiss, full, errors); await browser.close(); srv.close(); console.log('ERRORS:', errors.length ? errors : 'none'); return; }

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

// SCENARIO=smart: rain radar, skip learning, walking pace, personal waits.
async function smartFlow(mk, dismiss, full, errors) {
  const A = await mk('A');
  A.setDefaultTimeout(6000);
  const ff = async m => { await A.clock.fastForward(Math.round(m * 60000)); await A.waitForTimeout(400); };
  const heroId = () => A.$eval('.hero [data-a=detail], .hero [data-a=done]', b => b.dataset.id).catch(() => null);
  const name = id => A.evaluate(i => CATALOG.find(c => c.id === i)?.n, id);
  await A.goto('http://localhost:8765/'); await A.waitForTimeout(1500);
  await A.click('form[data-f=start] button.btn.p'); await A.waitForTimeout(1200);
  await A.click('[data-a=close]').catch(() => {});
  await A.click('.pcard[data-k=mk]'); await A.waitForTimeout(500);
  await A.click('[data-a=arrived][data-v=transport]').catch(() => A.click('[data-a=arrived] >> nth=1'));
  await A.waitForTimeout(1500); await dismiss(A);
  // 1. rain radar
  const alerts = await A.$$eval('.alert b', els => els.map(e => e.textContent));
  const h0 = await heroId(), indoor = await A.evaluate(i => CATALOG.find(c => c.id === i)?.i, h0);
  const why = await A.$$eval('.hero .why span, .hero .tag', els => els.map(e => e.textContent));
  console.log('rain alert:', alerts.find(a => /rain/i.test(a)) || 'NONE');
  console.log('hero in rain:', await name(h0), '| indoor:', !!indoor, '| why:', why.slice(0, 4));
  if (!alerts.some(a => /Rain likely in ~\d+ min/.test(a))) errors.push('smart: no rain alert');
  if (!indoor) errors.push('smart: hero not indoor before rain');
  if (!why.some(t => /before the rain|out of the rain/.test(t))) errors.push('smart: hero has no rain reason');
  await full(A, 'smart-01-rain');
  // 5. viewing spots for tonight's parade
  const vw = await A.$eval('.spots', e => e.closest('section').querySelector('.sh small').textContent).catch(() => null);
  console.log('where to watch:', vw || 'NONE');
  if (!vw) errors.push('smart: no viewing card');
  else {
    console.log('spots offered:', await A.$$eval('.spot b', els => els.map(e => e.textContent)));
    await A.click('.spot [data-a=spot] >> nth=1'); await A.waitForTimeout(500);
    const mine = await A.$eval('.spots .mine', e => e.innerText.replace(/\s+/g, ' ')).catch(() => '');
    console.log('chosen:', mine.slice(0, 160));
    if (!/Be there by/.test(mine)) errors.push('smart: chosen spot has no time');
    await A.$eval('.spots', e => e.scrollIntoView());
    await A.screenshot({ path: require('path').join(process.argv[4] || 'tests/out', 'smart-00-spots.png') });
  }
  // 2. skip the same thing three times
  const X = h0; let skips = 0;
  for (let i = 0; i < 6 && skips < 3; i++) {
    if (await heroId() === X) { await A.click('.hero [data-a=notnow]'); skips++; await A.waitForTimeout(300); }
    if (skips < 3) await ff(46);
  }
  await A.click('[data-a=tab][data-v=next]'); await A.waitForTimeout(400);
  const ask = await A.$eval('.alert.ask b', e => e.textContent).catch(() => null);
  console.log('skipped', skips, 'times; prompt:', ask || 'NONE');
  if (skips === 3 && !ask) errors.push('smart: no skip prompt after 3 skips');
  if (ask) {
    await full(A, 'smart-02-skip-ask');
    await A.click('.alert.ask [data-a=skipveto] >> nth=0'); await A.waitForTimeout(500);
    const vetoed = await A.evaluate(() => document.querySelector('#toast')?.textContent || '');
    console.log('after "Neither of us":', vetoed.trim(), '| prompt gone:', !(await A.$('.alert.ask')));
  }
  // 3. walking pace: log a ride, walk 40% slower than estimated, tap "We're in line", ride, repeat
  const g = id => A.evaluate(i => CATALOG.find(c => c.id === i)?.g, id);
  const est = (a, b) => { const R = 6371000, r = x => x * Math.PI / 180, dLa = r(b[0] - a[0]), dLo = r(b[1] - a[1]); const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)) * 1.35 / 75; };
  const logIt = async (posted, actual) => { await A.waitForSelector('form[data-f=log]'); await A.fill('#lp', String(posted)); await A.fill('#la', String(actual)); await A.click('form[data-f=log] button.btn.p'); await A.waitForTimeout(600); await dismiss(A); await dismiss(A); };
  // rides open in the fake park, in a loop 4–12 estimated minutes apart
  const rides = await A.evaluate(() => [...document.querySelectorAll('[data-a=tab]')].length && CATALOG.filter(c => c.p === 'mk' && c.k === 'ride' && c.g && !c.f.includes('x')).map(c => ({ id: c.id, g: c.g })));
  await A.click('[data-a=tab][data-v=waits]'); await A.waitForTimeout(500);
  const onWaits = new Set(await A.$$eval('[data-a=detail]', els => els.map(e => e.dataset.id)));
  const path = [rides.find(r => onWaits.has(r.id))];
  while (path.length < 5) { const cur = path[path.length - 1]; const nx = rides.find(r => onWaits.has(r.id) && !path.includes(r) && est(cur.g, r.g) >= 4 && est(cur.g, r.g) <= 12); if (!nx) break; path.push(nx); }
  const startLine = async id => { await A.click('[data-a=tab][data-v=waits]'); await A.waitForTimeout(300); await A.click(`[data-a=detail][data-id="${id}"]`); await A.waitForTimeout(300); await A.click('#sheet [data-a=inline]'); await A.waitForTimeout(300); };
  await startLine(path[0].id); await ff(10);
  await A.click('[data-a=tab][data-v=next]'); await A.waitForTimeout(300);
  await A.click('.hero [data-a=done]'); await logIt(40, 25);
  console.log('walk path:', path.map(r => r.id.slice(0, 8)).join(' > '));
  let walks = 0, last = path[0].id;
  for (let i = 1; i < path.length; i++) {
    await ff(est(path[i - 1].g, path[i].g) * 1.4);
    await startLine(path[i].id); await ff(8);
    await A.click('[data-a=tab][data-v=next]'); await A.waitForTimeout(300);
    await A.click('.hero [data-a=done]'); await logIt(40, 25);
    walks++; last = path[i].id;
  }
  await A.click('[data-a=tab][data-v=waits]'); await A.waitForTimeout(500);
  const pace = await A.$$eval('.help', els => els.map(e => e.textContent).find(t => /pace/.test(t)) || '');
  console.log('walks timed:', walks, '| pace note:', (pace.match(/[^.]*pace[^.]*\./) || ['NONE'])[0].trim());
  if (walks >= 3 && !/slower than the estimates/.test(pace)) errors.push('smart: pace not learned');
  // 4. personal waits: log the same ride twice, then open its page
  await startLine(last); await ff(5); await A.click('[data-a=tab][data-v=next]'); await A.waitForTimeout(300);
  await A.click('.hero [data-a=done]'); await logIt(40, 24);
  await A.click('[data-a=tab][data-v=waits]'); await A.waitForTimeout(300);
  await A.click(`[data-a=detail][data-id="${last}"]`); await A.waitForTimeout(500);
  const note = await A.$$eval('#sheet .help', els => els.map(e => e.textContent).find(t => /Posted waits/.test(t)) || 'NONE');
  console.log('ride page note:', note);
  if (!/run [34]\d% high/.test(note)) errors.push('smart: no personal wait note');
  await full(A, 'smart-03-ride-page');
}
