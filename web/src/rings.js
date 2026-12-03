// Saturn's rings: the radial profile the sheet is drawn from, the planet's shadow on them, and the close-up layer in
// which the sheet gives way to the chunks of ice it is made of.
//
// The chunks are an illustration, not data: nobody has a map of individual ring particles. What is real is their
// range of sizes (centimetres to about 10 m across, water ice), the thinness of the layer (10 m to 1 km) and the
// radial profile they follow. Here the ones from 0.6 m to 10 m across are drawn at their true size, each with a fixed
// place in a frame that is centred on the planet and does not turn (the real ones orbit at 17 to 20 km/s, so a
// camera would have to orbit with them to see them at all); the smaller ones stay in the smooth sheet. Lower detail
// levels draw fewer of them and leave out the smallest classes.
//
// How it is drawn without a depth buffer: the layer is a stack of flat slabs, each holding chunks of one size class
// on a jittered square grid, every chunk wholly inside its own cell. Slabs are drawn from the one farthest above or
// below the camera to the one it is in, and the cells of a slab in an order fixed once (orderBuffer below) that is
// back to front from anywhere inside the middle cell, so nearer chunks always cover farther ones. Big chunks sit next
// to the mid-plane and smaller ones above and below them, as the real ones settle. Each size class fades out with
// distance before its chunks get small enough to twinkle, and the sheet keeps exactly the opacity the chunks have not
// taken over (ringResidual) and is dimmed as they are brightened (ringDeep, ringTop), so the hand-over neither thins
// the ring nor changes the light a patch of it sends out.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';

export const R_KM = 58232;                 // Saturn's mean radius: the ring profile is written against it
export const SHADOW_FLOOR = 0.04;          // light left on the rings inside the planet's shadow, as a share of the lit face
export const PEN_SUN = 0.0011, PEN_AIR = 0.006;   // shadow edge: per planet radius behind the limb, and the limb's own softness
export const A0 = 5;                       // radius of the largest chunks, metres (10 m across)
export const LEVELS = 4;                   // size classes, each half the one before: 5, 2.5, 1.25, 0.62 m
export const RATIO = 0.42;                 // largest radius over cell size: a chunk and its jitter stay inside the cell
export const ZJ = 2;                       // how far a chunk's centre strays up or down inside its slab, metres
export const FACE0 = 0.5, FACE1 = 0.4;     // a chunk's twelve faces lie between FACE0 and FACE0 + FACE1 of its radius from its middle
export const SHAPE = 0.48;                 // mean area of a chunk's outline over its bounding disc (measured: tests/rings.test.mjs)
export const SHARE = [0.6, 0.4, 0.36];     // share of the ring's optical depth the chunks stand for, per detail level; the finer rubble stays in the sheet
export const P_MAX = [0.7, 0.5, 0.45];     // at most this share of a slab's cells hold a chunk, per detail level: fewer where the GPU is smaller
export const CLASSES = [4, 3, 2];          // size classes drawn per detail level: the smallest are left in the sheet below High
// Self-gravity wakes: in the A and B rings the particles gather into streaks some tens of metres apart that trail at
// about 20 degrees to their orbit (seen by Cassini in how starlight flickers through the rings, never as a picture).
// Here the share of filled cells rises and falls across streaks of that spacing and slant; where each streak lies is made up.
export const WAKE_M = 75, WAKE_R_KM = 105000, WAKE_PITCH = 21, WAKE_AMP = 0.85;   // spacing (m) at a radius (km), growing with radius; slant (degrees); depth
export const CONTRAST = 1.2;               // how much darker the sheet between resolved chunks is, and the chunks brighter, where all are resolved
export const SQUASH = 0.4;                 // a chunk is up to this much shorter along two of its own axes
export const THIN = 0.92;                   // how much of the sheet's opacity goes where chunks have taken over: the sky shows between them
export const OCC = 0.75;                   // most of its light a chunk at the bottom of a dense layer loses when the Sun is low
export const AMB = 0.2;                    // light a chunk gets from all round (the rest of the ring), against 1 from the Sun
export const MEAN_MIN = 0.42;              // a chunk is drawn as bright as the sheet on average, down to this mean of its own shading
export const D_GONE = 3.2;                 // a size class is gone when its largest chunk is this many CSS pixels across
export const FULL = 0.55;                  // and fully there at this fraction of that distance
export const CAP = [96, 56, 40];            // widest window, in cells either side of the camera, per detail level
export const GRAIN_BASE = 504;            // km: every grain scale in ringGrainL divides it, so a camera foot in whole bases is exact
export const FLIGHT_FLOOR_M = 100;         // the flight eases in to the ring plane no closer than this
// mean face-on cover of one slab whose cells all hold a chunk: radii are drawn from a^-3 between half and full size
// (mean of the square 2 ln2 / 3), and a chunk's outline fills SHAPE of its disc
export const COVER = Math.PI * RATIO * RATIO * (2 * Math.log(2) / 3) * SHAPE;
export const level = Array.from({ length: LEVELS }, (_, l) => ({ a: A0 / 2 ** l, s: A0 / 2 ** l / RATIO, n: 2 }));   // n: slabs of this class, one above the ring plane and one below
// the slabs, bottom to top: z is the middle of each, half its half-thickness (metres from the ring plane)
export const SLABS = (() => {
  const out = []; let edge = 0;
  for (let l = 0; l < LEVELS; l++) { const half = level[l].a + ZJ; out.push({ l, z: edge + half, half }); out.unshift({ l, z: -edge - half, half }); edge += 2 * half; }
  return out;
})();
export const NSLAB = SLABS.length, THICK = 2 * (SLABS[NSLAB - 1].z + SLABS[NSLAB - 1].half);
export const gone = (l, rc) => level[l].s * (rc - 2);
// window radius in cells for a view: from the size on screen at which a class is gone, up to the level's cap
export const windowCells = (q, focal, cssH) => Math.min(CAP[q], Math.ceil(RATIO * focal * cssH / D_GONE) + 2);

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// share of a slab's cells that hold a chunk where the sheet's opacity is al: all the slabs together stand for SHARE of
// the sheet's optical depth, or as much as they can where the ring is denser than that
export const cellShare = (al, q = 0) => Math.min(P_MAX[q], (1 - Math.pow(1 - Math.min(al, 0.999), SHARE[q] / NSLAB)) / COVER);   // (before the streaks)
// opacity the sheet keeps at distance d (metres) from the camera, where the classes near enough have become chunks
export function chunkT(al, d, rc, q = 0) {
  const c = cellShare(al, q) * COVER; let tp = 1;
  for (let l = 0; l < CLASSES[q]; l++) { const g = gone(l, rc); tp *= Math.pow(1 - c * (1 - ss(FULL * g, g, d)), level[l].n); }
  return tp;
}
export const residual = (al, d, rc, q = 0) => 1 - Math.min(1, (1 - al) / chunkT(al, d, rc, q));
// Distance from a point to the ring material: rho from the axis and h above the plane, in any one unit. Over the
// rings it is the height; beside them it grows with the gap to the nearest edge, so nothing far away is slowed.
export const ringDistance = (rho, h, inner, outer) => Math.hypot(Math.max(inner - rho, rho - outer, 0), h);
// What the flight eases in to near the rings (same unit as dist): the distance to them when they are close, nothing at
// all (Infinity) from a fifth of their outer radius away, and in between a blend that never jumps and only ever grows
// with distance. So a flight past Saturn, or high over the rings, goes as it did before the rings were a thing to stop at.
export const EASE0 = 0.02, EASE1 = 0.2;
export const ringContext = (dist, outer) => { const k = 1 - ss(EASE0 * outer, EASE1 * outer, dist); return k > 0 ? dist / k : Infinity; };

