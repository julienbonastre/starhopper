// The line-of-sight correction for clusters: a made-up cluster stretched along the line of sight is drawn in, and
// nothing else moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collapseFingers } from '../pipeline/fingers.mjs';

// a deterministic stand-in for random numbers
let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(6.2831853 * rnd());

test('a cluster stretched along the line of sight is drawn in to its width; the field around it is left alone', () => {
  const D = 100, DEG = Math.PI / 180, gals = [];
  // 80 members: 0.6 Mpc across (rms per axis), 9 Mpc deep, at RA 150, Dec 20, 100 Mpc
  for (let i = 0; i < 80; i++) gals.push({ ra: 150 + gauss() * 0.6 / D / DEG / Math.cos(20 * DEG), dec: 20 + gauss() * 0.6 / D / DEG, d: D + gauss() * 9, cluster: true });
  // 300 field galaxies scattered over 40 degrees and 60 to 140 Mpc
  for (let i = 0; i < 300; i++) gals.push({ ra: 130 + rnd() * 40, dec: rnd() * 40, d: 60 + rnd() * 80 });
  const before = gals.map((g) => g.d), sky = gals.map((g) => [g.ra, g.dec]);
  const r = collapseFingers(gals);
  const members = gals.filter((g) => g.cluster).map((g) => g.d);
  assert.ok(r.clusters >= 1, 'the cluster is found');
  const sorted = [...members].sort((a, b) => a - b);
  // the few members whose scatter put them beyond the cylinder stay where they were, so count the core, not the rms
  const near = members.filter((d) => Math.abs(d - sorted[40]) < 2.5).length;
  assert.ok(near >= 70, `${near} of 80 members within 2.5 Mpc of the median (22 or so before)`);
  assert.ok(Math.abs(sorted[40] - D) < 2.5, `the cluster keeps its distance: median ${sorted[40].toFixed(1)}`);
  gals.forEach((g, i) => { assert.deepEqual([g.ra, g.dec], sky[i], 'positions on the sky are untouched'); });
  const fieldMoved = gals.filter((g, i) => !g.cluster && g.d !== before[i]).length;
  assert.ok(fieldMoved <= 15, `${fieldMoved} of 300 field galaxies moved (only those inside the cluster's cylinder may)`);
});

test('a round group and an empty field are left as they are', () => {
  const D = 80, DEG = Math.PI / 180, gals = [];
  for (let i = 0; i < 40; i++) gals.push({ ra: 200 + gauss() * 0.7 / D / DEG, dec: gauss() * 0.7 / D / DEG, d: D + gauss() * 0.7 });
  for (let i = 0; i < 200; i++) gals.push({ ra: rnd() * 360, dec: -60 + rnd() * 120, d: 30 + rnd() * 300 });
  const before = gals.map((g) => g.d);
  const r = collapseFingers(gals);
  assert.equal(r.moved, 0);
  assert.deepEqual(gals.map((g) => g.d), before);
});
