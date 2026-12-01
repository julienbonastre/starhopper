// The density grid behind the cosmic web's glow: real clusters are dense, real voids are empty, the light stays on
// the strands the galaxies trace, and the march skips only what is dark.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { eq2xyz } from '../pipeline/lib.mjs';
import { neighbourDistance, webGrid, packWeb, NEIGHBOUR, SHARE, MAX_PC, TOP, WEB_N, WEB_HALF } from '../pipeline/web.mjs';
import { freeBlocks, CUT, BLOCKS } from '../web/src/web.js';

// a deterministic stand-in for random numbers
let seed = 4321; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(6.2831853 * rnd());
const load = () => { const meta = JSON.parse(readFileSync('data/web.json', 'utf8')); return { ...meta, g: gunzipSync(readFileSync('data/web.bin.gz')) }; };
// the byte from which a cell gives light: the renderer's cut-off, CUT doublings over the survey's mean (floor)
const lit = (floor) => 255 * Math.sqrt(floor * 2 ** CUT);

test('the density grid peaks at the Coma cluster and is empty in the Bootes void', () => {
  const { n, half, g } = load();
  assert.equal(g.length, n ** 3);
  // the densest cell within reach cells of a place (a knot is a cell or two across, and a cluster's catalogued
  // distance is good to a few megaparsecs: Coma's galaxies sit 7 Mpc from the round 100)
  const at = (ra, dec, mpc, reach = 0) => {
    const [x, y, z] = eq2xyz(ra, dec, mpc * 1e6).map((v) => Math.floor(((v + half) / (2 * half)) * n)); let m = 0;
    for (let k = -reach; k <= reach; k++) for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) m = Math.max(m, g[((z + k) * n + y + j) * n + x + i]);
    return m;
  };
  const mean = g.reduce((a, b) => a + b, 0) / g.length;
  assert.ok(at(194.95, 27.98, 100, 4) > 6 * mean, 'Coma');
  assert.ok(at(187.7, 12.4, 16.5) > 3 * mean, 'Virgo');
  assert.ok(at(218, 46, 230, 2) < at(194.95, 27.98, 100, 4) / 4, 'Bootes void');
});

test('the grid resolves filaments: fine cells, a small download, and most of the survey volume dark', () => {
  const { n, half, floor, g } = load();
  assert.ok((2 * half) / n <= 2.2e6, 'cells no wider than about 2 Mpc');
  assert.ok(readFileSync('data/web.bin.gz').length < 6e6, 'under 6 MB');
  assert.equal(floor, 1 / TOP, 'the mean sits at 1 / TOP of the range the bytes hold');
  // inside the survey ball, the glow's cut-off leaves most cells black
  let inside = 0, on = 0; const thr = lit(floor);
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2, z + 0.5 - n / 2) / (n / 2);
    if (r > 0.8) continue;
    inside++; if (g[(z * n + y) * n + x] > thr) on++;
  }
  assert.ok(on / inside < 0.06, `only strands and knots glow (${(100 * on / inside).toFixed(1)}% of cells)`);
  assert.ok(on / inside > 0.005, 'but the web is there');
});

test('the glow is as narrow as the strands: its patches are a few megaparsecs across, not ten', () => {
  // the width at half height of the lit cells' autocorrelation along one axis: what a typical patch of glow spans
  const { n, half, floor, g } = load(), thr = lit(floor), ac = new Float64Array(12);
  for (let z = 8; z < n - 8; z += 2) for (let y = 8; y < n - 8; y += 2) for (let x = 8; x < n - 20; x += 2) {
    const o = (z * n + y) * n + x; if (g[o] <= thr) continue;
    for (let s = 0; s < 12; s++) ac[s] += g[o + s] > thr ? 1 : 0;
  }
  let s = 0; while (s < 11 && ac[s + 1] > 0.5 * ac[0]) s++;
  const width = 2 * (s + (ac[s] - 0.5 * ac[0]) / Math.max(ac[s] - ac[s + 1], 1e-9)) * (2 * half / n) / 1e6;
  assert.ok(width < 6, `lit patches ${width.toFixed(1)} Mpc wide at half height (11 when every galaxy was blurred alike)`);
});

test('the distance to the k-th neighbour matches a search of every pair', () => {
  const n = 400, x = new Float64Array(n), y = new Float64Array(n), z = new Float64Array(n);
  for (let i = 0; i < n; i++) { x[i] = (rnd() - 0.5) * 60e6; y[i] = (rnd() - 0.5) * 60e6; z[i] = (rnd() - 0.5) * 20e6; }
  const d = neighbourDistance(x, y, z, 4, 8e6);
  for (let i = 0; i < n; i++) {
    const all = []; for (let j = 0; j < n; j++) if (j !== i) all.push(Math.hypot(x[j] - x[i], y[j] - y[i], z[j] - z[i]));
    all.sort((a, b) => a - b);
    assert.ok(Math.abs(d[i] - all[3]) < 1, `point ${i}: ${d[i]} against ${all[3]}`);
  }
});

