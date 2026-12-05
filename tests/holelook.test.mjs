// The close-up look of a black hole: display radius, discs for the active ones only, companion colours.
import test from 'node:test';
import assert from 'node:assert/strict';
import { shadowRadius, discStrength, companionLook, lensAmount, markerFade, markerLensFade, holeStop, TAN_HALF_FOV } from '../web/src/holelook.js';

const h = (m, d, g, c) => ['x', 0, 0, 0, m, 0, 0, c, '', '', null, d, g];
const diam = (x) => 2 * shadowRadius(x) / holeStop(x) / (2 * TAN_HALF_FOV) * 1000;   // pixels across at the stop distance, 1000 px high

test('close look: display radius, discs and companion colours', () => {
  for (const x of [h(5, 600, 'gaia'), h(30, 600, 'gaia'), h(4e6, 8178, 'known')]) assert.ok(diam(x) >= 55 && diam(x) <= 125, String(diam(x)));
  assert.ok(diam(h(30, 600, 'gaia')) > diam(h(7, 600, 'gaia')));
  assert.equal(discStrength(h(10, 600, 'gaia')), 0);
  assert.equal(discStrength(h(21, 2220, 'known')), 1);
  assert.ok(discStrength(h(4e6, 8178, 'known')) < 1.5);
  assert.equal(companionLook(h(4e6, 8178, 'known', 'No companion star; stars such as S2 orbit it')), null);
  const [r, , b] = companionLook(h(21, 2220, 'known', 'HDE 226868, a blue supergiant (O9.7 Iab)')).rgb; assert.ok(b > r);
  const [r2, , b2] = companionLook(h(9, 2390, 'known', 'A K giant (K3 III)')).rgb; assert.ok(r2 > b2);
  assert.equal(lensAmount(0), 0); assert.equal(lensAmount(50), 1); assert.equal(markerFade(60), 0); assert.equal(markerFade(3), 1);
});

test("another hole's mark is faded inside the lens reach and left alone outside it or without a lens", () => {
  assert.equal(markerLensFade(2, 0), 1);
  assert.equal(markerLensFade(12, 1), 1);
  assert.equal(markerLensFade(3, 1), 0);
  const mid = markerLensFade(7, 1);
  assert.ok(mid > 0 && mid < 1);
  assert.ok(markerLensFade(7, 0.5) > mid);
});
