// The cosmic microwave background, for the wall at the edge of the map: the WMAP nine-year Internal Linear
// Combination temperature map as NASA's LAMBDA archive publishes it, a 2048 x 1024 picture in Mollweide projection
// (Galactic coordinates, the Galactic centre in the middle, longitude increasing to the left), false colour on a
// linear scale from -200 to +200 microkelvin about the mean. The bytes are kept in pipeline/snapshots.
//
// A Mollweide picture squeezes each pole into a point and cuts the sky along longitude 180, and a renderer that
// undoes the projection per pixel shows both. So the picture is laid out again here, once, onto the six faces of a
// cube about the Sun in the map's own axes: data/cmb.png, six 512 x 512 faces side by side. The picture is 255
// colours of one ramp, in order, so what is interpolated is the place on the ramp (the temperature) and the result
// is written with the same palette. Nothing is added: a face's texel is 0.22 degrees at most, the source's 0.16,
// and the map itself is smoothed to one degree.
import { readFileSync } from 'node:fs';
import { inflateSync, deflateSync } from 'node:zlib';
import { fetchSource, writeOut } from './lib.mjs';
import { toGalactic, auxAngle, cubeDir } from '../web/src/cmb-sky.js';

export const CMB_SOURCES = {
  wmap: {
    title: 'WMAP nine-year ILC temperature map, Mollweide image (2048 x 1024)',
    url: 'https://lambda.gsfc.nasa.gov/product/wmap/current/map_images/9yr_2048/ilc_9yr_temp_2048.png',
    sha256: 'b19c9906fc66c08b510e417ba3dc39dc2e68ac89d7d82892ea3c8e0f0cf86b98',
    file: 'wmap_ilc_9yr_temp_2048.png',
    licence: 'Public domain (NASA; US Government work), acknowledgement requested',
    credit: 'NASA / WMAP Science Team, via the LAMBDA archive (Bennett et al. 2013, ApJS 208, 20)',
    home: 'https://lambda.gsfc.nasa.gov/product/wmap/current/m_images.html',
  },
};
export const FACE = 512;
// width and height from a PNG's header
export const pngSize = (buf) => {
  if (buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('latin1', 12, 16) !== 'IHDR') throw new Error('not a PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
};
// ---- PNG with a palette, eight bits a pixel, not interlaced: all that is needed here
export function readPalettePng(buf) {
  const { width, height } = pngSize(buf);
  if (buf[24] !== 8 || buf[25] !== 3 || buf[28] !== 0) throw new Error('not an 8-bit palette PNG');
  let palette = null; const idat = [];
  for (let o = 8; o < buf.length;) {
    const n = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + n);
    if (type === 'PLTE') palette = Buffer.from(d); else if (type === 'IDAT') idat.push(d);
    o += 12 + n;
  }
  const raw = inflateSync(Buffer.concat(idat)), px = new Uint8Array(width * height), W = width + 1;
  for (let y = 0; y < height; y++) {
    const f = raw[y * W];
    for (let x = 0; x < width; x++) {
      const a = x ? px[y * width + x - 1] : 0, b = y ? px[(y - 1) * width + x] : 0, c = x && y ? px[(y - 1) * width + x - 1] : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * width + x] = (raw[y * W + 1 + x] + p) & 255;
    }
  }
  return { width, height, palette, px };
}
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const chunk = (type, data) => {
  const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
  let c = 0xffffffff; for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  b.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length); return b;
};
export function writePalettePng({ width, height, palette, px }) {
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 3;
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) raw.set(px.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('PLTE', Buffer.from(palette)), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
// ---- the Mollweide picture as a function of direction
// px: one value a pixel; paper: the value outside the oval. Returns the value toward a unit vector in Galactic
// coordinates. The oval is measured from the picture itself (its rows of pixels that are not paper), not assumed:
// in each row those pixels run once round the sky, from longitude +180 on the left to -180 on the right, and are
// interpolated round it, so the cut at 180 closes; rows are interpolated by the projection's height. Beyond the
// first and last rows, each a ring a fraction of a degree from its pole, the value runs to the ring's mean at the
// pole itself, which is one point and has one value.
export function mollweideSky(px, width, height, paper) {
  const first = new Int32Array(height), count = new Int32Array(height), mean = new Float64Array(height);
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, q0 = 0, q1 = 0, q2 = 0;
  for (let j = 0; j < height; j++) {
    let a = -1, b = -1, sum = 0;
    for (let x = 0; x < width; x++) if (px[j * width + x] !== paper) { if (a < 0) a = x; b = x; sum += px[j * width + x]; }
    if (a < 0) throw new Error(`row ${j} of the microwave background picture is empty: the oval does not fill it`);
    for (let x = a; x <= b; x++) if (px[j * width + x] === paper) throw new Error(`a hole in row ${j} of the microwave background picture`);
    first[j] = a; count[j] = b - a + 1; mean[j] = sum / count[j];
    // the oval: (half the row's length) squared is a parabola in the row's height; its roots are the top and bottom
    const y = j + 0.5 - height / 2, h = (count[j] / 2) ** 2;
    s0 += 1; s1 += y; s2 += y * y; s3 += y ** 3; s4 += y ** 4; q0 += h; q1 += h * y; q2 += h * y * y;
  }
  // least squares for h = A + B y + C y^2 (Cramer's rule on the normal equations)
  const det = (m) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  const d = det([s0, s1, s2, s1, s2, s3, s2, s3, s4]);
  const A = det([q0, s1, s2, q1, s2, s3, q2, s3, s4]) / d, B = det([s0, q0, s2, s1, q1, s3, s2, q2, s4]) / d, C = det([s0, s1, q0, s1, s2, q1, s2, s3, q2]) / d;
  const mid = -B / (2 * C), ry = Math.sqrt(mid * mid - A / C), cy = mid + height / 2;
  if (!(Math.abs(ry - height / 2) < 2 && Math.abs(cy - height / 2) < 2)) throw new Error(`the oval of the microwave background picture is not where it should be (centre ${cy}, half height ${ry})`);
  const row = (j, turn) => {                                // turn: 0 at longitude +180, 1 at -180
    const n = count[j], k = turn * n - 0.5, k0 = Math.floor(k), f = k - k0, o = j * width + first[j];
    return px[o + (((k0 % n) + n) % n)] * (1 - f) + px[o + ((((k0 + 1) % n) + n) % n)] * f;
  };
  const last = height - 1, capTop = Math.max(0.5 - (cy - ry), 1e-6), capBot = Math.max(cy + ry - last - 0.5, 1e-6);
  const sky = (g) => {
    const turn = 0.5 - Math.atan2(g[1], g[0]) / (2 * Math.PI), y = cy - ry * Math.sin(auxAngle(g[2], g[0] * g[0] + g[1] * g[1]));
    if (y <= 0.5) { const f = Math.max(0, 1 - (0.5 - y) / capTop); return mean[0] * (1 - f) + row(0, turn) * f; }
    if (y >= last + 0.5) { const f = Math.max(0, 1 - (y - last - 0.5) / capBot); return mean[last] * (1 - f) + row(last, turn) * f; }
    const j = Math.floor(y - 0.5), f = y - 0.5 - j;
    return row(j, turn) * (1 - f) + row(j + 1, turn) * f;
  };
  sky.oval = { cy, ry, first, count };
  return sky;
}
// ---- onto the cube: six faces of n x n side by side (+x, -x, +y, -y, +z, -z of the map's equatorial axes)
// lo, hi: the range of values that are data (the ramp), to which the result is kept
export function toCube(sky, n, lo, hi) {
  const out = new Uint8Array(6 * n * n);
  for (let face = 0; face < 6; face++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const d = cubeDir(face, (i + 0.5) / n, (j + 0.5) / n), L = Math.hypot(d[0], d[1], d[2]);
    out[j * 6 * n + face * n + i] = Math.max(lo, Math.min(hi, Math.round(sky(toGalactic([d[0] / L, d[1] / L, d[2] / L])))));
  }
  return out;
}
export async function bakeCmb(opts) {
  const src = readPalettePng(readFileSync(await fetchSource(CMB_SOURCES.wmap, opts))), { width, height, palette, px } = src;
  if (width !== 2 * height) throw new Error(`the microwave background map is ${width} x ${height}, not a 2:1 Mollweide image`);
  // the paper is white, the first colour; the rest of the palette is the ramp, cold to warm, with no jumps in it
  const paper = px[0], colours = palette.length / 3;
  if (paper !== 0 || palette[0] + palette[1] + palette[2] !== 765) throw new Error('the microwave background picture no longer has white paper as its first colour');
  for (let i = 2; i < colours; i++) if (Math.abs(palette[i * 3] - palette[i * 3 - 3]) + Math.abs(palette[i * 3 + 1] - palette[i * 3 - 2]) + Math.abs(palette[i * 3 + 2] - palette[i * 3 - 1]) > 40) throw new Error('the palette of the microwave background picture is not one smooth ramp');
  const sky = mollweideSky(px, width, height, paper);
  const buf = writePalettePng({ width: 6 * FACE, height: FACE, palette, px: toCube(sky, FACE, 1, colours - 1) });
  writeOut('cmb.png', buf);
  console.log(`  microwave background: ${width} x ${height} Mollweide (oval centred on row ${sky.oval.cy.toFixed(2)}, half height ${sky.oval.ry.toFixed(2)}) onto six ${FACE} x ${FACE} faces, ${(buf.length / 1e6).toFixed(2)} MB`);
  return { width: 6 * FACE, height: FACE, face: FACE, bytes: buf.length };
}
