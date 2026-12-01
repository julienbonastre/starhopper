import test from 'node:test';
import assert from 'node:assert/strict';
import { encode, decode, TOGGLES, PAUSED } from '../web/src/share.js';

const base = { q: [0.1, -0.5, 0.3, 0.80922], jd: 2461390.123456, rate: 12, show: { lines: true, names: false, proc: true, exo: true, trails: false } };

test('round trip at Earth-orbit scale keeps position exactly', () => {
  const p = [4.848136811e-6 * 1.0000001234, 1.2345e-9, -3.3e-10];
  const r = decode(encode({ ...base, p }));
  assert.deepEqual(r.p, p); assert.equal(r.jd, base.jd); assert.equal(r.rate, 12);
  const n = Math.hypot(...base.q);
  assert.ok(Math.abs(Math.hypot(...r.q) - 1) < 1e-12);
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(r.q[i] - base.q[i] / n) < 1e-6);
});
test('round trip at about a gigaparsec keeps position exactly', () => {
  const p = [1.2345678901234e9, -9.87654321012e8, 3.14159265358979e8];
  assert.deepEqual(decode(encode({ ...base, p })).p, p);
});
test('toggles, pause and target round trip', () => {
  for (let m = 0; m < 1 << TOGGLES.length; m++) {
    const show = {}; TOGGLES.forEach((k, i) => { show[k] = !!(m & (1 << i)); });
    assert.deepEqual(decode(encode({ ...base, p: [1, 2, 3], show })).show, show);
  }
  const r = decode(encode({ ...base, p: [1, 2, 3], rate: PAUSED, target: 'Betelgeuse α' }));
  assert.equal(r.rate, PAUSED); assert.equal(r.target, 'Betelgeuse α');
});
test('link length stays short', () => {
  assert.ok(encode({ ...base, p: [1, 2, 3] }).length + 1 <= 72);
  assert.ok(encode({ ...base, p: [1, 2, 3], target: 'Betelgeuse' }).length + 1 <= 90);
});
test('garbage, truncated and wrong-version input returns null', () => {
  const good = encode({ ...base, p: [1, 2, 3] });
  const bad = [undefined, null, 5, {}, '', '#', 'v1.', 'v1.!!!', 'v2.' + good.slice(3), good.slice(0, -4), good.slice(0, 20), good + 'AAAA', 'hello', '#v1.' + 'A'.repeat(500), 'v1.' + 'A'.repeat(68), 'v1.' + '_'.repeat(68)];
  for (const b of bad) assert.equal(decode(b), null, String(b).slice(0, 30));
  const mut = (f) => { const b = Buffer.from(good.slice(3), 'base64url'); f(new DataView(b.buffer, b.byteOffset)); return 'v1.' + b.toString('base64url'); };
  assert.equal(decode(mut((d) => d.setFloat64(0, NaN))), null);
  assert.equal(decode(mut((d) => d.setFloat64(8, Infinity))), null);
  assert.equal(decode(mut((d) => d.setFloat64(40, NaN))), null);
  assert.equal(decode(mut((d) => { for (let i = 0; i < 4; i++) d.setFloat32(24 + i * 4, 0); })), null);
});
test('a leading # is accepted and random bytes never throw', () => {
  assert.ok(decode('#' + encode({ ...base, p: [1, 2, 3] })));
  for (let i = 0; i < 500; i++) { const b = Buffer.alloc(40 + (i % 30)); for (let j = 0; j < b.length; j++) b[j] = Math.random() * 256; decode('v1.' + b.toString('base64url')); }
});
