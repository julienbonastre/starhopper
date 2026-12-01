// The critic's round-eight galaxy viewpoints (from docs/critic/scripts/crit.mjs), for before/after stills.
//   node docs/pr-galaxy-rim/shots.mjs --mode desktop|phone --out <dir> [--only regex] [--q 0] [--query vol=0.5] [--root <worktree>] [--pre <js>]
//   --perf 20: no stills; at each viewpoint the GPU time of each pass, the mean of that many readings (with --query perf=2 --uncapped)
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { fileURLToPath } from 'node:url';
const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const root = path.resolve(arg('root', here));
const mode = arg('mode', 'desktop'), out = path.resolve(arg('out', path.join(here, 'docs/pr-galaxy-rim/full'))), only = new RegExp(arg('only', '.'));
const q = arg('q', mode === 'phone' ? '1' : '0'), suffix = arg('suffix', mode === 'phone' ? '_phone' : '');
const port = 8000 + Math.floor(Math.random() * 1000);
const { chromium } = createRequire(here + '/tools/x.mjs')('playwright');
mkdirSync(out, { recursive: true });

// ---- helpers that live in the page
const HELPERS = `(() => {
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k], sub = (a, b) => add(a, b, -1);
  const len = (a) => Math.hypot(a[0], a[1], a[2]), unit = (a) => mul(a, 1 / len(a)), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const D = Math.PI / 180, eq = (ra, dec, d = 1) => [d * Math.cos(dec * D) * Math.cos(ra * D), d * Math.cos(dec * D) * Math.sin(ra * D), d * Math.sin(dec * D)];
  const perp = (n) => unit(cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const KM = 1 / 3.0856775814913673e13, GLY = 1e9 / 3.2615637769;
  const NGP = eq(192.85948, 27.12825, 1), GC = eq(266.40499, -28.93617, 8178);
  const look = (p, at, up = [0, 0, 1]) => { SH.cam.p[0] = p[0]; SH.cam.p[1] = p[1]; SH.cam.p[2] = p[2]; SH.lookQuat(SH.cam.q, at[0] - p[0], at[1] - p[1], at[2] - p[2], up[0], up[1], up[2]); SH.basis(); };
  const lookDir = (p, d, up) => look(p, add(p, d), up);
  const body = (name) => { const i = SH.bodies.names.indexOf(name); if (i < 0) throw new Error('no body ' + name); return { i, p: [0, 1, 2].map((a) => SH.bodies.pos(i, a)), r: SH.bodies.radius(i) }; };
  const gal = (name) => { let i = SH.gal.names.findIndex((n) => n[0] === name); if (i < 0) i = SH.gal.names.findIndex((n) => n[0].toLowerCase().includes(name.toLowerCase())); if (i < 0) throw new Error('no galaxy ' + name);
    const p = [0, 1, 2].map((a) => SH.gal.pos(i, a)); let n = [0, 1, 2].map((a) => SH.gal.normal(i, a)); if (!(len(n) > 0.5)) n = [0, 0, 1]; n = unit(n); if (dot(n, p) > 0) n = mul(n, -1);   // the face turned to us
    return { i, name: SH.gal.names[i][0], p, r: SH.gal.radius(i), n, home: unit(mul(p, -1)) }; };
  // a planet from 'dist' radii, 'phase' degrees round from the Sun's direction
  const planet = (name, dist, phase = 40, lift = 0.15) => { const b = body(name), s = unit(mul(b.p, -1)), t = unit(cross(s, [0, 0, 1]));
    const d = unit(add(add(mul(s, Math.cos(phase * D)), t, Math.sin(phase * D)), [0, 0, 1], lift)); look(add(b.p, d, b.r * dist), b.p, [0, 0, 1]); };
  // Saturn: frame of the rings. e1 is toward the Sun in the ring plane, lit is the pole on the sunlit face
  const sat = () => { const b = body('Saturn'), n = eq(40.589, 83.537, 1), s = unit(mul(b.p, -1)), side = Math.sign(dot(s, n)) || 1, lit = mul(n, side);
    const e1 = unit(sub(s, mul(n, dot(s, n)))), e2 = cross(lit, e1);
    const dir = (az, el) => unit(add(add(mul(e1, Math.cos(az * D) * Math.cos(el * D)), e2, Math.sin(az * D) * Math.cos(el * D)), lit, Math.sin(el * D)));
    return { ...b, n, s, lit, e1, e2, dir, sunEl: Math.asin(Math.abs(dot(s, n))) / D }; };
  // a spot in the ring plane rkm from the axis at azimuth az; the camera h km above it on the lit (or unlit) side
  const ring = (rkm, az, hkm, view, o = {}) => { const S = sat(), rad = S.dir(az, 0), tan = cross(S.lit, rad), Q = add(S.p, rad, rkm * KM), up = mul(S.lit, o.unlit ? -1 : 1);
    const p = add(add(Q, up, hkm * KM), tan, (o.along || 0) * KM);
    let d;
    if (view === 'tan') d = add(tan, up, -Math.tan((o.down ?? 4) * D));            // along the orbit, a little below the horizon
    else if (view === 'in') d = add(mul(rad, -1), up, -Math.tan((o.down ?? 2) * D));  // toward the planet
    else if (view === 'sun') d = add(S.e1, up, -Math.tan((o.down ?? 3) * D));        // toward the Sun
    else d = add(mul(tan, Math.cos((o.down ?? 45) * D)), up, -Math.sin((o.down ?? 45) * D));   // 'down': steeply at the sheet
    lookDir(p, d, up); return { rkm, hkm }; };
  const seen = (maxD) => { const c = SH.cam, out = []; for (let i = 0; i < SH.deep.count; i++) { const d = [0, 1, 2].map((a) => SH.deep.pos(i, a) - c.p[a]), L = len(d); if (L > maxD) continue; const f = dot(d, c.fwd); if (f <= 0) continue; const t = Math.tan(30 * D); const x = Math.round(960 + 540 * dot(d, c.right) / f / t), y = Math.round(540 - 540 * dot(d, c.up) / f / t); if (x < -200 || x > 2120 || y < -200 || y > 1280) continue; out.push(SH.deep.name(i) + ' [' + SH.deep.kind(i) + '] d=' + L.toFixed(1) + 'pc r=' + SH.deep.radius(i).toFixed(2) + 'pc @' + x + ',' + y); } return out.join(' | '); };
  return { add, mul, sub, len, unit, dot, cross, eq, perp, KM, GLY, NGP, GC, look, lookDir, body, gal, planet, sat, ring, D, seen };
})()`;