// The order the cells of a slab are drawn in, as offsets from the camera's cell: four quadrants (cells off both
// axes), each ring by ring from the outside in (a ring is the cells at one Chebyshev distance, farthest corner first),
// then the cells on the axes from the outside in, then the camera's own cell. A straight line from inside the middle
// cell crosses axis cells before quadrant cells and never comes back, and inside a quadrant it only ever moves outward
// in both coordinates, so this is back to front. Because rings are whole, the cells within m of the camera are a
// contiguous run of each quadrant: quadrant q starts at q R^2 and its inner m rings are the last m^2 of it.
export function orderBuffer(R) {
  const o = new Int16Array(2 * (2 * R + 1) * (2 * R + 1)); let k = 0;
  for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) for (let m = R; m >= 1; m--) {
    o[k++] = sx * m; o[k++] = sy * m;
    for (let j = m - 1; j >= 1; j--) { o[k++] = sx * m; o[k++] = sy * j; o[k++] = sx * j; o[k++] = sy * m; }
  }
  for (let m = R; m >= 1; m--) for (const [sx, sy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { o[k++] = sx * m; o[k++] = sy * m; }
  k += 2;   // the camera's cell: 0, 0
  return o;
}

const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(+x.toPrecision(7)));
// Shared by the sheet (bodies.js) and the chunks: the profile, the shadow, and what the sheet keeps. q: the detail level.
export const ringWgsl = (q) => /*wgsl*/`
fn hash1(x: f32) -> f32 { return fract(sin(x * 127.1) * 43758.5453); }
fn vn1(x: f32) -> f32 { let i = floor(x); return mix(hash1(i), hash1(i + 1.0), smoothstep(0.0, 1.0, x - i)); }
// A band between two radii (km) with edges softened over w km, so it stays smooth when a pixel spans many kilometres.
fn band(r: f32, a: f32, b: f32, w: f32) -> f32 { return smoothstep(a - w, a + w, r) - smoothstep(b - w, b + w, r); }
// Saturn's rings from the real radii (km): C ring faint, B ring bright and nearly opaque, the Cassini Division, the A ring
// with the Encke gap and the Keeler gap at its edge. r in planet radii, fw the footprint of a pixel in planet radii.
// Returns albedo colour (rgb) and opacity (a); ringlets are noise that fades out as they shrink below a pixel.
fn ringProf(r: f32, fw: f32) -> vec4f {
  let km = r * 58232.0; let fk = fw * 58232.0; let w = max(fk * 0.6, 12.0);
  let fine = 1.0 / (1.0 + fk / 250.0);
  let rl = (vn1(km / 330.0) - 0.5) * 0.9 + (vn1(km / 71.0 + 13.0) - 0.5) * 0.6 + (hash1(floor(km / 28.0)) - 0.5) * 0.35;
  // broad bands, a few hundred to a few thousand km wide: what a ring a few hundred pixels across shows of its ringlets.
  // Each fades as it drops below a pixel, so it is never a shimmer.
  let m1 = 1.0 / (1.0 + fk / 1400.0); let m2 = 1.0 / (1.0 + fk / 520.0);
  let mb = (vn1(km / 3300.0 + 5.0) - 0.5) * 1.0 + (vn1(km / 1300.0 + 29.0) - 0.5) * 0.9 * m1 + (vn1(km / 520.0 + 51.0) - 0.5) * 0.8 * m2;
  let c = band(km, 74658.0, 92000.0, w);
  let b = band(km, 92000.0, 117580.0, w);
  let cd = band(km, 117580.0, 122170.0, w);
  let a = band(km, 122170.0, 136775.0, w);
  var al = c * (0.07 + 0.09 * smoothstep(80000.0, 92000.0, km)) * (1.0 + 1.2 * rl * fine + 0.9 * mb);
  al += b * (0.55 + 0.42 * smoothstep(92000.0, 101000.0, km) - 0.12 * smoothstep(112000.0, 117580.0, km)) * (1.0 + 0.22 * rl * fine + 0.18 * mb);
  al += cd * (0.05 + 0.2 * exp(-pow((km - 119900.0) / 500.0, 2.0)) + 0.08 * smoothstep(0.0, 1.0, 1.0 - abs(km - 118000.0) / 250.0)) * (1.0 + 0.8 * rl * fine);
  // the gaps are never narrower than a pixel and a half, so that a gap a fraction of a pixel wide is still a line
  let ge = max(0.0, fk * 0.45 - 160.0);
  let gap = band(km, 133423.0 - ge, 133745.0 + ge, w) + band(km, 136480.0 - ge * 0.5, 136530.0 + ge * 0.5, w);
  al += a * 0.58 * (1.0 - 0.95 * clamp(gap, 0.0, 1.0)) * (1.0 + 0.5 * rl * fine + 0.3 * mb) * (1.0 - 0.25 * smoothstep(130000.0, 122170.0, km));
  al = clamp(al, 0.0, 1.0);
  // colour: the C ring is dark and dusky grey, the B ring warm and the brightest, its inner part dimmer, the A ring greyer
  // and dimmer; the light it sends back follows the ringlets' density
  let cc = vec3f(0.52, 0.47, 0.42) * 0.62; let bc = vec3f(0.95, 0.81, 0.60); let ac = vec3f(0.66, 0.61, 0.54);
  var col = mix(mix(cc, bc, smoothstep(88000.0, 96000.0, km)), ac, smoothstep(116000.0, 123000.0, km));
  col *= (1.0 + 0.12 * rl * fine) * (1.0 + 0.5 * mb * smoothstep(0.1, 0.5, al)) * (1.0 - 0.22 * (1.0 - smoothstep(92000.0, 100000.0, km)) * b) * (0.74 + 0.26 * smoothstep(0.1, 0.9, al));
  return vec4f(col, al);
}
// Grain on the sheet from a few kilometres down to a few hundred metres, for the stretch between the distance where the
// broad bands are all there is and the distance where chunks of ice begin: radial streaks (ringlets) at four scales,
// and clumps in the plane at three, each faded out as it drops below about two pixels. Returns about -1 to 1. hit is
// in planet radii, from the centre, in the ring plane; pole is its normal; fw a pixel's footprint in planet radii.
fn hu(c: vec2i) -> f32 {
  var h = (u32(c.x) * 0x9E3779B1u) ^ (u32(c.y) * 0x85EBCA77u); h ^= h >> 15u; h *= 0x2C1B3C6Du; h ^= h >> 12u; h *= 0x297A2D39u; h ^= h >> 15u;
  return f32(h >> 8u) * (1.0 / 16777216.0);
}
fn vn2(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f); let c = vec2i(i);
  return mix(mix(hu(c), hu(c + vec2i(1, 0)), u.x), mix(hu(c + vec2i(0, 1)), hu(c + vec2i(1, 1)), u.x), u.y);
}
fn ringGrain(hit: vec3f, pole: vec3f, fw: f32) -> f32 {
  let ex = normalize(cross(pole, select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(pole.z) > 0.9))); let ey = cross(pole, ex);
  let p = vec2f(dot(hit, ex), dot(hit, ey)) * 58232.0; let rk = length(p); let fk = fw * 58232.0 * 2.0;
  var g = 0.0;
  g += (vn2(vec2f(rk / 14.0, 1.0)) - 0.5) * 0.8 / (1.0 + fk * fk / 196.0);
  g += (vn2(vec2f(rk / 3.6, 2.0)) - 0.5) * 0.9 / (1.0 + fk * fk / 13.0);
  g += (vn2(vec2f(rk / 0.9, 3.0)) - 0.5) * 1.1 / (1.0 + fk * fk / 0.81);
  g += (vn2(vec2f(rk / 0.24, 4.0)) - 0.5) * 1.2 / (1.0 + fk * fk / 0.058);
  g += (vn2(vec2f(rk / 0.1, 5.0)) - 0.5) * 1.2 / (1.0 + fk * fk / 0.01);
  g += (vn2(p / 1.6 + 17.0) - 0.5) * 0.4 / (1.0 + fk * fk / 2.6);
  g += (vn2(p / 0.5 + 41.0) - 0.5) * 0.5 / (1.0 + fk * fk / 0.25);
  g += (vn2(p / 0.16 + 77.0) - 0.5) * 0.6 / (1.0 + fk * fk / 0.026);
  g += (vn2(p / 0.08 + 93.0) - 0.5) * 0.7 / (1.0 + fk * fk / 0.0064);
  return clamp(g * 0.85, -1.0, 1.0);
}
// The same grain for a close view, where a pixel is a metre or less. hit above is in single precision (about 7 m at two
// planet radii), which turns every octave under a hundred metres into steps. Here the camera's foot on the ring plane
// arrives as whole cells of GRAIN_BASE km (integers, exact) plus a small remainder, and the offset from the foot is
// worked out against the camera, so a cell is located to millimetres. rb: base cells and rl: remainder (km) of the
// radius from the axis, pb and pl the same for the two in-plane axes, fk twice a pixel's footprint in km.
fn vnL(bi: vec2i, loc: vec2f) -> f32 {
  let fl = floor(loc); let f = loc - fl; let u = f * f * (3.0 - 2.0 * f); let c = bi + vec2i(fl);
  return mix(mix(hu(c), hu(c + vec2i(1, 0)), u.x), mix(hu(c + vec2i(0, 1)), hu(c + vec2i(1, 1)), u.x), u.y);
}
fn ringGrainL(rb: f32, rl: f32, pb: vec2f, pl: vec2f, fk: f32) -> f32 {
  var g = 0.0;
  g += (vnL(vec2i(i32(rb * 36.0), 1), vec2f(rl / 14.0, 0.0)) - 0.5) * 0.8 / (1.0 + fk * fk / 196.0);
  g += (vnL(vec2i(i32(rb * 140.0), 2), vec2f(rl / 3.6, 0.0)) - 0.5) * 0.9 / (1.0 + fk * fk / 13.0);
  g += (vnL(vec2i(i32(rb * 560.0), 3), vec2f(rl / 0.9, 0.0)) - 0.5) * 1.1 / (1.0 + fk * fk / 0.81);
  g += (vnL(vec2i(i32(rb * 2100.0), 4), vec2f(rl / 0.24, 0.0)) - 0.5) * 1.2 / (1.0 + fk * fk / 0.058);
  g += (vnL(vec2i(i32(rb * 5040.0), 5), vec2f(rl / 0.1, 0.0)) - 0.5) * 1.2 / (1.0 + fk * fk / 0.01);
  g += (vnL(vec2i(i32(pb.x * 315.0) + 17, i32(pb.y * 315.0) + 17), pl / 1.6) - 0.5) * 0.4 / (1.0 + fk * fk / 2.6);
  g += (vnL(vec2i(i32(pb.x * 1008.0) + 41, i32(pb.y * 1008.0) + 41), pl / 0.5) - 0.5) * 0.5 / (1.0 + fk * fk / 0.25);
  g += (vnL(vec2i(i32(pb.x * 3150.0) + 77, i32(pb.y * 3150.0) + 77), pl / 0.16) - 0.5) * 0.6 / (1.0 + fk * fk / 0.026);
  g += (vnL(vec2i(i32(pb.x * 6300.0) + 93, i32(pb.y * 6300.0) + 93), pl / 0.08) - 0.5) * 0.7 / (1.0 + fk * fk / 0.0064);
  // finer still, radial ringlets of tens of metres and grain of a few metres, there only where a pixel is smaller than they are
  g += (vnL(vec2i(i32(rb * 16800.0), 6), vec2f(rl / 0.03, 0.0)) - 0.5) * 1.0 / (1.0 + fk * fk / 0.0036);
  g += (vnL(vec2i(i32(rb * 50400.0), 7), vec2f(rl / 0.01, 0.0)) - 0.5) * 0.9 / (1.0 + fk * fk / 0.0004);
  g += (vnL(vec2i(i32(pb.x * 12600.0) + 5, i32(pb.y * 12600.0) + 5), pl / 0.04) - 0.5) * 0.7 / (1.0 + fk * fk / 0.0016);
  g += (vnL(vec2i(i32(pb.x * 33600.0) + 9, i32(pb.y * 33600.0) + 9), pl / 0.015) - 0.5) * 0.7 / (1.0 + fk * fk / 0.0005);
  return clamp(g * 0.85, -1.0, 1.0);
}
// The planet's shadow on the ring plane at hit (planet radii from the centre), 1 in sunlight and 0 in the umbra. The
// globe is an oblate ellipsoid (flattening 0.098), so the ring plane cuts its shadow cylinder in an ellipse. The edge
// is soft for two reasons: the Sun is 3.4 arcminutes across at Saturn (0.001 rad), so the penumbra widens with the
// distance behind the limb, and the limb is air, not a wall, thinning over several scale heights of about 60 km
// (0.006 radii is some 350 km). fw is a pixel's footprint, so the edge never stair-steps.
fn ringShade(hit: vec3f, l: vec3f, pole: vec3f, fw: f32) -> f32 {
  let k = 1.0 / 0.902 - 1.0;
  let lq = l + pole * (k * dot(l, pole));
  let sd = length(cross(hit, lq)) / length(lq);
  let facing = select(0.0, 1.0, dot(hit, l) < 0.0);
  let pw = max(fw, ${PEN_SUN} * abs(dot(hit, l)) + ${PEN_AIR});
  return 1.0 - facing * (1.0 - smoothstep(1.0 - pw, 1.0 + pw, sd));
}
// Share of a slab's cells that hold a chunk of ice where the sheet's opacity is al (see cellShare in rings.js).
fn ringCells(al: f32) -> f32 { return (1.0 - pow(1.0 - min(al, 0.999), ${f(SHARE[q] / NSLAB)})) / ${f(COVER)}; }
// What the chunks drawn d metres from the camera let through, seen face on: the size classes near enough to be drawn
// each cover their share (rc: the window in cells; 1, nothing covered, beyond the largest class's reach).
fn ringChunkT(al: f32, d: f32, rc: f32) -> f32 {
  let c = min(${P_MAX[q]}, ringCells(al)) * ${f(COVER)}; var tp = 1.0; var g = 0.0; var x = 0.0;
${level.slice(0, CLASSES[q]).map((L) => `  g = ${f(L.s)} * (rc - 2.0); x = 1.0 - c * (1.0 - smoothstep(${FULL} * g, g, d)); tp *= ${L.n === 2 ? 'x * x' : 'x'};`).join('\n')}
  return tp;
}
// The opacity the smooth sheet keeps there: the chunks and what is left of the sheet together let through what the
// sheet alone did.
fn ringResidual(al: f32, tp: f32) -> f32 { return 1.0 - min(1.0, (1.0 - al) / tp); }
// Where chunks have taken over, the sheet thins as well: between them the eye sees through to what is behind the ring
// (sky, the planet, more ice), and the chunks are what hides it.
fn ringThin(al: f32, tp: f32) -> f32 { return al * (1.0 - ${THIN} * (1.0 - tp)); }
// Between the chunks the eye goes deeper into the ring, where less sunlight reaches, and the chunks are what catches
// it: the sheet behind them is dimmed by ringDeep and they are brightened by ringTop, in step, so that a patch of ring
// sends out the light it did as a smooth sheet.
fn ringDeep(tp: f32) -> f32 { return 1.0 - ${CONTRAST} * (1.0 - tp); }
fn ringTop(tp: f32) -> f32 { return 1.0 + ${CONTRAST} * tp; }`;

