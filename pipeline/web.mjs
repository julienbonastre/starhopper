// The cosmic web as a density field: the survey's galaxies as a grid of density, for the renderer to march through
// as a faint glow (web/src/web.js).
//
// Each galaxy is spread over its own neighbourhood: a Gaussian whose width is a share of the distance to its
// NEIGHBOUR-th nearest galaxy. Where galaxies crowd (a cluster, a group, a strand) the neighbours are close, the
// Gaussians are narrow and the light stays on the strand; a galaxy on its own is spread wide and thin, falls under
// the renderer's cut-off, and leaves no blob. Nothing is put where there are no galaxies, and the field is no finer
// than the galaxies are: a Gaussian is never narrower than the grid can hold, and past a megaparsec or two it is as
// wide as the gaps between the galaxies it was made from.
//
// (Before this, every galaxy was blurred by the same one to three cells whatever its surroundings. The field's
// blobs came out 8 to 11 Mpc wide, three or four times wider than the strands the galaxies themselves trace, and
// since the survey's thinning with distance is made up for by weighting each far galaxy up to forty times, a lone
// far galaxy became a bright round blob.)
export const WEB_N = 256, WEB_HALF = 272e6;   // cells of 2.1 Mpc over +-272 Mpc
export const NEIGHBOUR = 4;                   // a galaxy's width comes from its 4th nearest neighbour ...
export const SHARE = 0.45;                    // ... a Gaussian sigma of 0.45 of that distance,
export const MIN_CELLS = 0.5;                 // shared among the eight cells around it where that is under half a cell (the grid's limit),
export const MAX_PC = 3.2e6;                  // and never more than 3.2 Mpc: wider says nothing the points do not
export const TOP = 100;                       // the grid holds densities up to this many times the survey's mean
export const WEIGHT_MAX = 40;                 // the most one galaxy can stand for, where the survey is thinnest

// The distance from each point to its k-th nearest neighbour (same units as the positions), by a hash of cells.
// reach: the cell size, and so the scale of the search; a point with fewer than k others within six cells gets Infinity.
export function neighbourDistance(x, y, z, k, reach) {
  const n = x.length, cells = new Map(), key = (a, b, c) => ((a + 512) * 1024 + (b + 512)) * 1024 + (c + 512);
  const cx = new Int32Array(n), cy = new Int32Array(n), cz = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    cx[i] = Math.floor(x[i] / reach); cy[i] = Math.floor(y[i] / reach); cz[i] = Math.floor(z[i] / reach);
    const h = key(cx[i], cy[i], cz[i]); let a = cells.get(h); if (!a) cells.set(h, a = []); a.push(i);
  }
  const out = new Float64Array(n), best = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    best.fill(Infinity);
    // shell by shell of cells: once the k-th best is nearer than the shells already searched reach, it is the answer
    for (let ring = 0; ring <= 6; ring++) {
      for (let a = -ring; a <= ring; a++) for (let b = -ring; b <= ring; b++) for (let c = -ring; c <= ring; c++) {
        if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) !== ring) continue;
        const list = cells.get(key(cx[i] + a, cy[i] + b, cz[i] + c)); if (!list) continue;
        for (const j of list) {
          if (j === i) continue;
          const d2 = (x[j] - x[i]) ** 2 + (y[j] - y[i]) ** 2 + (z[j] - z[i]) ** 2;
          if (d2 < best[k - 1]) { let m = k - 1; while (m > 0 && best[m - 1] > d2) { best[m] = best[m - 1]; m--; } best[m] = d2; }
        }
      }
      if (Math.sqrt(best[k - 1]) <= ring * reach) break;
    }
    out[i] = Math.sqrt(best[k - 1]);
  }
  return out;
}

