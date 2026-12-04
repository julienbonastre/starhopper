// The deep quasar layer: how a catalogue row becomes three 16-bit numbers, and the baked file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quantise, unpack, encode, STEP, QUASAR_SOURCES, magCode, magOf, MAG_FAINT, MAG_UNKNOWN } from '../pipeline/quasars.mjs';
import { distanceAt, EDGE } from '../web/src/cosmo.js';
import { R_GPC, DENSITY, NEAR, DEEP, piles, squeeze, hash, share, gainAt, lumOf, MIN_HALF } from '../web/src/quasars.js';

test('rows without a usable redshift or position are dropped', () => {
  for (const z of [0, -1, NaN, undefined, 1500]) assert.equal(quantise(10, 10, z), null, `z = ${z}`);
  assert.equal(quantise(400, 10, 1), null); assert.equal(quantise(10, -91, 1), null); assert.equal(quantise(NaN, 0, 1), null);
  assert.ok(quantise(0, 0, 0.05)); assert.ok(quantise(360, 90, 7));
});
test('position comes from the one cosmology: comoving distance of the redshift, angles as measured', () => {
  for (const [ra, dec, z] of [[0.000629, 35.517841, 0.845435], [150.1, -2.2, 2.0], [359.99, 89.9, 6.9], [180, -89.5, 0.3]]) {
    const q = quantise(ra, dec, z), [r, d, pc] = unpack(...q);
    assert.ok(Math.abs(((r - ra + 540) % 360) - 180) < 0.006, `ra ${r} vs ${ra}`);
    assert.ok(Math.abs(d - dec) < 0.003, `dec ${d} vs ${dec}`);
    assert.ok(Math.abs(pc - distanceAt(z)) <= STEP / 2 + 1, `distance ${pc} vs ${distanceAt(z)}`);
  }
  // z = 2 is about 5.3 Gpc comoving in Planck 2018; the layer is gigaparsecs deep, far past the galaxy grid's 537 Mpc
  assert.ok(distanceAt(2) > 5.2e9 && distanceAt(2) < 5.4e9);
  // twelve bits of distance: a step of 3.4 Mpc, and the microwave background is the last of them
  assert.ok(Math.abs(STEP * 4095 / EDGE - 1) < 1e-12 && STEP > 3.3e6 && STEP < 3.5e6);
  assert.equal(quantise(10, 10, 0.0005)[2], 1, 'the nearest step is never zero');
});
test('the absolute magnitude is carried in half magnitudes, and a missing one is the median, not a dropped row', () => {
  assert.equal(magCode(MAG_FAINT), 0); assert.equal(magCode(-20), 0); assert.equal(magCode(-25), 7); assert.equal(magCode(-29), 15); assert.equal(magCode(-31.2), 15);
  for (const m of [-22.3, -24.9, -27.6]) assert.ok(Math.abs(magOf(magCode(m)) - m) <= 0.25);
  for (const m of [NaN, undefined, 0, 2, -99]) assert.equal(magCode(m), MAG_UNKNOWN, `M = ${m}`);
  assert.equal(quantise(150.1, -2.2, 2.0, -26.2)[3], 9); assert.equal(quantise(150.1, -2.2, 2.0)[3], MAG_UNKNOWN);
});
test('the file layout the shader reads: header, angles, then distance and magnitude two to a word', () => {
  const b = encode([[1, 2, 3, 0], [65535, 65535, 4095, 15], [7, 8, 9, 5]]);
  assert.equal(b.length, 16 + 12 + 8);
  assert.equal(b.toString('latin1', 0, 4), 'QSO2'); assert.equal(b.readUInt32LE(4), 3); assert.ok(Math.abs(b.readFloatLE(8) - STEP) < 1e-3 * STEP);
  assert.equal(b.readUInt32LE(16) & 0xffff, 1); assert.equal(b.readUInt32LE(16) >>> 16, 2);
  assert.equal(b.readUInt32LE(16 + 12) >>> 16, 65535, 'second quasar in the high half: distance 4095, magnitude code 15'); assert.equal(b.readUInt32LE(16 + 12) & 0xffff, 3);
  assert.equal(b.readUInt16LE(16 + 12 + 4), 9 | (5 << 12), 'distance in the low 12 bits, magnitude code in the high 4');
});
test('the baked quasars are the DR16Q catalogue, credited and public domain', () => {
  const b = readFileSync('data/quasars.bin'), n = b.readUInt32LE(4);
  assert.ok(n > 740000 && n < 760000, `${n} quasars`);
  assert.equal(b.length, 16 + 4 * n + 4 * Math.ceil(n / 2));
  let max = 0, sum = 0;
  let lum = 0; const codes = new Array(16).fill(0);
  for (let i = 0; i < n; i++) { const w = b.readUInt16LE(16 + 4 * n + 2 * i), d = w & 0xfff; assert.ok(d > 0); if (d > max) max = d; sum += d; codes[w >> 12]++; lum += lumOf(w >> 12); }
  // the magnitudes are the catalogue's: every code is used, most quasars sit near M_i of -25, and the factor they put
  // on a point's light averages 1 over the catalogue (so the model of the summed light needs no other number)
  assert.ok(codes.every((c) => c > 500) && codes[6] + codes[7] + codes[8] > 0.35 * n, `codes ${codes}`);
  assert.ok(Math.abs(lum / n - 1) < 0.02, `mean light factor ${lum / n}`);
  assert.ok(lumOf(15) / lumOf(0) > 30 && lumOf(15) / lumOf(0) < 32, 'the square root of 7.5 magnitudes');
  // DR16Q runs from the nearest at z of about 0.01 to z of about 7; most lie between z of 0.8 and 3 (3 to 6.5 Gpc)
  assert.ok(max * STEP > 7e9 && max * STEP < 9.5e9, `deepest ${max * STEP / 1e9} Gpc`);
  assert.ok(sum / n * STEP > 4e9 && sum / n * STEP < 6.5e9, `mean ${sum / n * STEP / 1e9} Gpc`);
  assert.match(QUASAR_SOURCES.dr16q.licence, /Public domain/);
  const m = JSON.parse(readFileSync('data/manifest.json', 'utf8'));
  assert.ok(m.sources.some((s) => s.sha256 === QUASAR_SOURCES.dr16q.sha256 && /Lyke/.test(s.credit)), 'credited in the manifest');
  assert.equal(m.stats.quasars.count, n);
});

