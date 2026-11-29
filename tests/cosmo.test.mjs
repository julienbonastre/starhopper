// Distance against redshift and look-back time, checked against published values for the Planck 2018 cosmology.
import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceAt, lookback, redshiftAt, EDGE } from '../web/src/cosmo.js';

const near = (got, want, tol, what) => assert.ok(Math.abs(got / want - 1) < tol, `${what}: ${got.toPrecision(5)}, expected about ${want}`);
test('comoving distance and look-back time at well-known redshifts', () => {
  // z, comoving distance (Mpc), look-back time (Gyr): Planck 2018 flat LCDM (astropy's Planck18 gives the same to 1%)
  for (const [z, mpc, gyr] of [[0.1, 432.6, 1.346], [1, 3395, 7.94], [3, 6497, 11.62], [10, 9690, 13.31]]) {
    near(distanceAt(z) / 1e6, mpc, 0.012, `distance at z = ${z}`);
    near(lookback(z), gyr, 0.012, `look-back at z = ${z}`);
  }
});
test('the wall is the microwave background: about 45 to 46 billion light years away, 13.8 billion years ago', () => {
  near(EDGE / 1e9, 13.9, 0.02, 'comoving distance to z = 1089 (Gpc)');
  near(lookback(1089), 13.79, 0.01, 'age of the light');
});
test('redshift from distance is the inverse of distance from redshift', () => {
  for (const z of [0.01, 0.3, 2, 7, 20, 500]) near(redshiftAt(distanceAt(z)), z, 1e-3, `z = ${z}`);
  assert.equal(redshiftAt(0), 0);
});
