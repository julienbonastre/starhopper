// Black holes with a measured mass and place, as a marker layer: data/black-holes.json =
//   { holes: [[name, x, y, z, mass, massLow, massHigh, companion, found, ref, period, distance, group, alias], ...] }
// in J2000 equatorial parsecs, nearest first. mass in solar masses (massLow..massHigh as the source quotes them);
// period is the orbital period in days or null; distance in parsecs; group is 'gaia' (the confirmed dormant black
// holes of Gaia DR4) or 'known' (a few famous others); alias is a comma-separated list of other names or ''.
//
// Gaia DR4 (released 2026-12-02): the archive table gaiadr4.bh_two_body_orbit holds 126 rows, 26 of them with
// confidence_level 1 and a name (Gaia-BH1 .. Gaia-BH26: BH1-3 from DR3 and the pre-release, 23 new). The other 100 are
// candidates (confidence 2 and 3) and are not used. The distance is 1/parallax: the table also carries a tentative
// parallax zero-point (about -0.05 mas) that is not applied, which would move the faintest ones (a parallax near 0.3
// mas) by up to about 15 per cent. A black hole makes no light, so nothing here is a picture of one: it is a place.
// The pin: the TAP query is fixed (explicit columns, a total order), the bytes kept in pipeline/snapshots.
import { fetchSource, readCsv, writeOut, eq2xyz } from './lib.mjs';

const Q = 'select gaia_black_hole_name,source_id,ra,dec,parallax,parallax_error,period,m1,m2,m2_lower,m2_upper,m1_ref,phot_g_mean_mag,bp_rp,solution_type,notes from gaiadr4.bh_two_body_orbit where confidence_level=1 order by gaia_black_hole_name';
export const BH_SOURCES = {
  gaia: {
    title: 'Gaia DR4 dormant black holes in binaries, confirmed (table gaiadr4.bh_two_body_orbit, confidence level 1; snapshot of 2026-12-04)',
    url: 'https://gea.esac.esa.int/tap-server/tap/sync?REQUEST=doQuery&LANG=ADQL&FORMAT=csv&QUERY=' + encodeURIComponent(Q),
    sha256: 'a01406fa405850512ebc58fc78cf6acc2e93ad9c37c418ad5b5fd04f43ab419d',
    file: 'gaia_dr4_confirmed_black_holes.csv',
    licence: 'CC BY-SA 3.0 IGO',
    credit: 'ESA/Gaia/DPAC. Gaia Collaboration, T. Mazeh et al., Gaia Data Release 4: Dormant black holes discovered in binaries (A&A, 2026)',
    home: 'https://www.cosmos.esa.int/web/gaia/dr4-black-holes',
  },
  famous: {
    title: 'Four well-known black holes (Sagittarius A*, Cygnus X-1, V404 Cygni, A0620-00), compiled by hand from the papers named in each row',
    url: 'https://github.com/julienbonastre/starhopper/blob/main/pipeline/snapshots/famous_black_holes.csv',
    sha256: 'e85632a463d80d5185e22e3bb37a7ee9efc9d70fce984de86e840ab196a1556d',
    file: 'famous_black_holes.csv',
    licence: 'Measured values from published papers (facts); positions from SIMBAD',
    credit: 'GRAVITY Collaboration 2019; Miller-Jones et al. 2021, 2009; Khargharia et al. 2010; Cantrell et al. 2010; SIMBAD, CDS Strasbourg',
    home: 'https://simbad.cds.unistra.fr/simbad/',
  },
};

// Where the first paper on the first three is; the DR4 table says so in its notes.
const FIRST = {
  'Gaia BH1': 'first reported by El-Badry et al. 2023, MNRAS 518, 1057',
  'Gaia BH2': 'first reported by El-Badry et al. 2023, MNRAS 521, 4323',
  'Gaia BH3': 'first reported by Gaia Collaboration, Panuzzo et al. 2024, A&A 686, L2 (33 solar masses there, 31 in DR4)',
};
const FOUND = {
  Orbital: 'Found from the wobble of its companion across the sky (Gaia astrometry)',
  AstroSpectroSB1: 'Found from the wobble of its companion across the sky (Gaia astrometry), with the companion’s velocities from Gaia spectra',
  SB1: 'Found from the Doppler shift of its companion’s light as they orbit (Gaia spectra)',
};

export function companion(f, c) {
  const note = f[c.notes], m1 = +f[c.m1];
  if (/white dwarf/i.test(note)) return 'A white dwarf';
  if (/sdB/.test(note)) return 'A hot subdwarf (sdB) star';
  if (/long period variable/i.test(note)) return 'A red giant, a long-period variable';
  const sun = m1 >= 0.8 && m1 <= 1.3 ? 'A Sun-like star' : 'A star';
  return `${sun} of about ${m1.toFixed(2).replace(/\.?0+$/, '')} solar masses`;
}

export async function bakeBlackHoles(opts) {
  const holes = [];
  const r = (v) => +v.toPrecision(8), sig = (s, n) => +(+s).toPrecision(n);
  let col;
  await readCsv(await fetchSource(BH_SOURCES.gaia, opts), (f) => {
    if (!col) { col = Object.fromEntries(f.map((k, i) => [k, i])); return; }
    const name = f[col.gaia_black_hole_name].replace('-', ' '), d = 1000 / +f[col.parallax];
    if (!(d > 0)) throw new Error(`${name} has no parallax`);
    holes.push([name, ...eq2xyz(+f[col.ra], +f[col.dec], d).map(r), sig(f[col.m2], 4), sig(f[col.m2_lower], 4), sig(f[col.m2_upper], 4),
      companion(f, col), FOUND[f[col.solution_type]] || 'Found by Gaia', `Gaia DR4, table gaiadr4.bh_two_body_orbit, source ${f[col.source_id]}` + (FIRST[name] ? '; ' + FIRST[name] : ''),
      sig(f[col.period], 6), sig(d, 4), 'gaia', '']);
  });
  if (!col) throw new Error('black hole table has no header; the archive returned something else');
  const gaia = holes.length;
  col = null;
  await readCsv(await fetchSource(BH_SOURCES.famous, opts), (f) => {
    if (!col) { col = Object.fromEntries(f.map((k, i) => [k, i])); return; }
    holes.push([f[col.name], ...eq2xyz(+f[col.ra], +f[col.dec], +f[col.dist_pc]).map(r), +f[col.mass], +f[col.mass_lo], +f[col.mass_hi],
      f[col.companion], f[col.found], f[col.ref], null, +f[col.dist_pc], 'known', f[col.alias]]);
  });
  holes.sort((a, b) => a[11] - b[11] || (a[0] < b[0] ? -1 : 1));
  writeOut('black-holes.json', JSON.stringify({ holes }));
  console.log(`  black holes: ${gaia} confirmed Gaia DR4 dormant black holes and ${holes.length - gaia} well-known ones`);
  return { gaia, known: holes.length - gaia };
}
