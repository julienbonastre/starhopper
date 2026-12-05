// Search ranking: how close the name is to what was typed, then how well known the thing is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rank, listKind, holeRows } from '../web/src/search.js';
import { readFileSync } from 'node:fs';

// rows as the page builds them: key, shown name, position, stop, magnitude, kind, radius, fame (0 Solar System, 1 famous, 2 or missing the rest)
let at = 0;
const row = (name, fame, key = name) => { const r = [key.toLowerCase(), name, ++at, 0, 0, 0, 0, 0, 0]; if (fame !== undefined) r.push(fame); return r; };
const names = (index, q, max) => rank(index, q, max).map((r) => r[1]);

test('"ert": the Earth, one letter skipped, comes before stars that hold the letters mid-word', () => {
  const index = [row('Chertan', 1), row('Libertas', 1), row('Gorgonea Tertia', 1), row('Earth', 0), row('Robertson 4', 2)];
  assert.deepEqual(names(index, 'ert'), ['Earth', 'Chertan', 'Libertas', 'Gorgonea Tertia', 'Robertson 4']);
  // without the fame column the older order stands: the letters together beat the letters with a gap
  const plain = index.map((r) => r.slice(0, 9));
  assert.deepEqual(names(plain, 'ert').slice(0, 2), ['Chertan', 'Libertas']);
  assert.equal(names(plain, 'ert').at(-1), 'Earth');
});

test('among names that start with what was typed, the Solar System, then the famous, then the rest', () => {
  const index = [row('Merak', 1), row('Mer', 2, 'merx'), row('Mercury', 0), row('Merga', 1), row('Mer 5', 2)];
  assert.deepEqual(names(index, 'mer'), ['Mercury', 'Merak', 'Merga', 'Mer', 'Mer 5']);
});

test('an exact name and a start of a name of something obscure still beat a looser match of something famous', () => {
  const index = [row('Earth', 0), row('Chertan', 1), row('Ert', 2), row('Ertix 12', 2), row('Gorgonea Ertia', 1)];
  assert.deepEqual(names(index, 'ert'), ['Ert', 'Ertix 12', 'Gorgonea Ertia', 'Earth', 'Chertan']);
  // a word that starts with it beats the Earth too, however obscure
  assert.deepEqual(names([row('Earth', 0), row('NGC Ertan', 2)], 'ert'), ['NGC Ertan', 'Earth']);
});

test('fame does not reach past one skipped letter: wider gaps stay behind the letters together', () => {
  // "sun" is in Saturn only with three letters skipped; Sansuna holds it whole
  const index = [row('Saturn', 0), row('Sansuna', 1), row('Kalasungsang', 2)];
  assert.deepEqual(names(index, 'sun'), ['Sansuna', 'Kalasungsang', 'Saturn']);
});

test('the order is the same however often it is asked, and level matches keep the index order', () => {
  // the same length, the same fame, the same kind of match: brightest first, as the index lists them
  const index = [row('Rigel', 1, 'bet ori'), row('Hadar', 1, 'bet cen'), row('Mirzam', 1, 'bet cma'), row('Bet Xyz', 2), row('Earth', 0)];
  const first = names(index, 'bet');
  assert.deepEqual(first, ['Rigel', 'Hadar', 'Mirzam', 'Bet Xyz']);
  for (let k = 0; k < 5; k++) assert.deepEqual(names(index, 'bet'), first);
  assert.deepEqual(names(index, ' BET '), first);
  assert.deepEqual(names(index, 'bet', 2), first.slice(0, 2));
});

test('what was there before still holds: Messier and NGC numbers without the space, one row per object, nothing for nothing', () => {
  const m4 = row('M 4', 1), index = [row('M 49', 1), row('M 41', 1), m4, row('NGC 10', 2), row('NGC 1', 2)];
  index.push([...m4]); index.at(-1)[0] = 'ngc 6121';   // a second key for the same object
  assert.deepEqual(names(index, 'm4'), ['M 4', 'M 49', 'M 41']);
  assert.deepEqual(names(index, 'ngc1'), ['NGC 1', 'NGC 10', 'M 4']);   // the exact name, the start of one, then "ngc 6121" with a letter skipped
  assert.deepEqual(names(index, 'ngc'), ['M 4', 'NGC 1', 'NGC 10']);    // all three start with it: the Messier object is the famous one
  assert.deepEqual(names(index, '   '), []);
  assert.deepEqual(names(index, 'zzz'), []);
});

// rows with a kind (row[7]) as the page builds them
const krow = (name, kind, fame) => { const r = [name.toLowerCase(), name, ++at, 0, 0, 0, 0, kind, 0]; if (fame !== undefined) r.push(fame); return r; };

