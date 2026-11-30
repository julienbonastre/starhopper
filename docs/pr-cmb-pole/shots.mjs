// The stills in this folder. From the repository root, after npm run data and npm run build:dev:
//   node docs/pr-cmb-pole/shots.mjs --tag after [--mode phone] [--only regex]
// The camera sits 30 or 42 billion light years from the Sun and looks outward at the microwave background wall:
// along the north and south Galactic poles, at longitude 180 on the Galactic equator (where the Mollweide picture
// is cut), and at longitude 90 on the equator (an ordinary direction). Saved as PNG; the ones kept here were then
// turned into JPEG (sips -s format jpeg -s formatOptions 92).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..', '..');
const args = process.argv.slice(2), arg = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const mode = arg('mode', 'desktop'), tag = arg('tag', 'after'), only = new RegExp(arg('only', '.')), out = path.resolve(arg('out', here));
const port = 8000 + Math.floor(Math.random() * 1000);
mkdirSync(out, { recursive: true });

const HELPERS = `(() => {
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const len = (a) => Math.hypot(a[0], a[1], a[2]), unit = (a) => mul(a, 1 / len(a));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const D = Math.PI / 180, eq = (ra, dec) => [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)];
  const GLY = 1e9 / 3.2615637769, NGP = eq(192.85948, 27.12825), L90 = unit(cross(NGP, eq(266.40499, -28.93617))), L0 = cross(L90, NGP);
  const out = (dir, gly, up) => { const p = mul(dir, gly * GLY); for (let a = 0; a < 3; a++) SH.cam.p[a] = p[a]; SH.lookQuat(SH.cam.q, dir[0], dir[1], dir[2], up[0], up[1], up[2]); SH.basis(); };
  return { mul, NGP, L0, L90, out };
})()`;
const S = [];
for (const d of [30, 42]) {
  S.push([`north-pole_${d}gly`, `K.out(K.NGP, ${d}, K.L0)`]);
  S.push([`south-pole_${d}gly`, `K.out(K.mul(K.NGP, -1), ${d}, K.L0)`]);
  S.push([`longitude-180_${d}gly`, `K.out(K.mul(K.L0, -1), ${d}, K.NGP)`]);
  S.push([`longitude-90_${d}gly`, `K.out(K.L90, ${d}, K.NGP)`]);
}
const view = mode === 'phone' ? 'phone-780x360' : 'desktop-1920x1080';
const server = spawn(process.execPath, [path.join(root, 'web', 'serve.mjs'), String(port)], { stdio: 'ignore' });
try {
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext(mode === 'phone' ? { viewport: { width: 780, height: 360 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('console: ' + m.text().slice(0, 300)); });
  page.on('pageerror', (e) => console.log('pageerror: ' + e.message.slice(0, 300)));
  await page.goto(`http://localhost:${port}/?auto&offscreen&jd=2461390&q=${mode === 'phone' ? 1 : 0}`);
  await page.waitForFunction(() => window.SH && window.SH.ready, null, { timeout: 180000 });
  await page.evaluate(`window.K = ${HELPERS}; document.getElementById('tcp').click();`);
  const settle = async () => {
    for (let k = 0; k < 160; k++) { await page.waitForTimeout(250); if (k > 3 && !(await page.evaluate(() => SH.stars.stats().pending + SH.galPts.stats().pending))) break; }
    const f0 = await page.evaluate(() => { SH.settle(); return SH.frames(); });
    await page.waitForFunction((f) => SH.frames() >= f + 10, f0, { timeout: 120000 }).catch(() => {});
  };
  for (const [name, js] of S) {
    if (!only.test(name)) continue;
    await page.evaluate(`(() => { ${js}; SH.settle(); })()`);
    await settle(); await page.waitForTimeout(3000); await settle();
    const info = await page.evaluate(() => ({ d: SH.dbg(), p: SH.perf() }));
    const url = await page.evaluate(() => SH.capture());
    const file = `${name}_${view}_${tag}.png`;
    writeFileSync(path.join(out, file), Buffer.from(url.split(',')[1], 'base64'));
    console.log(`${file}  exposure ${info.d.exposure.toFixed(2)} size ${info.p.size} out ${info.p.out} gpu ${info.p.gpuMs}ms cmb ${info.p.passes ? JSON.stringify(info.p.passes) : ''}`);
  }
  await browser.close();
} finally { server.kill(); }
