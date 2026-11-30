// Measures the top-bar controls at phone, tablet and desktop sizes and fails if any overlap.
//   node tools/layout-check.mjs [--shots <dir>] [--tag before|after]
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
const sizes = [[780, 360, 1], [667, 375, 1], [844, 390, 1], [932, 430, 1], [360, 780, 1], [1512, 982, 0], [1920, 1080, 0]];
let bad = 0;
try {
  await new Promise((r) => setTimeout(r, 500));
  const browser = await chromium.launch({
    ...(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : { channel: 'chrome' }),
    args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  for (const [w, h, touch] of sizes) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: !!touch, isMobile: !!touch });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?auto&offscreen&q=0`);
    await page.waitForFunction(() => window.SH && window.SH.ready, null, { timeout: 120000 });
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
      const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
      const vis = (e) => e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0;
      const out = { vw: innerWidth, items: {} };
      for (const [k, sel] of [['bar', '#tc'], ['hud', '#hud'], ['menu', '#menu']]) { const e = document.querySelector(sel); if (vis(e)) out.items[k] = box(e); }
      out.btns = [...document.querySelectorAll('#tc button, #tc span')].filter(vis).map((e) => [e.id, box(e)]);
      return out;
    });
    const hit = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    const i = r.items, problems = [];
    if (hit(i.bar, i.hud)) problems.push('bar/hud');
    if (hit(i.bar, i.menu)) problems.push('bar/menu');
    if (i.bar && (i.bar.l < 0 || i.bar.r > r.vw)) problems.push('bar off-screen');
    console.log(`${w}x${h} ${problems.length ? 'FAIL ' + problems.join(', ') : 'ok'}  ` + Object.entries(i).map(([k, b]) => `${k}[${Math.round(b.l)}-${Math.round(b.r)}]`).join(' ') + '  btns ' + r.btns.map(([id, b]) => id + ':' + Math.round(b.r - b.l) + 'x' + Math.round(b.b - b.t)).join(' '));
    bad += problems.length;
    if (shots) await page.screenshot({ path: path.join(shots, `${tag}-${w}x${h}.png`) });
    await ctx.close();
  }
  await browser.close();
} finally { server.kill(); }
process.exit(bad ? 1 : 0);
