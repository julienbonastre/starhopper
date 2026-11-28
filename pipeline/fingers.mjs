// "Fingers of god". Most survey distances are redshifts, and a redshift is distance plus the galaxy's own motion.
// Inside a cluster the members orbit at up to a thousand km/s, so their redshifts scatter by the equivalent of ten
// megaparsecs and more: a cluster a megaparsec across is drawn as a needle twenty long, pointing at the Earth. Every
// rich cluster does it, which fills a map with spokes that all point at us.
//
// The correction: find the clusters, and pull each one's members in along the line of sight until it is as deep
// as it is wide. A cluster is found as a crowded cylinder: a galaxy with more than MIN_MEMBERS others within CORE
// megaparsecs of it across the sky and DEPTH along the line of sight (less for the nearest). The most crowded are taken first, and each
// takes every galaxy not yet taken within REACH across and DEPTH along. (Linking neighbours to neighbours, the
// usual friends-of-friends, chains whole superclusters together in a survey this dense.) Positions on the sky are
// untouched, as is every galaxy outside a cluster; a cluster keeps its median distance.
//
// This moves measured galaxies, on an assumption: that a crowd which is long only along our line of sight is
// round. A foreground or background galaxy that happens to lie in a cluster's cylinder is drawn in with it.
// Returns what it did, for the manifest.

const DEG = Math.PI / 180;
export const CORE = 1.0, REACH = 1.6, DEPTH = 22, MIN_MEMBERS = 8, MIN_RATIO = 1.5;
// a cylinder 22 Mpc deep either way holds a rich cluster's whole finger; nearer than 45 Mpc it is kept to half
// the distance, or it would reach back to the Earth
const depth = (d) => Math.min(DEPTH, 0.45 * d + 2);

// gals: [{ ra, dec (degrees), d (Mpc) }]. Changes d in place on the members it moves.
export function collapseFingers(gals) {
  const n = gals.length, ux = new Float64Array(n), uy = new Float64Array(n), uz = new Float64Array(n);
  const d0 = Float64Array.from(gals, (g) => g.d);     // as catalogued: membership never sees a moved galaxy
  for (let i = 0; i < n; i++) {
    const g = gals[i], c = Math.cos(g.dec * DEG);
    ux[i] = c * Math.cos(g.ra * DEG); uy[i] = c * Math.sin(g.ra * DEG); uz[i] = Math.sin(g.dec * DEG);
  }
  // a hash of cells as wide as the cylinder is deep, so everything in a cylinder is in the same or a neighbouring cell
  const CELL = DEPTH, cells = new Map(), key = (a, b, c) => (a + 512) * 1048576 + (b + 512) * 1024 + (c + 512);
  const cx = new Int32Array(n), cy = new Int32Array(n), cz = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    cx[i] = Math.floor(ux[i] * d0[i] / CELL); cy[i] = Math.floor(uy[i] * d0[i] / CELL); cz[i] = Math.floor(uz[i] * d0[i] / CELL);
    const k = key(cx[i], cy[i], cz[i]); let a = cells.get(k); if (!a) cells.set(k, a = []); a.push(i);
  }
  // every galaxy j within `across` Mpc of i on the sky (at i's distance) and DEPTH along the line of sight
  const around = (i, across, each) => {
    const di = d0[i], lim = (across / di) ** 2, deep = depth(di);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const list = cells.get(key(cx[i] + a, cy[i] + b, cz[i] + c)); if (!list) continue;
      for (const j of list) {
        if (Math.abs(d0[j] - di) > deep) continue;
        const ang2 = 2 - 2 * (ux[i] * ux[j] + uy[i] * uy[j] + uz[i] * uz[j]);
        if (ang2 <= lim) each(j, ang2);
      }
    }
  };
  const crowd = new Int32Array(n);
  for (let i = 0; i < n; i++) around(i, CORE, () => { crowd[i]++; });
  const order = []; for (let i = 0; i < n; i++) if (crowd[i] > MIN_MEMBERS) order.push(i);
  order.sort((a, b) => crowd[b] - crowd[a] || a - b);
  const taken = new Uint8Array(n);
  let clusters = 0, moved = 0, maxShift = 0, sumShift = 0;
  for (const i of order) {
    if (taken[i]) continue;
    const m = [], a2 = [];
    around(i, REACH, (j, ang2) => { if (!taken[j]) { m.push(j); a2.push(ang2); } });
    if (m.length <= MIN_MEMBERS) continue;
    const ds = m.map((j) => d0[j]).sort((p, q) => p - q), dc = ds[ds.length >> 1];
    let across = 0, along = 0;
    for (let k = 0; k < m.length; k++) { across += dc * dc * a2[k]; along += (d0[m[k]] - dc) ** 2; }
    // across the sky there are two axes, along the line of sight one: compare one axis with one
    const sAcross = Math.sqrt(across / m.length / 2), sAlong = Math.sqrt(along / m.length);
    for (const j of m) taken[j] = 1;
    if (sAlong < MIN_RATIO * sAcross) continue;
    const f = Math.max(sAcross, 0.2) / sAlong;
    clusters++;
    for (const j of m) {
      const d1 = dc + (d0[j] - dc) * f, sh = Math.abs(d1 - d0[j]);
      gals[j].d = d1; moved++; sumShift += sh; if (sh > maxShift) maxShift = sh;
    }
  }
  return { clusters, moved, meanShiftMpc: moved ? +(sumShift / moved).toFixed(2) : 0, maxShiftMpc: +maxShift.toFixed(1) };
}
