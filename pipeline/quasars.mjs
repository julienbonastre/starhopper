// The deep point layer: SDSS DR16Q, the Sloan Digital Sky Survey's sixteenth data release quasar catalogue (Lyke et
// al. 2020), about 750,000 quasars with a spectroscopic redshift, out to z of about 7. Each is placed where it is
// now: its redshift becomes a comoving distance through web/src/cosmo.js (the one cosmology in the project), its
// right ascension and declination are kept as measured. Nothing is added, smoothed or invented: the footprint of
// the survey (wedges and stripes of sky it did not observe) stays visible, because it is real.
//
// Baked (data/quasars.bin, little endian), 6 bytes a quasar, in the order of the catalogue:
//   header, 16 bytes: u32 magic 'QSO1', u32 count, f32 parsecs per distance step, u32 0
//   count x u32: right ascension in 65536ths of a turn (low half), declination as 0..65535 across -90..+90 (high half)
//   ceil(count / 2) x u32: comoving distance in steps, two to a word (the first quasar in the low half)
// Resolution: 0.0055 degrees in angle (half a megaparsec at 5 Gpc) and 0.22 Mpc in distance.
// A step is EDGE / 65535, so every distance short of the microwave background fits.
import { fetchSource, readTsv, writeOut } from './lib.mjs';
import { distanceAt, EDGE } from '../web/src/cosmo.js';

export const QUASAR_SOURCES = {
  dr16q: {
    title: 'SDSS DR16Q quasar catalogue (VizieR VII/289): position and redshift',
    url: 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=VII/289/dr16q&-out=RAJ2000,DEJ2000,z&-out.max=unlimited',
    // of the rows in byte order: VizieR sends them in a different order on each request (see fetchSource)
    sha256: '5ab3e579d9b3e14694bb8f5945558a8b9b26e0849ca7cf3e758cf0087ead020b',
    file: 'dr16q.tsv', table: true, sortRows: true,
    licence: 'Public domain (SDSS data release); VizieR open licence (Etalab 2.0); cite the authors',
    credit: 'Lyke et al. 2020, ApJS 250, 8 (SDSS-IV eBOSS), via VizieR (CDS, Strasbourg)',
    home: 'https://cdsarc.cds.unistra.fr/viz-bin/cat/VII/289',
  },
};
export const STEP = EDGE / 65535;
// One catalogue row to its three 16-bit numbers, or null if it cannot be placed: a redshift that is missing, zero or
// negative (SDSS uses -1 for "none"), a position off the sky, or a distance past the microwave background.
export function quantise(ra, dec, z) {
  if (!(z > 0) || !(ra >= 0 && ra <= 360) || !(dec >= -90 && dec <= 90)) return null;
  const d = distanceAt(z) / STEP;
  if (!(d > 0) || d > 65535) return null;
  return [Math.round(ra / 360 * 65536) & 0xffff, Math.round((dec + 90) / 180 * 65535), Math.round(d)];
}
// The inverse, as the shader does it: right ascension and declination in degrees, distance in parsecs
export const unpack = (ra, dec, d) => [ra / 65536 * 360, dec / 65535 * 180 - 90, d * STEP];

export function encode(rows) {
  const n = rows.length, out = Buffer.alloc(16 + 4 * n + 4 * Math.ceil(n / 2));
  out.write('QSO1', 0, 'latin1'); out.writeUInt32LE(n, 4); out.writeFloatLE(STEP, 8);
  rows.forEach(([a, b, d], i) => { out.writeUInt32LE((a | (b << 16)) >>> 0, 16 + 4 * i); out.writeUInt16LE(d, 16 + 4 * n + 2 * i); });
  return out;
}
export async function bakeQuasars(opts) {
  const file = await fetchSource(QUASAR_SOURCES.dr16q, opts), rows = [];
  let seen = 0, dropped = 0;
  readTsv(file, (f) => { seen++; const q = quantise(parseFloat(f[0]), parseFloat(f[1]), parseFloat(f[2])); if (q) rows.push(q); else dropped++; });
  if (rows.length < 700000) throw new Error(`only ${rows.length} usable quasars of ${seen}: the download is cut short`);
  const buf = encode(rows);
  writeOut('quasars.bin', buf);
  console.log(`  quasars: ${rows.length} of ${seen} rows (${dropped} without a usable redshift), ${(buf.length / 1e6).toFixed(2)} MB`);
  return { count: rows.length, dropped, bytes: buf.length };
}