// The six axes through the corners of an icosahedron: a chunk's twelve faces are square to them, in pairs. The line of
// sight is cut by each pair in turn (written out, not looped: the axes are constants).
export const AXES = [[0, 0.5257311, 0.8506508], [0, -0.5257311, 0.8506508], [0.5257311, 0.8506508, 0], [-0.5257311, 0.8506508, 0], [0.8506508, 0, 0.5257311], [0.8506508, 0, -0.5257311]];
const FACES = ['i.fa.x', 'i.fa.y', 'i.fa.z', 'i.fa.w', 'i.fb.x', 'i.fb.y', 'i.fb.z', 'i.fb.w', 'i.fc.x', 'i.fc.y', 'i.fc.z', 'i.fc.w'];
const cut = (k) => `  { let ax = vec3f(${AXES[k].map(f).join(', ')}); let dn = dot(ax, dv); let on = dot(ax, o);
    let inv = 1.0 / select(dn, 1e-6, abs(dn) < 1e-6);
    let ta = (${FACES[2 * k]} - on) * inv; let tb = (-${FACES[2 * k + 1]} - on) * inv;
    let tin = min(ta, tb); t1 = min(t1, max(ta, tb));
    if (tin > t0) { t0 = tin; n = -sign(dn) * ax / sq; shade = 0.9 + 0.2 * fract(select(${FACES[2 * k + 1]}, ${FACES[2 * k]}, dn < 0.0) * 37.0); } }`;
