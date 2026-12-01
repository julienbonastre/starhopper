// Fine structure of galaxies seen close: the pure parts (no GPU). The shader in galaxies.js (DETAIL) is built from
// these numbers and does the same arithmetic; tests/galdetail.test.mjs checks it here.
// A small repeating texture is laid flat on a disc's mid-plane, in plain coordinates of the plane (galaxy radii):
// turned, scaled and shifted, and nothing else. So a tile is the same size and shape wherever it lies: the pattern is
// not stretched along the arms or squeezed toward the centre (mapped in the arms' own coordinates, as it first was,
// it read as a disc spun on a wheel, with grooves round the bulge). It follows the arms by where it is let show,
// which the shader takes from the galaxy's own arm pattern, and not by being bent along them.
// Each galaxy lays the two layers in frames of its own, drawn from its seed: no two galaxies show the same pattern
// the same way up or at the same size, and the two layers never line up with one another.
export const DETAIL_N = 512;                     // texels along a side of the texture
export const DETAIL_TA = 3.2, DETAIL_TB = 14.3;  // tiles to the galaxy radius: the coarse layer and the fine
export const DETAIL_VARY = 0.36;                 // a galaxy's tiles are this much larger or smaller than those, end to end

// The shader's hash (rnd in galaxies.js): a number from 0 to 1 for a whole number.
export function rnd(i) {
  let x = (Math.imul(i >>> 0, 747796405) + 2891336453) >>> 0;
  x = Math.imul((x >>> ((x >>> 28) + 4)) ^ x, 277803737) >>> 0;
  return (((x >>> 22) ^ x) >>> 0) / 4294967296;
}
// A layer's frame in the plane of the galaxy with this seed (layer 0: coarse, 1: fine): c, s: the cosine and sine of
// its turn times its tiles to the radius; ox, oy: its shift, in tiles.
export function frame(seed, layer) {
  const i = (Math.imul(seed & 16777215, 5) + 11 + 4 * layer) >>> 0, a = 2 * Math.PI * rnd(i);
  const k = (layer ? DETAIL_TB : DETAIL_TA) * (1 - DETAIL_VARY / 2 + DETAIL_VARY * rnd(i + 1));
  return { c: Math.cos(a) * k, s: Math.sin(a) * k, ox: rnd(i + 2), oy: rnd(i + 3), k };
}
// What else is a galaxy's own in how it wears the pattern: [how strong the fine layer is, its leaning toward dust
// (above 0) or toward knots (below)].
export function temper(seed) { const us = Math.imul(seed & 16777215, 5) >>> 0; return [0.55 + 0.4 * rnd(us + 19), rnd(us + 20) - 0.5]; }
// All of it, as the shader takes it (DetF in galaxies.js): twelve numbers written to out from index at.
export function ownFrames(seed, out, at) {
  const a = frame(seed, 0), b = frame(seed, 1), t = temper(seed);
  out[at] = a.c; out[at + 1] = a.s; out[at + 2] = a.ox; out[at + 3] = a.oy;
  out[at + 4] = b.c; out[at + 5] = b.s; out[at + 6] = b.ox; out[at + 7] = b.oy;
  out[at + 8] = t[0]; out[at + 9] = t[1]; out[at + 10] = 0; out[at + 11] = 0;
  return out;
}
// Texture coordinates (in tiles) of the point q = [x, y] of the plane (galaxy radii), in the frame f.
export const uv = (q, f) => [f.c * q[0] + f.s * q[1] + f.ox, f.c * q[1] - f.s * q[0] + f.oy];
// How far the coordinates move for a step v = [dx, dy] in the plane: what the shader hands the sampler as the pixel's
// footprint, so that the texture is filtered to the pixel and never finer. The same everywhere in the plane.
export const grad = (v, f) => [f.c * v[0] + f.s * v[1], f.c * v[1] - f.s * v[0]];
// Width of a tile, in galaxy radii.
export const tileWidth = (f) => 1 / f.k;

// How much of the fine structure a marched galaxy shows. type: its Hubble stage (0 E, 1 S0, 2 Sa ... 8 Sd/Sm,
// 9 Irr); weight: its share of the volume pass (0 to 1, as it takes over from the impostor); cz: the camera's height
// above the disc's mid-plane, in galaxy radii. Only discs with gas have any, and only seen from outside the thin
// layer of dust and young stars: from within it there is no sheet to look at (so the band of the Milky Way seen
// from the Sun is as it was, and the layer costs nothing there).
export const CAM_Z0 = 0.02, CAM_Z1 = 0.06;
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const detailWeight = (type, weight, cz) => (type >= 2 && type <= 8 ? weight * sm(CAM_Z0, CAM_Z1, Math.abs(cz)) : 0);

// How far outside a galaxy the camera is, 0 to 1 (outK in the volume march, the same arithmetic): 0 deep in the slab
// about a disc's mid-plane that the march keeps to and well inside the galaxy, 1 above the slab or beyond the disc.
// cz: the camera's height above the mid-plane, d: its distance from the centre, both in galaxy radii; flat: the
// spheroid's flattening. What a camera outside needs (the spheroid's light beyond the slab, the disc's ragged edge)
// is scaled by it; while it is 0 for every marched galaxy the march runs without any of it.
const FB = [1, 0.55, 0.42, 0.34, 0.26, 0.18, 0.12, 0.08, 0.04, 0];
// (half the slab's thickness, in radii: zs in the shader; an elliptical has no slab)
export function slabHalf(type, flat) {
  const b = Math.min(type, 9), fb = FB[b], hz = b === 9 ? 0.1 : b === 1 ? 0.035 : 0.022, hzt = hz * (b === 9 ? 1 : 3), rb = b === 0 ? 0.17 : 0.045 + 0.12 * fb;
  return Math.max(b === 9 ? hz * 3.2 : hz * 7, hzt * 2.8, rb * 2.2 * flat * (fb >= 0.01 ? 1 : 0) + 0.02);
}
export function outside(type, flat, cz, d) {
  if (Math.min(type, 9) === 0) return 0;
  const zs = slabHalf(type, flat);
  return 1 - (1 - sm(0.5 * zs, zs, Math.abs(cz))) * (1 - sm(1.3, 1.7, d));
}
