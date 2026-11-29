// Leaving out what is off screen, before it reaches the GPU. A sprite that is off screen is thrown away by its vertex
// shader, but only after the shader has run for each of its four corners; hundreds of thousands of them cost a phone's
// GPU real time whatever the resolution. Tested in tests/cull.test.mjs: nothing that is on screen may be left out.

// Is any part of a box in view? The box is given by its centre relative to the camera and its half-sizes along the
// world axes; f, r and u are the camera's forward, right and up; tx and ty are the tangents of the half-angles of the
// view, already widened by how far a sprite reaches past its own point. The view is the four planes through the camera
// along its sides: a box wholly outside one of them, or wholly behind the camera, is out. (A box can be outside the
// view and outside none of the planes: it is then kept, which costs a little and never loses anything.)
export function boxInView(cx, cy, cz, hx, hy, hz, f, r, u, tx, ty) {
  const z = cx * f[0] + cy * f[1] + cz * f[2];
  if (z + hx * Math.abs(f[0]) + hy * Math.abs(f[1]) + hz * Math.abs(f[2]) < 0) return false;
  const x = cx * r[0] + cy * r[1] + cz * r[2], y = cx * u[0] + cy * u[1] + cz * u[2];
  if (tx * z - x < -(hx * Math.abs(tx * f[0] - r[0]) + hy * Math.abs(tx * f[1] - r[1]) + hz * Math.abs(tx * f[2] - r[2]))) return false;
  if (tx * z + x < -(hx * Math.abs(tx * f[0] + r[0]) + hy * Math.abs(tx * f[1] + r[1]) + hz * Math.abs(tx * f[2] + r[2]))) return false;
  if (ty * z - y < -(hx * Math.abs(ty * f[0] - u[0]) + hy * Math.abs(ty * f[1] - u[1]) + hz * Math.abs(ty * f[2] - u[2]))) return false;
  return ty * z + y >= -(hx * Math.abs(ty * f[0] + u[0]) + hy * Math.abs(ty * f[1] + u[1]) + hz * Math.abs(ty * f[2] + u[2]));
}

// The instanced lattices (fill stars, galaxies beyond the survey): n cells a side around the camera, per instances to a
// cell, x fastest, then y, then z; cell k along an axis spans (k - n/2 - frac) to (k - n/2 - frac + 1) cell sizes from
// the camera, and the shaders fade the outermost layer (k = 0) to nothing. Only the part in view is drawn: the lattice
// is taken a row at a time (a line of cells along x), rows out of view are left out, and rows that follow one another
// go in one draw (first instance and count), so a frame makes at most a few dozen draws for each lattice. Returns
// the number of instances submitted.
export function drawLattice(pass, n, per, size, fx, fy, fz, f, r, u, tx, ty) {
  const hx = n * size * 0.5, h = size * 0.5, cx = -fx * size;
  let start = -1, drawn = 0;
  for (let kz = 1, row = n; kz <= n; kz++) {
    const cz = (kz - n / 2 + 0.5 - fz) * size;
    for (let ky = 0; ky < n; ky++, row++) {
      if (kz < n && ky > 0 && boxInView(cx, (ky - n / 2 + 0.5 - fy) * size, cz, hx, h, h, f, r, u, tx, ty)) { if (start < 0) start = row; }
      else if (start >= 0) { pass.draw(4, (row - start) * n * per, 0, start * n * per); drawn += (row - start) * n * per; start = -1; }
    }
  }
  return drawn;
}

// Tiles of points are stored brightest first, and a tile is drawn as a prefix of itself. Which prefix was only ever
// bounded by the tile's distance, and a tile the camera is in or beside has none: it went to the GPU whole, though from
// the Earth nine in ten of its stars are too faint to draw and are thrown away by the vertex shader one corner at a
// time. Here the tile's points are looked at (a few tiles a frame, in turn): the prefix that ends at the last point
// bright enough to show at magnitude limit lim is all that need be drawn.
//
// The answer is kept, with a margin, for as long as it must still hold: lim is taken PREFIX_MARGIN magnitudes fainter
// than what shows now, and the answer stands while the limit has not risen past it and the camera has not come close
// enough to the nearest point left out to brighten it by the rest of the margin (prefixHolds). Otherwise the tile is
// drawn as before until it is looked at again. So the picture is the same, point for point.
export const PREFIX_MARGIN = 0.75;
// thr[b]: for a point whose brightness code (its top ten bits: steps of 0.064 magnitudes from -magOff) is b, the square
// of the distance, in grid units of step parsecs, within which it shows at magnitude lim. Each entry is for the
// brightest magnitude of its step, so no point is judged fainter than it is.
export function prefixTable(thr, lim, magOff, step) {
  for (let b = 0; b < 1024; b++) thr[b] = 10 ** (0.4 * (lim + 5 + magOff - b * 0.064)) / (step * step);
}
// a: the tile (x, y, z on the grid and a packed word whose top sixteen bits are the brightness code), n points;
// cx, cy, cz: the camera on the same grid. Returns the prefix's length; out[0] is the distance (grid units) from the
// camera to the nearest point beyond it.
export function scanPrefix(a, n, cx, cy, cz, thr, out) {
  let last = -1, near = Infinity;
  for (let k = 0, o = 0; k < n; k++, o += 4) {
    const dx = a[o] - cx, dy = a[o + 1] - cy, dz = a[o + 2] - cz, d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < thr[a[o + 3] >>> 22]) { last = k; near = Infinity; } else if (d2 < near) near = d2;
  }
  out[0] = Math.sqrt(near);
  return last + 1;
}
// Does a prefix found for limit lim still hold, now that the limit is now and the camera has moved by moved, the
// nearest point left out having been nearest away? (Coming closer by a share s of a point's distance brightens it by
// -5 log10(1 - s) magnitudes.)
export function prefixHolds(lim, now, moved, nearest) {
  return now <= lim && moved <= nearest * (1 - 10 ** ((now - lim) / 5));
}