const FRAG = /*wgsl*/`
@fragment fn fs(i: VO) -> @location(0) vec4f {
  // A lump of ice, not a ball: a solid with twelve flat faces, each at its own distance from the middle, cut off by the
  // squashed sphere that bounds it and turned its own way. The line of sight through this pixel is followed through that
  // solid (taken as parallel across one chunk), so the outline and the faces are those of a thing with a place in space
  // and turn as one when the camera goes round it.
  // (in the chunk's own axes, stretched so that the squashed sphere is the unit sphere)
  let sq = vec3f(1.0, i.lit.z, i.lit.w);
  let o = qrot(i.rot, i.bx.xyz * i.uv.x + i.by.xyz * i.uv.y) / sq; let dv = qrot(i.rot, i.vd.xyz) / sq;
  let qa = dot(dv, dv); let qb = dot(o, dv); let disc = qb * qb - qa * (dot(o, o) - 1.0);
  if (disc <= 0.0) { discard; }
  let hs = sqrt(disc) / qa;
  var t0 = -qb / qa - hs; var t1 = t0 + 2.0 * hs; var n = (o + dv * t0) / sq; var shade = 1.0;
${[0, 1, 2, 3, 4, 5].map(cut).join('\n')}
  // the edge is soft over about a pixel: the length of the line of sight inside the chunk grows from nothing there
  let alpha = clamp((t1 - t0) * i.bx.w * 0.7, 0.0, 1.0) * i.col.a;
  if (alpha <= 0.0) { discard; }
  let g = i.lit.x + i.lit.y * (${AMB} + ${1 - AMB} * max(dot(normalize(n), i.sun.xyz), 0.0)) * shade;
  return vec4f(i.col.rgb * g * alpha, alpha);
}`;

