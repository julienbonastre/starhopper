// Off-screen culling may keep too much; it may never leave out anything that is on screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boxInView, drawLattice, prefixTable, scanPrefix, prefixHolds, PREFIX_MARGIN } from '../web/src/cull.js';

let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
// a random camera: forward, right and up, at right angles
function basis() {
  let f = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], n = Math.hypot(...f); f = f.map((v) => v / n);
  const a = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5];
  let r = [f[1] * a[2] - f[2] * a[1], f[2] * a[0] - f[0] * a[2], f[0] * a[1] - f[1] * a[0]]; n = Math.hypot(...r); r = r.map((v) => v / n);
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return { f, r, u };
}
const onScreen = (p, { f, r, u }, tx, ty) => {
  const z = p[0] * f[0] + p[1] * f[1] + p[2] * f[2]; if (z <= 0) return false;
  const x = p[0] * r[0] + p[1] * r[1] + p[2] * r[2], y = p[0] * u[0] + p[1] * u[1] + p[2] * u[2];
  return Math.abs(x) <= tx * z && Math.abs(y) <= ty * z;
};

test('a box with a point on screen is never culled, and most boxes off screen are', () => {
  let culled = 0, off = 0;
  for (let k = 0; k < 20000; k++) {
    const b = basis(), tx = 0.4 + rnd() * 1.6, ty = 0.3 + rnd(), s = 10 ** (rnd() * 4 - 2);
    const c = [(rnd() - 0.5) * 20, (rnd() - 0.5) * 20, (rnd() - 0.5) * 20], h = [s * (0.2 + rnd()), s * (0.2 + rnd()), s * (0.2 + rnd())];
    let seen = false;
    for (let i = 0; i < 40 && !seen; i++) {
      seen = onScreen([c[0] + (i < 8 ? (i & 1 ? 1 : -1) : rnd() * 2 - 1) * h[0], c[1] + (i < 8 ? (i & 2 ? 1 : -1) : rnd() * 2 - 1) * h[1], c[2] + (i < 8 ? (i & 4 ? 1 : -1) : rnd() * 2 - 1) * h[2]], b, tx, ty);
    }
    const kept = boxInView(c[0], c[1], c[2], h[0], h[1], h[2], b.f, b.r, b.u, tx, ty);
    if (seen) assert.ok(kept, `a box with a point on screen was culled (case ${k})`);
    else { off++; if (!kept) culled++; }
  }
  assert.ok(culled / off > 0.6, `only ${(100 * culled / off).toFixed(0)}% of the boxes with no sampled point on screen were culled`);
});

test('a box around the camera is always kept', () => {
  for (let k = 0; k < 2000; k++) {
    const b = basis();
    assert.ok(boxInView((rnd() - 0.5) * 1.9, (rnd() - 0.5) * 1.9, (rnd() - 0.5) * 1.9, 1, 1, 1, b.f, b.r, b.u, 0.2 + rnd(), 0.2 + rnd()));
  }
});

test('the lattice: every cell with a point on screen is drawn, in ordered runs, and most of the rest is not', () => {
  let drawnAll = 0, total = 0;
  for (const [n, per] of [[16, 1], [24, 2], [22, 12], [32, 6]]) {
    for (let k = 0; k < 40; k++) {
      const b = basis(), size = 10 ** (rnd() * 6), fr = [rnd(), rnd(), rnd()], ty = 0.5774 * (1 + rnd() * 0.6), tx = ty * (1.3 + rnd());
      const runs = [], pass = { draw(v, count, fv, first) { assert.equal(v, 4); assert.equal(fv, 0); runs.push([first, first + count]); } };
      const drawn = drawLattice(pass, n, per, size, fr[0], fr[1], fr[2], b.f, b.r, b.u, tx, ty);
      assert.equal(drawn, runs.reduce((a, r) => a + r[1] - r[0], 0));
      for (let i = 0; i < runs.length; i++) {
        assert.ok(runs[i][0] < runs[i][1] && runs[i][1] <= n * n * n * per);
        if (i) assert.ok(runs[i][0] > runs[i - 1][1], 'runs in order, apart');
        assert.equal(runs[i][0] % (n * per), 0); assert.equal(runs[i][1] % (n * per), 0);
      }
      const covered = (inst) => runs.some((r) => inst >= r[0] && inst < r[1]);
      // the shaders fade a cell with any index 0 to nothing: those need not be drawn
      for (let z = 1; z < n; z++) for (let y = 1; y < n; y++) for (let x = 1; x < n; x++) {
        let seen = false;
        for (let i = 0; i < 12 && !seen; i++) {
          const o = i < 8 ? [i & 1, (i >> 1) & 1, (i >> 2) & 1] : [rnd(), rnd(), rnd()];
          seen = onScreen([(x - n / 2 + o[0] - fr[0]) * size, (y - n / 2 + o[1] - fr[1]) * size, (z - n / 2 + o[2] - fr[2]) * size], b, tx, ty);
        }
        if (seen) assert.ok(covered(((z * n + y) * n + x) * per), `cell ${x},${y},${z} of ${n} is on screen and not drawn`);
      }
      drawnAll += drawn; total += n * n * n * per;
    }
  }
  assert.ok(drawnAll / total < 0.6, `${(100 * drawnAll / total).toFixed(0)}% of the lattice is still drawn on average`);
});

