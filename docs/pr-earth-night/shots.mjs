// The pictures in this folder. Camera helpers are the round-eight critic's (docs/critic/scripts/crit.mjs).
//   node docs/pr-earth-night/shots.mjs --tag after [--mode desktop|phone] [--root <a checkout with dist built>] [--only regex] [--out dir]
// Needs `npm run data && npm run build:dev` in the checkout that is served. Writes <name>_<mode>_<tag>.jpg and a log.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2), arg = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const root = path.resolve(arg('root', path.join(here, '..', '..'))), mode = arg('mode', 'desktop'), tag = arg('tag', 'after'), out = path.resolve(arg('out', here)), only = new RegExp(arg('only', '.'));
const port = 8000 + Math.floor(Math.random() * 1000);
const { chromium } = createRequire(path.join(here, '..', '..', 'tools', 'x.mjs'))('playwright');
mkdirSync(out, { recursive: true });

const HELPERS = `(() => {
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k], sub = (a, b) => add(a, b, -1);
  const len = (a) => Math.hypot(a[0], a[1], a[2]), unit = (a) => mul(a, 1 / len(a)), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const D = Math.PI / 180, eq = (ra, dec, d = 1) => [d * Math.cos(dec * D) * Math.cos(ra * D), d * Math.cos(dec * D) * Math.sin(ra * D), d * Math.sin(dec * D)];
  const look = (p, at, up = [0, 0, 1]) => { SH.cam.p[0] = p[0]; SH.cam.p[1] = p[1]; SH.cam.p[2] = p[2]; SH.lookQuat(SH.cam.q, at[0] - p[0], at[1] - p[1], at[2] - p[2], up[0], up[1], up[2]); SH.basis(); };
  const body = (name) => { const i = SH.bodies.names.indexOf(name); return { i, p: [0, 1, 2].map((a) => SH.bodies.pos(i, a)), r: SH.bodies.radius(i) }; };
  // where a planet is seen from: 'dist' radii out, 'phase' degrees round from the Sun's direction
  const spot = (name, dist, phase = 40, lift = 0.15) => { const b = body(name), s = unit(mul(b.p, -1)), t = unit(cross(s, [0, 0, 1]));
    const d = unit(add(add(mul(s, Math.cos(phase * D)), t, Math.sin(phase * D)), [0, 0, 1], lift)); return { b, p: add(b.p, d, b.r * dist), s, t }; };
  const planet = (name, dist, phase, lift) => { const v = spot(name, dist, phase, lift); look(v.p, v.b.p, [0, 0, 1]); };
  // the same place, looking past the planet: the planet's centre 'off' degrees to the left of the view axis
  const beside = (name, dist, phase, lift, off) => { const v = spot(name, dist, phase, lift), f = unit(sub(v.b.p, v.p)), r = unit(cross(f, [0, 0, 1])); look(v.p, add(v.p, add(mul(f, Math.cos(off * D)), r, Math.sin(off * D))), [0, 0, 1]); };
  const sat = () => { const b = body('Saturn'), n = eq(40.589, 83.537, 1), s = unit(mul(b.p, -1)), side = Math.sign(dot(s, n)) || 1, lit = mul(n, side);
    const e1 = unit(sub(s, mul(n, dot(s, n)))), e2 = cross(lit, e1);
    const dir = (az, el) => unit(add(add(mul(e1, Math.cos(az * D) * Math.cos(el * D)), e2, Math.sin(az * D) * Math.cos(el * D)), lit, Math.sin(el * D)));
    return { ...b, n, s, lit, e1, e2, dir }; };
  return { add, mul, sub, unit, look, body, planet, beside, sat };
})()`;

