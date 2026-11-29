// Far stars (web/src/farstars.js): the stand-ins for the stars of a galaxy's glow. They must be the same stars from
// every camera, far more faint than bright, never appear or vanish at a stroke, and never be left out while in view.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SHELLS, T1, REACH, INNER0, INNER1, FADE, CELLS, PEAK, CEIL, LUM0, LUM1, EDGE, PER_MAX, lum, peak, pcg3, starHash, warp, warpD, unwarp, layers, shellBox, shellWeight, keepPerRho, perSr, candidates, dustColumn, dustTau } from '../web/src/farstars.js';

let seed = 11; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const ZMAX = 0.185, WARP = 0.149;      // the Milky Way's slab and warp, as galaxies.js derives them

test('luminosity: most stand-ins are faint, a few several times brighter', () => {
  const v = Array.from({ length: 20000 }, () => lum(rnd())).sort((a, b) => a - b);
  assert.ok(v[0] >= LUM0 && v[v.length - 1] <= LUM0 + LUM1);
  for (let u = 0; u < 1; u += 0.01) assert.ok(lum(u + 0.01) >= lum(u), 'brighter with a larger number');
  const faint = v.filter((x) => x < LUM0 + LUM1 / 6).length / v.length, bright = v.filter((x) => x > LUM0 + LUM1 / 2).length / v.length;
  assert.ok(faint > 0.6, `${(faint * 100).toFixed(0)}% in the faintest sixth of the range`);
  assert.ok(bright > 0.08 && bright < 0.25, `${(bright * 100).toFixed(0)}% in the brighter half`);
});

test('brightness on the display: far more faint stars than bright ones, none above the ceiling', () => {
  // stars spread evenly through one shell, as in a patch of even density
  for (let k = 0; k < SHELLS; k++) {
    const p = [];
    for (let i = 0; i < 40000; i++) { const t = REACH * T1[k] * Math.cbrt(rnd()); p.push(peak(k, t, rnd())); }
    const n = (x) => p.filter((v) => v > x).length;
    assert.ok(Math.max(...p) < CEIL, 'under the ceiling');
    assert.ok(n(0.005) > 2.2 * n(0.02) && n(0.02) > 8 * n(0.04), `shell ${k}: ${n(0.005)} above 0.005, ${n(0.02)} above 0.02, ${n(0.04)} above 0.04`);
    assert.ok(p.filter((v) => v < CEIL / 3).length > p.length / 2, 'more than half are fainter than a third of the ceiling');
    assert.ok(n(0.04) > 0, 'and there are some bright ones');
  }
});

test('a star brightens and fades, it never pops: zero at both ends of its shell and smooth between', () => {
  for (let k = 0; k < SHELLS; k++) for (const u of [0, 0.5, 0.9, 1]) {
    assert.equal(peak(k, REACH * T1[k], u), 0); assert.equal(peak(k, REACH * T1[k] * 1.3, u), 0);
    assert.equal(peak(k, INNER0 * T1[k], u), 0); assert.equal(peak(k, INNER0 * T1[k] * 0.5, u), 0);
    let prev = 0, worst = 0;
    for (let i = 0; i <= 4000; i++) { const t = T1[k] * (INNER0 * 0.9 + (REACH * 1.05 - INNER0 * 0.9) * i / 4000), p = peak(k, t, u); worst = Math.max(worst, Math.abs(p - prev)); prev = p; }
    assert.ok(worst < 0.004 * CEIL, `largest step ${(worst / CEIL).toFixed(4)} of the ceiling over a 4000th of the shell`);
    // between the two fades it only grows fainter with distance
    for (let t = INNER1; t < FADE * REACH; t += 0.01) assert.ok(peak(k, T1[k] * (t + 0.01), u) < peak(k, T1[k] * t, u));
    // and at the shell's own distance it is the nominal peak (under the soft ceiling)
    const nominal = PEAK * lum(u); assert.ok(Math.abs(peak(k, T1[k], u) - nominal / Math.sqrt(1 + (nominal / CEIL) ** 2)) < 1e-12);
  }
});

