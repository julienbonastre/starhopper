// Where a direction on the sky falls on a Mollweide picture of the whole sky in Galactic coordinates (the layout of
// the WMAP image: Galactic centre in the middle, longitude increasing to the left, north up). No GPU here, so that
// it can be tested; the shader in cmb.js does the same sums.
const D = Math.PI / 180;
const eq = (ra, dec) => [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)];
// Galactic axes in J2000 equatorial coordinates: x toward the Galactic centre, z toward the north Galactic pole
export const GZ = eq(192.85948, 27.12825);
const gc = eq(266.40499, -28.93617), k = gc[0] * GZ[0] + gc[1] * GZ[1] + gc[2] * GZ[2];
const gx0 = gc.map((v, i) => v - k * GZ[i]), gl = Math.hypot(...gx0);
export const GX = gx0.map((v) => v / gl);
export const GY = [GZ[1] * GX[2] - GZ[2] * GX[1], GZ[2] * GX[0] - GZ[0] * GX[2], GZ[0] * GX[1] - GZ[1] * GX[0]];
// Galactic longitude and latitude (radians) of a unit vector given in equatorial coordinates
export function galactic(d) {
  const x = d[0] * GX[0] + d[1] * GX[1] + d[2] * GX[2], y = d[0] * GY[0] + d[1] * GY[1] + d[2] * GY[2], z = d[0] * GZ[0] + d[1] * GZ[1] + d[2] * GZ[2];
  return [Math.atan2(y, x), Math.asin(Math.max(-1, Math.min(1, z)))];
}
// Mollweide: the auxiliary angle t solves 2t + sin 2t = pi sin(b); then u, v in 0..1 across the picture
export function mollweide(l, b) {
  let t = b;
  for (let i = 0; i < 6; i++) { const c = 2 + 2 * Math.cos(2 * t); if (c < 1e-6) break; t -= (2 * t + Math.sin(2 * t) - Math.PI * Math.sin(b)) / c; }
  return [0.5 - 0.5 * (l / Math.PI) * Math.cos(t), 0.5 - 0.5 * Math.sin(t)];
}
