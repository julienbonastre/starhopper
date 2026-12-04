// Checks the baked black holes (data/black-holes.json): the Gaia DR4 confirmed ones and the famous four. Run after the bakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BH_SOURCES, companion } from '../pipeline/blackholes.mjs';
import { GC } from '../web/src/poses.js';
import { facts } from '../web/src/info.js';

const data = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const D = Math.PI / 180;
const holes = JSON.parse(readFileSync(path.join(data, 'black-holes.json'), 'utf8')).holes;
const hole = (n) => holes.find((h) => h[0] === n);

test('26 confirmed Gaia DR4 black holes and four well-known ones, each with a mass, a companion and a source', () => {
  assert.equal(holes.filter((h) => h[12] === 'gaia').length, 26);
  assert.equal(holes.filter((h) => h[12] === 'known').length, 4);
  for (let k = 1; k <= 26; k++) assert.ok(hole('Gaia BH' + k), `Gaia BH${k} is listed`);
  for (const h of holes) {
    assert.ok(h.slice(1, 4).every(Number.isFinite) && h[4] > 0 && h[5] <= h[4] && h[4] <= h[6], `${h[0]}: mass and its range`);
    assert.ok(h[7] && h[8] && h[9], `${h[0]}: companion, how found, source`);
    assert.ok(Math.abs(Math.hypot(h[1], h[2], h[3]) / h[11] - 1) < 1e-3, `${h[0]}: position is at its distance`);
  }
  assert.deepEqual(holes.map((h) => h[11]), holes.map((h) => h[11]).sort((a, b) => a - b), 'nearest first');
});

test('known objects are where the sources put them', () => {
  const at = (h, ra, dec, dist, tol) => {
    const d = Math.hypot(h[1], h[2], h[3]), u = [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)];
    const sep = Math.acos(Math.min(1, (h[1] * u[0] + h[2] * u[1] + h[3] * u[2]) / d)) / D;
    assert.ok(sep < 0.01, `${h[0]}: ${sep.toFixed(4)} degrees off`);
    assert.ok(Math.abs(d / dist - 1) < tol, `${h[0]}: ${d.toPrecision(4)} pc, expected about ${dist}`);
  };
  at(hole('Gaia BH1'), 262.17, -0.58, 480, 0.02);      // El-Badry et al. 2023: about 480 pc
  at(hole('Gaia BH3'), 294.828, 14.931, 590, 0.03);    // Panuzzo et al. 2024: about 590 pc
  at(hole('Gaia BH21'), 32.148, -37.376, 200, 0.02);   // the nearest, about 200 pc (ESA)
  at(hole('Cygnus X-1'), 299.59, 35.20, 2220, 0.001);
  at(hole('V404 Cygni'), 306.016, 33.867, 2390, 0.001);
  assert.equal(holes[0][0], 'Gaia BH21', 'the nearest');
  const sgr = hole('Sagittarius A*');
  for (let a = 0; a < 3; a++) assert.ok(Math.abs(sgr[1 + a] - GC[a]) < 1e-3 * 8178, 'Sgr A* is the galactic centre of poses.js');
  assert.ok(Math.abs(sgr[4] / 4.15e6 - 1) < 0.01);
});

test('masses from the Gaia table: BH3 about 31, BH15 the heaviest, BH21 about 10', () => {
  assert.ok(Math.abs(hole('Gaia BH3')[4] - 31.1) < 0.05);
  assert.ok(Math.abs(hole('Gaia BH15')[4] - 37.4) < 0.05);
  assert.ok(Math.abs(hole('Gaia BH21')[4] - 10.2) < 0.1);
  assert.equal(Math.max(...holes.filter((h) => h[12] === 'gaia').map((h) => h[4])), hole('Gaia BH15')[4]);
  assert.equal(hole('Gaia BH21')[7], 'A white dwarf');
});

test('companion types follow the table notes', () => {
  const c = { notes: 0, m1: 1 };
  assert.equal(companion(['Visible star is a White Dwarf.', '0.4'], c), 'A white dwarf');
  assert.equal(companion(['Visible star is a sdB.', '0.45'], c), 'A hot subdwarf (sdB) star');
  assert.equal(companion(['', '0.93'], c), 'A Sun-like star of about 0.93 solar masses');
  assert.equal(companion(['', '1.42'], c), 'A star of about 1.42 solar masses');
});

test('the info card for a black hole says what is known and that the mark is only a place', () => {
  const h = hole('Gaia BH1'), f = facts(['gaia bh1', h[0], h[1], h[2], h[3], 0.001, -99, 5, 0, 1], 1, 485, undefined, undefined, h), v = Object.fromEntries(f.facts);
  assert.match(v.Mass, /^8\.69 × the Sun/);
  assert.match(v.Companion, /Sun-like/);
  assert.match(v.Orbit, /days/);
  assert.match(v['How it was found'], /Gaia/);
  assert.match(f.line, /no light/);
});

test('sources are pinned by checksum', () => {
  for (const s of Object.values(BH_SOURCES)) {
    assert.match(s.sha256, /^[0-9a-f]{64}$/, s.title);
    for (const k of ['title', 'url', 'file', 'licence', 'credit', 'home']) assert.ok(s[k], `${s.title}: ${k}`);
  }
  assert.match(BH_SOURCES.gaia.credit, /ESA\/Gaia\/DPAC/);
  assert.equal(BH_SOURCES.gaia.licence, 'CC BY-SA 3.0 IGO');
});