test('a table whose rows arrive in a different order still gives the same file and checksum', async () => {
  const { fetchSource, sha256File } = await import('../pipeline/lib.mjs');
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  mkdirSync('.cache', { recursive: true });
  const head = 'RAJ2000\tDEJ2000\tz\ndeg\tdeg\t\n---\t---\t---\n', rows = ['350.8\t+09.1\t2.7', '001.2\t-00.2\t0.9', '120.5\t+05.9\t2.0'];
  const sums = [];
  for (const order of [[0, 1, 2], [2, 0, 1]]) {
    writeFileSync('.cache/_order_test.tsv', head + order.map((i) => rows[i]).join('\n') + '\n');
    const f = await fetchSource({ file: '_order_test.tsv', table: true, sortRows: true, url: 'unused' });
    sums.push(await sha256File(f));
  }
  rmSync('.cache/_order_test.tsv');
  assert.equal(sums[0], sums[1]);
});

test('the summed light of the layer is bounded on any screen, and untouched where it was already low', () => {
  // the model's density is the catalogue's: its count over the volume of its footprint (30% of the sky) out to R_GPC
  const b = readFileSync('data/quasars.bin'), n = b.readUInt32LE(4);
  const model = DENSITY * 0.305 * 4 * Math.PI / 3 * R_GPC ** 3;
  assert.ok(Math.abs(model / n - 1) < 0.15, `model holds ${model.toFixed(0)} quasars, the file ${n}`);
  for (const lim of [NEAR, DEEP]) {
    let last = 0;
    for (let p = 0.001; p < 1000; p *= 1.3) {
      const out = p * squeeze(p, lim);
      assert.ok(out < lim[1] && out > last, `pile ${p} gives ${out}`); last = out;
      if (p <= lim[0]) assert.ok(Math.abs(out - p) < 1e-9, 'nothing changes below the knee');
    }
  }
  const px = (css) => 2 / (Math.sqrt(3) * css);   // one CSS pixel at the 60 degree field of view
  // from 12.3 Gpc out, looking back through the middle of the survey: all of it is beyond 5 Gpc
  const [n0, d0] = piles(12.3 - R_GPC, 12.3 + R_GPC, px(360)), [, d1] = piles(12.3 - R_GPC, 12.3 + R_GPC, px(1080));
  assert.equal(n0, 0);
  assert.ok(d0 > 3 * DEEP[0] && d0 * squeeze(d0, DEEP) < DEEP[1], `a phone would sum to ${d0.toFixed(2)}: well past the knee, and bounded`);
  assert.ok(Math.abs(d0 / d1 - 9) < 1e-6, 'the pile goes as the inverse square of the screen height in CSS pixels');
  // from inside (5 Gpc from the Sun) looking sideways on a desktop: under the knee, so drawn as before
  const side = Math.sqrt(R_GPC ** 2 - 25), [n2] = piles(0, side, px(1080));
  assert.ok(n2 < NEAR[0] && squeeze(n2, NEAR) === 1, `near pile ${n2.toFixed(3)}`);
});

