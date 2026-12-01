// A planet's far glow hands over to its real disc without shrinking: the drawn outer radius never decreases as the
// true radius grows, for every glow size the shader can pick, and the reach is never less than the disc itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { radialProfile, peakBrightness, drawnRadius, edgeSigma, farSigma, sunShows, GLOW_CAP, SIGMA_MIN, SLOPE, REACH } from '../web/src/planet-lod.js';

test('the Sun behind a planet: hidden while wholly covered, whole once clear, and never a jump between', () => {
  const D = Math.PI / 180;
  // [the body's angular radius, the Sun's]: the Earth from 1.6 radii, the Earth from the Moon, Saturn from four radii
  for (const [aB, aS] of [[38.7 * D, 0.267 * D], [0.95 * D, 0.267 * D], [14.5 * D, 0.028 * D]]) {
    assert.equal(sunShows(0, aB, aS), 0, 'dead centre behind');
    assert.equal(sunShows(aB - aS, aB, aS), 0, 'the last of the disc just covered');
    assert.equal(sunShows(aB + aS + 2 * D, aB, aS), 1, 'well clear of the limb');
    assert.equal(sunShows(Math.PI / 2, aB, aS), 1);
    let last = 0;
    for (let s = 0; s < aB + 3 * D; s += 0.01 * D) {
      const v = sunShows(s, aB, aS);
      assert.ok(v >= last && v - last < 0.02, `monotonic and smooth at ${s / D} degrees: ${last} then ${v}`); last = v;
    }
  }
});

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
test('the glow brightness has no local maximum while the disc resolves, and is gone by 6 CSS px', () => {
  for (const [far, near] of [[2.6, 0.4], [1, 0.9], [0.05, 0.3], [2.6, 2.6]]) {
    let last = Infinity;
    for (let q = 0; q < 30; q += 0.01) {
      const p = peakBrightness(q, far, near);
      assert.ok(p <= last + 1e-12, `brighter at q=${q}: ${p} > ${last}`);
      last = p;
    }
    assert.equal(peakBrightness(6, far, near), 0);
  }
});
test('what is drawn is never darker in the middle than further out, at every stage of the hand-over', () => {
  for (const px of [1, 1.35, 3]) {
    for (let q = 0.05; q < 12; q *= 1.1) {
      const r = q * px, sigma = edgeSigma(r, farSigma(1, px), px), glow = peakBrightness(q, 2.6, 0.3);
      let last = Infinity;
      for (let rho = 0; rho < r + 8 * sigma + 4; rho += 0.02) {
        const v = radialProfile(rho, r, sigma, 0.3, glow);
        assert.ok(v <= last + 1e-12, `brighter outward at q=${q}, rho=${rho}`);
        last = v;
      }
    }
  }
});
