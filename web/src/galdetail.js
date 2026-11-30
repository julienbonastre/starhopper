// Fine structure of galaxies seen close: the pure parts (no GPU). The shader in galaxies.js (DETAIL) is built from
// these numbers and does the same arithmetic; tests/galdetail.test.mjs checks it here.
// A small repeating texture is laid on a disc's mid-plane in the arms' own coordinates: psi across the arms and sg
// along them, for a logarithmic spiral of pitch cotangent `pitch` wound in the sense `wind` (+1 or -1):
//   psi = wind * theta - pitch * ln r        (constant along an arm)
//   sg  = wind * theta + ln r / pitch        (constant across the arms)
// The two are at right angles and stretch the plane by the same factor everywhere, so the texture is not sheared;
// and each gains exactly one turn in a turn round the galaxy, so whole numbers of tiles to the turn leave no seam.
export const DETAIL_N = 512;                     // texels along a side of the texture
export const DETAIL_JA = 3, DETAIL_JB = 13;      // tiles to the turn across the arms: the coarse layer and the fine
export const DETAIL_EL = 2.8;                    // how much longer than wide a tile lies along the arms, about

// Tiles to the turn along the arms for j across them: the whole number that comes nearest the wanted stretch.
export const tilesAlong = (j, pitch) => Math.max(1, Math.round(j * pitch / DETAIL_EL));
// The stretch that gives: length of a tile along the arms over its width across them.
export const stretch = (j, pitch) => j * pitch / tilesAlong(j, pitch);
// Width of a tile across the arms, in galaxy radii, at radius r.
export const tileWidth = (j, pitch, r) => 2 * Math.PI * r / (j * Math.sqrt(1 + pitch * pitch));

// Texture coordinates (in tiles) of the point q = [x, y] of the plane, for j tiles across.
export function uv(q, j, pitch, wind) {
  const th = Math.atan2(q[1], q[0]) * wind, lr = Math.log(Math.hypot(q[0], q[1]));
  return [j * (th - pitch * lr) / (2 * Math.PI), tilesAlong(j, pitch) * (th + lr / pitch) / (2 * Math.PI)];
}
// How far the coordinates move for a small step v = [dx, dy] in the plane at q: what the shader hands the sampler
// as the pixel's footprint, so that the texture is filtered to the pixel and never finer. dl: how fast the pitch
// term runs with ln r (1 for a plain logarithmic spiral; the model's arms open and close a little).
export function grad(v, q, j, pitch, wind, dl = 1) {
  const r = Math.hypot(q[0], q[1]), rh = [q[0] / r, q[1] / r], th = [-rh[1] * wind, rh[0] * wind];
  const dlr = (v[0] * rh[0] + v[1] * rh[1]) / r, dth = (v[0] * th[0] + v[1] * th[1]) / r;
  return [j * (dth - pitch * dl * dlr) / (2 * Math.PI), tilesAlong(j, pitch) * (dth + dlr / pitch) / (2 * Math.PI)];
}

// How much of the fine structure a marched galaxy shows. type: its Hubble stage (0 E, 1 S0, 2 Sa ... 8 Sd/Sm,
// 9 Irr); weight: its share of the volume pass (0 to 1, as it takes over from the impostor); cz: the camera's height
// above the disc's mid-plane, in galaxy radii. Only discs with gas have any, and only seen from outside the thin
// layer of dust and young stars: from within it there is no sheet to look at (so the band of the Milky Way seen
// from the Sun is as it was, and the layer costs nothing there).
export const CAM_Z0 = 0.02, CAM_Z1 = 0.06;
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const detailWeight = (type, weight, cz) => (type >= 2 && type <= 8 ? weight * sm(CAM_Z0, CAM_Z1, Math.abs(cz)) : 0);