test('a trimmed tile keeps every point bright enough to show, for as long as the trim is said to hold', () => {
  const thr = new Float64Array(1024), out = new Float64Array(1);
  let trimmed = 0, total = 0, held = 0, tries = 0;
  for (let k = 0; k < 300; k++) {
    // a tile as the pipeline bakes it: brightest first, places on a grid, brightness in thousandths of a magnitude
    const n = 200 + Math.floor(rnd() * 3000), magOff = k & 1 ? 20 : 40, step = 10 ** (rnd() * 4 - 4), span = 10 ** (2 + rnd() * 3), a = new Uint32Array(n * 4);
    const codes = Array.from({ length: n }, () => Math.floor((magOff - 12 + rnd() * 22) * 1000)).sort((x, y) => x - y);
    for (let i = 0; i < n; i++) { a[i * 4] = 1e6 + rnd() * span; a[i * 4 + 1] = 1e6 + rnd() * span; a[i * 4 + 2] = 1e6 + rnd() * span; a[i * 4 + 3] = (codes[i] << 16 | Math.floor(rnd() * 65536)) >>> 0; }
    const cam = [1e6 + (rnd() * 3 - 1) * span, 1e6 + (rnd() * 3 - 1) * span, 1e6 + (rnd() * 3 - 1) * span];
    // a limit that shows a share of the tile from here
    const mags = (c) => Array.from({ length: n }, (_, i) => codes[i] * 0.001 - magOff + 5 * Math.log10(Math.hypot(a[i * 4] - c[0], a[i * 4 + 1] - c[1], a[i * 4 + 2] - c[2]) * step / 10));
    const sorted = mags(cam).sort((x, y) => x - y), shows = sorted[Math.floor(rnd() * rnd() * n)], lim = shows + PREFIX_MARGIN;
    prefixTable(thr, lim, magOff, step);
    const pre = scanPrefix(a, n, cam[0], cam[1], cam[2], thr, out), nearest = out[0] * step;
    assert.ok(pre >= 0 && pre <= n);
    trimmed += pre; total += n;
    // later: the limit somewhere around what it was, the camera somewhere else
    for (let j = 0; j < 12; j++) {
      const now = shows + (rnd() - 0.4) * 1.2, far = nearest === Infinity ? span * step : nearest, mv = far * rnd() * rnd() * 0.5, dir = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], dl = Math.hypot(...dir);
      const c2 = cam.map((v, i) => v + dir[i] / dl * mv / step);
      tries++;
      if (!prefixHolds(lim, now, mv, nearest)) continue;
      held++;
      const m2 = mags(c2);
      for (let i = pre; i < n; i++) assert.ok(m2[i] > now, `point ${i} of ${n} shows (magnitude ${m2[i].toFixed(3)} against a limit of ${now.toFixed(3)}) and lies beyond the prefix of ${pre}`);
    }
  }
  assert.ok(trimmed / total < 0.8, `${(100 * trimmed / total).toFixed(0)}% of the points are still drawn`);
  assert.ok(held / tries > 0.3, `the trim held in only ${(100 * held / tries).toFixed(0)}% of the later frames tried`);
});
