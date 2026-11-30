// Fine structure of galaxies (web/src/galdetail.js): a texture laid on the disc in the arms' own coordinates. It
// must have no seam, must not be sheared, must be filtered to the pixel, and must cost nothing where it cannot show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DETAIL_N, DETAIL_JA, DETAIL_JB, DETAIL_EL, tilesAlong, stretch, tileWidth, uv, grad, detailWeight, CAM_Z0, CAM_Z1 } from '../web/src/galdetail.js';

// pitch cotangents of the model's Hubble types (PITCH in galaxies.js, degrees)
const PITCH = [9, 9, 9, 11, 14, 17, 20, 24, 28, 30].map((d) => 1 / Math.tan(d * Math.PI / 180));
const src = readFileSync(new URL('../web/src/galaxies.js', import.meta.url), 'utf8');

test('no seam: a turn round the galaxy is a whole number of tiles, both ways, for every type and both layers', () => {
  for (const pitch of PITCH) for (const j of [DETAIL_JA, DETAIL_JB]) for (const wind of [1, -1]) {
    assert.ok(Number.isInteger(j) && Number.isInteger(tilesAlong(j, pitch)) && tilesAlong(j, pitch) >= 1);
    // either side of the cut in the angle, at the same radius
    for (const r of [0.1, 0.37, 1.2]) {
      const a = uv([-r, 1e-9], j, pitch, wind), b = uv([-r, -1e-9], j, pitch, wind);
      for (let k = 0; k < 2; k++) { const d = Math.abs(a[k] - b[k]); assert.ok(Math.abs(d - Math.round(d)) < 1e-6, `gap ${d}`); assert.ok(Math.round(d) >= 1); }
    }
  }
});

test('the tiles lie along the arms, between two and four times longer than wide', () => {
  for (const pitch of PITCH) for (const j of [DETAIL_JA, DETAIL_JB]) {
    const s = stretch(j, pitch);
    assert.ok(s > 2 && s < 4, `stretch ${s} at pitch ${pitch}`);
    assert.ok(Math.abs(s - DETAIL_EL) < 0.75);
  }
});

test('the two layers do not repeat together: their tile counts share no factor', () => {
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  assert.equal(gcd(DETAIL_JA, DETAIL_JB), 1);
  assert.ok(DETAIL_JB / DETAIL_JA > 3 && DETAIL_JB / DETAIL_JA < 6);
});

test('the map keeps angles: steps across and along the arms move the coordinates at right angles, by the same amount', () => {
  for (const pitch of PITCH) for (const wind of [1, -1]) {
    const q = [0.31, -0.22], r = Math.hypot(...q), rh = [q[0] / r, q[1] / r], th = [-rh[1] * wind, rh[0] * wind], k = Math.sqrt(1 + pitch * pitch);
    const across = [(th[0] - pitch * rh[0]) / k, (th[1] - pitch * rh[1]) / k], along = [(pitch * th[0] + rh[0]) / k, (pitch * th[1] + rh[1]) / k];
    const j = DETAIL_JA, m = tilesAlong(j, pitch), ga = grad(across, q, j, pitch, wind), gl = grad(along, q, j, pitch, wind);
    assert.ok(Math.abs(ga[1]) < 1e-9 && Math.abs(gl[0]) < 1e-9);                  // across the arms moves psi alone, along them sg alone
    assert.ok(Math.abs(ga[0] / j - gl[1] / m * pitch) < 1e-9 * k);                 // and by the same angle
    assert.ok(Math.abs(1 / Math.abs(ga[0]) - tileWidth(j, pitch, r)) < 1e-9);      // a tile's width is as stated
  }
});

test('the footprint handed to the sampler is the true change of the coordinates', () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  for (let n = 0; n < 400; n++) {
    const pitch = PITCH[Math.floor(rnd() * PITCH.length)], wind = rnd() < 0.5 ? 1 : -1, j = rnd() < 0.5 ? DETAIL_JA : DETAIL_JB;
    const a = rnd() * 6.283, r = 0.08 + rnd() * 1.2, q = [r * Math.cos(a), r * Math.sin(a)];
    if (Math.abs(q[1]) < 0.01 && q[0] < 0) continue;                            // (not across the cut: the step there is a whole tile off)
    const e = 1e-5 * r, b = rnd() * 6.283, v = [e * Math.cos(b), e * Math.sin(b)];
    const u0 = uv([q[0] - v[0] / 2, q[1] - v[1] / 2], j, pitch, wind), u1 = uv([q[0] + v[0] / 2, q[1] + v[1] / 2], j, pitch, wind), g = grad(v, q, j, pitch, wind);
    for (let k = 0; k < 2; k++) assert.ok(Math.abs(u1[k] - u0[k] - g[k]) < 1e-3 * Math.hypot(g[0], g[1]) + 1e-12, `${u1[k] - u0[k]} against ${g[k]}`);
  }
});

test('texels: fine enough from a tenth of a radius, and the coarse layer still has something to show from two', () => {
  // a pixel at distance t (radii) in a view 1080 pixels tall and 60 degrees wide covers t * 2 tan(30) / 1080 radii
  const pixel = (t) => t * 2 * Math.tan(Math.PI / 6) / 1080;
  for (const pitch of PITCH) {
    // from 0.15 radii, the fine layer's texels at mid-disc are no bigger than three pixels
    assert.ok(tileWidth(DETAIL_JB, pitch, 0.5) / DETAIL_N < 3 * pixel(0.15), `fine layer too coarse at pitch ${pitch}`);
    // from two radii, a pixel covers fewer than 16 of the coarse layer's texels (so its upper mips still hold the pattern)
    assert.ok(pixel(2) / (tileWidth(DETAIL_JA, pitch, 0.5) / DETAIL_N) < 16);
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
  assert.match(src, /import \{[^}]*DETAIL_JA[^}]*\} from '\.\/galdetail\.js'/);
  assert.match(src, /round\(\$\{DETAIL_JA\}\.0 \* p\.pitch \/ \$\{DETAIL_EL\}\)/);
  assert.match(src, /round\(\$\{DETAIL_JB\}\.0 \* p\.pitch \/ \$\{DETAIL_EL\}\)/);
  assert.equal((src.match(/textureSampleGrad\(detT, detS,/g) || []).length, 2);      // both layers through the mip chain, with gradients
  assert.match(src, /maxAnisotropy/);
  assert.match(src, /detailWeight\(/);
});
