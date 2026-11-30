// The microwave background's sky. Two layouts of the whole sky are handled here, with no GPU, so that they can be
// tested: the Mollweide picture WMAP's map is published as (Galactic coordinates, Galactic centre in the middle,
// longitude increasing to the left, north up), which the pipeline reads; and the six faces of a cube about the Sun
// in the map's own (equatorial) axes, which the pipeline writes and the renderer samples. A cube has no pole and no
// seam: every direction on the sky is an ordinary point of it.
const D = Math.PI / 180;
const eq = (ra, dec) => [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)];
// Galactic axes in J2000 equatorial coordinates: x toward the Galactic centre, z toward the north Galactic pole
export const GZ = eq(192.85948, 27.12825);
const gc = eq(266.40499, -28.93617), k = gc[0] * GZ[0] + gc[1] * GZ[1] + gc[2] * GZ[2];
const gx0 = gc.map((v, i) => v - k * GZ[i]), gl = Math.hypot(...gx0);
export const GX = gx0.map((v) => v / gl);
export const GY = [GZ[1] * GX[2] - GZ[2] * GX[1], GZ[2] * GX[0] - GZ[0] * GX[2], GZ[0] * GX[1] - GZ[1] * GX[0]];
// a unit vector given in equatorial coordinates, in Galactic ones
export const toGalactic = (d) => [d[0] * GX[0] + d[1] * GX[1] + d[2] * GX[2], d[0] * GY[0] + d[1] * GY[1] + d[2] * GY[2], d[0] * GZ[0] + d[1] * GZ[1] + d[2] * GZ[2]];
// Galactic longitude and latitude (radians) of a unit vector given in equatorial coordinates
export function galactic(d) {
  const [x, y, z] = toGalactic(d);
  return [Math.atan2(y, x), Math.asin(Math.max(-1, Math.min(1, z)))];
}
// Mollweide's auxiliary angle t, which solves 2t + sin 2t = pi sin(b), from z = sin(b) and r2 = cos(b) squared.
// The equation is flat at the poles (t runs as the cube root of the distance from them), where Newton's method
// started from t = b crawls and a few steps of it leave a hole and a pinch. So it is solved for e = pi/2 - |t|
// instead, 2e - sin 2e = pi (1 - |sin b|), starting from the first term of its series, 4 e^3 / 3: an ordinary root,
// found to machine precision in a handful of steps all the way to the pole.
export function auxAngle(z, r2 = 1 - z * z) {
  const T = Math.PI * Math.max(r2, 0) / (1 + Math.abs(z));           // pi (1 - |sin b|), with nothing cancelling
  let e = Math.cbrt(0.75 * T);
  if (e > 1e-3) for (let i = 0; i < 30; i++) { const s = Math.sin(e), de = (2 * e - Math.sin(2 * e) - T) / (4 * s * s); e -= de; if (Math.abs(de) < 1e-15) break; }
  return (z < 0 ? -1 : 1) * (Math.PI / 2 - e);
}
// Mollweide: u, v in 0..1 across a picture the oval just fills
export function mollweide(l, b) {
  const c = Math.cos(b), t = auxAngle(Math.sin(b), c * c);
  return [0.5 - 0.5 * (l / Math.PI) * Math.cos(t), 0.5 - 0.5 * Math.sin(t)];
}
// The cube, by the graphics card's own rule (faces in the order +x, -x, +y, -y, +z, -z; u to the right and v down
// each face's picture). cubeDir: the direction through the point (u, v) of a face. cubeFace: the face a direction
// falls on, and where.
export function cubeDir(face, u, v) {
  const s = 2 * u - 1, t = 2 * v - 1;
  return [[1, -t, -s], [-1, -t, s], [s, 1, t], [s, -1, -t], [s, -t, 1], [-s, -t, -1]][face];
}
export function cubeFace(d) {
  const ax = Math.abs(d[0]), ay = Math.abs(d[1]), az = Math.abs(d[2]);
  let face, s, t, m;
  if (ax >= ay && ax >= az) { m = ax; if (d[0] > 0) { face = 0; s = -d[2]; t = -d[1]; } else { face = 1; s = d[2]; t = -d[1]; } }
  else if (ay >= az) { m = ay; if (d[1] > 0) { face = 2; s = d[0]; t = d[2]; } else { face = 3; s = d[0]; t = -d[2]; } }
  else { m = az; if (d[2] > 0) { face = 4; s = d[0]; t = -d[1]; } else { face = 5; s = -d[0]; t = -d[1]; } }
  return [face, 0.5 * (s / m + 1), 0.5 * (t / m + 1)];
}
