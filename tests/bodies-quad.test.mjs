// Guards for the planet impostor quad: WGSL cannot run here, so these check the shader source keeps the pieces that
// stop Saturn's rings being cropped by the quad near the edge of a wide view.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../web/src/bodies.js', import.meta.url), 'utf8');

test('the ring quad grows with the perspective stretch off the view axis', () => {
  const line = src.split('\n').find((l) => l.includes('let half = max(sigma'));
  assert.ok(line, 'quad half-size line present');
  assert.match(line, /\(1\.0 \+ dot\(tn, tn\)\)/, 'half-size scaled by 1 + tan^2 of the off-axis angle');
  assert.match(src, /let tn = vec2f\(p\.x \* G\.aspect, p\.y\) \/ G\.focal;/);
});

test('ring edges fade over a pixel', () => {
  assert.match(src, /let edge = clamp\(\(rr - i\.ring\.w\) \/ fw/);
  assert.match(src, /pr\.a \*= edge/);
});
