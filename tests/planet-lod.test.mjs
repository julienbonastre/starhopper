// A planet's far glow hands over to its real disc without shrinking: the drawn outer radius never decreases as the
// true radius grows, for every glow size the shader can pick, and the reach is never less than the disc itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawnRadius, edgeSigma, farSigma, GLOW_CAP, SIGMA_MIN, SLOPE, REACH } from '../web/src/planet-lod.js';

test('drawn radius never shrinks as the disc grows, from a speck to a screenful', () => {
  assert.ok(REACH * SLOPE <= 1 + 1e-12, 'the edge may not be pulled in faster than the disc grows');
  for (const px of [0.45, 1, 1.35, 2, 3]) {
    for (let e = 1e-6; e < 1e3; e *= 3) {
      const s0 = farSigma(e, px);
      let last = 0;
      for (let r = 0; r < 4000; r = r < 20 ? r + 0.01 : r * 1.002) {
        const R = drawnRadius(r, s0, px);
        assert.ok(R >= last - 1e-9, `shrank at r=${r}, sigma0=${s0}: ${R} < ${last}`);
        assert.ok(R >= r);
        last = R;
      }
    }
  }
});
test('the glow is capped, and is the crisp limb once the disc is a few pixels across', () => {
  assert.ok(farSigma(1e9, 1) <= GLOW_CAP + 1e-12);
  for (const e of [1e-6, 1, 1e6]) for (const px of [1, 1.35, 3]) assert.equal(edgeSigma(100 * px, farSigma(e, px), px), SIGMA_MIN * px);
  assert.ok(edgeSigma(0, 2) > edgeSigma(5, 2));
  // the same hand-over in CSS pixels at any render scale
  assert.ok(Math.abs(drawnRadius(3 * 2.7, 2 * 2.7, 2.7) / 2.7 - drawnRadius(3, 2, 1)) < 1e-9);
});
