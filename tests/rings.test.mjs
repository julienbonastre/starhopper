// Saturn's rings up close: the pieces of the chunk layer that can be checked without a GPU. The draw order is what
// stands in for a depth buffer, the residual is what keeps the hand-over from changing the ring's opacity or brightness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as R from '../web/src/rings.js';

const bodies = readFileSync(new URL('../web/src/bodies.js', import.meta.url), 'utf8');
const rings = readFileSync(new URL('../web/src/rings.js', import.meta.url), 'utf8');
let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

test('every cell of the window is drawn once, and the cells near the camera are a contiguous run', () => {
  const N = 7, o = R.orderBuffer(N), seen = new Set();
  assert.equal(o.length, 2 * (2 * N + 1) ** 2);
  for (let k = 0; k < o.length; k += 2) { assert.ok(Math.abs(o[k]) <= N && Math.abs(o[k + 1]) <= N); seen.add(o[k] + ',' + o[k + 1]); }
  assert.equal(seen.size, (2 * N + 1) ** 2);
  for (let q = 0; q < 4; q++) for (let m = 1; m <= N; m++) {
    for (let k = q * N * N + N * N - m * m; k < (q + 1) * N * N; k++) { const i = Math.abs(o[2 * k]), j = Math.abs(o[2 * k + 1]); assert.ok(i >= 1 && j >= 1 && Math.max(i, j) <= m, `quadrant ${q}, within ${m}`); }
  }
  for (let m = 1; m <= N; m++) for (let k = 4 * N * N + 4 * (N - m); k < 4 * N * N + 4 * N + 1; k++) assert.ok(Math.max(Math.abs(o[2 * k]), Math.abs(o[2 * k + 1])) <= m && o[2 * k] * o[2 * k + 1] === 0);
});

test('the fixed order is back to front along any line of sight from inside the middle cell', () => {
  const N = 9, o = R.orderBuffer(N), at = new Map();
  for (let k = 0; k < o.length / 2; k++) at.set(o[2 * k] + ',' + o[2 * k + 1], k);
  for (let trial = 0; trial < 4000; trial++) {
    const x0 = rnd(), y0 = rnd(), a = rnd() * 2 * Math.PI, dx = Math.cos(a), dy = Math.sin(a);
    let last = Infinity, cell = '';
    for (let t = 0; t < 2 * N; t += 0.01) {
      const i = Math.floor(x0 + dx * t), j = Math.floor(y0 + dy * t); if (Math.abs(i) > N || Math.abs(j) > N) break;
      const c = i + ',' + j; if (c === cell) continue;
      cell = c;
      assert.ok(at.get(c) < last, `cell ${c} is behind the one before it on this line, and must be drawn earlier`);
      last = at.get(c);
    }
  }
});

test('a chunk and its jitter stay inside its cell, and the slabs stack without touching', () => {
  assert.ok(R.RATIO <= 0.5);
  assert.match(rings, /let jr = 0\.5 - \$\{RATIO\} \* u;/, 'jitter is what is left of the half cell after the radius');
  assert.equal(R.SLABS.length, 2 * R.LEVELS);
  for (let k = 0; k < R.SLABS.length; k++) {
    const s = R.SLABS[k];
    assert.ok(s.half >= R.level[s.l].a + R.ZJ - 1e-9, 'a slab holds its largest chunk wherever its centre strays');
    if (k) assert.ok(R.SLABS[k - 1].z + R.SLABS[k - 1].half <= s.z - s.half + 1e-9, 'slabs do not overlap');
  }
  assert.ok(R.THICK > 10 && R.THICK < 1000, 'the layer is as thick as the real rings are measured to be');
  assert.equal(R.level[0].a * 2, 10); assert.ok(R.level[R.LEVELS - 1].a * 2 * 0.5 > 0.25, 'chunks from about 0.6 m to 10 m across, at true size');
});

