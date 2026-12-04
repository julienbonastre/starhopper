// How a black hole looks from close by: the pure part (sizes, colours, which ones have a disc), apart from the GPU code.
// A real stellar black hole's shadow is tens of kilometres across and cannot be seen from the 200 AU where a fly-to
// stops. The SIZE SHOWN HERE IS EXAGGERATED FOR VISIBILITY: the shadow is drawn so that at the stop distance it is
// about 90 pixels across at 1600x1000 (60 to 120 for the lightest to the heaviest), and it shrinks as 1/distance from there.

export const TAN_HALF_FOV = 0.577;   // the default 60 degree view: the size is set for it, and kept in parsecs after that

// where a fly-to stops (see holeRows in search.js): 0.02 pc for the galactic centre, 200 AU otherwise
export const holeStop = (h) => (h[11] > 5000 ? 0.02 : 0.001);

// the radius drawn for the shadow, in parsecs. Heavier holes are somewhat larger (mass to the 0.15, held to 0.7..1.3).
export function shadowRadius(h) {
  const mf = Math.max(0.7, Math.min(1.3, Math.pow(h[4] / 10, 0.15)));
  return 0.045 * 2 * TAN_HALF_FOV * holeStop(h) * mf;
}

// the three X-ray binaries are being fed by their companions and have a hot disc; the Galactic centre one a faint disc;
// the Gaia holes are dormant and have none
export function discStrength(h) {
  if (h[12] !== 'known') return 0;
  return h[11] > 5000 ? 0.3 : 1;   // Sgr A* is quiet: a disc about a third as bright as a feeding binary's
}

// the companion's light, as a linear colour, a size factor and a gain, from the words of its description; null if none
export function companionLook(h) {
  const t = String(h[7] || '');
  if (!t || /^no companion/i.test(t)) return null;
  if (/supergiant|O9/i.test(t)) return { rgb: [0.55, 0.72, 1.35], size: 1.6, gain: 2.2 };
  if (/white dwarf|sdB|hot subdwarf/i.test(t)) return { rgb: [0.7, 0.85, 1.3], size: 0.8, gain: 1.4 };
  if (/giant|K3/i.test(t)) return { rgb: [1.35, 0.62, 0.22], size: 1.5, gain: 1.8 };
  if (/K dwarf/i.test(t)) return { rgb: [1.3, 0.72, 0.32], size: 0.9, gain: 1.2 };
  const m = /about ([\d.]+) solar/.exec(t), mass = m ? +m[1] : 1;
  if (mass >= 1.6) return { rgb: [0.95, 1.0, 1.25], size: 1.1, gain: 1.7 };       // an A star: white
  if (mass >= 0.95) return { rgb: [1.3, 1.15, 0.85], size: 1.0, gain: 1.4 };
  if (mass >= 0.78) return { rgb: [1.3, 1.1, 0.75], size: 0.95, gain: 1.3 };       // Sun-like: yellow-white
  return { rgb: [1.35, 0.82, 0.42], size: 0.9, gain: 1.2 };                          // lighter: orange
}

const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// how much of the effect shows for a shadow of rpx pixels' radius: nothing under 2, all of it from 10;
// and how much of the plain ring marker is left (gone by 40)
export const lensAmount = (rpx) => ss(2, 10, rpx);
export const markerFade = (rpx) => 1 - ss(14, 40, rpx);
// the lens bends everything behind the nearest hole, so the plain marker of another, distant hole that lies within its
// reach would be drawn displaced beside the disc as a stray ring. Those marks are faded by the lens amount, matching
// the lens window (full bending inside 4 shadow radii of the hole on the screen, none from 10): bR is the mark's distance
// from the hole's centre on the screen in shadow radii, amt the lensAmount.
export const markerLensFade = (bR, amt) => 1 - amt * (1 - ss(4, 10, bR));