// ---- the shots: [name, page snippet, options]
const S = [];
const shot = (name, js, o = {}) => S.push({ name, js, ...o });
// Saturn's rings
// stars
const HOME = `K.eq(266.4, -28.9, 0.05)`;   // 0.05 pc from the Sun on the galactic-centre side: the Earth's sky without the Sun or the Earth in the way
shot('mw_band_gc', `K.look(${HOME}, K.GC, K.NGP)`);
shot('mw_band_anticentre', `K.lookDir(K.eq(86, 28, 0.05), K.eq(86, 28), K.NGP)`);
// galaxies
shot('mw_above', `SH.setPose(4)`);
shot('mw_faceon_60kpc', `K.look(K.add(K.GC, K.NGP, 60000), K.GC, K.unit(K.GC))`);
shot('mw_edge', `(() => { const e = K.unit(K.cross(K.NGP, K.unit(K.GC))); K.look(K.add(K.add(K.GC, e, 52000), K.NGP, 1200), K.GC, K.NGP); })()`);
shot('mw_inclined_20', `(() => { const e = K.unit(K.cross(K.NGP, K.unit(K.GC))); K.look(K.add(K.add(K.GC, e, 45000), K.NGP, 16000), K.GC, K.NGP); })()`);
shot('m31_2r', `(() => { const g = K.gal('Andromeda Galaxy'); K.look(K.add(g.p, g.home, g.r * 2), g.p, K.NGP); return g.name + ' r=' + g.r; })()`);
shot('m31_2r_45deg', `(() => { const g = K.gal('Andromeda Galaxy'); const d = K.unit(K.add(g.n, K.perp(g.n), 1)); K.look(K.add(g.p, d, g.r * 2), g.p, g.n); })()`);
shot('m31_half_down', `(() => { const g = K.gal('Andromeda Galaxy'); K.look(K.add(g.p, g.n, g.r * 0.5), g.p, K.perp(g.n)); })()`);
shot('m31_half_oblique', `(() => { const g = K.gal('Andromeda Galaxy'), e = K.perp(g.n); K.look(K.add(K.add(g.p, g.n, g.r * 0.5), e, g.r * 0.9), K.add(g.p, e, -g.r * 0.25), g.n); })()`);
shot('m31_tenth_oblique', `(() => { const g = K.gal('Andromeda Galaxy'), e = K.perp(g.n); K.look(K.add(K.add(g.p, g.n, g.r * 0.1), e, g.r * 0.6), K.add(g.p, e, g.r * 0.1), g.n); })()`);
shot('m101_face', `(() => { const g = K.gal('M 101'); K.look(K.add(g.p, g.n, g.r * 2.3), g.p, K.perp(g.n)); return g.name + ' r=' + g.r; })()`);
shot('m101_close', `(() => { const g = K.gal('M 101'); K.look(K.add(g.p, g.n, g.r * 0.7), g.p, K.perp(g.n)); })()`);
shot('m51_face', `(() => { const g = K.gal('Whirlpool Galaxy'); K.look(K.add(g.p, g.n, g.r * 2.6), g.p, K.perp(g.n)); return g.name + ' r=' + g.r; })()`);
shot('m33_2r', `(() => { const g = K.gal('Triangulum Galaxy'); K.look(K.add(g.p, g.home, g.r * 2), g.p, K.NGP); return g.name + ' r=' + g.r; })()`);
shot('m33_face', `(() => { const g = K.gal('Triangulum Galaxy'); K.look(K.add(g.p, g.n, g.r * 2.2), g.p, K.perp(g.n)); })()`);
shot('m74_5r', `(() => { const g = K.gal('M 74'); K.look(K.add(g.p, g.n, g.r * 5), g.p, K.perp(g.n)); })()`);
// large scale
shot('local_group', `SH.setPose(6)`);
// motion pairs: frame a, then a small step with no settle, frame b
const step = (f, r, u) => `(() => { const c = SH.cam; for (let a = 0; a < 3; a++) c.p[a] += c.fwd[a] * ${f} + c.right[a] * ${r} + c.up[a] * ${u}; })()`;
const pan = (deg) => `(() => { const c = SH.cam, a = ${deg} * Math.PI / 180, d = [0, 1, 2].map((k) => c.fwd[k] * Math.cos(a) + c.right[k] * Math.sin(a)); SH.lookQuat(c.q, d[0], d[1], d[2], c.up[0], c.up[1], c.up[2]); SH.basis(); })()`;
shot('mot_mwband', `K.look(${HOME}, K.GC, K.NGP)`, { then: pan(0.12) });
shot('mot_mwband_step', `K.look(${HOME}, K.GC, K.NGP)`, { then: step(0.4, 0.2, 0) });
shot('mot_m31', `(() => { const g = K.gal('Andromeda Galaxy'), e = K.perp(g.n); K.look(K.add(K.add(g.p, g.n, g.r * 0.5), e, g.r * 0.9), K.add(g.p, e, -g.r * 0.25), g.n); })()`, { then: `(() => { const g = K.gal('Andromeda Galaxy'); ${step('g.r * 0.004', 'g.r * 0.002', 0)}; })()` });
shot('mot_m31_low', `(() => { const g = K.gal('Andromeda Galaxy'), e = K.perp(g.n); K.look(K.add(K.add(g.p, g.n, g.r * 0.1), e, g.r * 0.6), K.add(g.p, e, g.r * 0.1), g.n); })()`, { then: `(() => { const g = K.gal('Andromeda Galaxy'); ${step('g.r * 0.002', 'g.r * 0.001', 0)}; })()` });

