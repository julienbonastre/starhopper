// The nebula layer: the quad that bounds a nebula's image, and how bright its glow may be.
// WGSL cannot run here, so the bounding function is lifted from the shader source and run as JavaScript.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { glow, SB_GAS, SB_DUST, PLEIADES } from '../web/src/deep.js';

const src = readFileSync(new URL('../web/src/deep.js', import.meta.url), 'utf8');
const deep = JSON.parse(readFileSync(new URL('../data/deep.json', import.meta.url), 'utf8'));

// fn limbs(cx, cz, r) -> vec2f, as written in the shader
const body = src.match(/fn limbs\(cx: f32, cz: f32, r: f32\) -> vec2f \{([^]*?)\n\}/);
assert.ok(body, 'the shader has fn limbs');
const limbs = new Function('cx', 'cz', 'r', body[1].replace(/vec2f\(([^,]+), ([^)]+)\)/, '({ x: $1, y: $2 })').replace(/\blet\b/g, 'const').replace(/\bsqrt\b/g, 'Math.sqrt'));

test('the quad holds the whole of a ball however far off the axis it is', () => {
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  let stretched = 0;
  for (let k = 0; k < 4000; k++) {
    // a ball somewhere round the camera (x across, y up, z ahead), not containing it
    const r = 0.2 + 3 * rnd(), c = [(rnd() - 0.5) * 30, (rnd() - 0.5) * 30, (rnd() - 0.35) * 30];
    if (Math.hypot(...c) < r * 1.02) continue;
    const bx = limbs(c[0], c[2], r), by = limbs(c[1], c[2], r);
    let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity], seen = 0;
    for (let s = 0; s < 400; s++) {
      const u = 2 * rnd() - 1, a = 2 * Math.PI * rnd(), q = Math.sqrt(1 - u * u);
      const p = [c[0] + r * q * Math.cos(a), c[1] + r * q * Math.sin(a), c[2] + r * u];
      if (p[2] <= 1e-3) continue;                       // behind the camera: not in any image
      const x = p[0] / p[2], y = p[1] / p[2]; seen++;
      assert.ok(x >= bx.x - 1e-6 * (1 + Math.abs(x)) && x <= bx.y + 1e-6 * (1 + Math.abs(x)), `x ${x} outside ${bx.x}..${bx.y} for ball ${c} r ${r}`);
      assert.ok(y >= by.x - 1e-6 * (1 + Math.abs(y)) && y <= by.y + 1e-6 * (1 + Math.abs(y)), `y ${y} outside ${by.x}..${by.y} for ball ${c} r ${r}`);
      lo = [Math.min(lo[0], x), Math.min(lo[1], y)]; hi = [Math.max(hi[0], x), Math.max(hi[1], y)];
    }
    if (c[2] <= -r) assert.equal(seen, 0);
    // wholly ahead: the box is tight (the sampled limbs come close to it), and off the axis it is wider than the
    // square of the angular radius that used to be drawn (1.35 r / d either side of the centre)
    if (c[2] > r * 1.5) {
      assert.ok(Number.isFinite(bx.x) && Math.abs(bx.x) < 1e5 && Math.abs(bx.y) < 1e5);
      assert.ok(lo[0] - bx.x < 0.25 * (bx.y - bx.x) && bx.y - hi[0] < 0.25 * (bx.y - bx.x), 'the box is not loose');
      const d = Math.hypot(...c), old = 1.35 * r / d;
      if (c[0] / c[2] - bx.x > old || bx.y - c[0] / c[2] > old) stretched++;
    }
  }
  assert.ok(stretched > 100, `${stretched} balls whose image the old square would have cut`);
});

test('the critic\'s view: the Orion Nebula from 29 pc at the edge of the frame', () => {
  // centre 47 degrees off the axis, radius 5.67 pc: its near limb reaches 0.36 in from the centre's image, where
  // the old square stopped at 0.26
  const d = 29, r = 5.67, a = 47 * Math.PI / 180, b = limbs(d * Math.sin(a), d * Math.cos(a), r);
  assert.ok(Math.tan(a) - b.x > 0.34 && Math.tan(a) - b.x < 0.38, `near limb ${Math.tan(a) - b.x}`);
  assert.ok(1.35 * r / d < 0.27);
  // the camera in the ball's shadow on this axis: open on both sides
  assert.deepEqual(limbs(1, 0.5, 2), { x: -1e6, y: 1e6 });
});

test('the glow is nil at the ball the quad bounds, and the vertex shader uses the exact bounds', () => {
  assert.match(src, /let edge = 1\.0 - smoothstep\(0\.75, 1\.0, r\);/);
  assert.match(src, /acc \+= tr \* em \* edge \* /);
  assert.match(src, /let bx = limbs\(v\.x, v\.z, c\.w\); let by = limbs\(v\.y, v\.z, c\.w\);/);
  assert.doesNotMatch(src, /sizePx \* 1\.35/);
});

