// Fine structure of galaxies (web/src/galdetail.js): a texture laid flat on the disc, in a frame of the galaxy's
// own. It must keep its shape everywhere (no stretch along the arms, no squeeze toward the centre), be anchored in
// the galaxy, differ from one galaxy to the next, be filtered to the pixel, and cost nothing where it cannot show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DETAIL_N, DETAIL_TA, DETAIL_TB, DETAIL_VARY, rnd, frame, temper, ownFrames, uv, grad, tileWidth, detailWeight, outside, slabHalf, CAM_Z0, CAM_Z1 } from '../web/src/galdetail.js';

const src = readFileSync(new URL('../web/src/galaxies.js', import.meta.url), 'utf8');
const SEEDS = [0, 1, 7, 1234, 99999, 16777215, 0x7fffffff];

test('the hash is the shader\'s: whole numbers in, numbers from 0 to 1 out, well spread', () => {
  let sum = 0; const n = 4000;
  for (let i = 0; i < n; i++) { const x = rnd(i * 5 + 11); assert.ok(x >= 0 && x < 1); sum += x; }
  assert.ok(Math.abs(sum / n - 0.5) < 0.02);
  assert.match(src, /var x = i \* 747796405u \+ 2891336453u; x = \(\(x >> \(\(x >> 28u\) \+ 4u\)\) \^ x\) \* 277803737u; return f32\(\(x >> 22u\) \^ x\) \/ 4294967296\.0;/);
});

test('the map keeps shapes: the same turn and the same scale everywhere in the plane, for both layers', () => {
  for (const seed of SEEDS) for (const layer of [0, 1]) {
    const f = frame(seed, layer);
    assert.ok(Math.abs(Math.hypot(f.c, f.s) - f.k) < 1e-12);
    for (const q of [[0.07, 0.01], [0.31, -0.22], [-0.9, 0.8], [0, 1.3]]) for (const v of [[1e-3, 0], [0, 1e-3], [7e-4, -7e-4]]) {
      const a = uv(q, f), b = uv([q[0] + v[0], q[1] + v[1]], f), g = grad(v, f);
      // a step in the plane moves the coordinates by the same amount wherever it is taken, and by its own length times the scale
      assert.ok(Math.abs(b[0] - a[0] - g[0]) < 1e-12 && Math.abs(b[1] - a[1] - g[1]) < 1e-12);
      assert.ok(Math.abs(Math.hypot(g[0], g[1]) - f.k * Math.hypot(v[0], v[1])) < 1e-12);
    }
    // two steps at right angles stay at right angles
    const g1 = grad([1, 0], f), g2 = grad([0, 1], f);
    assert.ok(Math.abs(g1[0] * g2[0] + g1[1] * g2[1]) < 1e-12);
    assert.ok(Math.abs(tileWidth(f) - 1 / f.k) < 1e-15);
  }
});

test('anchored in the galaxy: the coordinates depend on the place in the plane and the seed, on nothing else', () => {
  assert.deepEqual(uv([0.4, -0.1], frame(4242, 1)), uv([0.4, -0.1], frame(4242, 1)));
  assert.equal(uv.length, 2); assert.equal(frame.length, 2);      // (no camera, no time)
});

test('every galaxy lays the pattern its own way: turn, size and place differ with the seed, within set bounds', () => {
  const turns = new Set(), sizes = [];
  for (let seed = 1; seed <= 400; seed++) for (const layer of [0, 1]) {
    const f = frame(seed, layer), T = layer ? DETAIL_TB : DETAIL_TA;
    assert.ok(f.k >= T * (1 - DETAIL_VARY / 2) - 1e-9 && f.k <= T * (1 + DETAIL_VARY / 2) + 1e-9);
    assert.ok(f.ox >= 0 && f.ox < 1 && f.oy >= 0 && f.oy < 1);
    if (!layer) { turns.add(Math.round(Math.atan2(f.s, f.c) * 20)); sizes.push(f.k / T); }
  }
  assert.ok(turns.size > 100, `only ${turns.size} distinct turns`);                 // all round the compass
  assert.ok(Math.max(...sizes) - Math.min(...sizes) > DETAIL_VARY * 0.9);
  // the two layers of one galaxy are not laid the same way
  let same = 0;
  for (let seed = 1; seed <= 400; seed++) { const a = frame(seed, 0), b = frame(seed, 1); if (Math.abs(Math.atan2(a.s, a.c) - Math.atan2(b.s, b.c)) < 0.02) same++; }
  assert.ok(same < 8);
});

