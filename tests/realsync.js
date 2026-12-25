// Two phones, real public relays, local copy of the new site.
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const site = path.resolve(process.argv[2] || '.'), port = 8766;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
http.createServer((q, r) => { const f = path.join(site, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); r.end(b); }); }).listen(port);
(async () => {
  const b = await chromium.launch(); const errs = [];
  const mk = async l => { const c = await b.newContext({ viewport: { width: 390, height: 844 } }); const p = await c.newPage(); p.on('pageerror', e => errs.push(l + ': ' + e)); return p; };
  const close = async p => { for (let i = 0; i < 4; i++) { const x = await p.$('.celebrate [data-a=unceleb], [data-a=unceleb]'); if (x) { await x.click().catch(() => {}); await p.waitForTimeout(300); } } };
  const A = await mk('A');
  await A.goto(`http://localhost:${port}/`); await A.waitForTimeout(1500);
  await A.click('form[data-f=start] button.btn.p'); await A.waitForTimeout(1500);
  const link = await A.$eval('[data-a=copy]', x => x.dataset.v);
  await A.click('[data-a=close]').catch(() => {});
  const t0 = Date.now();
  for (let i = 0; i < 30 && !/live/i.test(await A.evaluate(() => document.querySelector('header')?.innerText || '')); i++) await A.waitForTimeout(500);
  console.log('A header:', (await A.$eval('header', e => e.innerText.replace(/\s+/g, ' '))).slice(-40), `(${Date.now() - t0} ms)`);
  // A does a magical moment so there's something to sync
  await A.click('[data-a=tab][data-v=next]').catch(() => {}); await A.waitForTimeout(500);
  const hasMoment = await A.$('[data-a=moment]'); if (hasMoment) { await hasMoment.click(); await A.waitForTimeout(800); await close(A); }
  console.log('A did a moment:', !!hasMoment);
  const B = await mk('B');
  await B.goto(link.replace(/^https?:\/\/[^/#]+\/?/, `http://localhost:${port}/`)); await B.waitForTimeout(1500);
  await B.click('[data-a=joinas][data-v=b]'); await B.waitForTimeout(1000); await close(B);
  let got = [];
  for (let i = 0; i < 40; i++) { await B.click('[data-a=tab][data-v=journal]').catch(() => {}); got = await B.$$eval('.entry b', els => els.map(e => e.textContent)); if (got.length) break; await B.waitForTimeout(1000); }
  console.log('B journal (from A via real relays):', got);
  // B finds a Hidden Mickey; A should see it
  await B.click('[data-a=tab][data-v=quests]'); await B.waitForTimeout(500);
  await B.$$eval('details', ds => { const d = ds.find(x => x.querySelector('.hmb')); if (d) d.open = true; });
  await B.click('.hm .hmb'); await B.waitForTimeout(500); await close(B);
  let kp = '';
  for (let i = 0; i < 30; i++) { await A.click('[data-a=tab][data-v=quests]').catch(() => {}); await A.waitForTimeout(800); kp = await A.$$eval('.kpis > *', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()).join(' | ')).catch(() => ''); if (/1Hidden/.test(kp)) break; }
  console.log('A kpis (from B via real relays):', kp);
  const set = async p => { await p.click('[data-a=settings], .me').catch(() => {}); await p.waitForTimeout(500); return (await p.$$eval('#sheet .help', els => els.map(e => e.textContent).find(t => /^Sync/.test(t)) || '')).slice(0, 110); };
  console.log('A settings:', await set(A)); console.log('B settings:', await set(B));
  console.log('errors:', errs.length ? errs : 'none');
  await b.close(); process.exit(0);
})();
