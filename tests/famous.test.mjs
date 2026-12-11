import test from 'node:test';
import assert from 'node:assert/strict';
import { FAMOUS, tiltAxis, markFamous } from '../web/src/famous.js';

test('tiltAxis sets the inclination and keeps the near side', () => {
  const L = [1, 0, 0], n = [-0.6, 0.8, 0];                       // n . L < 0, as the pipeline writes it
  for (const incl of [20, 87]) {
    const m = tiltAxis(n, L, incl);
    assert.ok(Math.abs(Math.hypot(...m) - 1) < 1e-9);
    assert.ok(Math.abs(-(m[0] * L[0] + m[1] * L[1] + m[2] * L[2]) - Math.cos((incl * Math.PI) / 180)) < 1e-9);
    assert.ok(m[1] > 0);
  }
});

test('markFamous flags only the two spirals and never an irregular', () => {
  const names = [['Milky Way', 1], ['Sombrero Galaxy', 1], ['Whirlpool Galaxy', 1], ['Other', 0]];
  const u = new Uint32Array(40), f = new Float32Array(u.buffer);
  for (let i = 0; i < 4; i++) { u[i * 10] = 1000 * (i + 1); u[i * 10 + 3] = (2 << 8) >>> 0; f[i * 10 + 5] = -0.6; f[i * 10 + 6] = 0.8; }
  u[3 * 10 + 3] = (9 << 8) >>> 0;
  const done = markFamous(names, u, f, (i) => [u[i * 10], 0, 0]);
  assert.deepEqual(done, [1, 2]);
  assert.equal((u[13] >>> 8) & 255, 2 | FAMOUS['Sombrero Galaxy'].flag);
  assert.equal((u[23] >>> 8) & 255, 2 | FAMOUS['Whirlpool Galaxy'].flag);
  assert.equal(u[3], (2 << 8) >>> 0);
  assert.equal(u[33], (9 << 8) >>> 0);
  const irr = markFamous([['Sombrero Galaxy', 1]], new Uint32Array([1, 0, 0, 9 << 8, 0, 0, 0, 0, 0, 0]), new Float32Array(10), () => [1, 0, 0]);
  assert.deepEqual(irr, []);
});