test('the shells leave no gap: at every distance from the first to the last the shells in force add up to at least one', () => {
  for (let t = INNER1 * T1[0]; t <= FADE * REACH * T1[SHELLS - 1]; t *= 1.01) {
    let w = 0; for (let k = 0; k < SHELLS; k++) w += shellWeight(k, t);
    assert.ok(w >= 1 && w <= 2.001, `weight ${w.toFixed(2)} at ${t.toFixed(3)} radii`);
  }
  for (let k = 0; k < SHELLS; k++) { assert.equal(shellWeight(k, T1[k]), 1); assert.equal(shellWeight(k, T1[k] * REACH), 0); assert.equal(shellWeight(k, T1[k] * INNER0), 0); }
});

test('the hash names a star by its cell, number and shell alone, and its values are pinned', () => {
  // (pinned: a change here moves every far star in every galaxy)
  assert.deepEqual(starHash(0, 0, 0, 0, 0), [2611992518, 2833812075, 1058359340]);
  assert.deepEqual(starHash(-21, 37, 5, 3, 2), [2022893372, 4152461954, 1448860286]);
  assert.deepEqual(starHash(1000, -1000, 47, 15, 4), [2956201630, 12628150, 4217203293]);
  assert.deepEqual(starHash(-21, 37, 5, 3, 2), starHash(-21, 37, 5, 3, 2));
  assert.deepEqual(pcg3(1, 2, 3), pcg3(1, 2, 3));
});

test('the hash is even and no two stars near one another share a value', () => {
  const seen = new Set(), bins = new Array(16).fill(0); let n = 0, sum = [0, 0, 0];
  for (let k = 0; k < SHELLS; k++) for (let x = -6; x <= 6; x++) for (let y = -6; y <= 6; y++) for (let z = 0; z < 6; z++) for (let i = 0; i < PER_MAX; i++) {
    const h = starHash(x, y, z, i, k), key = h.join(',');
    assert.ok(!seen.has(key), 'two stars with one hash'); seen.add(key);
    for (let a = 0; a < 3; a++) sum[a] += h[a] / 4294967296;
    bins[h[0] >>> 28]++; n++;
  }
  for (let a = 0; a < 3; a++) assert.ok(Math.abs(sum[a] / n - 0.5) < 0.005, `mean ${(sum[a] / n).toFixed(4)}`);
  for (const b of bins) assert.ok(Math.abs(b / n - 1 / 16) < 0.004, `a sixteenth of the range holds ${(b / n * 16).toFixed(3)} of its share`);
  // a star in the next cell is not this star shifted by a cell (the offsets within the cell are unrelated)
  let same = 0;
  for (let x = 0; x < 200; x++) { const a = starHash(x, 3, 2, 0, 1), b = starHash(x + 1, 3, 2, 0, 1), c = starHash(x, 3, 2, 1, 1); if (Math.abs(a[0] - b[0]) < 2 ** 24 || Math.abs(a[0] - c[0]) < 2 ** 24) same++; }
  assert.ok(same < 8, `${same} of 200 neighbours within 1/256 of one another`);
});

test('the warp of the layers is monotonic, reaches the slab\'s faces and can be undone', () => {
  for (const c of [0.05, WARP, 0.5, 1]) {
    assert.ok(Math.abs(warp(1, c) - 1) < 1e-12 && Math.abs(warp(-1, c) + 1) < 1e-12 && warp(0, c) === 0);
    for (let w = -1; w < 1; w += 0.01) { assert.ok(warp(w + 0.01, c) > warp(w, c)); assert.ok(warpD(w, c) > 0); assert.ok(Math.abs(unwarp(warp(w, c), c) - w) < 1e-9); }
    // warpD is the slope of warp
    for (const w of [-0.9, -0.3, 0.2, 0.7]) assert.ok(Math.abs((warp(w + 1e-5, c) - warp(w - 1e-5, c)) / 2e-5 - warpD(w, c)) < 1e-6);
  }
  // candidates crowd toward the mid-plane: half of them within a tenth of the slab's half-thickness
  assert.ok(warp(0.5, WARP) < 0.11);
});

// a random camera in the galaxy's frame
function basis() {
  let f = [rnd() - 0.5, rnd() - 0.5, (rnd() - 0.5) * (rnd() < 0.5 ? 0.2 : 1)], n = Math.hypot(...f); f = f.map((v) => v / n);
  const a = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5];
  let r = [f[1] * a[2] - f[2] * a[1], f[2] * a[0] - f[0] * a[2], f[0] * a[1] - f[1] * a[0]]; n = Math.hypot(...r); r = r.map((v) => v / n);
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return { f, r, u };
}