test('chunks and what is left of the sheet let through what the sheet did, and send out the same light', () => {
  for (const q of [0, 1, 2]) for (const rc of [40, 64, 96]) for (const al of [0.02, 0.1, 0.3, 0.58, 0.9, 0.97]) for (const d of [1, 30, 200, 600, 1200, 5000]) {
    const tp = R.chunkT(al, d, rc, q), res = R.residual(al, d, rc, q);
    assert.ok(res >= -1e-12 && res <= al + 1e-12);
    if (tp >= 1 - al) assert.ok(Math.abs((1 - res) * tp - (1 - al)) < 1e-9, 'transmission is conserved wherever the chunks are not denser than the ring');
    if (d >= R.gone(0, rc)) { assert.equal(tp, 1); assert.ok(Math.abs(res - al) < 1e-12, 'beyond the reach of the largest chunks the sheet is untouched'); }
    // brightness: the covered share is lifted by ringTop, the rest dimmed by ringDeep
    const c = 1 - tp, top = 1 + R.CONTRAST * tp, deep = 1 - R.CONTRAST * c;
    assert.ok(Math.abs(c * top + (1 - c) * deep - 1) < 1e-12); assert.ok(deep > 0);
  }
  assert.match(rings, /fn ringDeep\(tp: f32\) -> f32 \{ return 1\.0 - \$\{CONTRAST\} \* \(1\.0 - tp\); \}/);
  assert.match(rings, /fn ringTop\(tp: f32\) -> f32 \{ return 1\.0 \+ \$\{CONTRAST\} \* tp; \}/);
});

test('the shader is given the same numbers the checks above use', () => {
  const w = R.ringWgsl(1);
  assert.ok(w.includes(`min(${R.P_MAX[1]}, ringCells(al))`)); assert.ok(R.SHARE[1] < R.SHARE[0] && R.P_MAX[2] < R.P_MAX[0], 'fewer chunks at the lower levels');
  for (const L of R.level.slice(0, R.CLASSES[1])) assert.ok(w.includes(`g = ${+L.s.toPrecision(7)} * (rc - 2.0)`), 'cell size of each class');
  assert.ok(w.includes(`/ ${+R.COVER.toPrecision(7)}`));
});

test('ring distance: the height over the rings, the gap to the nearest edge beside them', () => {
  const inner = 74500, outer = 136780;
  assert.equal(R.ringDistance(100000, 0.5, inner, outer), 0.5);
  assert.equal(R.ringDistance(100000, -3, inner, outer), 3);
  assert.equal(R.ringDistance(outer + 4000, 0, inner, outer), 4000);
  assert.equal(R.ringDistance(60000, 0, inner, outer), 14500);
  assert.ok(Math.abs(R.ringDistance(outer + 3000, 4000, inner, outer) - 5000) < 1e-9);
  // far from Saturn the rings slow nothing: the distance to them is within a ring's width of the distance to the planet
  for (const d of [1e6, 1e7]) assert.ok(R.ringDistance(d, 0, inner, outer) > d - outer - 1 && R.ringDistance(0, d, inner, outer) > d - 1);
});

test('the flight eases in to the rings only near them', () => {
  const outer = 136780;
  assert.equal(R.ringContext(0.3, outer), 0.3); assert.equal(R.ringContext(1000, outer), 1000);
  assert.equal(R.ringContext(R.EASE1 * outer, outer), Infinity); assert.equal(R.ringContext(50000, outer), Infinity, 'high over the rings: as before');
  assert.equal(R.ringContext(96148, outer), Infinity, 'four radii out in the ring plane: as before');
  let last = 0;
  // (checked up to where it passes the distance to the planet itself, beyond which it is no longer what the flight goes by)
  for (let d = 1; d < R.EASE1 * outer; d *= 1.01) { const c = R.ringContext(d, outer); if (c > outer) break; assert.ok(c >= d && c > last && (last === 0 || c / last < 1.2), 'grows with distance, without a jump'); last = c; }
  assert.ok(last > 0.5 * outer);
  assert.ok(R.FLIGHT_FLOOR_M >= 50 && R.FLIGHT_FLOOR_M <= 500, 'in the ring plane the flight still moves: tens of metres a second at rest');
});

test('the window follows the screen up to the level cap', () => {
  const focal = 1 / Math.tan(Math.PI / 6);
  assert.equal(R.windowCells(0, focal, 1080), R.CAP[0]);
  assert.equal(R.windowCells(1, focal, 360), R.CAP[1]);
  assert.ok(R.windowCells(0, focal, 200) < R.CAP[0]);
});

