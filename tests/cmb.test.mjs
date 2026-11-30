// The microwave background's picture: where directions on the sky fall on the Mollweide map and on the cube, the
// laying out of one onto the other, and the baked file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { galactic, toGalactic, mollweide, auxAngle, cubeDir, cubeFace, GX, GY, GZ } from '../web/src/cmb-sky.js';
import { pngSize, readPalettePng, writePalettePng, mollweideSky, toCube, CMB_SOURCES, FACE } from '../pipeline/cmb.mjs';

const D = Math.PI / 180, eq = (ra, dec) => [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)];
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) < tol, `${what}: ${a}, expected ${b}`);
const unit = (a) => { const L = Math.hypot(...a); return a.map((v) => v / L); };
// a unit vector in equatorial coordinates from Galactic longitude and latitude (radians)
const fromGal = (l, b) => { const g = [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)]; return [0, 1, 2].map((i) => g[0] * GX[i] + g[1] * GY[i] + g[2] * GZ[i]); };
// the direction a small angle (radians) from d, toward position angle pa about it
const step = (d, ang, pa) => { const e1 = unit(Math.abs(d[2]) < 0.9 ? [-d[1], d[0], 0] : [0, -d[2], d[1]]), e2 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]]; return unit([0, 1, 2].map((i) => d[i] * Math.cos(ang) + (e1[i] * Math.cos(pa) + e2[i] * Math.sin(pa)) * Math.sin(ang))); };
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const anywhere = () => { const z = 2 * rnd() - 1, a = 2 * Math.PI * rnd(), r = Math.sqrt(1 - z * z); return [r * Math.cos(a), r * Math.sin(a), z]; };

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
// What made the hole and the pinch: five steps of Newton's method from t = b do not reach the answer near a pole
// (and none were taken within 0.3 degrees of it), so everything close to the pole was painted with whatever lay on a
// ring further out. The angle has to be right all the way in.
test('the auxiliary angle is solved all the way to the poles', () => {
  for (const c of [0, 1e-9, 1e-7, 1e-5, 1e-4, 1e-3, 5e-3, 1e-2, 0.05, 0.2, 0.7, 1.2, Math.PI / 2]) for (const sgn of [1, -1]) {   // c: angle from the pole
    const z = sgn * Math.cos(c), r2 = Math.sin(c) ** 2, t = auxAngle(z, r2), e = Math.PI / 2 - Math.abs(t);
    assert.ok(Number.isFinite(t) && Math.sign(t) === (c === Math.PI / 2 ? Math.sign(t) : sgn), `finite and on the right side at ${c}`);
    // 2e - sin 2e = pi (1 - cos c) = 2 pi sin^2(c/2), to a part in a million of itself
    const want = 2 * Math.PI * Math.sin(c / 2) ** 2, got = e < 1e-3 ? (4 / 3) * e ** 3 : 2 * e - Math.sin(2 * e);
    assert.ok(Math.abs(got - want) <= 1e-6 * want + 1e-300, `${c} from the pole: ${got} for ${want}`);
  }
  // and it grows steadily away from the pole: no ring of sky is painted twice
  let last = -1; for (let c = 0; c <= 0.1; c += 1e-4) { const e = Math.PI / 2 - auxAngle(Math.cos(c), Math.sin(c) ** 2); assert.ok(e > last, `monotonic at ${c}`); last = e; }
});
test('the cube: every direction falls on one face, and comes back from it', () => {
  for (let k = 0; k < 2000; k++) {
    const d = anywhere(), [f, u, v] = cubeFace(d), b = unit(cubeDir(f, u, v));
    assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1);
    for (let i = 0; i < 3; i++) near(b[i], d[i], 1e-12, 'round trip');
  }
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((f) => cubeDir(f, 0.5, 0.5)), [[1, -0, -0], [-1, -0, 0], [0, 1, 0], [0, -1, -0], [0, -0, 1], [-0, -0, -1]]);
});
// A made-up sky, smooth and known everywhere, drawn as a Mollweide picture the way WMAP's is (an oval on paper,
// its centre a quarter of a pixel off), then read back by direction. It has to come back the same at the poles and
// across longitude 180 as anywhere else.
const fake = (g) => 128 + 40 * g[0] + 30 * g[1] * g[2] + 25 * g[2] + 20 * g[0] * g[1] - 15 * (g[1] * g[1] - g[0] * g[0]);
function fakePicture(w = 512, h = 256) {
  const px = new Uint8Array(w * h), cx = (w - 1) / 2, rx = (w - 1) / 2, cy = h / 2 - 0.25, ry = h / 2;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const s = (cy - (j + 0.5)) / ry, c = Math.sqrt(Math.max(0, 1 - s * s)), x = (cx - (i + 0.5)) / rx;
    if (Math.abs(s) >= 1 || Math.abs(x) >= c) continue;                       // paper
    const t = Math.asin(s), b = Math.asin(Math.max(-1, Math.min(1, (2 * t + Math.sin(2 * t)) / Math.PI))), l = Math.PI * x / c;
    px[j * w + i] = Math.round(fake([Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)]));
  }
  return { px, w, h };
}
test('a picture laid out by direction comes back the same everywhere, poles and longitude 180 included', () => {
  const { px, w, h } = fakePicture(), sky = mollweideSky(px, w, h, 0);
  near(sky.oval.cy, h / 2 - 0.25, 0.1, 'the oval is found where it was drawn'); near(sky.oval.ry, h / 2, 0.1, 'and as tall');
  const g = (l, b) => [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
  const check = (v, what, tol = 2.5) => near(sky(v), fake(v), tol, what);
  for (let k = 0; k < 3000; k++) { const v = anywhere(); check(v, `anywhere (${v.map((x) => x.toFixed(3))})`); }
  for (const s of [1, -1]) {
    check([0, 0, s], 'the pole itself', 4);
    for (const c of [1e-9, 1e-6, 1e-4, 0.002, 0.005, 0.01, 0.02, 0.05]) for (let l = -3; l < 3.2; l += 0.4) check(g(l, s * (Math.PI / 2 - c)), `${c} from a pole at longitude ${l.toFixed(1)}`, 4);
    // one value at the pole: all the way round it, a hair away, is the same as on it
    for (let l = -3; l < 3.2; l += 0.4) near(sky(g(l, s * (Math.PI / 2 - 1e-7))), sky([0, 0, s]), 1e-3, 'a single value at the pole');
  }
  for (let b = -1.5; b <= 1.5; b += 0.1) {
    for (const dl of [0, 1e-9, 1e-4, 0.01]) { check(g(Math.PI - dl, b), `longitude 180 less ${dl}, latitude ${b.toFixed(1)}`); check(g(-Math.PI + dl, b), `longitude -180 plus ${dl}, latitude ${b.toFixed(1)}`); }
    near(sky(g(Math.PI - 1e-9, b)), sky(g(-Math.PI + 1e-9, b)), 1e-3, `no step across longitude 180 at latitude ${b.toFixed(1)}`);
  }
  // onto a cube and through a PNG, and still the same sky
  const n = 64, cube = toCube(sky, n, 1, 255), back = readPalettePng(writePalettePng({ width: 6 * n, height: n, palette: new Uint8Array(768), px: cube }));
  assert.deepEqual([back.width, back.height], [6 * n, n]); assert.deepEqual(back.px, cube);
  for (let k = 0; k < 3000; k++) {
    const d = anywhere(), [f, u, v] = cubeFace(d), i = Math.min(n - 1, Math.floor(u * n)), j = Math.min(n - 1, Math.floor(v * n));
    near(cube[j * 6 * n + f * n + i], fake(toGalactic(d)), 6, 'the cube holds the sky the picture held');   // nearest texel of a 1.8 degree grid
  }
});
// the value of a cube strip toward a direction, interpolated within its face
function lookup(px, n, d) {
  const [f, u, v] = cubeFace(d), x = Math.max(0, Math.min(n - 1, u * n - 0.5)), y = Math.max(0, Math.min(n - 1, v * n - 0.5));
  const i = Math.min(n - 2, Math.floor(x)), j = Math.min(n - 2, Math.floor(y)), a = x - i, b = y - j, at = (ii, jj) => px[jj * 6 * n + f * n + ii];
  return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
}
test('the baked picture is the pinned WMAP map on six faces, with no special point', () => {
  const buf = readFileSync('data/cmb.png');
  assert.deepEqual(pngSize(buf), { width: 6 * FACE, height: FACE });
  assert.match(CMB_SOURCES.wmap.licence, /Public domain/);
  const m = JSON.parse(readFileSync('data/manifest.json', 'utf8'));
  assert.ok(m.sources.some((s) => s.sha256 === CMB_SOURCES.wmap.sha256 && /WMAP/.test(s.credit)), 'credited in the manifest');
  const { px, palette } = readPalettePng(buf);
  assert.equal(palette.length, 768);
  assert.ok(px.every((v) => v !== 0), 'no white paper anywhere on the cube');
  // it is the source: toward a few thousand directions the cube and the Mollweide picture agree
  const src = readPalettePng(readFileSync('pipeline/snapshots/' + CMB_SOURCES.wmap.file)), sky = mollweideSky(src.px, src.width, src.height, 0);
  let err = 0; for (let k = 0; k < 4000; k++) { const d = anywhere(); err += Math.abs(lookup(px, FACE, d) - sky(toGalactic(d))); }
  assert.ok(err / 4000 < 4, `the cube departs from the source by ${(err / 4000).toFixed(2)} steps of 255 on average`);
  // How rough the map is within 3 degrees of a direction: the mean change over a quarter and over two degrees. The
  // poles, longitude 180 and the cube's own edges and corners must be like anywhere else: not flat (a hole), not
  // smeared along one direction (a pinch), not torn (a seam).
  const rough = (c, ang) => { let s = 0; const N = 600; for (let k = 0; k < N; k++) { const p = step(c, 3 * D * Math.sqrt(rnd()), 2 * Math.PI * rnd()); s += Math.abs(lookup(px, FACE, p) - lookup(px, FACE, step(p, ang, 2 * Math.PI * rnd()))); } return s / N; };
  const ordinary = []; for (let k = 0; k < 40; k++) { const d = fromGal(2 * Math.PI * rnd(), (20 + 50 * rnd()) * D * (rnd() < 0.5 ? -1 : 1)); ordinary.push([rough(d, 0.25 * D), rough(d, 2 * D)]); }
  const med = (i) => ordinary.map((o) => o[i]).sort((a, b) => a - b)[20], lo = (i) => Math.min(...ordinary.map((o) => o[i])), hi = (i) => Math.max(...ordinary.map((o) => o[i]));
  const special = { 'north Galactic pole': fromGal(0, 90 * D), 'south Galactic pole': fromGal(0, -90 * D), 'longitude 180, latitude 45': fromGal(Math.PI, 45 * D), 'longitude 180, latitude -60': fromGal(Math.PI, -60 * D), 'a corner of the cube': unit([1, 1, 1]), 'another corner': unit([-1, 1, -1]), 'an edge of the cube': unit([1, 0, 1]), 'another edge': unit([0, -1, 1]) };
  for (const [name, d] of Object.entries(special)) for (const [i, ang] of [[0, 0.25 * D], [1, 2 * D]]) {
    const r = rough(d, ang);
    assert.ok(r > 0.6 * lo(i) && r < 1.6 * hi(i), `${name}: roughness ${r.toFixed(2)} over ${(ang / D)} degrees, elsewhere ${lo(i).toFixed(2)} to ${hi(i).toFixed(2)} (median ${med(i).toFixed(2)})`);
  }
  // across longitude 180 a hair either side is the same sky
  for (let b = -80; b <= 80; b += 10) near(lookup(px, FACE, fromGal(Math.PI - 1e-6, b * D)), lookup(px, FACE, fromGal(-Math.PI + 1e-6, b * D)), 0.5, `longitude 180 at latitude ${b}`);
});