test('no nebula glows brighter per unit area than the Orion Nebula', () => {
  const objs = deep.objects.filter((o) => o[2] !== 8), { lum, absmag } = glow(objs);
  const at = (n) => { const i = objs.findIndex((o) => o[0] === n); assert.ok(i >= 0, n); return i; };
  const m42 = at('Great Orion Nebula'), top = lum[m42];
  // M 42 itself is as catalogued: magnitude 4 at its distance, over its radius
  const o = objs[m42], M = 4 - 5 * Math.log10(Math.hypot(o[3], o[4], o[5]) / 10);
  assert.ok(Math.abs(absmag[m42] - M) < 1e-3 && Math.abs(top / (10 ** (-0.4 * M) * 100 / o[6] ** 2) - 1) < 1e-4);
  let capped = 0;
  objs.forEach((p, i) => {
    if (i === m42 || ![2, 4, 5, 6, 7].includes(p[2])) return;
    // gas whose catalogued light is its own may match M 42; where the light is mostly stars', or reflected, less
    const cap = (p[2] === 6 ? SB_DUST : p[2] === 4 || p[2] === 5 ? 1 : SB_GAS) * top;
    assert.ok(lum[i] <= cap * 1.0001, `${p[0]}: ${lum[i] / top} of M 42's surface brightness`);
    if (p[7] !== null) {
      const mag = p[7] - 5 * Math.log10(Math.hypot(p[3], p[4], p[5]) / 10);
      assert.ok(Math.abs(absmag[i] - mag) < 1e-3, `${p[0]}: the listed magnitude is the catalogue's`);
      if (10 ** (-0.4 * mag) * 100 / p[6] ** 2 > cap) capped++;
    }
  });
  assert.ok(capped > 50 && capped < 150, `${capped} nebulae capped`);
  // the giants keep nearly all of their catalogued light: the Carina Nebula and 30 Doradus are held to M 42's level
  for (const n of ['Carina Nebula', '30 Dor Cluster']) assert.ok(Math.abs(lum[at(n)] / top - 1) < 1e-4, n);
  // the two the critic saw as light bulbs: catalogued at hundreds of times M 42's surface brightness
  for (const n of ['Lower Sword', 'Upper Sword']) {
    const i = at(n), p = objs[i], raw = 10 ** (-0.4 * (p[7] - 5 * Math.log10(Math.hypot(p[3], p[4], p[5]) / 10))) * 100 / p[6] ** 2;
    assert.ok(raw > 50 * top, `${n} as catalogued: ${raw / top} times M 42`);
    assert.ok(lum[i] < 0.5 * top);
  }
  assert.ok(SB_GAS < 1 && SB_DUST <= SB_GAS);
  // clusters, planetaries and remnants keep their catalogued light
  const ring = at('Ring Nebula'), pr = objs[ring];
  assert.ok(Math.abs(lum[ring] / (10 ** (-0.4 * absmag[ring]) * 100 / pr[6] ** 2) - 1) < 1e-4 && lum[ring] > top);
});

test('the Pleiades\' patches are small and no brighter than half the Orion Nebula', () => {
  const objs = deep.objects.filter((o) => o[2] !== 8), patch = new Map(), lit = new Set();
  for (const [name, [r, sb]] of Object.entries(PLEIADES)) {
    assert.ok(r > 0.5 && r <= 1.5, `${name}: radius ${r} pc`); assert.ok(sb > 0 && sb <= 0.5, `${name}: ${sb}`);
    const o = [name + ' reflection nebula', 0, 6, 68, 103, 55, r, null, 1]; objs.push(o); patch.set(o, sb); lit.add(o);
  }
  const { lum, absmag } = glow(objs, lit, patch), top = lum[objs.findIndex((o) => o[0] === 'Great Orion Nebula')];
  let total = 0;
  for (const [o, sb] of patch) {
    const i = objs.indexOf(o); assert.ok(Math.abs(lum[i] / top - sb) < 1e-4);
    total += 10 ** (-0.4 * absmag[i]);
  }
  // all nine together, at 136 pc: fainter than magnitude 5 (they used to be magnitude 2 each, as bright as the stars)
  const m = -2.5 * Math.log10(total) + 5 * Math.log10(136 / 10);
  assert.ok(m > 5 && m < 8, `the patches together: magnitude ${m.toFixed(2)}`);
  assert.ok(PLEIADES.Merope[1] >= PLEIADES.Maia[1] && PLEIADES.Maia[1] > PLEIADES.Atlas[1]);
  // the wisps are band-limited by the pixel of the target they are drawn into
  assert.match(src, /let pix = abs\(dpdy\(i\.ndc\.y\)\) \/ G\.focal;/);
  assert.match(src, /let fp = tc \* pix;/);
  assert.match(src, /let k1 = 1\.0 - smoothstep\(0\.18, 0\.45, 9\.0 \* fp\); let k2 = 1\.0 - smoothstep\(0\.18, 0\.45, 23\.0 \* fp\);/);
});
