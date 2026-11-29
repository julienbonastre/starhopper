// The deep quasar layer: how a catalogue row becomes three 16-bit numbers, and the baked file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quantise, unpack, encode, STEP, QUASAR_SOURCES } from '../pipeline/quasars.mjs';
import { distanceAt, EDGE } from '../web/src/cosmo.js';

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
