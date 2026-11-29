import test from 'node:test';
import assert from 'node:assert/strict';
import { facts } from '../web/src/info.js';

const values = (row, here, earth) => Object.fromEntries(facts(row, here, earth).facts);

test('Sun facts use the actual Earth distance and apparent magnitude', () => {
  const sol = ['sol', 'Sol', 0, 0, 0, 0, 4.83, 0, 0];
  const f = values(sol, 2 / 206264.806, 1 / 206264.806);
  assert.equal(f['From here'], '2 AU');
  assert.equal(f['From the Earth'], '1 AU');
  assert.match(f['From the Earth’s sky'], /^magnitude -26\.7 /);
});

test('Earth distance changes with the observer for stars and planets', () => {
  const star = ['star', 'Star', 10, 0, 0, 0, 4.83, 0, 0];
  const mars = ['mars', 'Mars', 2 / 206264.806, 0, 0, 0, 0, 2, 1e-10];
  assert.notEqual(values(star, 1, 10)['From the Earth'], values(star, 1, 11)['From the Earth']);
  assert.notEqual(values(star, 1, 10)['From the Earth’s sky'], values(star, 1, 11)['From the Earth’s sky']);
  assert.equal(values(mars, 3 / 206264.806, 1 / 206264.806)['From the Earth'], '1 AU');
  assert.equal(values(mars, 2 / 206264.806, 3 / 206264.806)['From here'], '2 AU');
  assert.equal(values(mars, 2 / 206264.806, 3 / 206264.806)['From the Earth'], '3 AU');
});

test('a star with known planets lists each with its size, year, orbit and discovery', () => {
  const row = ['trappist-1', 'TRAPPIST-1, 7 planets', 10, 5, -1, 0.0004, 30, 0, 0];
  const planets = [['TRAPPIST-1 b', 1.5108, 0.01154, 1.12, 1.37, 0.0062, 2016, 0], ['TRAPPIST-1 x', null, null, null, 300, null, 2020, 1]];
  const f = facts(row, 1, 12.4, planets, ['Transit', 'Radial Velocity']), v = Object.fromEntries(f.facts);
  assert.equal(v['TRAPPIST-1 b'], '1.12 × the Earth across (rocky size), year of 36.3 hours, 0.012 AU from its star, found 2016 (transit)');
  assert.equal(v['TRAPPIST-1 x'], '300 Earth masses, found 2020 (radial velocity)');
  assert.match(f.line, /NASA Exoplanet Archive/);
});

test('a planet of another star gives its measured figures and says what is not known', () => {
  const row = ['trappist-1 e', 'TRAPPIST-1 e', 10, 5, -1, 1e-9, 20, 4, 1.9e-10];
  const f = facts(row, 1e-9, 12.4, undefined, ['Transit'], [['TRAPPIST-1 e', 6.101, 0.02925, 0.92, 0.692, 0.0051, 2017, 0], 'TRAPPIST-1']), v = Object.fromEntries(f.facts);
  assert.equal(v.What, 'Planet of the star TRAPPIST-1');
  assert.equal(v.Size, '11,736 km across (0.92 × the Earth, rocky size)');
  assert.equal(v.Year, '6.1 days'); assert.equal(v['From its star'], '0.029 AU'); assert.equal(v.Found, '2017, by transit');
  assert.equal(v.Orbit, undefined, 'a near-circular orbit needs no remark');
  assert.match(f.line, /^An illustration\./);
});
