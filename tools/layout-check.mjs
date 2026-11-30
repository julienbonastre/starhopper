// Measures the on-screen controls at phone, tablet and desktop sizes, in the states a player reaches, and fails if any overlap.
//   node tools/layout-check.mjs [--shots <dir>] [--tag before|after]
// States: flight, a long-named target (flash, target bar), its info card, and the ?perf panel (phones only).
// Needs `npm run data && npm run build:dev` first.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const shots = arg('shots', ''), tag = arg('tag', 'after');
if (shots) mkdirSync(shots, { recursive: true });
const port = 9000 + Math.floor(Math.random() * 900);
const { chromium } = createRequire(import.meta.url)('playwright');
const server = spawn(process.execPath, [path.join(root, 'web', 'serve.mjs'), String(port)], { stdio: 'ignore' });
const sizes = [[780, 360, 1], [667, 375, 1], [844, 390, 1], [932, 430, 1], [1512, 982, 0], [1920, 1080, 0]];
// what is measured; 'track' and 'thumb' are the throttle's line and knob
const SEL = { bar: '#tc', hud: '#hud', menu: '#menu', track: '#thr i', thumb: '#thrk', hold: '#cz', joy: '#joy', tb: '#tb', info: '#info', msg: '#msg', perf: '#perf' };
const hit = (a, b) => a && b && Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1;
let bad = 0;
const measure = (page) => page.evaluate((SEL) => {
  const out = { vw: innerWidth, vh: innerHeight, items: {}, hits: [] };
  for (const [k, sel] of Object.entries(SEL)) {
    const e = document.querySelector(sel); if (!e) continue;
    const s = getComputedStyle(e), b = e.getBoundingClientRect();
    if (e.hidden || s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.05 || !b.width || !b.height) continue;
    let bb = b;
    if (k === 'msg') { const g = document.createRange(); g.selectNodeContents(e); bb = g.getBoundingClientRect(); if (!bb.width) continue; }   // the text, not the full-width box
    out.items[k] = { l: bb.left, t: bb.top, r: bb.right, b: bb.bottom };
  }
  // touch targets of the time bar: does a tap 19px above and below the centre still land on the button?
  if (matchMedia('(pointer: coarse)').matches) for (const e of document.querySelectorAll('#tc button')) {
    const b = e.getBoundingClientRect(); if (!b.width) continue;
    const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    if (![-19, 19].every((d) => document.elementFromPoint(cx, cy + d) === e)) out.hits.push(e.id);
  }
  // a hidden HUD row must take no room
  out.hiddenRows = [...document.querySelectorAll('#hud > div[hidden]')].filter((e) => e.getBoundingClientRect().height > 0).map((e) => e.id);
  // the quasar note, forced visible: wrapped, not cut off by the panel
  const q = document.getElementById('hqr');
  if (q) {
    const was = q.hidden; q.hidden = false;
    const sp = q.querySelector('span');
    out.quasarCut = sp.scrollWidth > sp.clientWidth + 1 || q.getBoundingClientRect().right > document.getElementById('hud').getBoundingClientRect().right;
    q.hidden = was;
  }
  return out;
}, SEL);
try {
  await new Promise((r) => setTimeout(r, 500));
  const browser = await chromium.launch({
    ...(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : { channel: 'chrome' }),
    args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  for (const [w, h, touch] of sizes) for (const perf of touch ? [0, 1] : [0]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: !!touch, isMobile: !!touch });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?jd=2461390&q=0${perf ? '&perf' : ''}`);
    await page.waitForFunction(() => window.SH && window.SH.ready, null, { timeout: 180000 });
    await page.waitForTimeout(1500);
    await page.click('#go'); await page.waitForTimeout(2500);
    const label = `${w}x${h}${perf ? ' perf' : ''}`;
    const report = async (state, wantInfo) => {
      const r = await measure(page), i = r.items, problems = [], keys = Object.keys(i);
      for (let a = 0; a < keys.length; a++) for (let b = a + 1; b < keys.length; b++) {
        const pair = [keys[a], keys[b]];
        if (pair.includes('track') && pair.includes('thumb')) continue;   // the knob rides the line
        if (hit(i[keys[a]], i[keys[b]])) problems.push(pair.join('/'));
      }
      for (const k of ['bar', 'hud', 'info', 'tb']) if (i[k] && (i[k].l < 0 || i[k].r > r.vw || i[k].b > r.vh)) problems.push(k + ' off-screen');
      if (wantInfo && !i.info) problems.push('info card not shown');
      if (r.hiddenRows.length) problems.push('hidden HUD row takes room: ' + r.hiddenRows.join(' '));
      if (r.quasarCut) problems.push('quasar note cut off');
      if (r.hits.length) problems.push('touch target under 40px: ' + r.hits.join(' '));
      console.log(`${label} ${state}: ${problems.length ? 'FAIL ' + problems.join(', ') : 'ok'}  ` + keys.map((k) => `${k}[${Math.round(i[k].l)},${Math.round(i[k].t)} ${Math.round(i[k].r)},${Math.round(i[k].b)}]`).join(' '));
      bad += problems.length;
      if (shots) await page.screenshot({ path: path.join(shots, `${tag}-${w}x${h}${perf ? '-perf' : ''}-${state}.png`) });
    };
    await report('flight');
    // a target with a long name: the flash, the target bar, then the info card
    if (touch) await page.tap('#menu'); else await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    await page.click('#find'); await page.keyboard.type('large mag', { delay: 40 }); await page.waitForTimeout(500);
    const first = await page.$('#sug > div'); if (first) await first.click();
    await page.waitForTimeout(300);
    await report('target');
    await page.click('#tbi'); await page.waitForTimeout(500);
    await report('info', true);
    await page.waitForTimeout(2200);
    await report('info-after-flash', true);
    await ctx.close();
  }
  await browser.close();
} finally { server.kill(); }
process.exit(bad ? 1 : 0);