const shader = (q) => /*wgsl*/`
${GLOBALS}
struct Slab {
  ex: vec3f, s: f32,          // the slab's grid axes in the ring plane (world), cell size in metres
  ey: vec3f, amax: f32,       // radius of its largest chunks
  pole: vec3f, zc: f32,       // ring north, height of the slab's middle above the camera
  sun: vec3f, zj: f32,        // unit vector to the Sun, how far centres stray up or down
  cam: vec4f,                 // camera in the slab's grid: km from the planet's centre (xy), place inside its cell (zw)
  cell: vec4i,                // the camera's cell, the slab's seed
  fade: vec4f,                // fully drawn within, gone beyond (m); 1 on the sunlit side of the plane, 0 on the other; the camera's height above the plane (m)
  ring: vec4f,                // inner and outer edge of the rings, km
  wake: vec4f,                // the streaks at the camera: phase and its change per metre along the grid, then the same for what bends them
  bend: vec4f,
}
@group(0) @binding(1) var<uniform> S: Slab;
${ringWgsl(q)}
struct VO {
  @builtin(position) pos: vec4f, @location(0) uv: vec2f,
  @location(1) @interpolate(flat) col: vec4f,      // mean brightness of the chunk, opacity
  @location(2) @interpolate(flat) bx: vec4f,       // across the chunk as seen (world), radius in pixels
  @location(3) @interpolate(flat) by: vec4f,       // up the chunk as seen (world)
  @location(4) @interpolate(flat) vd: vec4f,       // unit vector from the camera to it
  @location(5) @interpolate(flat) lit: vec4f,      // light that has no direction, light from the Sun over its mean; how short it is along two of its axes
  @location(6) @interpolate(flat) rot: vec4f,      // how the chunk is turned (world to its own axes)
  @location(7) @interpolate(flat) sun: vec4f,      // the Sun's direction in the chunk's axes
  @location(8) @interpolate(flat) fa: vec4f,       // how far each of its twelve faces is from its middle
  @location(9) @interpolate(flat) fb: vec4f,
  @location(10) @interpolate(flat) fc: vec4f,
}
fn qrot(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
fn mixu(h: u32) -> u32 { var x = h; x ^= x >> 15u; x *= 0x2C1B3C6Du; x ^= x >> 12u; x *= 0x297A2D39u; x ^= x >> 15u; return x; }
fn unit(h: u32) -> f32 { return f32(h >> 8u) * (1.0 / 16777216.0); }
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) off: vec2i) -> VO {
  var o: VO; o.pos = vec4f(0.0, 0.0, 2.0, 1.0);
  // most cells of the window are behind the camera or beside the view: those are dropped on the cell alone, before
  // anything is worked out about the chunk in it
  let fx = G.focal / G.aspect;
  let cc = (vec2f(off) + 0.5 - S.cam.zw) * S.s; let cw = S.ex * cc.x + S.ey * cc.y + S.pole * S.zc;
  let cv = vec3f(dot(cw, G.right), dot(cw, G.up), dot(cw, G.fwd)); let room = 0.71 * S.s + S.zj + S.amax;
  if (dot(cc, cc) + S.zc * S.zc > (S.fade.y + room) * (S.fade.y + room) || cv.z < -room
    || abs(cv.x) * fx - cv.z > room * sqrt(fx * fx + 1.0) || abs(cv.y) * G.focal - cv.z > room * sqrt(G.focal * G.focal + 1.0)) { return o; }
  // everything about a chunk comes from the number of its cell, so it is the same chunk whenever it is seen
  let cell = S.cell.xy + off;
  let h0 = mixu((u32(cell.x) * 0x9E3779B1u) ^ mixu((u32(cell.y) * 0x85EBCA77u) ^ (u32(S.cell.z) * 0xC2B2AE3Du)));
  let h1 = mixu(h0 + 0x68E31DA4u); let h2 = mixu(h1 + 0xB5297A4Du); let h3 = mixu(h2 + 0x1B56C4E9u);
  let u = inverseSqrt(1.0 + 3.0 * unit(h0));       // sizes from half to full, many small and few large
  let a = S.amax * u;
  let jr = 0.5 - ${RATIO} * u;                           // room to stray without leaving the cell
  let rel = (vec2f(off) + 0.5 + (vec2f(unit(h1), unit(h2)) * 2.0 - 1.0) * jr - S.cam.zw) * S.s;
  let z = S.zc + (unit(h3) * 2.0 - 1.0) * S.zj;
  let d = length(vec3f(rel, z));
  // a class fades out with distance before its chunks are small enough to twinkle, and a chunk about to touch the lens goes
  let fadeW = (1.0 - smoothstep(S.fade.x, S.fade.y, d)) * smoothstep(1.6 * a, 3.2 * a, d);
  if (fadeW <= 0.0) { return o; }
  let w = S.ex * rel.x + S.ey * rel.y + S.pole * z;
  let v = vec3f(dot(w, G.right), dot(w, G.up), dot(w, G.fwd));
  let reach = a * 1.3;
  if (v.z < -reach || abs(v.x) * fx - v.z > reach * sqrt(fx * fx + 1.0) || abs(v.y) * G.focal - v.z > reach * sqrt(G.focal * G.focal + 1.0)) { return o; }
  // is there a chunk in this cell: the ring's own profile at this radius decides how many cells are filled
  let pk = S.cam.xy + rel * 0.001; let km = length(pk);
  if (km < S.ring.x || km > S.ring.y) { return o; }
  let pr = ringProf(km / ${f(R_KM)}, 0.0);
  let h4 = mixu(h3 + 0x7F4A7C15u); let h5 = mixu(h4 + 0x3C6EF372u);
  // more of them along the streaks the dense rings gather into, fewer between (none of that in the thin C ring)
  let streak = cos(S.wake.x + dot(S.wake.yz, rel) + 1.3 * sin(S.bend.x + dot(S.bend.yz, rel)));
  if (unit(h4) >= min(${P_MAX[q]}, ringCells(pr.a) * (1.0 + ${WAKE_AMP} * smoothstep(0.15, 0.5, pr.a) * streak))) { return o; }
  // lit as the sheet is at this spot, so the ring is no brighter or darker for having been resolved
  let l = S.sun; let ls = dot(l, S.pole); let sunF = 0.25 + 0.75 * abs(ls);
  let shade = ringShade((S.ex * pk.x + S.ey * pk.y) / ${f(R_KM)}, l, S.pole, 0.0);
  let through = (0.06 + 1.1 * pr.a * (1.0 - pr.a)) * sunF;
  // a cheap stand-in for chunks shading one another: the deeper in the layer, the denser the ring there, and the lower the
  // Sun, the more of the light is taken by the chunks above and toward the Sun
  let depth = 0.5 - 0.5 * clamp((z + S.fade.w) * sign(ls) / ${f(THICK / 2)}, -1.0, 1.0);
  let occ = depth * smoothstep(0.05, 0.6, pr.a) * (1.0 - smoothstep(0.1, 0.6, abs(ls))) * (0.65 + 0.35 * (0.5 + 0.5 * streak));
  let direct = mix(through, sunF * (1.0 - ${OCC} * occ), S.fade.z) * shade; let glow = ${SHADOW_FLOOR} * sunF * (1.0 - shade);
  let vd = w / d;
  // the mean over the visible face of a sphere lit at this phase angle: the chunk is drawn brighter or darker around it
  let ca = clamp(dot(l, -vd), -1.0, 1.0); let ph = acos(ca);
  // (lit from behind, a chunk is allowed to be darker than the sheet: its unlit faces are what is seen)
  let mean = max(${AMB} + ${1 - AMB} * 0.6667 * (sin(ph) + (3.14159265 - ph) * ca) / 3.14159265, ${MEAN_MIN});
  let tint = (0.86 + 0.28 * unit(h5)) * (1.0 + (unit(mixu(h5)) - 0.5) * vec3f(-0.07, 0.0, 0.09));
  // brighter than the sheet by as much as the sheet between the chunks is darker, and more so on the sunward side of the layer
  let top = ringTop(ringChunkT(pr.a, d, S.fade.y / S.s + 2.0)) * (1.0 + 0.3 * clamp((z + S.fade.w) / ${f(THICK / 2)}, -1.0, 1.0) * sign(ls));
  o.col = vec4f(pr.rgb * tint * 2.0 * (direct + glow) * top, fadeW);
  o.lit = vec4f(glow / max(direct + glow, 1e-6), direct / max(direct + glow, 1e-6) / mean, 0.0, 0.0);
  // a square facing the camera, a little larger than the chunk so its edge can be soft
  let rpx = a / d * G.focal * G.viewport.y * 0.5;
  let pad = min(1.0 + 1.0 / max(rpx, 0.01), 2.5);
  let bx = normalize(cross(vd, G.up)); let by = cross(bx, vd);
  // the chunk is shorter along two of its own axes: the square is only as wide and as tall as it looks from here
  let rot = normalize(vec4f(unit(mixu(h1)), unit(mixu(h2)), unit(mixu(h3)), unit(mixu(h4))) - 0.5 + 1e-4);
  let sq = vec3f(1.0, 1.0 - ${SQUASH} * unit(mixu(h4 + 1u)), 1.0 - ${SQUASH} * unit(mixu(h5 + 1u)));
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0) * (vec2f(length(qrot(rot, bx) * sq), length(qrot(rot, by) * sq)) + pad - 1.0);
  let p = w + (bx * corner.x + by * corner.y) * a;
  let pv = vec3f(dot(p, G.right), dot(p, G.up), dot(p, G.fwd));
  o.pos = vec4f(pv.x * fx, pv.y * G.focal, 0.5 * pv.z, pv.z);
  o.uv = corner; o.bx = vec4f(bx, rpx); o.by = vec4f(by, 0.0); o.vd = vec4f(vd, 0.0);
  o.rot = rot; o.sun = vec4f(qrot(rot, l), 0.0); o.lit.z = sq.y; o.lit.w = sq.z;
  let f0 = mixu(h5 + 0x51ED270Bu); let f1 = mixu(f0 + 0x2545F491u); let f2 = mixu(f1 + 0x9E3779B9u);
  o.fa = ${FACE0} + ${FACE1} * vec4f(unit(f0), unit(f0 * 0x01000193u), unit(f0 * 0x85EBCA6Bu), unit(f0 * 0xC2B2AE35u));
  o.fb = ${FACE0} + ${FACE1} * vec4f(unit(f1), unit(f1 * 0x01000193u), unit(f1 * 0x85EBCA6Bu), unit(f1 * 0xC2B2AE35u));
  o.fc = ${FACE0} + ${FACE1} * vec4f(unit(f2), unit(f2 * 0x01000193u), unit(f2 * 0x85EBCA6Bu), unit(f2 * 0xC2B2AE35u));
  return o;
}
${FRAG}`;