test('a galaxy\'s frames are worked out once, not for every pixel: the page hands the shader what the shader would make', () => {
  const out = new Float32Array(16).fill(-1);
  ownFrames(4242, out, 2);
  const a = frame(4242, 0), b = frame(4242, 1), t = temper(4242);
  assert.deepEqual([...out.subarray(2, 14)], [a.c, a.s, a.ox, a.oy, b.c, b.s, b.ox, b.oy, t[0], t[1], 0, 0].map(Math.fround));
  assert.equal(out[0], -1); assert.equal(out[14], -1);
  for (let seed = 1; seed < 300; seed++) { const [fine, lean] = temper(seed); assert.ok(fine >= 0.55 && fine <= 0.95 && lean >= -0.5 && lean < 0.5); }
  // the same arithmetic in the shader (for an impostor, in its vertex stage), and the struct laid out as ownFrames writes it
  assert.match(src, /struct DetF \{ a: vec4f, b: vec4f, own: vec4f \}/);
  assert.match(src, /let us = \(seed & 16777215u\) \* 5u;\n  return DetF\(detFrame\(us \+ 11u, \$\{DETAIL_TA\}\), detFrame\(us \+ 15u, \$\{DETAIL_TB\}\), vec4f\(0\.55 \+ 0\.4 \* rnd\(us \+ 19u\), rnd\(us \+ 20u\) - 0\.5, 0\.0, 0\.0\)\);/);
  assert.match(src, /frm: array<DetF, 4> \}/);
  assert.match(src, /ownFrames\(u\[o \+ 9\], vf, 92 \+ nVol \* 12\)/);       // 92 floats: four galaxies of 20, then steps to det
  assert.match(src, /new ArrayBuffer\(4 \* 80 \+ 48 \+ 4 \* 48\)/);
  // no hashing left in the per-pixel path
  const body = src.slice(src.indexOf('fn galDetail('), src.indexOf('fn rayDetail('));
  assert.ok(!/rnd\(/.test(body) && !/detFrame/.test(body));
});

test('the two layers do not repeat together, and the fine one is four to five times finer', () => {
  assert.ok(DETAIL_TB / DETAIL_TA > 4 && DETAIL_TB / DETAIL_TA < 5);
  assert.ok(Math.abs(DETAIL_TB / DETAIL_TA - Math.round(DETAIL_TB / DETAIL_TA)) > 0.2);
});

test('texels: fine enough from a tenth of a radius, and the coarse layer still has something to show from two', () => {
  // a pixel at distance t (radii) in a view 1080 pixels tall and 60 degrees wide covers t * 2 tan(30) / 1080 radii
  const pixel = (t) => t * 2 * Math.tan(Math.PI / 6) / 1080;
  for (const seed of SEEDS) {
    // from 0.15 radii, the fine layer's texels are no bigger than three pixels
    assert.ok(tileWidth(frame(seed, 1)) / DETAIL_N < 3 * pixel(0.15));
    // from two radii, a pixel covers fewer than 16 of the coarse layer's texels (so its upper mips still hold the pattern)
    assert.ok(pixel(2) / (tileWidth(frame(seed, 0)) / DETAIL_N) < 16);
  }
});

test('only discs with gas, seen from outside their thin layer, show any; and never more than their share of the march', () => {
  for (const type of [0, 1, 9]) assert.equal(detailWeight(type, 1, 0.5), 0);
  for (let type = 2; type <= 8; type++) {
    assert.equal(detailWeight(type, 1, 0.5), 1);
    assert.equal(detailWeight(type, 0.25, -0.5), 0.25);
    assert.equal(detailWeight(type, 0, 0.5), 0);
    assert.equal(detailWeight(type, 1, CAM_Z0), 0);
    assert.equal(detailWeight(type, 1, -CAM_Z0 * 0.5), 0);
    let last = 0;
    for (let z = 0; z <= CAM_Z1 * 1.2; z += CAM_Z1 / 200) { const w = detailWeight(type, 1, z); assert.ok(w >= last && w - last < 0.02, 'comes in by degrees'); last = w; }
    assert.equal(last, 1);
  }
  // the Sun is some 20 parsecs from the Milky Way's mid-plane, of a radius of 13,400: nothing from there
  assert.equal(detailWeight(5, 1, 20 / 13400), 0);
});

