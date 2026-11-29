// How far is how long ago. A flat Lambda-CDM universe with the Planck 2018 parameters (H0 = 67.4 km/s/Mpc, matter
// 0.315, radiation with three light neutrinos 9.2e-5): for a redshift z, the comoving distance (where the thing is
// now, which is what this map plots) and the look-back time (how long its light has been on the way). Tabulated
// once against ln(1 + z) and interpolated both ways.
const H0 = 67.4, OM = 0.315, OR = 9.2e-5, OL = 1 - OM - OR, C = 299792.458;
const N = 2048, UMAX = Math.log(1 + 1500), DU = UMAX / N;
const E = (u) => { const a = Math.exp(u); return Math.sqrt(OR * a ** 4 + OM * a ** 3 + OL); };
const dc = new Float64Array(N + 1), tl = new Float64Array(N + 1);       // parsecs; billions of years
for (let i = 1; i <= N; i++) {
  const u0 = (i - 1) * DU, u1 = i * DU, um = 0.5 * (u0 + u1);            // Simpson's rule on each step
  dc[i] = dc[i - 1] + (Math.exp(u0) / E(u0) + 4 * Math.exp(um) / E(um) + Math.exp(u1) / E(u1)) * DU / 6 * (C / H0) * 1e6;
  tl[i] = tl[i - 1] + (1 / E(u0) + 4 / E(um) + 1 / E(u1)) * DU / 6 * (977.79 / H0);
}
const at = (table, u) => { const x = Math.min(Math.max(u / DU, 0), N - 1e-9), i = Math.floor(x); return table[i] + (table[i + 1] - table[i]) * (x - i); };
export const distanceAt = (z) => at(dc, Math.log(1 + z));               // comoving, parsecs
export const lookback = (z) => at(tl, Math.log(1 + z));                  // billions of years
export function redshiftAt(pc) {                                         // of something at this comoving distance
  if (pc <= 0) return 0;
  let lo = 0, hi = N; if (pc >= dc[N]) return Math.exp(UMAX) - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (dc[m] < pc) lo = m; else hi = m; }
  return Math.exp((lo + (pc - dc[lo]) / (dc[hi] - dc[lo])) * DU) - 1;
}
// The microwave background was released at z = 1089: the farthest light there is, and the map's wall.
export const EDGE = distanceAt(1089);
// The first galaxies: none is known beyond a redshift of about 14, and the fill stops by 12.5.
export const Z_FIRST = 12.5;