test('no cell with a point in view is left out of the box, and the box is far smaller than the whole lattice', () => {
  const I = new Int32Array(6), F = new Float32Array(2);
  let cells = 0, whole = 0, checked = 0;
  for (let it = 0; it < 1500; it++) {
    const b = basis(), tx = 0.5 + rnd() * 0.9, ty = 0.3 + rnd() * 0.4, k = Math.floor(rnd() * SHELLS);
    const cq = [(rnd() - 0.5) * 2.4, (rnd() - 0.5) * 2.4, (rnd() - 0.5) * (rnd() < 0.7 ? 0.1 : 1.2)];
    const zmax = rnd() < 0.8 ? ZMAX : 1.7, c = zmax > 1 ? 1 : WARP, s = T1[k] / CELLS, nz = layers(k, zmax, c);
    const m = shellBox(k, cq, b.r, b.u, b.f, tx * 1.03, ty * 1.03, zmax, c, I, F) ? 1 : 0;
    const inBox = (cx, cy, cz) => { let hits = 0; for (let j = 0; j < m; j++) { const o = j * 6; if (cx >= I[o] && cx < I[o] + I[o + 3] && cy >= I[o + 1] && cy < I[o + 1] + I[o + 4] && cz >= I[o + 2] && cz < I[o + 2] + I[o + 5]) hits++; } return hits; };
    for (let j = 0; j < m; j++) {
      const o = j * 6, n = I[o + 3] * I[o + 4] * I[o + 5]; cells += n; assert.ok(n >= 0);
      // the camera's place in cells from the box's corner is the same place whatever the box
      if (n) for (let a = 0; a < 2; a++) assert.ok(Math.abs(F[j * 2 + a] - (cq[a] / s - I[o + a])) < 1e-3);
    }
    whole += (2 * Math.ceil(REACH * CELLS)) ** 2 * nz;
    // points in view, in the shell, inside the galaxy
    for (let i = 0; i < 200; i++) {
      const x = (rnd() * 2 - 1) * tx, y = (rnd() * 2 - 1) * ty, t = T1[k] * (INNER0 + (REACH - INNER0) * rnd()), n = t / Math.sqrt(1 + x * x + y * y);
      const p = [0, 1, 2].map((a) => cq[a] + (b.f[a] + x * b.r[a] + y * b.u[a]) * n);
      if (Math.abs(p[0]) >= EDGE || Math.abs(p[1]) >= EDGE || Math.abs(p[2]) >= zmax) continue;
      const cell = [Math.floor(p[0] / s), Math.floor(p[1] / s), Math.floor((unwarp(p[2] / zmax, c) + 1) * nz / 2)];
      assert.equal(inBox(...cell), 1, `shell ${k}, case ${it}: the cell of a point in view is not in the box`);
      checked++;
    }
  }
  assert.ok(checked > 50000, `${checked} points checked`);
  assert.ok(cells / whole < 0.3, `the boxes hold ${(100 * cells / whole).toFixed(0)}% of the lattices`);
});

test('a star is the same star from two cameras: same cell, same hash, same place', () => {
  const I = new Int32Array(6), F = new Float32Array(2), k = 1, s = T1[k] / CELLS, nz = layers(k, ZMAX, WARP);
  const star = { cell: [-18, -31, 2], n: 5 }, h = starHash(...star.cell, star.n, k), u = h.map((v) => v / 4294967296);
  const at = [(star.cell[0] + u[0]) * s, (star.cell[1] + u[1]) * s, ZMAX * warp((star.cell[2] + u[2]) * 2 / nz - 1, WARP)];
  let found = 0;
  for (let it = 0; it < 400; it++) {
    // a camera somewhere within the shell's reach of the star, looking at it
    const d = [rnd() - 0.5, rnd() - 0.5, (rnd() - 0.5) * 0.1], dn = Math.hypot(...d), t = T1[k] * (INNER1 + rnd() * 0.5);
    const cq = at.map((v, a) => v - d[a] / dn * t), f = d.map((v) => v / dn);
    let r = [f[1], -f[0], 0]; const rn = Math.hypot(...r); r = r.map((v) => v / rn); const up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const m = shellBox(k, cq, r, up, f, 1.05, 0.6, ZMAX, WARP, I, F) ? 1 : 0;
    for (let j = 0; j < m; j++) {
      const o = j * 6, g = star.cell.map((c, a) => c - I[o + a]);
      if (g.some((v, a) => v < 0 || v >= I[o + 3 + a])) continue;
      // as the shader finds it: from the box's corner and the camera's place in cells, back to the galaxy's frame
      const x = (g[0] + u[0] - F[j * 2]) * s + cq[0], y = (g[1] + u[1] - F[j * 2 + 1]) * s + cq[1];
      assert.ok(Math.abs(x - at[0]) < 2e-5 && Math.abs(y - at[1]) < 2e-5, `moved by ${Math.hypot(x - at[0], y - at[1])} radii`);
      assert.deepEqual(starHash(I[o] + g[0], I[o + 1] + g[1], I[o + 2] + g[2], star.n, k), h);
      found++;
    }
  }
  assert.equal(found, 400, 'in view from every one of the cameras, once');
});

