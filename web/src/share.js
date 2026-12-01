// Shareable view links: the whole view lives in the URL hash, so no server or database is involved.
//   #v1.<base64url of>  position 3 x f64 (the same numbers a saved view keeps), orientation 4 x f32,
//                       simulation date f64 (Julian date), clock rate u8 (255 = paused), toggles u16, target (optional)
// toggles: bit i is TOGGLES[i]; bit 15 says a target name follows (length byte, then UTF-8). New toggles go on the
// END of the list, and a bit this build does not know is ignored, so old links keep working.
// Sound, mouse capture and quality are the visitor's own settings and are not part of a link.
export const TOGGLES = ['lines', 'names', 'proc', 'exo', 'trails'];
export const PAUSED = 255, VERSION = 'v1', MAX_NAME = 40;
const HAS_TARGET = 0x8000, FIXED = 24 + 16 + 8 + 1 + 2;

const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (t) => { const s = atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4)); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };

// v: { p:[x,y,z], q:[x,y,z,w], jd, rate (0..254, or PAUSED), show:{lines,...}, target?: string }
export function encode(v) {
  const name = v.target ? new TextEncoder().encode(String(v.target).slice(0, MAX_NAME)) : new Uint8Array(0);
  const nb = name.length ? Math.min(name.length, 255) : 0;
  const u = new Uint8Array(FIXED + (nb ? 1 + nb : 0)), d = new DataView(u.buffer);
  for (let i = 0; i < 3; i++) d.setFloat64(i * 8, v.p[i]);
  for (let i = 0; i < 4; i++) d.setFloat32(24 + i * 4, v.q[i]);
  d.setFloat64(40, v.jd);
  d.setUint8(48, v.rate);
  let bits = 0; TOGGLES.forEach((k, i) => { if (v.show?.[k]) bits |= 1 << i; });
  if (nb) { bits |= HAS_TARGET; u[FIXED] = nb; u.set(name.subarray(0, nb), FIXED + 1); }
  d.setUint16(49, bits);
  return VERSION + '.' + b64(u);
}

// Returns the same shape as encode takes, or null for anything that is not a sound link. Never throws.
export function decode(hash) {
  try {
    if (typeof hash !== 'string') return null;
    const m = /^#?v1\.([A-Za-z0-9_-]+)$/.exec(hash.trim());
    if (!m || m[1].length > 400) return null;
    const u = unb64(m[1]);
    if (u.length < FIXED) return null;
    const d = new DataView(u.buffer, u.byteOffset, u.length);
    const p = [d.getFloat64(0), d.getFloat64(8), d.getFloat64(16)], q = [0, 1, 2, 3].map((i) => d.getFloat32(24 + i * 4));
    const jd = d.getFloat64(40), rate = d.getUint8(48), bits = d.getUint16(49);
    if (!p.every((x) => Number.isFinite(x) && Math.abs(x) < 1e12) || !q.every(Number.isFinite) || !Number.isFinite(jd) || Math.abs(jd) > 1e9) return null;
    const n = Math.hypot(q[0], q[1], q[2], q[3]);
    if (!(n > 0.5 && n < 2)) return null;
    const show = {}; TOGGLES.forEach((k, i) => { show[k] = !!(bits & (1 << i)); });
    const out = { p, q: q.map((x) => x / n), jd, rate, show };
    if (bits & HAS_TARGET) {
      const len = u[FIXED];
      if (!len || len > MAX_NAME * 4 || u.length !== FIXED + 1 + len) return null;
      out.target = new TextDecoder('utf-8', { fatal: true }).decode(u.subarray(FIXED + 1, FIXED + 1 + len));
    } else if (u.length !== FIXED) return null;
    return out;
  } catch { return null; }
}