test('the shader is built from these numbers and filters with the footprint', () => {
  assert.match(src, /import \{[^}]*DETAIL_TA[^}]*\} from '\.\/galdetail\.js'/);
  assert.match(src, /\$\{1 - DETAIL_VARY \/ 2\} \+ \$\{DETAIL_VARY\} \* rnd\(i \+ 1u\)/);
  assert.equal((src.match(/textureSampleGrad\(detT, detS,/g) || []).length, 2);      // both layers through the mip chain, with gradients
  assert.match(src, /maxAnisotropy/);
  assert.match(src, /detailWeight\(/);
});

test('from inside a disc the model is as it was: the ragged edge and the light of the spheroid outside the slab are for a camera outside', () => {
  // (the band of the Milky Way seen from the Sun must not change: both are scaled by outK, which is 0 for a camera
  // deep in the slab and well inside the galaxy, and the stars' own shaders never set rag)
  assert.match(src, /outK = 1\.0 - \(1\.0 - smoothstep\(0\.5 \* zs, zs, abs\(ro\.z\)\)\) \* \(1\.0 - smoothstep\(1\.3, 1\.7, length\(ro\)\)\);/);
  assert.match(src, /Pm\.rag = outK;/);
  assert.match(src, /if \(p\.rag <= 0\.0 \|\| r < 0\.56\) \{ return rad; \}/);
  assert.match(src, /p\.rag = 0\.0;/);
  assert.match(src, /let halo = outK > 0\.0 && P\.fb > 0\.01;/);
  assert.match(src, /B\.c \*= outK;/);
  // and while no marched galaxy is seen from outside, the march that runs is built without any of it
  assert.match(src, /const OUTSIDE = \$\{outside \? 'true' : 'false'\};/);
  assert.match(src, /if \(OUTSIDE\) \{ outK = /);
  assert.match(src, /p\.setPipeline\(volOut \? volumeOut : volume\)/);
  assert.match(src, /if \(outside\(base, f\[o \+ 8\], cz, Math\.hypot\(vf\[b\], vf\[b \+ 1\], vf\[b \+ 2\]\) \/ R\) > 0\) volOut = true;/);
  // the slab is the shader's (zs), for every type
  assert.match(src, /let zs = max\(max\(select\(P\.hz \* 7\.0, P\.hz \* 3\.2, P\.irr > 0\.5\), P\.hzt \* 2\.8\), P\.rb \* 2\.2 \* P\.qz \* step\(0\.01, P\.fb\) \+ 0\.02\);/);
  assert.ok(Math.abs(slabHalf(5, 0.6) - 0.022 * 3 * 2.8) < 1e-12);                 // Sbc: the thick disc sets it
  assert.ok(Math.abs(slabHalf(2, 1) - ((0.045 + 0.12 * 0.42) * 2.2 + 0.02)) < 1e-12);   // Sa, round bulge: the bulge does
  assert.ok(Math.abs(slabHalf(9, 0.6) - 0.32) < 1e-12);                             // irregular
  // the Sun: 20 pc above the plane and 8.2 kpc out, of a radius of 13,400 pc, for any flattening
  for (const flat of [0.3, 0.6, 1]) for (let type = 1; type <= 9; type++) assert.equal(outside(type, flat, 20 / 13400, 8200 / 13400), 0);
  assert.equal(outside(4, 0.6, 0.5, 0.6), 1);      // well above the disc
  assert.equal(outside(4, 0.6, 0.01, 3), 1);       // in the plane, well outside the galaxy
  assert.equal(outside(0, 1, 0.5, 3), 0);          // an elliptical has no slab and no disc
  let last = 0; for (let z = 0; z <= 0.25; z += 0.001) { const o = outside(4, 0.6, z, 0.9); assert.ok(o >= last && o - last < 0.03); last = o; }
  assert.equal(last, 1);
});
