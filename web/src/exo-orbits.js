// Where the planets of other stars are put (see exo.js for what is measured and what is made up). No GPU here, so
// that it can be tested on its own.
export const AU_PC = 1 / 206264.806, RE_PC = 6378.137 / 3.0856775814913673e13;
const J2000 = 2451545;
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; };

// The plane of a system's orbits: e1 points from the Sun to the star (so the orbit crosses our line of sight), e2
// is across it, turned about e1 by an angle taken from the star's name.
export function orbitPlane(host, out = { e1: [0, 0, 0], e2: [0, 0, 0] }) {
  const d = Math.hypot(host[1], host[2], host[3]) || 1, e1 = [host[1] / d, host[2] / d, host[3] / d];
  let n0 = Math.abs(e1[2]) < 0.9 ? [e1[1], -e1[0], 0] : [0, e1[2], -e1[1]];
  const l = Math.hypot(...n0); n0 = n0.map((v) => v / l);
  const n1 = [e1[1] * n0[2] - e1[2] * n0[1], e1[2] * n0[0] - e1[0] * n0[2], e1[0] * n0[1] - e1[1] * n0[0]];
  const w = hash(host[0]) * 6.283185307, c = Math.cos(w), s = Math.sin(w);
  out.e1 = e1; out.e2 = [n0[0] * c + n1[0] * s, n0[1] * c + n1[1] * s, n0[2] * c + n1[2] * s];
  return out;
}
// A planet's orbit radius (AU): as measured, else from its period by Kepler's third law around a star of the
// Sun's mass (a rough stand-in), else unknown (null).
export const orbitAU = (p) => (p[2] !== null ? p[2] : p[1] !== null ? Math.pow(p[1] / 365.25, 2 / 3) : null);
// Where a planet is at Julian date jd, in parsecs from the Sun; null if nothing says how far it is from its star.
export function planetPos(host, plane, p, jd, out = [0, 0, 0]) {
  const a = orbitAU(p); if (a === null) return null;
  const ph = hash(p[0]) * 6.283185307 + (p[1] ? 6.283185307 * (jd - J2000) / p[1] : 0), c = Math.cos(ph) * a * AU_PC, s = Math.sin(ph) * a * AU_PC;
  for (let k = 0; k < 3; k++) out[k] = host[1 + k] + plane.e1[k] * c + plane.e2[k] * s;
  return out;
}