test('a kind typed in place of a name lists the well known of that kind', () => {
  const holes = JSON.parse(readFileSync(new URL('../data/black-holes.json', import.meta.url))).holes.sort((a, b) => (a[12] === 'gaia') - (b[12] === 'gaia'));
  const index = [krow('Black Eye Galaxy', 1, 1), krow('Andromeda Galaxy', 1, 1), krow('PGC 12345', 1, 2), krow('Orion Nebula', 3, 1), krow('Pleiades', 6, 1), krow('NGC 1 nebula', 3, 2),
    krow('Earth', 2, 0), krow('Sirius', 0, 1), krow('Nebula Star', 0, 1), ...holes.flatMap(holeRows)];
  const bh = names(index, 'black hole', 7);
  assert.equal(new Set(bh).size, 7);
  assert.deepEqual(new Set(bh.slice(0, 4)), new Set(['Sagittarius A*', 'Cygnus X-1', 'V404 Cygni', 'A0620-00']));
  assert.ok(bh.slice(4).every((n) => n.startsWith('Gaia BH')));
  const b = names(index, 'black', 7);
  assert.equal(b[0], 'Black Eye Galaxy'); assert.ok(['Sagittarius A*', 'Cygnus X-1', 'V404 Cygni', 'A0620-00'].includes(b[1])); assert.equal(b.length, 7);
  assert.deepEqual(names(index, 'nebula', 7), ['Nebula Star', 'Orion Nebula', 'NGC 1 nebula']);   // a name that starts with it, then the kind, the well known first
  assert.deepEqual(names(index, 'galaxy', 7), ['Black Eye Galaxy', 'Andromeda Galaxy', 'PGC 12345']);
  assert.deepEqual(names(index, 'planets', 7), ['Earth']);
  assert.ok(!names(index, 'bla', 7).some((n) => /BH|Cygn|A0620|Sagitt/.test(n)));   // three letters are not yet a kind
  assert.equal(names(index, 'sgr a', 1)[0], 'Sagittarius A*');
  assert.equal(names(index, 'gaia bh3', 1)[0], 'Gaia BH3');
  assert.equal(names(index, 'sirius', 1)[0], 'Sirius');
});

// the type chips: a kind listed on its own, and text searched within it
const kindRow = (name, kind, fame, mag = -99) => [name.toLowerCase(), name, ++at, 0, 0, 0, mag, kind, 0, fame];
const chipIndex = () => [kindRow('Sirius', 0, 1, 1.4), kindRow('Milky Way', 1, 1, -20), kindRow('Andromeda', 1, 1, -21), kindRow('NGC 9', 1, 2, -18),
  kindRow('Cygnus X-1', 5, 1), kindRow('Gaia BH1', 5, 1), kindRow('Cygnus Loop', 3, 1), kindRow('Earth', 2, 0)];

test('a chip lists its kind in the order the typed type word gives', () => {
  const index = chipIndex();
  for (const [word, kind] of [['black holes', 5], ['galaxies', 1], ['planets', 2], ['stars', 0]])
    assert.deepEqual(listKind(index, kind, 7).map((r) => r[1]), names(index, word, 7).filter((n) => index.find((r) => r[1] === n)[7] === kind));
  assert.deepEqual(rank(index, '', 7, 5), listKind(index, 5, 7));
  assert.equal(listKind(index, 1, 2).length, 2);
});

test('text within a chip only returns that kind', () => {
  const index = chipIndex();
  assert.deepEqual(rank(index, 'cyg', 7, 5).map((r) => r[1]), ['Cygnus X-1']);
  assert.ok(rank(index, 'cyg', 7).some((r) => r[1] === 'Cygnus Loop'));
  assert.deepEqual(rank(index, 'cyg', 7, 0), []);
});

test('no chip leaves the results unchanged', () => {
  const index = chipIndex();
  for (const q of ['cyg', 'black holes', 'galaxy', 'sirius', '']) assert.deepEqual(rank(index, q, 7, null), rank(index, q, 7));
});

test('nebulae and star clusters are two kinds: "nebula" lists no cluster and "cluster" no nebula', () => {
  const index = [krow('Orion Nebula', 3, 1), krow('Pleiades', 6, 1), krow('Hyades', 6, 1), krow('Helix Nebula', 3, 2), krow('M 13', 6, 1), krow('Sirius', 0, 1)];
  for (const q of ['nebula', 'nebulae', 'nebulas']) assert.deepEqual(new Set(names(index, q, 7)), new Set(['Orion Nebula', 'Helix Nebula']), q);
  for (const q of ['cluster', 'clusters', 'star cluster', 'star clusters']) assert.deepEqual(new Set(names(index, q, 7)), new Set(['Pleiades', 'Hyades', 'M 13']), q);
  assert.deepEqual(names(index, 'M 13', 1), ['M 13']);   // a name still finds its own object
  assert.deepEqual(listKind(index, 3).map((r) => r[1]).sort(), ['Helix Nebula', 'Orion Nebula']);
  assert.deepEqual(listKind(index, 6).map((r) => r[1]).sort(), ['Hyades', 'M 13', 'Pleiades']);
});

test('the baked nebulae and clusters fall on the right side', async () => {
  const { isCluster } = await import('../web/src/deep.js');
  const deep = JSON.parse(readFileSync(new URL('../data/deep.json', import.meta.url))).objects;
  const kind = (n) => { const o = deep.find((x) => x[0] === n); assert.ok(o, n); return isCluster(o) ? 'cluster' : 'nebula'; };
  for (const n of ['Pleiades', 'Hyades', 'Beehive', 'M 35']) assert.equal(kind(n), 'cluster', n);
  for (const n of ['Great Orion Nebula', 'Eagle Nebula', 'Lagoon Nebula', 'Ring Nebula', 'Crab Nebula', 'Cocoon Nebula', 'Carina Nebula']) assert.equal(kind(n), 'nebula', n);
  assert.ok(deep.some((o) => isCluster(o)) && deep.some((o) => !isCluster(o)));
});