test('the layer arrives by degrees: the subset is even down to a few quasars, and each one comes in by brightening', () => {
  const n = 750404;
  // the hash is even at every scale the gain passes through, from a handful of quasars to all of them
  for (const t of [1e-5, 1e-4, 1e-3, 1e-2, 0.1, 0.5]) {
    let c = 0, firstHalf = 0;
    for (let i = 0; i < n; i++) if (hash(i) < t) { c++; if (i < n / 2) firstHalf++; }
    assert.ok(Math.abs(c - n * t) < 4 * Math.sqrt(n * t) + 3, `${c} quasars under ${t}, ${(n * t).toFixed(0)} expected`);
    if (c > 100) assert.ok(Math.abs(firstHalf / c - 0.5) < 0.1, 'and not bunched in catalogue order (which is right ascension)');
  }
  // the hash this replaces, in the 32-bit floats of the shader: thousands of quasars at exactly zero, so they all came
  // on at once at full brightness as soon as the gain left zero (the slab that appeared out of nowhere)
  let zeros = 0;
  for (let i = 0; i < n; i++) { const p = Math.fround(Math.fround(i) * Math.fround(0.61803399)); if (p - Math.floor(p) === 0) zeros++; }
  assert.ok(zeros > 10000, `the old hash put ${zeros} quasars at zero`);
  // so the count shown follows the camera's distance: none at 400 million light years, a few dozen at 730 million,
  // some thousands at 1.5 billion, all of them by 17 billion
  const shownAt = (ly) => { const g = gainAt(ly / 3.2615637769); let c = 0; for (let i = 0; i < n; i++) if (hash(i) < g) c++; return c; };
  assert.equal(shownAt(4e8), 0);
  const a = shownAt(7.3e8), b = shownAt(1.5e9), c = shownAt(6.4e9);
  assert.ok(a > 10 && a < 120, `${a} at 730 Mly`); assert.ok(b > 3000 && b < 9000, `${b} at 1.5 Gly`); assert.ok(c > 150000 && c < 300000, `${c} at 6.4 Gly`);
  assert.equal(gainAt(5.2e9), 1);
  // the soft edge of the subset: over all hashes the light shown is the share asked for, a quasar only ever
  // brightens as the share grows, and at full gain every quasar is fully on (no spread is left over from the hash)
  for (const e of [1e-4, 0.003, 0.05, 0.3, 0.7, 0.95, 1]) {
    let s = 0; const m = 200000;
    for (let k = 0; k < m; k++) s += share(e, (k + 0.5) / m);
    assert.ok(Math.abs(s / m / e - 1) < 0.01, `share ${e} shows ${s / m}`);
  }
  for (const h of [0.001, 0.02, 0.4, 0.9, 0.999999]) {
    let last = 0;
    for (let e = 1e-4; e <= 1; e = Math.min(1, e * 1.02 + 1e-5)) { const v = share(e, h); assert.ok(v >= last - 1e-9, `hash ${h} dims at ${e}`); last = v; if (e === 1) break; }
    assert.equal(share(1, h), 1);
  }
  assert.ok(share(0.01, 0.0105) > 0 && share(0.01, 0.0105) < 1, 'the newest of the subset are part way in');
});

test('a point does not sparkle: wide floor, light conserved over its area, no snapping to pixels', () => {
  const src = readFileSync(new URL('../web/src/quasars.js', import.meta.url), 'utf8');
  assert.ok(MIN_HALF >= 4, 'a half width under about 4 render pixels is sampled too coarsely and jumps between pixels');
  // the vertex shader divides the light by this area; it has to be the area under the fragment profile (1 - r^2)^3 over a half width of 1
  let area = 0; const n = 2000; for (let i = 0; i < n; i++) { const r = (i + 0.5) / n; area += 2 * Math.PI * r * (1 - r * r) ** 3 / n; }
  const m = /light \/ \(([\d.]+) \* wide \* wide\)/.exec(src);
  assert.ok(m && Math.abs(+m[1] - area) < 0.001, 'normalisation ' + (m && m[1]) + ' vs profile area ' + area.toFixed(4));
  const vs = src.slice(src.indexOf('@vertex'), src.indexOf('@fragment'));
  assert.ok(!/\b(round|floor|trunc)\(/.test(vs), 'the position must not be rounded');
  // the subset is picked from the index and smooth functions of distance, never from the screen position
  assert.ok(/let h1 = hash\(ii\)/.test(vs) && !/hash\(.*(p\.|pos|uv)/.test(vs));
});
