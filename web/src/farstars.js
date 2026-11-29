// Far stars: the pure parts (no GPU). A galaxy's glow seen from inside is the light of stars too far and too many to
// list. A sparse sample of that light is drawn as points that have a place in space: they sit in the host galaxy's
// own frame, on lattices of hashed cells, one lattice per distance shell. They are procedural stand-ins, not
// catalogued stars, and each is far brighter than any single star at its distance would be on this exposure.
// The shader in galaxies.js is built from these same numbers; tests/farstars.test.mjs checks them.

// Shells. Shell k holds stand-ins seen between INNER0 and REACH times T1[k] galaxy radii from the camera. At T1[k]
// one of unit luminosity shows at PEAK; nearer it brightens as 1/d^2 up to a soft ceiling, then dissolves (a stand-in
// is a crowd of stars, and close by the fill stars take over); farther it fades as 1/d^2 and is gone by the reach.
// Neighbouring shells overlap, so every distance has stars of two shells.
export const SHELLS = 5, T1 = Array.from({ length: SHELLS }, (_, k) => 0.12 * 2 ** k);
export const REACH = 1.25, INNER0 = 0.35, INNER1 = 0.6, FADE = 0.85;  // of T1: gone beyond / nearer than; full between INNER1 and FADE * REACH
export const CELLS = 12;                                             // cells to T1, across the disc's plane
export const PEAK = 0.02, CEIL = 0.045, LUM0 = 0.5, LUM1 = 3.0;      // display peak at T1; ceiling; luminosity range
export const GLOW0 = 0.45, GLOW1 = 1.4, GLOWAT = 0.07;               // times this, by the glow behind it: GLOW0 over dark sky to GLOW0 + GLOW1 where the glow reaches GLOWAT
export const SIGMA = 0.8;        // sprite sigma in CSS pixels: soft, so a faint one never lands in a single pixel
// Stand-ins per steradian of shell k, within its reach, where the stars are as dense as round the Sun (for a view
// 1080 CSS pixels tall), were there candidates enough. It grows with the shell's distance, as the light in a
// steradian of the shell does. There are not candidates enough: a cell holds PER_MAX of them (each is a run of the
// compute shader whether it becomes a star or not), which is used up at a half to two thirds of the Sun's
// neighbourhood's density. Below that (above and below the disc's dust, and toward its rim: most of what an
// observer in the disc sees) the field thins with the galaxy's light; above it every candidate is a star and the
// field is as dense as it gets. All told the stand-ins add about one part in a hundred to the band's light.
export const PER_SR = 69000, PER_MAX = 32;
export const perSr = (k) => PER_SR * T1[k];
export const EDGE = 1.7;         // the galaxy model ends here (radii)

// One stand-in's luminosity from a uniform random number: most are faint, a few several times brighter.
export const lum = (u) => LUM0 + LUM1 * u * u * u * u;
// Its peak on the display at distance t (galaxy radii) in shell k, before dust. Smooth in t, zero at both ends of
// the shell: a star never pops in or out, it brightens or fades.
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const shellWeight = (k, t) => (1 - sm(FADE * REACH, REACH, t / T1[k])) * sm(INNER0, INNER1, t / T1[k]);
export function peak(k, t, u) {
  const x = T1[k] / t, p = PEAK * lum(u) * x * x;
  return p / Math.sqrt(1 + (p / CEIL) ** 2) * shellWeight(k, t);
}

// The hash that places the stars (pcg3d, Jarzynski and Olano 2020), as the shader computes it. A star is named by
// its cell in the galaxy's frame, its number within the cell and its shell: nothing about the camera goes in, so it
// is the same star in every frame and from every side.
export function pcg3(x, y, z) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0; y = (Math.imul(y, 1664525) + 1013904223) >>> 0; z = (Math.imul(z, 1664525) + 1013904223) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0; y = (y + Math.imul(z, x)) >>> 0; z = (z + Math.imul(x, y)) >>> 0;
  x ^= x >>> 16; y ^= y >>> 16; z ^= z >>> 16;
  x = (x + Math.imul(y, z)) >>> 0; y = (y + Math.imul(z, x)) >>> 0; z = (z + Math.imul(x, y)) >>> 0;
  return [x, y, z];
}
export const starHash = (cx, cy, cz, n, k) => pcg3((cx + k * 7919) >>> 0, (cy + k * 104729) >>> 0, (Math.imul(cz, 64) + n) >>> 0);

