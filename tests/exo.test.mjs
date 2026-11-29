// Where the planets of other stars are put: on a circle of the measured radius, in a plane through our line of sight,
// going round once in the measured period.
import test from 'node:test';
import assert from 'node:assert/strict';
import { orbitPlane, orbitAU, planetPos, AU_PC } from '../web/src/exo-orbits.js';

const host = ['TRAPPIST-1', 11.3, -2.4, -1.1, 7], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
test('the orbit plane holds the line of sight from the Sun, so the planets transit', () => {
  const { e1, e2 } = orbitPlane(host), d = Math.hypot(11.3, 2.4, 1.1);
  assert.ok(Math.abs(dot(e1, [11.3 / d, -2.4 / d, -1.1 / d]) - 1) < 1e-12, 'e1 points from the Sun to the star');
  assert.ok(Math.abs(dot(e1, e2)) < 1e-12 && Math.abs(Math.hypot(...e2) - 1) < 1e-12, 'e2 is a unit vector across it');
  assert.deepEqual(orbitPlane(host).e2, e2, 'and is the same every time');
});
test('a planet stays at its measured distance and comes round in its measured period', () => {
  const plane = orbitPlane(host), p = ['TRAPPIST-1 e', 6.101, 0.02925, 0.92, 0.692, 0.0051, 2017, 4];
  const at = (jd) => planetPos(host, plane, p, jd, [0, 0, 0]), r = (q) => Math.hypot(q[0] - 11.3, q[1] + 2.4, q[2] + 1.1) / AU_PC;
  const a = at(2461000), b = at(2461000 + 6.101 / 2), c = at(2461000 + 6.101);
  for (const q of [a, b, c]) assert.ok(Math.abs(r(q) / 0.02925 - 1) < 1e-6, `distance from the star ${r(q)} AU`);
  assert.ok(Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]) / AU_PC < 1e-6, 'back where it started after one period');
  assert.ok(Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / AU_PC / 0.0585 - 1) < 1e-3, 'on the far side after half of one');
});
test('with no measured distance the period gives one; with neither there is no place', () => {
  assert.ok(Math.abs(orbitAU(['x b', 365.25, null, 1, 1, 0, 2020, 0]) - 1) < 1e-9, 'a year-long orbit is 1 AU around a star like the Sun');
  assert.equal(orbitAU(['x c', null, null, 1, 1, null, 2020, 0]), null);
  assert.equal(planetPos(host, orbitPlane(host), ['x c', null, null, 1, 1, null, 2020, 0], 2461000), null);
});
