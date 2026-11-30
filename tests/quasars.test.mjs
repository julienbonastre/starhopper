// The deep quasar layer: how a catalogue row becomes three 16-bit numbers, and the baked file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quantise, unpack, encode, STEP, QUASAR_SOURCES } from '../pipeline/quasars.mjs';
import { distanceAt, EDGE } from '../web/src/cosmo.js';
import { R_GPC, DENSITY, NEAR, DEEP, piles, squeeze } from '../web/src/quasars.js';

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
  assert.ok(STEP * 65535 === EDGE);
});
test('the file layout the shader reads: header, angles, then distances two to a word', () => {
  const b = encode([[1, 2, 3], [65535, 65535, 65535], [7, 8, 9]]);
  assert.equal(b.length, 16 + 12 + 8);
  assert.equal(b.toString('latin1', 0, 4), 'QSO1'); assert.equal(b.readUInt32LE(4), 3); assert.ok(Math.abs(b.readFloatLE(8) - STEP) < 1e-3 * STEP);
  assert.equal(b.readUInt32LE(16) & 0xffff, 1); assert.equal(b.readUInt32LE(16) >>> 16, 2);
  assert.equal(b.readUInt32LE(16 + 12) >>> 16, 65535, 'second distance in the high half'); assert.equal(b.readUInt32LE(16 + 12) & 0xffff, 3);
});
test('the baked quasars are the DR16Q catalogue, credited and public domain', () => {
  const b = readFileSync('data/quasars.bin'), n = b.readUInt32LE(4);
  assert.ok(n > 740000 && n < 760000, `${n} quasars`);
  assert.equal(b.length, 16 + 4 * n + 4 * Math.ceil(n / 2));
  let max = 0, sum = 0;
  for (let i = 0; i < n; i++) { const d = b.readUInt16LE(16 + 4 * n + 2 * i); assert.ok(d > 0); if (d > max) max = d; sum += d; }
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
  assert.ok(d0 > 1 && d0 * squeeze(d0, DEEP) < DEEP[1], `a phone would sum to ${d0.toFixed(2)}: past white, and bounded`);
  assert.ok(Math.abs(d0 / d1 - 9) < 1e-6, 'the pile goes as the inverse square of the screen height in CSS pixels');
  // from inside (5 Gpc from the Sun) looking sideways on a desktop: under the knee, so drawn as before
  const side = Math.sqrt(R_GPC ** 2 - 25), [n2] = piles(0, side, px(1080));
  assert.ok(n2 < NEAR[0] && squeeze(n2, NEAR) === 1, `near pile ${n2.toFixed(3)}`);
});