// The close-up layer. update() is given the camera from the planet's centre (km, float64, world axes), the ring's
// north pole, the unit vector to the Sun and the ring's edges (km); it returns the window in cells (0 when the camera
// is too far for any chunk to show, and then nothing is drawn or written).
export function initRingParticles(gpu, globalsBuf, q) {
  const { device, queue } = gpu, R = CAP[q], STRIDE = 256;
  const order = orderBuffer(R), vb = device.createBuffer({ size: order.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  queue.writeBuffer(vb, 0, order);
  const module = device.createShaderModule({ code: shader(q) });
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
    { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { hasDynamicOffset: true, minBindingSize: 160 } }] });
  const pipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: 4, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'sint16x2' }] }] },
    fragment: { module, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] },
    primitive: { topology: 'triangle-strip' },
  });
  const ub = device.createBuffer({ size: STRIDE * NSLAB, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bind = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: { buffer: ub, size: 160 } }] });
  const data = new ArrayBuffer(STRIDE * NSLAB), fv = new Float32Array(data), iv = new Int32Array(data);
  const draws = new Int32Array(NSLAB * 5 * 3), gap = new Float64Array(NSLAB), mm = new Int32Array(NSLAB), slabOrder = new Int32Array(NSLAB), dyn = new Uint32Array(1);
  const ex0 = new Float64Array(3), ey0 = new Float64Array(3);
  const QUAD = [Math.PI / 4, 3 * Math.PI / 4, -3 * Math.PI / 4, -Math.PI / 4];   // middle of each quadrant, in the order of orderBuffer
  let nd = 0, drawn = 0;
  function update(rel, pole, sun, inner, outer) {
    nd = 0; drawn = 0;
    const focal = 1 / Math.tan(cam.fov / 2), aspect = innerWidth / innerHeight, rc = windowCells(q, focal, innerHeight);
    const Z = (rel[0] * pole[0] + rel[1] * pole[1] + rel[2] * pole[2]) * 1000, reach = gone(0, rc), top = THICK / 2;
    if (Math.abs(Z) > reach + top) return 0;
    // a frame fixed in the ring plane (the pole does not move, so neither does this)
    const ax = Math.abs(pole[2]) < 0.9 ? 2 : 0, a0 = ax === 0 ? 1 : 0, a1 = 0, a2 = ax === 2 ? 1 : 0;
    ex0[0] = a1 * pole[2] - a2 * pole[1]; ex0[1] = a2 * pole[0] - a0 * pole[2]; ex0[2] = a0 * pole[1] - a1 * pole[0];
    const n = Math.hypot(ex0[0], ex0[1], ex0[2]); ex0[0] /= n; ex0[1] /= n; ex0[2] /= n;
    ey0[0] = pole[1] * ex0[2] - pole[2] * ex0[1]; ey0[1] = pole[2] * ex0[0] - pole[0] * ex0[2]; ey0[2] = pole[0] * ex0[1] - pole[1] * ex0[0];
    const X0 = rel[0] * ex0[0] + rel[1] * ex0[1] + rel[2] * ex0[2], Y0 = rel[0] * ey0[0] + rel[1] * ey0[1] + rel[2] * ey0[2], rho = Math.hypot(X0, Y0);
    if (rho < inner - reach / 1000 || rho > outer + reach / 1000) return 0;
    // the view: how far it leans from the plane, and the cone that holds its four corners (with room for a chunk close by)
    const fz = cam.fwd[0] * pole[0] + cam.fwd[1] * pole[1] + cam.fwd[2] * pole[2];
    const fX = cam.fwd[0] * ex0[0] + cam.fwd[1] * ex0[1] + cam.fwd[2] * ex0[2], fY = cam.fwd[0] * ey0[0] + cam.fwd[1] * ey0[1] + cam.fwd[2] * ey0[2];
    const cone = Math.atan(Math.sqrt(1 + aspect * aspect) / focal) + 0.35, az0 = Math.atan2(fY, fX);
    // how far round the plane the view reaches either side of where it points: from its four corners, or all the way
    // round when it takes in the pole or comes near it
    let spread = 0;
    for (let k = 0; k < 4; k++) {
      const sx = (k & 1 ? 1 : -1) * aspect / focal, sy = (k & 2 ? 1 : -1) / focal; let cx = 0, cy = 0, cz = 0;
      for (let a = 0; a < 3; a++) { const v = cam.fwd[a] + cam.right[a] * sx + cam.up[a] * sy; cx += v * ex0[a]; cy += v * ey0[a]; cz += v * pole[a]; }
      if (Math.abs(cz) > 1.7 * Math.hypot(cx, cy)) { spread = Math.PI; break; }
      let da = Math.atan2(cy, cx) - az0; da -= 2 * Math.PI * Math.round(da / (2 * Math.PI)); spread = Math.max(spread, Math.abs(da) + 0.35);
    }
    if (Math.hypot(fX, fY) < 0.5) spread = Math.PI;
    // the streaks: lines of equal phase are spirals at a fixed slant, so the phase is a whole number of turns round the
    // planet plus a multiple of the logarithm of the radius; here, its value and slope at the camera
    const rm = rho * 1000, turns = 2 * Math.PI * WAKE_R_KM * 1000 / WAKE_M, wA = Math.round(turns * Math.sin(WAKE_PITCH * Math.PI / 180)), wB = turns * Math.cos(WAKE_PITCH * Math.PI / 180);
    const bA = -Math.round(turns * 0.11), bB = turns * 0.17, th0 = Math.atan2(Y0, X0), lr = Math.log(Math.max(rm, 1));
    const wP = (wA * th0 + wB * lr) % (2 * Math.PI), bP = (bA * th0 + bB * lr) % (2 * Math.PI), ux = X0 / Math.max(rho, 1e-9), uy = Y0 / Math.max(rho, 1e-9);
    const wX = (wB * ux - wA * uy) / rm, wY = (wB * uy + wA * ux) / rm, bX = (bB * ux - bA * uy) / rm, bY = (bB * uy + bA * ux) / rm;
    const ls = sun[0] * pole[0] + sun[1] * pole[1] + sun[2] * pole[2], lit = ss(-top, top, Z * Math.sign(ls));
    for (let k = 0; k < NSLAB; k++) {
      const sl = SLABS[k], L = level[sl.l], zc = sl.z - Z, g = gone(sl.l, rc), out = Math.max(Math.abs(zc) - sl.half, 0);
      gap[k] = out; mm[k] = 0;
      if (out >= g || sl.l >= CLASSES[q]) continue;
      let m = Math.min(R, rc);
      if (out > 0) {
        // the camera is above or below this slab: psi is the angle of the view from straight toward it
        const psi = Math.acos(Math.max(-1, Math.min(1, fz * Math.sign(zc))));
        if (psi - cone >= Math.PI / 2) continue;                                              // looking away from it
        if (psi + cone < Math.PI / 2 - 0.05) m = Math.min(m, Math.ceil((Math.abs(zc) + sl.half) * Math.tan(psi + cone) / L.s) + 2);   // only the patch in view
      }
      mm[k] = m;
      const th = k * 0.61, c = Math.cos(th), s = Math.sin(th), o = k * (STRIDE / 4);
      const X = (X0 * c + Y0 * s) * 1000 / L.s, Y = (Y0 * c - X0 * s) * 1000 / L.s, ix = Math.floor(X), iy = Math.floor(Y);
      for (let a = 0; a < 3; a++) { fv[o + a] = ex0[a] * c + ey0[a] * s; fv[o + 4 + a] = ey0[a] * c - ex0[a] * s; fv[o + 8 + a] = pole[a]; fv[o + 12 + a] = sun[a]; }
      fv[o + 3] = L.s; fv[o + 7] = L.a; fv[o + 11] = zc; fv[o + 15] = ZJ;
      fv[o + 16] = X0 * c + Y0 * s; fv[o + 17] = Y0 * c - X0 * s; fv[o + 18] = X - ix; fv[o + 19] = Y - iy;
      iv[o + 20] = ix; iv[o + 21] = iy; iv[o + 22] = k + 1; iv[o + 23] = 0;
      fv[o + 24] = FULL * g; fv[o + 25] = g; fv[o + 26] = lit; fv[o + 27] = Z;
      fv[o + 28] = inner; fv[o + 29] = outer; fv[o + 30] = 0; fv[o + 31] = 0;
      fv[o + 32] = wP; fv[o + 33] = wX * c + wY * s; fv[o + 34] = wY * c - wX * s; fv[o + 36] = bP; fv[o + 37] = bX * c + bY * s; fv[o + 38] = bY * c - bX * s;
    }
    // slabs from the farthest above or below to the one the camera is in
    for (let k = 0; k < NSLAB; k++) slabOrder[k] = k;
    for (let a = 1; a < NSLAB; a++) { const v = slabOrder[a]; let b = a - 1; while (b >= 0 && gap[slabOrder[b]] < gap[v]) { slabOrder[b + 1] = slabOrder[b]; b--; } slabOrder[b + 1] = v; }
    for (let j = 0; j < NSLAB; j++) {
      const k = slabOrder[j], m = mm[k]; if (!m) continue;
      const th = k * 0.61;
      for (let qd = 0; qd < 4; qd++) {
        let da = QUAD[qd] + th - az0; da -= 2 * Math.PI * Math.round(da / (2 * Math.PI));
        if (Math.abs(da) > spread + Math.PI / 4) continue;                                    // this quarter of the grid is out of view
        draws[nd++] = k; draws[nd++] = qd * R * R + R * R - m * m; draws[nd++] = m * m; drawn += m * m;
      }
      draws[nd++] = k; draws[nd++] = 4 * R * R + 4 * (R - m); draws[nd++] = 4 * m + 1; drawn += 4 * m + 1;
    }
    if (nd) queue.writeBuffer(ub, 0, data);
    return nd ? rc : 0;
  }
  function draw(pass) {
    if (!nd) return;
    pass.setPipeline(pipeline); pass.setVertexBuffer(0, vb);
    for (let j = 0; j < nd; j += 3) { dyn[0] = draws[j] * STRIDE; pass.setBindGroup(0, bind, dyn, 0, 1); pass.draw(4, draws[j + 2], 0, draws[j + 1]); }
  }
  return { update, draw, drawn: () => drawn };
}
