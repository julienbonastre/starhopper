// Two famous galaxies drawn after themselves rather than from their catalogue type alone (see galParams in galaxies.js).
// They are found by name in the galaxy table and marked in the packed type word, in memory, before it goes to the GPU, so
// the impostor, the volume and the far points all read the same marked word. Bits 6 and 7 of the type byte mean the
// Large and Small Magellanic Clouds, but only for irregulars (type 9): a spiral is free to use them.
//   64  M 104, the Sombrero: a big bright bulge and a thin dark dust lane, seen nearly edge-on
//   128 M 51, the Whirlpool: a face-on grand-design spiral of two strong arms
export const FAMOUS = { 'Sombrero Galaxy': { flag: 64, incl: 87 }, 'Whirlpool Galaxy': { flag: 128, incl: 20 } };

// The disc's axis for a given inclination (degrees from face-on), keeping the catalogue's own turn and the side that is
// nearer. n: the catalogued axis (unit); L: unit vector from the Sun to the galaxy. Returns a unit vector.
export function tiltAxis(n, L, inclDeg) {
  const c = n[0] * L[0] + n[1] * L[1] + n[2] * L[2];
  const m = [n[0] - c * L[0], n[1] - c * L[1], n[2] - c * L[2]];
  const ml = Math.hypot(...m);
  const a = (inclDeg * Math.PI) / 180, s = c < 0 ? -1 : 1;     // the catalogue's n points at the Sun-ward side: c < 0
  if (ml < 1e-6) return n.slice();
  return [0, 1, 2].map((k) => (m[k] / ml) * Math.sin(a) + L[k] * Math.cos(a) * s);
}

// Marks the famous galaxies in the packed table (u: uint32 view, f: float32 view of the same records of 10 words).
// Returns the indices marked. pos(i): the galaxy's position in parsecs from the Sun.
export function markFamous(names, u, f, pos) {
  const done = [];
  for (let i = 0; i < names.length; i++) {
    const F = FAMOUS[names[i][0]];
    if (!F) continue;
    const o = i * 10, t = (u[o + 3] >>> 8) & 255;
    if ((t & 15) === 9) continue;                                 // an irregular's spare bits mean something else
    u[o + 3] = (u[o + 3] | (F.flag << 8)) >>> 0;
    const P = pos(i), d = Math.hypot(...P), L = P.map((x) => x / d);
    const n = tiltAxis([f[o + 5], f[o + 6], f[o + 7]], L, F.incl);
    f[o + 5] = n[0]; f[o + 6] = n[1]; f[o + 7] = n[2];
    done.push(i);
  }
  return done;
}
