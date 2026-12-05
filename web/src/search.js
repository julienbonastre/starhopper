// Search ranking, kept apart from the page so it can be tested.
// A row is [search key (lower case), shown name, x, y, z, ..., fame at row[9]]: fame 0 is a Solar System body, 1 a
// named bright star or a labelled (Messier, famous) galaxy, nebula or cluster, anything else (or missing) is the rest.
//
// How close a name is to what was typed comes first, in five steps: the name exactly; a name that starts with it; a
// later word in the name that starts with it; the text inside a word, or its letters in order with one letter
// skipped (Earth for "ert"); then the letters in order with wider gaps (a typo's worth of slack). Within a step the
// well-known win: Solar System, then the famous, then the rest. Only then the finer points (the shorter name, the
// fewer gaps), and whatever is still level keeps the index's order, which lists the brighter star first.
//
// A kind of thing can be typed in place of a name: "black hole", "nebula", "galaxy", "planet"... lists the best known
// of that kind (row[7]: 0 star, 1 galaxy, 2 Solar System, 3 nebula, 4 planet of another star, 5 black
// hole, 6 star cluster). Names that start with what was typed still come first ("black": the Black Eye Galaxy, then the black
// holes). Then the kind: the well known first, and among those the brightest as seen from Earth (row[6] is the
// absolute magnitude, the position is in parsecs from the Sun), so "galaxy" leads with the Milky Way, the Magellanic
// Clouds and Andromeda. Where no brightness is known (-99) the index's order stands. Four letters or more of the
// word are enough.
const KINDS = [['star', 0], ['stars', 0], ['galaxy', 1], ['galaxies', 1], ['planet', 2], ['planets', 2], ['solar system', 2], ['nebula', 3], ['nebulae', 3], ['nebulas', 3], ['cluster', 6], ['clusters', 6], ['star cluster', 6], ['star clusters', 6], ['exoplanet', 4], ['exoplanets', 4], ['black hole', 5], ['black holes', 5], ['blackhole', 5], ['blackholes', 5]];
export function kindOf(q) {
  let kind = -1, whole = false;
  for (const [w, k] of KINDS) if (w === q) { kind = k; whole = true; break; } else if (kind < 0 && q.length >= 4 && w.startsWith(q)) kind = k;
  return kind < 0 ? null : { kind, whole };
}
// the sort key of a row listed for its kind: the well known first, then the brightest as seen from Earth
const kindKey = (r) => [1.5, r[9] ?? 2, r[6] <= -90 ? 0 : r[6] + 5 * Math.log10(Math.max(1e-9, Math.hypot(r[2], r[3], r[4])) / 10), r];
function distinct(hits, max) {
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);   // the sort is stable: what is left equal stays in index order
  const out = [], seen = new Set();
  for (const [, , , r] of hits) { const key = r[1] + r[2]; if (seen.has(key)) continue; seen.add(key); out.push(r); if (out.length >= max) break; }
  return out;
}
// Every row of one kind (the type chips under the search box), in the order typing that kind's word gives.
export function listKind(index, kind, max = 7) { return distinct(index.filter((r) => r[7] === kind).map(kindKey), max); }
// With a kind given (a chip), only rows of that kind: no text lists them all, text ranks them by name.
export function rank(index, text, max = 7, only = null) {
  if (only !== null) { if (!text.trim()) return listKind(index, only, max); index = index.filter((r) => r[7] === only); }
  const q = text.trim().toLowerCase().replace(/^m(\d)/, 'm $1').replace(/^ngc(\d)/, 'ngc $1').replace(/^ic(\d)/, 'ic $1'); if (!q) return [];
  const hits = [], kd = kindOf(q);
  for (const r of index) {
    const n = r[0]; let sc = -1;
    if (n === q) sc = 0; else if (n.startsWith(q)) sc = 1 + n.length / 1000;
    else { const at = n.indexOf(q); if (at > 0) sc = (n[at - 1] === ' ' ? 2 : 3) + n.length / 1000; }
    if (sc < 0 && q.length >= 3 && n.length < 40) { let k = 0, gaps = 0, last = -1; for (let c = 0; c < n.length && k < q.length; c++) if (n[c] === q[k]) { if (last >= 0) gaps += c - last - 1; last = c; k++; } if (k === q.length && gaps <= 3) sc = 4 + gaps / 10 + n.length / 1000; }
    if (kd && r[7] === kd.kind && (sc < 0 || sc >= 2)) { hits.push(kindKey(r)); continue; }
    if (sc >= 0) hits.push([sc < 3 ? Math.floor(sc) : sc < 4.2 ? 3 : 4, r[9] ?? 2, sc, r]);   // 4.2: one letter skipped is still step four
  }
  return distinct(hits, max);
}

// The search rows of one black hole (a row of black-holes.json): its name and its other names. The four well-known
// ones are famous (1); so are the Gaia ones, listed after them when "black hole" is typed.
export function holeRows(h) {
  const stop = h[11] > 5000 ? 0.02 : 0.001;
  return [h[0], ...(h[13] ? h[13].split(',') : [])].map((n) => [n.trim().toLowerCase(), h[0], h[1], h[2], h[3], stop, -99, 5, 0, 1]);
}
