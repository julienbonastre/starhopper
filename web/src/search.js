// Search ranking, kept apart from the page so it can be tested.
// A row is [search key (lower case), shown name, x, y, z, ..., fame at row[9]]: fame 0 is a Solar System body, 1 a
// named bright star or a labelled (Messier, famous) galaxy, nebula or cluster, anything else (or missing) is the rest.
//
// How close a name is to what was typed comes first, in five steps: the name exactly; a name that starts with it; a
// later word in the name that starts with it; the text inside a word, or its letters in order with one letter
// skipped (Earth for "ert"); then the letters in order with wider gaps (a typo's worth of slack). Within a step the
// well-known win: Solar System, then the famous, then the rest. Only then the finer points (the shorter name, the
// fewer gaps), and whatever is still level keeps the index's order, which lists the brighter star first.
export function rank(index, text, max = 7) {
  const q = text.trim().toLowerCase().replace(/^m(\d)/, 'm $1').replace(/^ngc(\d)/, 'ngc $1').replace(/^ic(\d)/, 'ic $1'); if (!q) return [];
  const hits = [], seen = new Set();
  for (const r of index) {
    const n = r[0]; let sc = -1;
    if (n === q) sc = 0; else if (n.startsWith(q)) sc = 1 + n.length / 1000;
    else { const at = n.indexOf(q); if (at > 0) sc = (n[at - 1] === ' ' ? 2 : 3) + n.length / 1000; }
    if (sc < 0 && q.length >= 3 && n.length < 40) { let k = 0, gaps = 0, last = -1; for (let c = 0; c < n.length && k < q.length; c++) if (n[c] === q[k]) { if (last >= 0) gaps += c - last - 1; last = c; k++; } if (k === q.length && gaps <= 3) sc = 4 + gaps / 10 + n.length / 1000; }
    if (sc >= 0) hits.push([sc < 3 ? Math.floor(sc) : sc < 4.2 ? 3 : 4, r[9] ?? 2, sc, r]);   // 4.2: one letter skipped is still step four
  }
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);   // the sort is stable: what is left equal stays in index order
  const out = [];
  for (const [, , , r] of hits) { const key = r[1] + r[2]; if (seen.has(key)) continue; seen.add(key); out.push(r); if (out.length >= max) break; }
  return out;
}

// The search rows of one black hole (a row of black-holes.json): its name and its other names, and one more under
// "black hole <name>", so that typing "black hole" lists them without knowing any name. In that listing the four
// well-known ones come first (fame 0), then the Gaia ones, shorter names first.
export function holeRows(h) {
  const stop = h[11] > 5000 ? 0.02 : 0.001;
  const row = (key, fame) => [key.trim().toLowerCase(), h[0], h[1], h[2], h[3], stop, -99, 5, 0, fame];
  return [...[h[0], ...(h[13] ? h[13].split(',') : [])].map((n) => row(n, 1)), row('black hole ' + h[0], h[12] === 'gaia' ? 1 : 0)];
}
