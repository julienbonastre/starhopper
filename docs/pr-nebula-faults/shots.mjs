// The stills for this pull request, at the round-eight critic's viewpoints (taken from that review's script).
//   node docs/pr-nebula-faults/shots.mjs --root <checkout with a dev build> --out <dir> --prefix before_ [--mode phone] [--only regex]
// Needs `npm run data && npm run build:dev` in the checkout first. Writes PNG; the stills kept here are JPEG copies.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2), arg = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const root = path.resolve(arg('root', path.join(here, '..', '..'))), out = path.resolve(arg('out', here)), prefix = arg('prefix', ''), mode = arg('mode', 'desktop');
const only = new RegExp(arg('only', '.'));
const port = 8000 + Math.floor(Math.random() * 1000);
const { chromium } = createRequire(import.meta.url)('playwright');
mkdirSync(out, { recursive: true });

const HELPERS = `(() => {
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const len = (a) => Math.hypot(a[0], a[1], a[2]), unit = (a) => mul(a, 1 / len(a));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const D = Math.PI / 180, eq = (ra, dec, d = 1) => [d * Math.cos(dec * D) * Math.cos(ra * D), d * Math.cos(dec * D) * Math.sin(ra * D), d * Math.sin(dec * D)];
  const perp = (n) => unit(cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const look = (p, at, up = [0, 0, 1]) => { SH.cam.p[0] = p[0]; SH.cam.p[1] = p[1]; SH.cam.p[2] = p[2]; SH.lookQuat(SH.cam.q, at[0] - p[0], at[1] - p[1], at[2] - p[2], up[0], up[1], up[2]); SH.basis(); };
  // the catalogue's own place for a nebula (the bare coordinates in poses.js are 21 pc short of the Orion Nebula)
  const neb = (name) => { for (let i = 0; i < SH.deep.count; i++) if (SH.deep.name(i) === name) return [0, 1, 2].map((a) => SH.deep.pos(i, a)); throw new Error('no ' + name); };
  return { add, mul, len, unit, cross, eq, perp, look, neb };
})()`;
const ORI = `K.eq(83.822, -5.391, 412)`, PLE = `K.eq(56.75, 24.117, 136.2)`, M42 = `K.neb('Great Orion Nebula')`;
const S = [
  // 1. the straight edge
  ['orion_side_20pc', `(() => { const c = ${ORI}; K.look(K.add(c, K.perp(K.unit(c)), 20), c); })()`],
  ['orion_side_20pc_other', `(() => { const c = ${ORI}; K.look(K.add(c, K.perp(K.unit(c)), -20), c); })()`],
  // 2. the light bulbs
  ['orion_45pc', `(() => { const c = ${ORI}; K.look(K.add(c, K.unit(c), -45), c); })()`],
  ['orion_side_35pc', `(() => { const c = ${ORI}; K.look(K.add(c, K.perp(K.unit(c)), 35), c); })()`],
  // 3. the Pleiades
  ['sky_orion', `(() => { const s = SH.bodies.night(); K.look(s.p, s.at, s.up); })()`],
  ['pleiades_from_earth', `(() => { const s = SH.bodies.night(); K.look(s.p, K.add(s.p, K.unit(${PLE})), s.up); })()`],
  ['pleiades_25pc', `(() => { const c = ${PLE}; K.look(K.add(c, K.unit(c), -25), c); })()`],
  ['pleiades_7pc', `SH.setPose(2)`],
  ['pleiades_2pc', `(() => { const c = ${PLE}; K.look(K.add(c, K.unit(c), -2.2), c); })()`],
  // 4. the Orion Nebula from outside and inside
  ['orion_7pc', `(() => { const c = ${ORI}; K.look(K.add(c, K.unit(c), -7), c); })()`],
  ['orion_15pc', `(() => { const c = ${ORI}; K.look(K.add(c, K.unit(c), -15), c); })()`],
  ['orion_inside', `SH.setPose(3)`],
  // further views of the catalogue's own nebula: from the Sun's side, from the side and from behind
  ['m42_front_25pc', `(() => { const c = ${M42}; K.look(K.add(c, K.unit(c), -25), c); })()`],
  ['m42_side_25pc', `(() => { const c = ${M42}; K.look(K.add(c, K.perp(K.unit(c)), 25), c); })()`],
  ['m42_behind_25pc', `(() => { const c = ${M42}; K.look(K.add(c, K.unit(c), 25), c); })()`],
  // a nebula passing the edge of the frame at close range: the ball's image is strongly stretched here
  ['m42_edge_9pc', `(() => { const c = ${M42}, u = K.unit(c), s = K.perp(u), p = K.add(c, u, -9); K.look(p, K.add(p, K.add(K.mul(u, 0.72), s, 0.69))); })()`],
];

const server = spawn(process.execPath, [path.join(root, 'web', 'serve.mjs'), String(port)], { stdio: 'ignore' });
try {
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'] });
  // the phone: 780x360 CSS pixels at a device pixel ratio of 3 (never device pixels as the viewport)
  const ctx = await browser.newContext(mode === 'phone' ? { viewport: { width: 780, height: 360 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('console: ' + m.text().slice(0, 400)); });
  page.on('pageerror', (e) => console.log('pageerror: ' + e.message.slice(0, 400)));
  await page.goto(`http://localhost:${port}/?auto&offscreen&jd=2461390&q=${arg('q', mode === 'phone' ? '1' : '0')}&${arg('query', '')}`);
  await page.waitForFunction(() => window.SH && window.SH.ready, null, { timeout: 180000 });
  await page.evaluate(`window.K = ${HELPERS}; document.getElementById('tcp').click();`);   // helpers in; the clock paused
  const settle = async () => {
    for (let k = 0; k < 160; k++) { await page.waitForTimeout(250); if (k > 3 && !(await page.evaluate(() => SH.stars.stats().pending + SH.galPts.stats().pending))) break; }
    const f0 = await page.evaluate(() => { SH.settle(); return SH.frames(); });
    await page.waitForFunction((f) => SH.frames() >= f + 10, f0, { timeout: 120000 }).catch(() => {});
  };
  for (const [name, js] of S) {
    if (!only.test(name)) continue;
    await page.evaluate(`(() => { ${js}; SH.settle(); })()`);
    await settle();
    const url = await page.evaluate(() => SH.capture());
    const file = path.join(out, `${prefix}${name}${mode === 'phone' ? '_phone' : ''}.png`);
    writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
    const info = await page.evaluate(() => ({ e: SH.dbg().exposure, p: SH.perf() }));
    console.log(`${path.basename(file)}  exposure ${info.e.toFixed(2)} size ${info.p.size} vol ${info.p.vol} gpu ${info.p.gpuMs} ms`);
  }
  await browser.close();
} finally { server.kill(); }
