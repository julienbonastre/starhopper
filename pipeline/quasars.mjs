// The deep point layer: SDSS DR16Q, the Sloan Digital Sky Survey's sixteenth data release quasar catalogue (Lyke et
// al. 2020), about 750,000 quasars with a spectroscopic redshift, out to z of about 7. Each is placed where it is
// now: its redshift becomes a comoving distance through web/src/cosmo.js (the one cosmology in the project), its
// right ascension and declination are kept as measured. Nothing is added, smoothed or invented: the footprint of
// the survey (wedges and stripes of sky it did not observe) stays visible, because it is real.
// Each also carries the catalogue's own absolute magnitude (M_i at z = 2, corrected for extinction), in half
// magnitudes, so that the layer can draw a luminous quasar brighter than a faint one.
//
// Baked (data/quasars.bin, little endian), 6 bytes a quasar, in the order of the catalogue:
//   header, 16 bytes: u32 magic 'QSO2', u32 count, f32 parsecs per distance step, u32 0
//   count x u32: right ascension in 65536ths of a turn (low half), declination as 0..65535 across -90..+90 (high half)
//   ceil(count / 2) x u32: two 16-bit numbers to a word (the first quasar in the low half), each the comoving distance
//     in steps (low 12 bits) and the magnitude code (high 4 bits)
// Resolution: 0.0055 degrees in angle (half a megaparsec at 5 Gpc) and 3.4 Mpc in distance, which is no coarser than
// the redshifts are good for (a quasar's own motion and the scatter of its emission lines move it by megaparsecs).
// A step is EDGE / 4095, so every distance short of the microwave background fits.
// The magnitude code is 0 for M_i of -21.5 or fainter and 15 for -29 or brighter, half a magnitude a step. The few
// rows (about 0.2%) without a usable magnitude get MAG_UNKNOWN, the code of the catalogue's median: an assumption.
import { fetchSource, readTsv, writeOut } from './lib.mjs';
import { distanceAt, EDGE } from '../web/src/cosmo.js';

export const QUASAR_SOURCES = {
  dr16q: {
    title: 'SDSS DR16Q quasar catalogue (VizieR VII/289): position, redshift and absolute magnitude',
    url: 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=VII/289/dr16q&-out=RAJ2000,DEJ2000,z,iMAG&-out.max=unlimited',
    // of the rows in byte order: VizieR sends them in a different order on each request (see fetchSource)
    sha256: 'ece178f296d33cd7e1fda574671b5d9feb5d9d55f0d7f072de221c90435d9fa6',
    file: 'dr16q_mag.tsv', table: true, sortRows: true,
    licence: 'Public domain (SDSS data release); VizieR open licence (Etalab 2.0); cite the authors',
    credit: 'Lyke et al. 2020, ApJS 250, 8 (SDSS-IV eBOSS), via VizieR (CDS, Strasbourg)',
    home: 'https://cdsarc.cds.unistra.fr/viz-bin/cat/VII/289',
  },
};
export const STEP = EDGE / 4095;
// absolute magnitude to its 4-bit code and back: MAG_FAINT is code 0, each step MAG_STEP brighter
export const MAG_FAINT = -21.5, MAG_STEP = 0.5, MAG_UNKNOWN = 7;
export const magCode = (m) => (m < -15 && m > -33 ? Math.max(0, Math.min(15, Math.round((MAG_FAINT - m) / MAG_STEP))) : MAG_UNKNOWN);
export const magOf = (code) => MAG_FAINT - code * MAG_STEP;
// One catalogue row to its numbers (two angles of 16 bits, a distance of 12, a magnitude code of 4), or null if it
// cannot be placed: a redshift that is missing, zero or negative (SDSS uses -1 for "none"), a position off the sky,
// or a distance past the microwave background. A missing or absurd magnitude does not drop the row (see MAG_UNKNOWN).
export function quantise(ra, dec, z, mag) {
  if (!(z > 0) || !(ra >= 0 && ra <= 360) || !(dec >= -90 && dec <= 90)) return null;
  const d = distanceAt(z) / STEP;
  if (!(d > 0) || d > 4095) return null;
  return [Math.round(ra / 360 * 65536) & 0xffff, Math.round((dec + 90) / 180 * 65535), Math.max(1, Math.round(d)), magCode(mag)];
}
// The inverse, as the shader does it: right ascension and declination in degrees, distance in parsecs
export const unpack = (ra, dec, d) => [ra / 65536 * 360, dec / 65535 * 180 - 90, d * STEP];

export function encode(rows) {
  const n = rows.length, out = Buffer.alloc(16 + 4 * n + 4 * Math.ceil(n / 2));
  out.write('QSO2', 0, 'latin1'); out.writeUInt32LE(n, 4); out.writeFloatLE(STEP, 8);
  rows.forEach(([a, b, d, m = MAG_UNKNOWN], i) => { out.writeUInt32LE((a | (b << 16)) >>> 0, 16 + 4 * i); out.writeUInt16LE(d | (m << 12), 16 + 4 * n + 2 * i); });
  return out;
}
export async function bakeQuasars(opts) {
  const file = await fetchSource(QUASAR_SOURCES.dr16q, opts), rows = [];
  let seen = 0, dropped = 0, noMag = 0;
  readTsv(file, (f) => { seen++; const m = parseFloat(f[3]), q = quantise(parseFloat(f[0]), parseFloat(f[1]), parseFloat(f[2]), m); if (!q) { dropped++; return; } rows.push(q); if (!(m < -15 && m > -33)) noMag++; });
  if (rows.length < 700000) throw new Error(`only ${rows.length} usable quasars of ${seen}: the download is cut short`);
  const buf = encode(rows);
  writeOut('quasars.bin', buf);
  console.log(`  quasars: ${rows.length} of ${seen} rows (${dropped} without a usable redshift, ${noMag} given the median magnitude), ${(buf.length / 1e6).toFixed(2)} MB`);
  return { count: rows.length, dropped, noMag, bytes: buf.length };
}