test('density: the chance of keeping a candidate gives the stated number of stars to the steradian', () => {
  for (let k = 0; k < SHELLS; k++) for (const dens of [1, 0.5, 0.06]) {
    const per = candidates(dens), s = T1[k] / CELLS, nz = layers(k, ZMAX, WARP);
    assert.ok(per >= 1 && per <= PER_MAX && per <= 64);
    // stars in a unit volume at the mid-plane at unit density: candidates there times the chance of keeping one
    const cand = per / (s * s * (ZMAX * 2 / nz) * warpD(0, WARP)), nu = cand * keepPerRho(k, ZMAX, WARP, per, dens) * warpD(0, WARP);
    assert.ok(Math.abs(nu * (REACH * T1[k]) ** 3 / 3 / (perSr(k) * dens) - 1) < 1e-9);
    // and the same away from the mid-plane, where the layers are thicker and the chance larger to match
    const w = 0.8, cand2 = per / (s * s * (ZMAX * 2 / nz) * warpD(w, WARP));
    assert.ok(Math.abs(cand2 * keepPerRho(k, ZMAX, WARP, per, dens) * warpD(w, WARP) / nu - 1) < 1e-9);
  }
  assert.ok(candidates(0.06) <= PER_MAX / 8 && candidates(0.5) <= PER_MAX / 2 && candidates(1.3) === PER_MAX, 'a small screen or a lower level has fewer candidates, not just fewer stars');
});

test('dust: nothing in front of the layer, depth 1 at the wall, the whole depth at the ray\'s end', () => {
  const hd = 0.007, hr = 0.4;
  // in the plane, looking along it: the wall is 0.05 radii off
  const ro = [-0.6, 0, 0], rd = [1, 0, 0], tEnd = 2.2;
  assert.equal(dustTau(ro, rd, 0.3, tEnd, 0, hd, hr), 0);
  assert.ok(Math.abs(dustTau(ro, rd, 0.05, tEnd, 1 / 0.05, hd, hr) - 1) < 1e-9);
  let prev = 0;
  for (let t = 0.01; t < 1; t += 0.01) { const tau = dustTau(ro, rd, t, tEnd, 20, hd, hr); assert.ok(tau > prev); prev = tau; }
  assert.ok(dustTau(ro, rd, 0.02, tEnd, 20, hd, hr) < 0.5 && dustTau(ro, rd, 0.2, tEnd, 20, hd, hr) > 3);
  // thin dust that never reaches depth 1: the alpha holds depth over length, and the far end gets all of it
  assert.ok(Math.abs(dustTau(ro, rd, tEnd, tEnd, 0.3 / tEnd, hd, hr) - 0.3) < 1e-9);
  // from above the disc looking down through it: a star above the layer is clear, one below it is behind the layer
  const up = [0, 0, 0.1], down = [0.6, 0, -0.8], tE = 0.25;
  assert.ok(dustTau(up, down, 0.05, tE, 1 / 0.13, hd, hr) < 0.01);
  assert.ok(dustTau(up, down, 0.2, tE, 1 / 0.13, hd, hr) > 1.2);
  assert.ok(dustColumn(up, down, 0, tE, hd, hr) > 0);
});