test('a strand of galaxies stays a strand, a galaxy on its own is spread thin, and no light is made or lost', () => {
  const n = 64, half = 64e6, cell = 2 * half / n;      // cells of 2 Mpc
  const x = [], y = [], z = [], w = [];
  // a strand along x: 50 galaxies 0.8 Mpc apart, 0.3 Mpc of scatter across it
  for (let i = 0; i < 50; i++) { x.push(-20e6 + i * 0.8e6); y.push(10e6 + gauss() * 0.3e6); z.push(gauss() * 0.3e6); w.push(1); }
  // one galaxy 40 Mpc from anything, counting for forty (as at the survey's far edge)
  x.push(0); y.push(-40e6); z.push(0); w.push(40);
  const { grid, tight, placed } = webGrid(Float64Array.from(x), Float64Array.from(y), Float64Array.from(z), Float64Array.from(w), { n, half });
  assert.equal(placed, 51);
  assert.ok(tight >= 45, `the strand's galaxies sit at the grid's limit (${tight})`);
  let sum = 0; for (const v of grid) sum += v;
  assert.ok(Math.abs(sum - 90) < 0.01, `the grid holds what went in: ${sum.toFixed(3)} of 90`);
  const at = (X, Y, Z) => grid[(Math.floor((Z + half) / cell) * n + Math.floor((Y + half) / cell)) * n + Math.floor((X + half) / cell)];
  // across the strand: gone within three cells of its axis
  const on = at(0, 10e6, 0), off = at(0, 16.5e6, 0);
  assert.ok(on > 0.3, `the strand is there (${on.toFixed(2)} a cell)`);
  assert.ok(off < on / 50, `and it is narrow: ${off.toExponential(1)} three cells off its axis`);
  // the galaxy on its own: forty times the weight, yet no cell of it comes near a strand's
  let peak = 0; for (let k = -2; k <= 2; k++) for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) peak = Math.max(peak, at(i * cell, -40e6 + j * cell, k * cell));
  const s = MAX_PC / cell, expect = 40 / ((2 * Math.PI) ** 1.5 * s ** 3);
  assert.ok(peak < expect * 1.15 && peak > expect * 0.7, `spread as a Gaussian of ${MAX_PC / 1e6} Mpc: peak ${peak.toFixed(2)}, expected about ${expect.toFixed(2)}`);
  assert.ok(peak < 40 * 0.05, 'not left as a bright blob in a cell or two');
  // (a share of the distance to the 4th neighbour: the constants the comments quote)
  assert.equal(NEIGHBOUR, 4); assert.ok(SHARE > 0.3 && SHARE < 0.6);
});

test('the packed grid puts the survey mean at its floor, so the cut-off is a known multiple of it', () => {
  const n = 32, grid = new Float32Array(n ** 3).fill(2);
  grid[(16 * n + 16) * n + 16] = 2 * TOP * 3;      // one cell far over the top: clipped, and too small a share of the grid to move the mean
  const { bytes, floor } = packWeb(grid, n);
  assert.equal(floor, 1 / TOP);
  const mean = bytes[0] / 255;
  assert.ok(Math.abs(mean * mean - floor) < 0.002, `a cell at the mean reads back as the floor: ${(mean * mean).toFixed(4)} against ${floor}`);
  assert.equal(bytes[(16 * n + 16) * n + 16], 255);
  assert.equal(WEB_N, 256); assert.ok(2 * WEB_HALF / WEB_N < 2.2e6);
});

test('the blocks the march skips are dark, and each knows how far the nearest lit one is', () => {
  const n = 32, C = 16, B = n / C, bytes = new Uint8Array(n ** 3);
  for (let i = 0; i < 40; i++) bytes[Math.floor(rnd() * bytes.length)] = 150 + Math.floor(rnd() * 100);
  const thr = 100, free = freeBlocks(bytes, n, C, thr), blocks = [];
  // every block that reads as free has no lit cell in it nor within a cell of it: a filtered sample anywhere in it is dark
  for (let z = 0; z < C; z++) for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
    let any = false;
    for (let k = z * B - 1; k <= z * B + B; k++) for (let j = y * B - 1; j <= y * B + B; j++) for (let i = x * B - 1; i <= x * B + B; i++) {
      if (i >= 0 && j >= 0 && k >= 0 && i < n && j < n && k < n && bytes[(k * n + j) * n + i] >= thr) any = true;
    }
    assert.equal(free[(z * C + y) * C + x] === 0, any, `block ${x},${y},${z}`);
    if (any) blocks.push([x, y, z]);
  }
  // ... and the count is the distance to the nearest lit block, a diagonal step counting as one
  for (let z = 0; z < C; z++) for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
    let m = 255; for (const b of blocks) m = Math.min(m, Math.max(Math.abs(b[0] - x), Math.abs(b[1] - y), Math.abs(b[2] - z)));
    assert.equal(free[(z * C + y) * C + x], m, `block ${x},${y},${z}`);
  }
});

test('on the real grid the march has little to sample: most blocks are dark', () => {
  const { n, floor, g } = load(), free = freeBlocks(g, n, BLOCKS, Math.floor(lit(floor)));
  let on = 0; for (const v of free) if (!v) on++;
  assert.ok(on / free.length < 0.1, `${(100 * on / free.length).toFixed(1)}% of blocks are lit`);
  assert.ok(on / free.length > 0.01);
});
