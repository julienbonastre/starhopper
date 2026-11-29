// Exoplanet host stars from the NASA Exoplanet Archive (Planetary Systems Composite Parameters), as a marker layer:
//   data/exoplanets.json = { hosts: [[name, x, y, z, planets] or [name, x, y, z, planets, alias], ...],
//                            planets: [[[name, period, axis, radius, mass, eccentricity, year, method], ...], ...],
//                            methods: [...] }
// `planets[i]` are the planets of `hosts[i]`, innermost first: orbital period (days), semi-major axis (AU), radius
// and mass (Earths; the archive's composite table fills in one from the other where only one was measured),
// eccentricity, the year announced, and how it was found (an index into `methods`). null where the archive has
// no value.
// in J2000 equatorial parsecs, nearest first. `planets` counts the confirmed planets in the pinned snapshot.
// `alias` is there when the planets carry a different stem from the archive's host name (the archive files
// Kepler-90 under KOI-351, 14 Her's planets under HD 145675), so that a search for either finds the star.
//
// The pin. The archive is a live database with no versioned releases, so the query is made as still as it can be:
// explicit columns, a total order, and only planets announced up to the end of YEAR, a year that has closed.
// The checksum then covers the exact bytes the service returns. It will still break when the archive revises a
// position or distance, renames a host, or files a late planet under an old year; that is the build telling you the
// catalogue moved, not a download fault. To re-pin: delete .cache/<file>, run with --print-sha, paste the checksum.
import { fetchSource, readCsv, writeOut, eq2xyz } from './lib.mjs';

const YEAR = 2025;
export const EXO_SOURCES = {
  exoplanets: {
    title: `NASA Exoplanet Archive, Planetary Systems Composite Parameters (planets announced to ${YEAR}; snapshot of 2026-11-29)`,
    url: `https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=select+pl_name,hostname,ra,dec,sy_dist,pl_orbper,pl_orbsmax,pl_rade,pl_bmasse,pl_orbeccen,disc_year,discoverymethod,st_rad,st_teff+from+pscomppars+where+disc_year<=${YEAR}+order+by+pl_name&format=csv`,
    sha256: '917d4f32ddf532988b837481ecc0f3c292208d160d93a32610cc5eeca785aa17',
    file: `exoplanet_archive_pscomppars_planets_${YEAR}.csv`,
    licence: 'Public domain (NASA/IPAC, US Government work); acknowledgement requested',
    credit: 'NASA Exoplanet Archive, operated by Caltech under contract with NASA (Exoplanet Exploration Program). DOI 10.26133/NEA13',
    home: 'https://exoplanetarchive.ipac.caltech.edu/',
  },
};

export async function bakeExoplanets(opts) {
  const file = await fetchSource(EXO_SOURCES.exoplanets, opts);
  const hosts = new Map();
  let col, planets = 0;
  const methods = [], val = (s, sf) => (s === '' || !Number.isFinite(+s) ? null : +(+s).toPrecision(sf));
  await readCsv(file, (f) => {
    if (!col) { col = Object.fromEntries(f.map((k, i) => [k, i])); return; }
    planets++;
    const name = f[col.hostname];
    let h = hosts.get(name);
    if (!h) hosts.set(name, h = { name, ra: +f[col.ra], dec: +f[col.dec], dist: f[col.sy_dist] === '' ? NaN : +f[col.sy_dist], n: 0, alias: new Set(), pl: [] });
    h.n++;
    let m = methods.indexOf(f[col.discoverymethod]); if (m < 0) m = methods.push(f[col.discoverymethod]) - 1;
    h.pl.push([f[col.pl_name], val(f[col.pl_orbper], 5), val(f[col.pl_orbsmax], 4), val(f[col.pl_rade], 3), val(f[col.pl_bmasse], 3), val(f[col.pl_orbeccen], 2), +f[col.disc_year], m]);
    // "Kepler-90 i" -> "Kepler-90"; candidates-turned-planets keep a ".01" style suffix instead of a letter
    const stem = f[col.pl_name].replace(/( [a-z]|\.\d+)$/, '');
    if (stem !== name && stem.replace(/ [AB]+$/, '') !== name.replace(/ [AB]+$/, '')) h.alias.add(stem);
  });
  if (!col || col.sy_dist === undefined) throw new Error('exoplanet table has no header; the archive returned something else');
  const r = (v) => +v.toPrecision(8);   // distances are known to 4-6 figures; this keeps the direction to 0.01 arcsec
  const out = [];
  let noDist = 0, noDistPlanets = 0;
  for (const h of hosts.values()) {
    if (!(h.dist > 0) || !Number.isFinite(h.ra + h.dec)) { noDist++; noDistPlanets += h.n; continue; }
    const row = [h.name, ...eq2xyz(h.ra, h.dec, h.dist).map(r), h.n];
    if (h.alias.size) row.push([...h.alias].sort().join(', '));
    // innermost first (by period, then by axis where no period is known, then by name)
    h.pl.sort((a, b) => (a[1] ?? 1e99) - (b[1] ?? 1e99) || (a[2] ?? 1e99) - (b[2] ?? 1e99) || (a[0] < b[0] ? -1 : 1));
    out.push([h.dist, row, h.pl]);
  }
  // nearest first; code-unit name order breaks ties, so the file does not depend on the server's collation
  out.sort((a, b) => a[0] - b[0] || (a[1][0] < b[1][0] ? -1 : a[1][0] > b[1][0] ? 1 : 0));
  writeOut('exoplanets.json', JSON.stringify({ hosts: out.map((o) => o[1]), planets: out.map((o) => o[2]), methods }));
  console.log(`  exoplanets: ${out.length} host stars with ${planets - noDistPlanets} planets; ${noDist} hosts (${noDistPlanets} planets) without a distance dropped`);
  return { hosts: out.length, planets: planets - noDistPlanets, noDistance: noDist, year: YEAR };
}