// extras after the first pass
shot('x_m31_15r', `(() => { const g = K.gal('Andromeda Galaxy'); K.look(K.add(g.p, g.home, g.r * 1.5), g.p, K.NGP); })()`);
shot('x_m31_1r', `(() => { const g = K.gal('Andromeda Galaxy'); K.look(K.add(g.p, g.home, g.r * 1.0), g.p, K.NGP); })()`);

// sub-pixel pans and static pairs: what changes when almost nothing moves
shot('sub_m31', `(() => { const g = K.gal('Andromeda Galaxy'), e = K.perp(g.n); K.look(K.add(K.add(g.p, g.n, g.r * 0.5), e, g.r * 0.9), K.add(g.p, e, -g.r * 0.25), g.n); })()`, { then: pan(0.012) });
shot('sub_m31_static', `(() => { const g = K.gal('Andromeda Galaxy'), e = K.perp(g.n); K.look(K.add(K.add(g.p, g.n, g.r * 0.5), e, g.r * 0.9), K.add(g.p, e, -g.r * 0.25), g.n); })()`, { then: '0' });

if (arg('js', '')) shot(arg('name', 'custom'), arg('js', ''));   // a viewpoint of one's own: --name x --js "K.look(...)"
const server = spawn(process.execPath, [path.join(root, 'web', 'serve.mjs'), String(port)], { stdio: 'ignore' });
try {
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', ...(args.includes('--uncapped') ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : [])] });
  const ctx = await browser.newContext(mode === 'phone' ? { viewport: { width: 780, height: 360 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('console: ' + m.text().slice(0, 300)); });
  page.on('pageerror', (e) => console.log('pageerror: ' + e.message.slice(0, 300)));
  await page.goto(`http://localhost:${port}/?auto&offscreen&jd=2461390&q=${q}&${arg('query', '')}`);
  await page.waitForFunction(() => window.SH && window.SH.ready, null, { timeout: 180000 });
  await page.evaluate(`window.K = ${HELPERS}; document.getElementById('tcp').click();`);   // helpers in; the clock paused
  if (arg('pre', '')) await page.evaluate(arg('pre', ''));
  console.log('mode', mode, 'q', q, JSON.stringify(await page.evaluate(() => ({ mobile: matchMedia('(pointer:coarse)').matches, dpr: devicePixelRatio, inner: [innerWidth, innerHeight], perf: SH.perf() }))));
  const settle = async () => {
    for (let k = 0; k < 160; k++) { await page.waitForTimeout(250); if (k > 3 && !(await page.evaluate(() => SH.stars.stats().pending + SH.galPts.stats().pending))) break; }
    const f0 = await page.evaluate(() => { SH.settle(); return SH.frames(); });
    await page.waitForFunction((f) => SH.frames() >= f + 10, f0, { timeout: 120000 }).catch(() => {});
  };
  const save = async (file) => { const url = await page.evaluate(() => SH.capture()); writeFileSync(path.join(out, file), Buffer.from(url.split(',')[1], 'base64')); };
  const log = [];
  for (const s of S) {
    if (!only.test(s.name)) continue;
    try {
      const v = await page.evaluate(`(() => { const r = ${s.js}; SH.settle(); return r; })()`);
      await settle();
      if (s.wait) { await page.waitForTimeout(s.wait * 1000); await settle(); }
      const info = await page.evaluate(() => ({ d: SH.dbg(), p: SH.perf() }));
      if (+arg('perf', 0)) {
        const sum = {}, n = +arg('perf', 0); let gpu = 0;
        for (let k = 0; k < n; k++) { await page.waitForTimeout(300); const p = await page.evaluate(() => SH.perf()); gpu += p.gpuMs / n; for (const [key, ms] of Object.entries(p.passes || {})) sum[key] = (sum[key] || 0) + ms / n; }
        const line = `${s.name}${suffix}  gpu ${gpu.toFixed(2)} ms  ` + Object.entries(sum).sort((a, b) => b[1] - a[1]).map(([key, ms]) => `${key} ${ms.toFixed(2)}`).join('  ') + `  size ${info.p.size} vol ${info.p.vol}`;
        console.log(line); log.push(line); continue;
      }
      if (s.then) {
        await save(`${s.name}${suffix}_a.png`);
        await page.evaluate(s.then);
        const f0 = await page.evaluate(() => SH.frames());
        await page.waitForFunction((f) => SH.frames() >= f + 2, f0, { timeout: 60000 });
        await save(`${s.name}${suffix}_b.png`);
      } else await save(`${s.name}${suffix}.png`);
      const line = `${s.name}${suffix}  ${v ?? ''}  exposure ${info.d.exposure.toFixed(2)} size ${info.p.size} out ${info.p.out} gpu ${info.p.gpuMs}ms`;
      console.log(line); log.push(line);
    } catch (e) { console.log(`${s.name} FAILED: ${String(e.message).slice(0, 300)}`); log.push(`${s.name} FAILED ${e.message}`); }
  }
  writeFileSync(path.join(out, `log_${mode}${suffix}_${Date.now()}.txt`), log.join('\n'));
  await browser.close();
} finally { server.kill(); }