test('the measured outline of a chunk matches SHAPE', () => {
  // the solid of the fragment shader: twelve faces square to an icosahedron's axes, cut off by the squashed sphere
  const AX = R.AXES, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let hit = 0, n = 0;
  for (let c = 0; c < 3000; c++) {
    const face = Array.from({ length: 12 }, () => R.FACE0 + R.FACE1 * rnd()), sq = [1, 1 - R.SQUASH * rnd(), 1 - R.SQUASH * rnd()];
    let v; do { v = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]; } while (dot(v, v) > 1 || dot(v, v) < 1e-3);
    const vn = Math.hypot(...v); v = v.map((x) => x / vn);
    const a = Math.abs(v[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; let bx = [v[1] * a[2] - v[2] * a[1], v[2] * a[0] - v[0] * a[2], v[0] * a[1] - v[1] * a[0]];
    const nb = Math.hypot(...bx); bx = bx.map((x) => x / nb);
    const by = [v[1] * bx[2] - v[2] * bx[1], v[2] * bx[0] - v[0] * bx[2], v[0] * bx[1] - v[1] * bx[0]];
    for (let j = 0; j < 100; j++) {
      const x = rnd() * 2 - 1, y = rnd() * 2 - 1; if (x * x + y * y >= 1) continue;
      n++;
      const o = [0, 1, 2].map((k) => (bx[k] * x + by[k] * y) / sq[k]), dv = v.map((q, k) => q / sq[k]);
      const qa = dot(dv, dv), qb = dot(o, dv), disc = qb * qb - qa * (dot(o, o) - 1); if (disc <= 0) continue;
      let t0 = -qb / qa - Math.sqrt(disc) / qa, t1 = t0 + 2 * Math.sqrt(disc) / qa;
      for (let k = 0; k < 6; k++) {
        const dn = dot(AX[k], dv), on = dot(AX[k], o), inv = 1 / (Math.abs(dn) < 1e-6 ? 1e-6 : dn);
        const ta = (face[2 * k] - on) * inv, tb = (-face[2 * k + 1] - on) * inv;
        t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb));
      }
      if (t1 > t0) hit++;
    }
  }
  assert.ok(Math.abs(hit / n - R.SHAPE) < 0.02, `measured ${(hit / n).toFixed(3)}, SHAPE is ${R.SHAPE}`);
  assert.match(rings, /o\.fa = \$\{FACE0\} \+ \$\{FACE1\} \* vec4f\(/, 'faces between FACE0 and FACE0 + FACE1 of the radius from the middle');
});

test('the shadow leaves a floor of light on the rings and never changes their opacity', () => {
  assert.ok(R.SHADOW_FLOOR > 0.005 && R.SHADOW_FLOOR <= 0.06, 'a few percent');
  assert.match(bodies, /let rc = pr\.rgb \* 2\.0 \* \(select\(trans, refl, same\) \* shade \+ \$\{SHADOW_FLOOR\} \* refl \* \(1\.0 - shade\)\) \* deep;/);
  const dens = bodies.split('\n').find((l) => l.includes('let dens = '));
  assert.ok(dens && !/shade/.test(dens), 'opacity does not read the shadow');
  assert.ok(bodies.indexOf('let dens = ') < bodies.indexOf('let shade = ringShade('), 'opacity is settled before the shadow is looked up');
  // the penumbra: at least as wide as the Sun's disc makes it (0.00097 rad across at Saturn, so half of that either side)
  assert.ok(R.PEN_SUN >= 0.00097 / 2);
});

test('close grain: every cell size divides the exact base, so the camera foot in whole bases places cells exactly', () => {
  const w = R.ringWgsl(0), pairs = [...w.matchAll(/vnL\(vec2i\((?:i32\()?(?:rb|pb\.[xy]) \* (\d+(?:\.\d+)?)\)?[^;]*?(?:rl|pl) \/ (\d+(?:\.\d+)?)/g)];
  assert.ok(pairs.length >= 13);
  for (const [, mul, size] of pairs) assert.ok(Math.abs(+mul * +size - R.GRAIN_BASE) < 1e-6, `${mul} x ${size}`);
});
