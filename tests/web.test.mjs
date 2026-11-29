// The density grid behind the cosmic web's glow: real clusters are dense, real voids are empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { eq2xyz } from '../pipeline/lib.mjs';

test('the density grid peaks at the Coma cluster and is empty in the Bootes void', () => {
  const { n, half } = JSON.parse(readFileSync('data/web.json', 'utf8')), g = gunzipSync(readFileSync('data/web.bin.gz'));
  assert.equal(g.length, n ** 3);
  const at = (ra, dec, mpc) => { const [x, y, z] = eq2xyz(ra, dec, mpc * 1e6).map((v) => Math.floor(((v + half) / (2 * half)) * n)); return g[(z * n + y) * n + x]; };
  const mean = g.reduce((a, b) => a + b, 0) / g.length;
  assert.ok(at(194.95, 27.98, 100) > 6 * mean, 'Coma');
  assert.ok(at(187.7, 12.4, 16.5) > 3 * mean, 'Virgo');
  assert.ok(at(218, 46, 230) < at(194.95, 27.98, 100) / 4, 'Bootes void');
});

test('the grid resolves filaments: fine cells, a small download, and most of the survey volume dark', () => {
  const { n, half } = JSON.parse(readFileSync('data/web.json', 'utf8')), g = gunzipSync(readFileSync('data/web.bin.gz'));
  assert.ok((2 * half) / n <= 2.2e6, 'cells no wider than about 2 Mpc');
  assert.ok(readFileSync('data/web.bin.gz').length < 10e6, 'under 10 MB on GitHub Pages');
  // inside the survey ball, the glow's cut-off (the renderer cuts at 0.12 of the top density, stored as its square root) leaves most cells black
  let inside = 0, lit = 0;
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2, z + 0.5 - n / 2) / (n / 2);
    if (r > 0.8) continue;
    inside++; if ((g[(z * n + y) * n + x] / 255) ** 2 > 0.12) lit++;
  }
  assert.ok(lit / inside < 0.15, `only filaments and knots glow (${(100 * lit / inside).toFixed(1)}% of cells)`);
  assert.ok(lit / inside > 0.005, 'but the web is there');
});