// Height above the disc. A disc's stars lie in a thin layer, so the lattice's layers are thin near the mid-plane and
// thick far from it: layer coordinate w in -1..1 maps to height zmax * warp(w), and candidates crowd where the stars
// are (the chance of keeping one is weighed by the layer's thickness, so the stars themselves are placed without
// bias). c is the thickness at the mid-plane relative to even layers; 1 is no warp (a spheroid).
export const warp = (w, c) => w * (c + (1 - c) * w * w * w * w);
export const warpD = (w, c) => c + 5 * (1 - c) * w * w * w * w;
export function unwarp(z, c) {
  let lo = -1, hi = 1;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (warp(m, c) < z) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
// Layers of shell k through the slab: thin enough at the mid-plane to be about a cell deep there
export const layers = (k, zmax, c) => Math.max(4, Math.min(48, Math.ceil(2 * zmax * c * CELLS / T1[k])));

// The box of cells of shell k worth drawing: the cells that the part of the shell in view touches. That part is the
// view's pyramid between the shell's inner and outer distance; its extent along each of the galaxy's axes is found
// from a 7 x 7 fan of rays across the view (plus the axis itself where it points into the view).
//   cq          camera in the galaxy's frame, in galaxy radii (z along the disc's normal)
//   r, u, f     the camera's right, up and forward in that frame (unit vectors)
//   tx, ty      tangents of the half field of view, across and up (a little generous)
//   zmax, c     half-thickness of the slab that holds the galaxy's stars, and the warp (see above)
// outI: Int32Array(6) (first cell, then cells along each axis); outF: Float32Array(2) (the camera, in cells from the
// box's first corner, in the plane). Returns the number of cells (0 when none can be seen).
const FAN = 7;
export function shellBox(k, cq, r, u, f, tx, ty, zmax, c, outI, outF) {
  const t0 = INNER0 * T1[k], t1 = REACH * T1[k], s = T1[k] / CELLS, nz = layers(k, zmax, c);
  let n = 1;
  for (let a = 0; a < 3; a++) {
    // the range of this component over the view's directions
    let dmin = 1, dmax = -1;
    for (let j = 0; j < FAN; j++) for (let i = 0; i < FAN; i++) {
      const x = (2 * i / (FAN - 1) - 1) * tx, y = (2 * j / (FAN - 1) - 1) * ty;
      const d = (f[a] + x * r[a] + y * u[a]) / Math.sqrt(1 + x * x + y * y);
      if (d < dmin) dmin = d; if (d > dmax) dmax = d;
    }
    // the axis itself, if it is inside the view (the fan can straddle it)
    if (Math.abs(r[a] / f[a]) <= tx && Math.abs(u[a] / f[a]) <= ty) { if (f[a] > 0) dmax = 1; else dmin = -1; }
    dmin = Math.max(-1, dmin - 0.03); dmax = Math.min(1, dmax + 0.03);       // the fan is coarse: a margin
    let lo = cq[a] + (dmin < 0 ? t1 : t0) * dmin, hi = cq[a] + (dmax > 0 ? t1 : t0) * dmax;
    let i0, i1;
    if (a < 2) { lo = Math.max(lo, -EDGE); hi = Math.min(hi, EDGE); if (hi <= lo) return 0; i0 = Math.floor(lo / s); i1 = Math.floor(hi / s); outF[a] = cq[a] / s - i0; }
    else {
      if (lo >= zmax || hi <= -zmax) return 0;
      i0 = Math.max(0, Math.floor((unwarp(Math.max(-1, lo / zmax), c) + 1) * nz / 2)); i1 = Math.min(nz - 1, Math.floor((unwarp(Math.min(1, hi / zmax), c) + 1) * nz / 2));
    }
    outI[a] = i0; outI[3 + a] = i1 - i0 + 1;
    n *= i1 - i0 + 1;
  }
  return n;
}
// The chance that a candidate at the mid-plane is kept, per unit of star density there (relative to the Sun's
// neighbourhood); the shader multiplies it by warpD at the candidate's own layer. dens thins the field for small
// screens and lower detail levels; per is the number of candidates in a cell.
export function keepPerRho(k, zmax, c, per, dens) {
  const reach = REACH * T1[k], s = T1[k] / CELLS, nu = 3 * perSr(k) * dens / reach ** 3;   // stars per cubic radius at unit density
  return nu * s * s * zmax * 2 / layers(k, zmax, c) / per;
}
// Candidates in a cell: PER_MAX, fewer where the field is thinned (never more than the hash's six bits can number)
export const candidates = (dens) => Math.max(1, Math.min(PER_MAX, Math.ceil(PER_MAX * dens)));

// Dust in front of a star. The volume pass gives, for the star's pixel, `wall`: one over the distance at which the
// dust along that ray reaches optical depth 1 (or, where it never does, the depth reached over the ray's length
// tEnd). The star's own optical depth is that, scaled by the model's smooth dust layer (density falling as
// exp(-|z| / hd) from the mid-plane and exp(-r / hr) outward) summed to the star against the same sum to the wall.
// The sum is taken in PIECES pieces, each exact across the layer. ro, rd: the ray in the galaxy's frame; t: the star.
export const PIECES = 6;
export function dustColumn(ro, rd, a, b, hd, hr) {
  const I = (z) => Math.sign(z) * hd * (1 - Math.exp(-Math.abs(z) / hd));      // integral of exp(-|z| / hd)
  let sum = 0;
  for (let i = 0; i < PIECES; i++) {
    const s0 = a + (b - a) * i / PIECES, s1 = a + (b - a) * (i + 1) / PIECES, m = (s0 + s1) / 2;
    const r = Math.hypot(ro[0] + rd[0] * m, ro[1] + rd[1] * m), z0 = ro[2] + rd[2] * s0, z1 = ro[2] + rd[2] * s1;
    sum += Math.exp(-r / hr) * (Math.abs(rd[2]) > 1e-4 ? (I(z1) - I(z0)) / rd[2] : Math.exp(-Math.abs(z0) / hd) * (s1 - s0));
  }
  return sum;
}
export function dustTau(ro, rd, t, tEnd, wall, hd, hr) {
  if (wall <= 1e-5) return 0;
  return Math.min(1, tEnd * wall) * dustColumn(ro, rd, 0, Math.min(t, tEnd), hd, hr) / Math.max(dustColumn(ro, rd, 0, Math.min(1 / wall, tEnd), hd, hr), 1e-12);
}