const S = [], shot = (name, js, wait = 2) => S.push({ name, js, wait });
// the critic's four Earth viewpoints
shot('night_full', `K.planet('Earth', 2.2, 176, 0.25)`);
shot('night_oblique', `K.planet('Earth', 2.6, 155, 0.1)`);
shot('terminator', `K.planet('Earth', 3.3, 40)`);
shot('low_orbit', `(() => { const s = SH.bodies.launch(600); K.look(s.p, s.at, s.up); })()`);
// daylight, which must not change
shot('day_full', `K.planet('Earth', 3.3, 8)`);
shot('day_start', `(() => { const s = SH.bodies.launch(); K.look(s.p, s.at, s.up); })()`);
// close over the night side, and the half-lit globe
shot('night_close', `K.planet('Earth', 1.35, 150, 0.3)`);
shot('half', `K.planet('Earth', 3.0, 95, 0.1)`);
// the Sun dead behind from further out, where the limb seen is the twilight zone and the lit air closes into a ring
shot('ring_6r', `K.planet('Earth', 6, 180, 0.03)`);
shot('ring_25r', `K.planet('Earth', 25, 180, 0.01)`);
// the sky from inside the shadows: the Sun is behind the planet and in the field of view
shot('shadow_sky_earth', `K.beside('Earth', 2.2, 176, 0.25, 24)`);
shot('shadow_sky_saturn', `(() => { const S = K.sat(); K.look(K.add(S.p, S.dir(180, 3.5), S.r * 4.2), S.p, S.lit); })()`);
// Saturn, which must not change (beyond the exposure of the sky in its shadow)
shot('saturn_lit', `(() => { const S = K.sat(); K.look(K.add(S.p, S.dir(55, 24), S.r * 6.5), S.p, S.lit); })()`);
shot('saturn_shadow_on_rings', `(() => { const S = K.sat(); K.look(K.add(S.p, S.dir(140, 38), S.r * 4.6), K.add(S.p, S.e1, -S.r * 1.5), S.lit); })()`);
shot('saturn_night_side', `(() => { const S = K.sat(); K.look(K.add(S.p, S.dir(150, 12), S.r * 3.2), S.p, S.lit); })()`);
// a stepped orbit from noon to midnight
for (const ph of [0, 40, 70, 90, 105, 120, 135, 150, 160, 168, 174, 180]) shot(`orbit_${String(ph).padStart(3, '0')}`, `K.planet('Earth', 2.6, ${ph}, 0.1)`, 1);

const server = spawn(process.execPath, [path.join(root, 'web', 'serve.mjs'), String(port)], { stdio: 'ignore' });
try {
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext(mode === 'phone' ? { viewport: { width: 780, height: 360 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('console: ' + m.text().slice(0, 300)); });
  page.on('pageerror', (e) => console.log('pageerror: ' + e.message.slice(0, 300)));
  await page.goto(`http://localhost:${port}/?auto&offscreen&jd=2461390&q=${arg('q', mode === 'phone' ? '1' : '0')}`);
  await page.waitForFunction(() => window.SH && window.SH.ready, null, { timeout: 180000 });
  await page.evaluate(`window.K = ${HELPERS}; document.getElementById('tcp').click();`);   // the clock paused
  const settle = async () => {
    for (let k = 0; k < 160; k++) { await page.waitForTimeout(250); if (k > 3 && !(await page.evaluate(() => SH.stars.stats().pending + SH.galPts.stats().pending))) break; }
    const f0 = await page.evaluate(() => { SH.settle(); return SH.frames(); });
    await page.waitForFunction((f) => SH.frames() >= f + 10, f0, { timeout: 120000 }).catch(() => {});
  };
  const log = [];
  const say = (l) => { console.log(l); log.push(l); };
  for (const s of S) {
    if (!only.test(s.name)) continue;
    await page.evaluate(`(() => { ${s.js}; SH.settle(); })()`);
    await settle(); await page.waitForTimeout(s.wait * 1000); await settle();
    const info = await page.evaluate(() => ({ d: SH.dbg(), p: SH.perf() }));
    const url = await page.evaluate(() => SH.capture()), png = path.join(out, `${s.name}_${mode}_${tag}.png`);
    writeFileSync(png, Buffer.from(url.split(',')[1], 'base64'));
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', png, '--out', png.replace(/\.png$/, '.jpg')], { stdio: 'ignore' }); unlinkSync(png);
    say(`${s.name}  exposure ${info.d.exposure.toFixed(2)}  render ${info.p.size}  gpu ${info.p.gpuMs} ms`);
  }
  // exposure against time over a continuous orbit from noon round to midnight and on to dawn (30 s), with no snapping:
  // it must move smoothly and only once each way
  if (only.test('sweep')) {
    await page.evaluate(`K.planet('Earth', 2.6, 60, 0.1); SH.settle();`); await settle();
    const rows = [];
    for (let k = 0; k <= 150; k++) {
      const ph = 60 + k * 1.6;
      await page.evaluate(`K.planet('Earth', 2.6, ${ph}, 0.1)`); await page.waitForTimeout(200);
      rows.push(`${ph.toFixed(1)}\t${(await page.evaluate(() => SH.dbg().exposure)).toFixed(2)}`);
    }
    say('sweep (phase angle in degrees, exposure):\n' + rows.join('\n'));
  }
  writeFileSync(path.join(out, `log_${mode}_${tag}.txt`), log.join('\n') + '\n');
  await browser.close();
} finally { server.kill(); }
