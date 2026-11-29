// The microwave background's picture: where directions on the sky fall on the Mollweide map, and the baked file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { galactic, mollweide, GX, GY, GZ } from '../web/src/cmb-sky.js';
import { pngSize, CMB_SOURCES } from '../pipeline/cmb.mjs';

const D = Math.PI / 180, eq = (ra, dec) => [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)];
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) < tol, `${what}: ${a}, expected ${b}`);
test('equatorial directions turn into the right Galactic longitude and latitude', () => {
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  near(dot(GX, GY), 0, 1e-12, 'axes at right angles'); near(dot(GX, GZ), 0, 1e-12, 'axes at right angles'); near(Math.hypot(...GY), 1, 1e-12, 'unit axis');
  // name, RA, Dec (J2000), Galactic l, b (degrees)
  for (const [n, ra, dec, l, b] of [['Galactic centre', 266.405, -28.936, 0, 0], ['north Galactic pole', 192.859, 27.128, 0, 90], ['Large Magellanic Cloud', 80.894, -69.756, 280.47, -32.89], ['Andromeda', 10.685, 41.269, 121.17, -21.57], ['Coma cluster', 194.95, 27.98, 58.1, 88.0]]) {
    const [gl, gb] = galactic(eq(ra, dec));
    near(gb / D, b, 0.15, `${n} latitude`);
    if (Math.abs(b) < 85) near(((gl / D - l + 540) % 360) - 180, 0, 0.15, `${n} longitude`);
  }
});
test('the Mollweide picture: centre in the middle, longitude increasing to the left, poles at top and bottom', () => {
  assert.deepEqual(mollweide(0, 0), [0.5, 0.5]);
  near(mollweide(Math.PI / 2, 0)[0], 0.25, 1e-9, 'l = 90 is a quarter of the way in from the left');
  near(mollweide(-Math.PI, 0)[0], 1, 1e-9, 'l = -180 is the right edge');
  near(mollweide(0, Math.PI / 2 - 1e-4)[1], 0, 2e-3, 'the north pole is the top'); near(mollweide(1, -Math.PI / 2 + 1e-4)[1], 1, 2e-3, 'the south pole is the bottom');
  // equal areas: latitude 30 degrees is where sin(t) solves 2t + sin 2t = pi/2, t = 0.4158...
  near(mollweide(0, 30 * D)[1], 0.5 - 0.5 * Math.sin(0.415856), 1e-5, 'latitude 30');
  // inside the oval everywhere
  for (let l = -3.1; l <= 3.1; l += 0.31) for (let b = -1.5; b <= 1.5; b += 0.3) { const [u, v] = mollweide(l, b); assert.ok(((u - 0.5) / 0.5) ** 2 + ((v - 0.5) / 0.5) ** 2 <= 1 + 1e-9); }
});
test('the baked picture is the pinned 2048 x 1024 WMAP image', () => {
  const buf = readFileSync('data/cmb.png');
  assert.deepEqual(pngSize(buf), { width: 2048, height: 1024 });
  assert.match(CMB_SOURCES.wmap.licence, /Public domain/);
  const m = JSON.parse(readFileSync('data/manifest.json', 'utf8'));
  assert.ok(m.sources.some((s) => s.sha256 === CMB_SOURCES.wmap.sha256 && /WMAP/.test(s.credit)), 'credited in the manifest');
});