// x, y, z: positions in parsecs; w: what each point counts for (0: left out of the grid, but still a neighbour).
// Returns the density as a Float32Array of n^3 cells over +-half (sum of the cells = sum of the weights that
// landed inside), and how many points went in at the grid's limit.
export function webGrid(x, y, z, w, { n = WEB_N, half = WEB_HALF } = {}) {
  const cell = (2 * half) / n, grid = new Float32Array(n * n * n);
  const dk = neighbourDistance(x, y, z, NEIGHBOUR, 8e6);
  const wx = new Float64Array(64), wy = new Float64Array(64), wz = new Float64Array(64), ws = [wx, wy, wz], f = [0, 0, 0], c0 = [0, 0, 0];
  let tight = 0, placed = 0;
  for (let i = 0; i < x.length; i++) {
    if (!(w[i] > 0)) continue;
    f[0] = (x[i] + half) / cell - 0.5; f[1] = (y[i] + half) / cell - 0.5; f[2] = (z[i] + half) / cell - 0.5;
    const s = Math.min(MAX_PC, SHARE * dk[i]) / cell;
    placed++;
    if (s < MIN_CELLS) {
      // the grid's limit: shared among the eight cells around it, by how near each is
      tight++;
      const ix = Math.floor(f[0]), iy = Math.floor(f[1]), iz = Math.floor(f[2]), tx = f[0] - ix, ty = f[1] - iy, tz = f[2] - iz;
      for (let c = 0; c < 8; c++) {
        const X = ix + (c & 1), Y = iy + ((c >> 1) & 1), Z = iz + (c >> 2);
        if (X < 0 || Y < 0 || Z < 0 || X >= n || Y >= n || Z >= n) continue;
        grid[(Z * n + Y) * n + X] += w[i] * (c & 1 ? tx : 1 - tx) * ((c >> 1) & 1 ? ty : 1 - ty) * (c >> 2 ? tz : 1 - tz);
      }
      continue;
    }
    // a Gaussian, cut at 2.6 sigma and made to sum to the galaxy's weight whatever the cut and the cells lose
    const R = Math.ceil(2.6 * s), m = 2 * R + 1;
    for (let a = 0; a < 3; a++) {
      c0[a] = Math.round(f[a]) - R; let sum = 0;
      for (let j = 0; j < m; j++) { const u = (c0[a] + j - f[a]) / s; ws[a][j] = Math.exp(-0.5 * u * u); sum += ws[a][j]; }
      for (let j = 0; j < m; j++) ws[a][j] /= sum;
    }
    for (let k = 0; k < m; k++) {
      const Z = c0[2] + k; if (Z < 0 || Z >= n) continue;
      for (let j = 0; j < m; j++) {
        const Y = c0[1] + j; if (Y < 0 || Y >= n) continue;
        const wyz = w[i] * wz[k] * wy[j], row = (Z * n + Y) * n;
        for (let q = 0; q < m; q++) { const X = c0[0] + q; if (X >= 0 && X < n) grid[row + X] += wyz * wx[q]; }
      }
    }
  }
  return { grid, tight, placed };
}

// The grid as bytes: the square root of the density over TOP times the mean (the mean inside the well-covered
// middle of the survey, 0.8 of the way out), so the renderer's cut-off sits at a known multiple of the mean
// whatever the catalogue: floor (1 / TOP) is the mean, in the units the renderer gets back by squaring.
export function packWeb(grid, n = WEB_N) {
  let sum = 0, cnt = 0;
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2, z + 0.5 - n / 2) > 0.8 * n / 2) continue;
    sum += grid[(z * n + y) * n + x]; cnt++;
  }
  const mean = sum / cnt, top = TOP * mean, bytes = new Uint8Array(grid.length);
  for (let i = 0; i < grid.length; i++) bytes[i] = Math.round(255 * Math.sqrt(Math.min(1, grid[i] / top)));
  return { bytes, mean, floor: 1 / TOP };
}

// The survey's galaxies to the grid. gals: [{ ra, dec (degrees), d (Mpc) }], xyz: (ra, dec, parsecs) -> [x, y, z].
// Each is weighted by how incomplete the survey is at its distance (so that far structure is not fainter merely
// because fewer of its galaxies were catalogued): the count in its 10 Mpc shell against the densest of the shells
// from 20 to 50 Mpc, up to WEIGHT_MAX. The weight fades out over the last tenth of the grid's reach.
export function bakeWeb(gals, xyz) {
  const SH = 10, shells = new Float64Array(Math.ceil(WEB_HALF / 1e6 / SH));
  for (const g of gals) { const k = Math.floor(g.d / SH); if (k < shells.length) shells[k]++; }
  const dens = Array.from(shells, (c, k) => c / (((k + 1) ** 3 - k ** 3) * SH ** 3)), ref = Math.max(dens[2], dens[3], dens[4]);
  const n = gals.length, x = new Float64Array(n), y = new Float64Array(n), z = new Float64Array(n), w = new Float64Array(n);
  gals.forEach((g, i) => {
    const d = g.d * 1e6, k = Math.floor(g.d / SH);
    [x[i], y[i], z[i]] = xyz(g.ra, g.dec, d);
    if (k < shells.length && d >= 3e6) w[i] = Math.min(WEIGHT_MAX, ref / Math.max(dens[k], ref / WEIGHT_MAX)) * (1 - Math.min(1, Math.max(0, (d - 0.88 * WEB_HALF) / (0.1 * WEB_HALF))));
  });
  const { grid, tight, placed } = webGrid(x, y, z, w);
  return { ...packWeb(grid), tight, placed };
}
