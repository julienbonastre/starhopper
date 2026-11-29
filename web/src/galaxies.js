// Detailed galaxies: every catalogued galaxy with a known size, tilt and Hubble type (and the Milky Way itself).
// Far away each is a point; closer, a cheap analytic disc-and-bulge impostor; the few that fill the view are
// ray-marched as volumes with spiral arms, star-forming knots and dust lanes (at reduced resolution).
// The same light model, normalised to the catalogued luminosity, is used at every tier so they cross-fade cleanly.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';
import { drawLattice } from './cull.js';

// Value noise, read from a small repeating 3D texture of random values (one filtered fetch instead of eight hashes).
// The fill-star shader never asks for detail, so it gets a stub and needs no texture.
const NOISE_N = 64;
const NOISE_TEX = /*wgsl*/`
@group(0) @binding(2) var noiseTex: texture_3d<f32>;
@group(0) @binding(3) var noiseSmp: sampler;
fn vnoise(p: vec3f) -> f32 {
  let i = floor(p); var f = p - i; f = f * f * (3.0 - 2.0 * f);
  return textureSampleLevel(noiseTex, noiseSmp, (i + f + 0.5) / ${NOISE_N}.0, 0.0).r;
}
`;
const NOISE_STUB = /*wgsl*/`fn vnoise(p: vec3f) -> f32 { return 0.5; }
`;
const MODEL = /*wgsl*/`
const THIN = 0.74;
struct GalP { fb: f32, rb: f32, h: f32, hz: f32, hzt: f32, col: f32, pitch: f32, arms: f32, armC: f32, clump: f32, bar: f32, qz: f32, wind: f32, phase: f32, wob: f32, irr: f32, seed: f32 }
// Hubble sequence: 0 E, 1 S0, 2 Sa, 3 Sab, 4 Sb, 5 Sbc, 6 Sc, 7 Scd, 8 Sd/Sm, 9 Irr
const FB = array<f32, 10>(1.0, 0.55, 0.42, 0.34, 0.26, 0.18, 0.12, 0.08, 0.04, 0.0);
const PITCH = array<f32, 10>(9.0, 9.0, 9.0, 11.0, 14.0, 17.0, 20.0, 24.0, 28.0, 30.0);
const ARMC = array<f32, 10>(0.0, 0.0, 0.5, 0.6, 0.72, 0.8, 0.85, 0.7, 0.12, 0.0);
const CLUMP = array<f32, 10>(0.0, 0.0, 0.15, 0.2, 0.3, 0.4, 0.5, 0.65, 0.9, 1.0);
fn galParams(t: u32, flat: f32, seed: u32) -> GalP {
  let b = min(t & 15u, 9u);
  var p: GalP;
  p.fb = FB[b]; p.armC = ARMC[b]; p.clump = CLUMP[b];
  p.rb = select(0.045 + 0.12 * p.fb, 0.17, b == 0u);
  p.h = 0.27; p.hz = select(0.022, 0.1, b == 9u); if (b == 1u) { p.hz = 0.035; }
  // A second, thicker disc of old stars (three times the height, a quarter of the light), as the Milky Way and most
  // spirals have: it is what gives an edge-on disc a body instead of a ruled line. Irregulars are thick already.
  // col: the disc's column through the mid-plane, in units of (mid-plane density x 2 hz), for the thin-sheet views.
  p.hzt = p.hz * select(3.0, 1.0, b == 9u);
  p.col = 1.0 / (THIN + (1.0 - THIN) * p.hz / p.hzt);
  p.pitch = 1.0 / tan(radians(PITCH[b]));
  p.arms = select(2.0, 4.0, ((seed >> 3u) & 3u) == 0u && b >= 5u);
  p.bar = f32((t >> 4u) & 3u) * select(1.0, 0.5, ((t >> 4u) & 3u) == 2u);
  p.qz = flat;
  p.wind = select(-1.0, 1.0, (seed & 2u) != 0u);
  p.phase = f32((seed >> 8u) & 255u) * 0.0246;
  p.wob = 0.0;                                   // arm wander where there is no fine detail yet (the sprite sets it)
  // irregulars (type 9) are drawn by irrLight: 1 any, 2 the Large Magellanic Cloud (bit 6), 3 the Small (bit 7)
  p.irr = 0.0; p.seed = f32(seed & 16777215u);
  if (b == 9u) { p.irr = select(select(1.0, 2.0, (t & 64u) != 0u), 3.0, (t & 128u) != 0u); p.bar = 0.0; }
  return p;
}
// Surface brightness is shown as the flux falling on one pixel of a reference view (1000 px tall, 60 degrees), so the
// balance between stars and extended light does not depend on the window size.
const OMEGA = 1.3333e-6;
const OLD = vec3f(1.0, 0.79, 0.54);
const YOUNG = vec3f(0.66, 0.80, 1.0);
const HII = vec3f(1.0, 0.28, 0.42);
const RBAR = 0.3;      // a bar's half-length, in galaxy radii (the Milky Way's: about 4 kpc of 13.4)
// emission (rgb, luminosity per unit volume for a galaxy of unit radius and unit luminosity) and dust (a) at q.
// Fractal noise for structure, five octaves from about a thirteenth of the radius down. Each octave is used only
// where it can be seen for what it is: not so close to the camera (t, in radii) that one cell spans the sky, and not
// so far that a cell is smaller than a pixel (foot: the size of a pixel there, in radii). Each is rotated against
// the last so the lattices never line up. Returns the first three octaves and the weighted sum, all around 0.5.
fn galNoise(q: vec3f, sd: f32, t: f32, foot: f32) -> vec4f {
  var p = vec3f(q.x * 0.8 - q.y * 0.6, q.x * 0.6 + q.y * 0.8, q.z * 2.2) * 13.0 + sd;
  var c = 1.0 / 13.0; var amp = 0.5; var sum = 0.0; var fine = 0.0;
  var o = vec3f(0.5);
  for (var i = 0; i < 5; i++) {
    let w = smoothstep(c * 1.2, c * 3.5, t) * (1.0 - smoothstep(c * 0.25, c * 0.6, foot));
    if (w > 0.0) { let n = (vnoise(p) - 0.5) * w; sum += amp * n; if (i < 3) { o[i] = 0.5 + n; } if (i >= 2) { fine += amp * n; } }
    p = vec3f(p.x * 0.54 + p.y * 0.84, -p.x * 0.84 + p.y * 0.54, p.z) * 2.2 + 9.1; c /= 2.2; amp *= 0.82;
  }
  return vec4f(0.5 + (o.x - 0.5) * 0.6 + (o.y - 0.5) * 0.4, o.z, 0.5 + fine * 1.7, 0.5 + sum);
}
// Irregular galaxies. They have no bulge and no nucleus: their light is a lopsided, patchy body whose pieces differ
// from galaxy to galaxy. Each is a sum of Gaussian blobs in the disc plane (radii in galaxy radii; the weights add up
// to 1, so the total light is the catalogued one), placed from the galaxy's seed, so it is the same in every frame.
// The two Magellanic Clouds are shaped by hand after the real ones: the Large has an off-centre stellar bar, a
// lopsided disc, one ragged arm and 30 Doradus (the brightest star-forming knot, beyond the bar's eastern end); the
// Small is a bent wedge, brighter at one end and clumpy. Returns colour times surface density (integral 1).
fn rnd(i: u32) -> f32 {
  var x = i * 747796405u + 2891336453u; x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; return f32((x >> 22u) ^ x) / 4294967296.0;
}
fn gs2(d: vec2f, s: vec2f) -> f32 { let u = d / s; return exp(-0.5 * dot(u, u)) / (6.2831853 * s.x * s.y); }
fn rot2(p: vec2f, a: f32) -> vec2f { let c = cos(a); let s = sin(a); return vec2f(p.x * c + p.y * s, -p.x * s + p.y * c); }
fn irrLight(q: vec2f, p: GalP, nf: f32, detail: f32) -> vec3f {
  let sd = u32(p.seed);
  let mot = mix(1.0, clamp(0.2 + 1.6 * nf, 0.25, 2.0), detail);      // fine mottling, only where there is detail to show
  let mid = mix(OLD, YOUNG, 0.22);
  var c = vec3f(0.0);
  if (p.irr < 1.5) {
    // any irregular: a lopsided ellipse, sometimes a loose bar, and half a dozen star-forming knots
    let a0 = 6.2831853 * rnd(sd); let ell = 0.62 + 0.25 * rnd(sd + 1u);
    let c0 = vec2f(rnd(sd + 2u) - 0.5, rnd(sd + 3u) - 0.5) * 0.16;
    let qq = rot2(q - c0, a0);
    let wb = 0.14 * step(0.45, rnd(sd + 4u));
    c += mid * (0.46 - wb) * gs2(qq, vec2f(0.34, 0.34 * ell)) * mot;
    c += OLD * wb * gs2(rot2(q - c0 - 0.05 * vec2f(cos(a0 + 1.0), sin(a0 + 1.0)), a0 + 0.3), vec2f(0.17, 0.06)) * mot;
    c += OLD * 0.1 * gs2(q, vec2f(0.6, 0.5)) * 0.5;
    for (var i = 0u; i < 6u; i++) {
      let k = sd + 16u + i * 5u;
      let rr = 0.06 + 0.40 * rnd(k); let an = 6.2831853 * rnd(k + 1u);
      let pk = c0 + rot2(vec2f(cos(an) * rr, sin(an) * rr * ell), -a0);
      let w = 0.04 * (0.5 + rnd(k + 2u)) + select(0.0, 0.035, i == 0u);
      let hot = smoothstep(0.65, 1.0, rnd(k + 3u));
      c += mix(YOUNG, HII * 1.3, hot) * w * gs2(q - pk, vec2f(1.0, 1.0) * (0.04 + 0.03 * rnd(k + 4u))) * mix(1.0, mot, 0.5);
    }
    return c;
  }
  if (p.irr < 2.5) {
    // Large Magellanic Cloud. The disc's centre lies off the bar's, and the bar is a little askew to it.
    let ea0 = atan2(q.y + 0.04, q.x - 0.07);
    let lop0 = clamp(1.0 + 0.3 * cos(ea0 - 0.9) + 0.2 * cos(2.0 * ea0 + 2.1 + 0.002 * p.seed) + 0.12 * cos(3.0 * ea0 + 0.7), 0.4, 1.7);
    c += mid * 0.46 * gs2(rot2(q - vec2f(0.07, -0.04), 0.35), vec2f(0.37, 0.30)) * mot * mix(1.0, lop0, smoothstep(0.05, 0.4, length(q - vec2f(0.07, -0.04))));
    c += OLD * 0.28 * gs2(rot2(q, 0.14), vec2f(0.15, 0.05)) * mix(1.0, mot, 0.7);
    // 30 Doradus (the Tarantula): beyond the bar's eastern end and a little north of it, wrapped in glowing gas
    let dor = vec2f(0.32, 0.09);
    c += mix(YOUNG, HII * 1.4, 0.55) * 0.03 * gs2(q - dor, vec2f(0.036, 0.036));
    c += HII * 0.018 * gs2(q - dor, vec2f(0.07, 0.06));
    // other knots, most of them on the eastern side as in the real cloud
    for (var i = 0u; i < 7u; i++) {
      let k = sd + 40u + i * 5u;
      let pk = vec2f(0.0 + 0.5 * rnd(k), -0.30 + 0.6 * rnd(k + 1u));
      let w = 0.012 * (0.5 + rnd(k + 2u));
      c += mix(YOUNG, HII, smoothstep(0.6, 1.0, rnd(k + 3u)) * 0.8) * w * gs2(q - pk, vec2f(1.0) * (0.038 + 0.025 * rnd(k + 4u))) * mix(1.0, mot, 0.5);
    }
    // one patchy arm, off the bar's western end and round to the south: a few knots along a logarithmic arc, some missing
    // and each of its own brightness, with only a trace of light between them
    let ctr = vec2f(0.03, -0.02);
    for (var j = 0u; j < 8u; j++) {
      let k = sd + 120u + j * 3u;
      let ph = 0.25 + 0.26 * f32(j) + (rnd(k) - 0.5) * 0.2; let ra = 0.30 * exp(0.5 * ph) * (1.0 + (rnd(k + 1u) - 0.5) * 0.12);
      let pk = ctr + ra * vec2f(cos(3.0 + ph), sin(3.0 + ph));
      let w = 0.009 * smoothstep(0.25, 0.6, rnd(k + 2u)) * (0.4 + rnd(k + 1u));
      c += mix(YOUNG, OLD, 0.4) * w * gs2(q - pk, vec2f(1.0) * (0.035 + 0.025 * rnd(k + 2u))) * mix(1.0, mot, 0.5);
    }
    // the faint outer envelope: its centre is off the bar's, and its edge swells and sags
    let ec = q - vec2f(0.05, 0.0); let ea = atan2(ec.y, ec.x);
    let lop = clamp(1.0 + 0.32 * cos(ea - 0.9) + 0.22 * cos(2.0 * ea + 2.1 + 0.002 * p.seed) + 0.14 * cos(3.0 * ea + 0.7), 0.35, 1.8);
    c += OLD * 0.08 * gs2(ec - vec2f(-0.04, 0.06), vec2f(0.55, 0.47)) * lop;
    return c;
  }
  // Small Magellanic Cloud: a stubby wedge, about two to one, a little bent: broad and brighter at its south-western
  // end (x < 0), narrower toward the north-east, and clumpy along its whole length, with no peak at the middle
  let r = rot2(q, 0.4);
  let x0 = -0.12; let yc = 0.16 * r.x * r.x;
  let w = mix(0.19, 0.11, smoothstep(-0.25, 0.4, r.x));
  let dx = r.x - x0;
  let along = select(exp(-dx / 0.2), exp(-0.5 * dx * dx / 0.0256), dx < 0.0) / 0.4005;
  let dy = r.y - yc;
  let smo = 0.32 * along * exp(-0.5 * dy * dy / (w * w)) / (2.5066 * w);
  c += mix(OLD, YOUNG, 0.3) * smo * mix(1.0, mot, 0.85) * (0.55 + 0.9 * rnd(sd + 90u + u32(max(r.x + 1.0, 0.0) * 5.0)));
  c += OLD * 0.12 * gs2(r - vec2f(0.1, 0.05), vec2f(0.38, 0.26));
  // ten clumps spread over the whole body, each its own size and brightness (the wedge breaks up, it is not a smooth tail)
  for (var i = 0u; i < 10u; i++) {
    let k = sd + 60u + i * 5u;
    let xk = -0.28 + 0.7 * (f32(i) + rnd(k + 6u)) / 10.0;
    let wi = mix(0.19, 0.11, smoothstep(-0.25, 0.4, xk));
    let pk = vec2f(xk, 0.16 * xk * xk + (rnd(k + 1u) - 0.5) * 1.4 * wi);
    let wk = 0.040 * (0.4 + 1.2 * rnd(k + 2u)) * mix(1.3, 0.8, smoothstep(-0.25, 0.4, xk));
    c += mix(mix(OLD, YOUNG, 0.5), mix(YOUNG, HII, 0.6), smoothstep(0.65, 1.0, rnd(k + 3u))) * wk * gs2(r - pk, vec2f(1.0) * (0.04 + 0.035 * rnd(k + 4u))) * mix(1.0, mot, 0.5);
  }
  return c;
}
// detail 0 skips the noise (used by the impostor's bulge-only path and by low settings).
// qn: where the noise is looked up (the volume march keeps it on unjittered shells, so cloud detail finer than a
// step survives; everything smooth uses the jittered q)
// wide: 1 in the volume march, where a dust layer thinner than a pixel is spread over the pixel (same column), so a
// distant edge-on lane is a soft dark band and not a row of specks; 0 where the mid-plane value itself is wanted.
fn galEmit(q: vec3f, qn: vec3f, p: GalP, sd: f32, detail: f32, t: f32, foot: f32, wide: f32) -> vec4f {
  let r2 = dot(q.xy, q.xy); let r = sqrt(r2);
  let s2 = r2 + q.z * q.z / (p.qz * p.qz);
  let bul = p.fb / (9.8696 * p.qz * p.rb * p.rb * p.rb) * pow(1.0 + s2 / (p.rb * p.rb), -2.0) * (1.0 - smoothstep(1.0, 1.7, sqrt(s2)));
  if (p.fb >= 0.999) { return vec4f(OLD * bul, 0.0); }
  let az = abs(q.z);
  let rad = (1.0 - p.fb) / (12.566 * p.h * p.h) * exp(-r / p.h) * (1.0 - smoothstep(0.75, 1.65, r));
  let disc = rad * THIN / p.hz * exp(-az / p.hz);                       // the thin disc: arms, young stars, gas
  let thick = rad * (1.0 - THIN) / p.hzt * exp(-az / p.hzt);            // the thick disc: old stars, featureless
  if (disc + thick < 1e-4 && bul < 1e-4 && p.irr < 0.5) { return vec4f(0.0); }
  // Each galaxy's arms are its own, from its seed (the same in every frame and at every tier): a lopsided, slightly
  // off-centre disc, a pitch that opens and closes with radius, arms of unequal strength that fade in and out, and
  // spurs that come and go. (The pitch term is the integral of a bounded variation, so the phase never turns back.)
  let us = u32(p.seed) * 5u;
  let g1 = rnd(us + 1u); let g2 = rnd(us + 2u); let g3 = rnd(us + 3u); let g4 = rnd(us + 4u);
  let qa = q.xy - (vec2f(g3, g4) - 0.5) * 0.14 * smoothstep(0.05, 0.5, r);
  let ra = length(qa);
  let lr = log(max(ra, 0.02));
  let th = atan2(qa.y, qa.x) * p.wind;
  var n1 = 0.5; var n2 = 0.5; var nf = 0.5; var nc = 0.5; var wob = 0.0;
  // real arms are not ruled spirals: a slow wander in phase bends, forks and breaks them (on a lattice turned
  // away from the axes)
  let wd = max(detail, p.wob);
  if (wd > 0.0) { wob = (vnoise(vec3f(q.x * 1.9 + q.y * 1.6, q.y * 1.9 - q.x * 1.6, 0.37) + sd * 1.3) - 0.5) * (2.4 + 2.6 * g1) * wd; }
  // A barred galaxy's arms spring from the ends of its bar: their phase is set so that an arm's crest passes
  // through each end (the bar lies at half the phase angle, and reaches RBAR), and they are held off inside it.
  var barOff = 0.0; var r0 = 0.04; var r1 = 0.22;
  if (p.bar > 0.0) { barOff = -(p.arms * (p.phase * 0.5 * p.wind - log(RBAR) * p.pitch) + p.phase); r0 = RBAR * 0.7; r1 = RBAR * 1.2; }
  let ph = p.arms * (th - (lr + (0.07 + 0.1 * g1) * sin(lr * (1.5 + 2.0 * g2) + 6.283 * g3)) * p.pitch) + p.phase + barOff + wob;
  let c = 0.5 + 0.5 * cos(ph);
  let c2 = 0.5 + 0.5 * cos(2.0 * ph + 1.3 - wob * 1.6);          // spurs and secondary arms at twice the count
  let inner = smoothstep(r0, r1, r) * (1.0 - 0.6 * smoothstep(0.8, 1.4, r));     // arms calm down toward the rim
  let c4 = c * c * c * c;
  let strength = (1.0 + 0.45 * cos(th - 6.283 * g4)) * (0.8 + 0.2 * cos(lr * 3.0 + 6.283 * g2));
  let spur = 0.3 + 1.4 * max(0.0, sin(lr * 2.5 + 6.283 * g3));
  let arm = c4 * 2.05 * strength + c2 * c2 * 1.17 * spur;      // main arms + spurs; mean about 1 around the circle
  if (detail > 0.0) { let n = galNoise(qn, sd, t, foot); n1 = n.x; n2 = n.y; nc = n.z; nf = n.w; }
  // (the bulge is old stars and stays smooth: the patchy detail fades out toward the centre)
  let dd = detail * smoothstep(0.12, 0.4, r);
  let clumps = mix(1.0, 0.25 + 1.5 * n1, p.clump * (0.5 + 0.5 * dd));
  // star formation is patchy along the arms: they break into bright stretches and gaps
  let knot = mix(1.0, 0.3 + 1.4 * smoothstep(0.3, 0.7, n1), dd);
  // ... and the whole disc is mottled with star clouds a few hundred parsecs across
  let discE = disc * mix(1.0, arm * knot, p.armC * inner) * clumps * mix(1.0, clamp(0.2 + 0.9 * nf + 0.7 * nc, 0.2, 2.2), dd);
  let fy = clamp(c4 * p.armC * inner * 0.95 + p.clump * 0.45 - 0.1, 0.0, 1.0);
  // Inside a bar's reach the disc's stars are swept onto it: the bar is bright and the space either side of it dim
  var swept = 1.0; var xb = vec2f(0.0); let tidy = 1.0 - smoothstep(0.45, 0.85, p.clump);
  if (p.bar > 0.0) {
    let a = p.phase * 0.5; xb = vec2f(q.x * cos(a) + q.y * sin(a), -q.x * sin(a) + q.y * cos(a));
    // (not in the ragged late types and irregulars, whose bars are loose and whose discs are all clumps)
    let inBar = (1.0 - smoothstep(0.8 * RBAR, 1.25 * RBAR, r)) * min(p.bar, 1.0) * tidy;
    swept = mix(1.0, 0.3 + 2.2 * exp(-(xb.y * xb.y) / 0.0028), inBar);
  }
  // (the thin disc only: sweeping the thick disc too stood a bright slab with upright sides on an edge-on galaxy)
  var col = OLD * (bul + thick) + discE * swept * mix(OLD * 0.95, YOUNG, fy);
  if (p.irr > 0.5) {
    // (the light of an irregular is its own: see irrLight; z profile as the disc's, thin plus thick)
    let zp = THIN / p.hz * exp(-az / p.hz) + (1.0 - THIN) / p.hzt * exp(-az / p.hzt);
    col = irrLight(q.xy, p, nf, detail) * 0.5 * zp * (1.0 - smoothstep(0.75, 1.65, r));
  } else {
    // star-forming knots strung along the arms: pink H II regions and blue clusters, small and sharp-edged
    col += HII * disc * smoothstep(0.68, 0.84, n2) * arm * inner * (p.armC + p.clump * 0.6) * 1.3 * dd;
    if (p.bar > 0.0) {
      let wy = mix(0.012, 0.0024, tidy);       // a loose, fat bar in an irregular
      col += OLD * p.bar * (1.0 - p.fb) * mix(1.0, 4.0, tidy) * exp(-(xb.x * xb.x) / (0.6 * RBAR * RBAR) - (xb.y * xb.y) / wy - q.z * q.z / 0.003);
    }
  }
    // the lane: on the inner side of the arm, with a sharp inner edge and a soft fade toward the crest
  let lt = fract((1.6 - ph) / 6.2832);
  // its width and depth wander along the arm and it breaks where the slow noise drops, so it is never a drawn line
  let lv = vnoise(vec3f(qa.x * 3.3 + qa.y * 2.1, qa.y * 3.3 - qa.x * 2.1, 1.7) + sd * 0.7);
  let lane = smoothstep(0.0, 0.035, lt) * (1.0 - smoothstep(0.03, 0.05 + 0.14 * lv, lt)) * smoothstep(0.3, 0.62, lv) * (0.4 + 1.2 * lv);
  // (band-limited: a lane narrower than a couple of pixels would be a hairline that shimmers, so it gives way to the
  // soft arm shading as the galaxy shrinks)
  let laneW = 0.05 * 6.283 * max(r, 0.05) / (p.arms * p.pitch);
  let laneK = smoothstep(3.0, 7.0, laneW / max(foot, 1e-5));
  // dust: a thin, patchy layer. Its mid-plane wanders and its density comes in clouds, so that seen edge-on (or from
  // inside) the lane breaks up into rifts and windows instead of one ruled line.
  let zd = abs(q.z + (n1 - 0.5) * p.hz * 1.3 * detail);
  // (a layer thinner than three pixels is spread to three, keeping its column, and its clouds are averaged: one or
  // two pixels of thresholded cloud is a row of blocky dashes, not a lane)
  let hd0 = p.hz * 0.32; let hd = max(hd0, foot * 3.0 * wide);
  let cloud = mix(1.0, mix(2.0, 5.0 * smoothstep(0.46, 0.64, nf * 0.45 + nc * 0.55), smoothstep(0.3, 0.85, hd0 / hd)), dd);
  let dust = (1.0 - p.fb) * hd0 / hd * exp(-r / (p.h * 1.5) - zd / hd) * (0.2 + 7.0 * lane * laneK * smoothstep(0.18, 0.45, r) * (1.0 - 0.95 * smoothstep(0.45, 0.9, r)) * inner * p.armC + p.clump) * 1.9 * cloud * (1.0 - smoothstep(1.0, 1.5, r)) * select(1.0, 0.15, p.irr > 0.5);
  return vec4f(col, dust);
}
`;


// Procedural fill stars: where no catalogue reaches, individual stars are drawn from the host galaxy's own light
// model. They live on world-anchored lattices (one per luminosity class), so the same stars are always in the same
// place; each lattice is only as wide as its class can be seen. Inside the Milky Way a star is dropped wherever the
// real catalogue is complete (it would be brighter than magnitude 10.5 from the Sun).
const FILL = /*wgsl*/`
${GLOBALS}
${NOISE_STUB}
${MODEL}
struct Vol { c: vec3f, R: f32, ax: vec3f, lum: f32, ay: vec3f, flat: f32, n: vec3f, weight: f32, id: vec4u }
struct Vols { v: array<Vol, 4>, steps: f32, count: f32, kappa: f32, pix: f32 }
@group(0) @binding(1) var<uniform> V: Vols;
struct Fill { cell: vec3i, n: i32, frac: vec3f, size: f32, sun: vec3f, mag: f32, per: u32, level: u32, expect: f32, gain: f32, host: u32, isMW: u32, p0: u32, p1: u32 }
@group(1) @binding(0) var<uniform> F: Fill;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) col: vec3f, @location(2) prm: vec2f }
fn pcg3(v: vec3u) -> vec3u {
  var x = v * 1664525u + 1013904223u;
  x.x += x.y * x.z; x.y += x.z * x.x; x.z += x.x * x.y; x ^= x >> vec3u(16u);
  x.x += x.y * x.z; x.y += x.z * x.x; x.z += x.x * x.y; return x;
}
fn bvColour(bv: f32) -> vec3f {
  let t = 4600.0 * (1.0 / (0.92 * bv + 1.7) + 1.0 / (0.92 * bv + 0.62)); let x = t / 100.0;
  var c: vec3f;
  if (x <= 66.0) { c.r = 1.0; c.g = clamp(0.390082 * log(x) - 0.631841, 0.0, 1.0); }
  else { c.r = clamp(1.292936 * pow(x - 60.0, -0.1332047), 0.0, 1.0); c.g = clamp(1.129891 * pow(x - 60.0, -0.0755148), 0.0, 1.0); }
  if (x >= 66.0) { c.b = 1.0; } else if (x <= 19.0) { c.b = 0.0; } else { c.b = clamp(0.543207 * log(x - 10.0) - 1.196254, 0.0, 1.0); }
  c = pow(c, vec3f(2.2));
  return mix(vec3f(1.0), c / dot(c, vec3f(0.2126, 0.7152, 0.0722)), 1.25);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO; o.pos = vec4f(0.0, 0.0, 2.0, 1.0);
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  let ci = ii / F.per; let n = u32(F.n);
  let g = vec3i(i32(ci % n), i32((ci / n) % n), i32(ci / (n * n))) - F.n / 2;
  let wc = F.cell + g;
  let h = pcg3(bitcast<vec3u>(wc) + vec3u(ii % F.per, F.level * 7919u, 0u));
  let h2 = pcg3(h);
  let u1 = vec3f(h) / 4294967296.0; let u2 = vec3f(h2) / 4294967296.0;
  let rel = (vec3f(g) + u1 - F.frac) * F.size;
  // local density of the host galaxy, relative to the solar neighbourhood
  let v = V.v[F.host];
  let P = galParams(v.id.x, v.flat, v.id.y);
  let w = rel - v.c;
  let qf = vec3f(dot(w, v.ax), dot(w, v.ay), dot(w, v.n)) / v.R;
  let e = galEmit(qf, qf, P, 0.0, 0.0, 0.0, 1.0, 0.0);
  let rho = dot(e.rgb, vec3f(0.33)) * v.lum / v.R / 0.02296;
  if (u2.x >= F.expect * rho) { return o; }
  var absmag = F.mag + (u2.y - 0.5) * 3.0;
  // colour: main sequence, with red giants among the brighter classes and a blue excess in the arms
  var bv = clamp(0.15 * absmag - 0.05, -0.28, 1.5);
  if (absmag < 2.5 && u2.z < 0.4) { bv = 0.95 + 0.5 * u1.x; }
  let d2 = max(dot(rel, rel), 1e-12);
  var gain = F.gain * (1.0 - smoothstep(0.8, 1.0, max(abs(f32(g.x)), max(abs(f32(g.y)), abs(f32(g.z)))) / f32(F.n / 2)));
  if (F.isMW == 1u) {
    let ds = rel - F.sun; let m = absmag + 2.5 * log(max(dot(ds, ds), 1e-6)) / 2.302585 - 5.0;   // magnitude seen from the Sun
    gain *= smoothstep(10.0, 11.0, m);
  }
  let en = G.exposure * gain * G.proc * exp(-0.9210340 * absmag) * 100.0 / d2;
  let s0 = 0.62 * G.pxScale;
  let sigma = min(max(s0, sqrt(en * G.pxScale * G.pxScale / (6.2831853 * 2.6))), 26.0 * G.pxScale);
  let peak = min(en * G.pxScale * G.pxScale / (6.2831853 * sigma * sigma), 40.0);
  let p = project(rel);
  if (peak < 0.0035 || p.z > 1.0) { return o; }
  let half = sigma * clamp(sqrt(2.0 * log(max(peak / 0.0008, 1.2))), 0.9, 3.6) + 1.0;   // snug around faint stars
  o.pos = vec4f(p.xy + corner * half * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner * half; o.col = bvColour(bv); o.prm = vec2f(peak, sigma);
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let r2 = dot(i.uv, i.uv) / (i.prm.y * i.prm.y);
  let skirt = 0.035 / (1.0 + r2 * r2 * 0.08) * max(0.0, 1.0 - r2 / 12.96) * smoothstep(1.2, 3.0, i.prm.y / G.pxScale);
  return vec4f(i.col * i.prm.x * (exp(-0.5 * r2) + skirt), 1.0);
}`;
// luminosity classes: absolute magnitude, cell size (pc), stars per cell, and stars expected per slot near the Sun
// (from the solar-neighbourhood luminosity function: about 8e-3, 2.5e-3, 1.4e-4 and 4e-6 stars per cubic parsec)
const CLASSES = [{ mag: 5, size: 2.2, per: 1, dens: 8e-3 }, { mag: 2, size: 8, per: 2, dens: 2.5e-3 }, { mag: -1, size: 32, per: 4, dens: 1.4e-4 }, { mag: -4, size: 130, per: 6, dens: 4e-6 }];

const LAYER = /*wgsl*/`
struct Layer { camQ: vec3i, pad0: i32, camF: vec3f, step: f32, far: vec3f, magOff: f32, sigma0: f32, gain: f32, vol: vec4i }
@group(1) @binding(0) var<uniform> L: Layer;
`;
const IMPOSTOR = /*wgsl*/`
${GLOBALS}
${LAYER}
${NOISE_TEX}
${MODEL}
struct VO {
  @builtin(position) pos: vec4f, @location(0) uv: vec2f,
  @location(1) @interpolate(flat) c: vec3f, @location(2) @interpolate(flat) n: vec3f,
  @location(3) @interpolate(flat) prm: vec4f,          // radius, flux at exposure, impostor weight, size in CSS px
  @location(4) @interpolate(flat) id: vec3u,            // type, seed, unused
  @location(5) @interpolate(flat) psf: vec2f,           // peak, sigma (point tier)
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32, @location(0) s: vec4u, @location(1) g: vec4f, @location(2) flat: f32, @location(3) seed: u32) -> VO {
  var o: VO;
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  let rel = (vec3f(vec3i(s.xyz) - L.camQ) - L.camF) * L.step + L.far;
  let d2 = max(dot(rel, rel), 1e-6); let dist = sqrt(d2);
  let absmag = f32(s.w >> 16u) * 0.001 - 40.0;
  let lum = exp(-0.9210340 * absmag) * 100.0;
  let e = G.exposure * lum / d2;
  let hcss = G.viewport.y / G.pxScale;
  let sizePx = g.x / dist * G.focal * hcss * 0.5;
  // impostor weight: 0 while too small to resolve; 0 again when the volume pass has taken this galaxy over
  var w = smoothstep(1.3, 3.5, sizePx) * G.proc;
  let inVol = i32(ii) == L.vol.x || i32(ii) == L.vol.y || i32(ii) == L.vol.z || i32(ii) == L.vol.w;
  if (inVol) { w *= 1.0 - smoothstep(170.0, 300.0, sizePx); }
  let ptGain = (1.0 - smoothstep(1.3, 3.5, sizePx) * G.proc) * select(1.0, 0.0, ii == 0u && G.proc < 0.5);
  let s0 = L.sigma0 * G.pxScale;
  let ep = e * ptGain * L.gain * G.pxScale * G.pxScale;
  let sigma = min(max(s0, sqrt(ep / (6.2831853 * 2.6))), 26.0 * G.pxScale);
  let peak = min(ep / (6.2831853 * sigma * sigma), 40.0);
  let p = project(rel);
    // small impostors are lifted like the points they grow out of (L.gain), large ones keep their true surface brightness
  let boost = mix(min(L.gain, 5.0), 1.0, smoothstep(3.0, 40.0, sizePx));
  let omega = OMEGA;
  if (G.exposure * G.diffuse * boost * lum / (g.x * g.x) * omega * 30.0 < 0.002) { w = 0.0; }
  if ((peak < 0.0035 && w <= 0.0) || p.z > 1.0) { o.pos = vec4f(0.0, 0.0, 2.0, 1.0); return o; }
  let half = max(sigma * 3.6 + 1.0, select(0.0, sizePx * 1.75 * G.pxScale, w > 0.0));
  o.pos = vec4f(p.xy + corner * half * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner * half;
  o.c = rel; o.prm = vec4f(g.x, G.exposure * G.diffuse * boost * lum / (g.x * g.x), w, sizePx);
  o.id = vec3u((s.w >> 8u) & 255u, seed, 0u);
  o.psf = vec2f(peak, sigma);
  // flat is needed in the fragment stage too: carried in n's length (n is unit, so scale it)
  o.n = g.yzw * (1.0 + flat);
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  var col = vec3f(0.0);
  let flat = length(i.n) - 1.0; let n = i.n / (1.0 + flat);
  let P = galParams(i.id.x, flat, i.id.y);
  if (i.psf.x > 0.0) {
    let r2 = dot(i.uv, i.uv) / (i.psf.y * i.psf.y);
    col += mix(OLD, YOUNG, 0.25 + 0.5 * P.armC) * i.psf.x * exp(-0.5 * r2);
  }
  if (i.prm.z > 0.0) {
    // view ray through this pixel
    let ndc = (i.pos.xy / G.viewport * 2.0 - 1.0) * vec2f(1.0, -1.0);
    let d = normalize(G.right * ndc.x * G.aspect / G.focal + G.up * ndc.y / G.focal + G.fwd);
    let R = i.prm.x;
    let omega = OMEGA;
    // disc: thin-sheet column where the ray crosses the mid-plane (tilt clamped so edge-on discs keep a thickness)
    var k = dot(d, n); let ka = max(abs(k), 0.07); k = select(-ka, ka, k >= 0.0);
    let t = dot(i.c, n) / k;
    let hit = (d * t - i.c) / R;
    // spheroid: projected onto the sky plane through the centre
    let tc = dot(i.c, d); let off = (d * tc - i.c) / R;
    let sinI = sqrt(max(1.0 - dot(d, n) * dot(d, n), 0.0));
    let along = dot(off, n) / max(sinI, 1e-3);                              // along the projected minor axis
    let across2 = max(dot(off, off) - along * along, 0.0);
    let qa = sqrt(max(1.0 - sinI * sinI * (1.0 - P.qz * P.qz), 0.01));     // apparent axis ratio of the spheroid
    let rr = across2 + along * along / (qa * qa);
    var em = OLD * P.fb / (6.2831853 * qa * P.rb * P.rb) * pow(1.0 + rr / (P.rb * P.rb), -1.5) * (1.0 - smoothstep(1.0, 1.7, sqrt(rr)));
    if (P.fb < 0.999) {
      // face-on basis in the disc plane
      let ax = normalize(cross(n, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.x) > 0.7)));
      let ay = cross(n, ax);
      // A small galaxy is a smooth disc with a hint of arms: full-contrast arms with none of the fine structure that
      // breaks them up read as a drawn spiral. The arms come in with size, already bent and uneven (wob).
      var Ps = P; Ps.armC *= 0.35 + 0.65 * smoothstep(40.0, 170.0, i.prm.w); Ps.armC *= smoothstep(10.0, 40.0, i.prm.w); Ps.wob = smoothstep(12.0, 45.0, i.prm.w);
      let sd = f32(i.id.y & 1023u); let detail = smoothstep(45.0, 220.0, i.prm.w); let foot = 1.0 / (i.prm.w * G.pxScale);
      // Seen nearly edge-on, a sheet has no thickness to show and the clamped tilt would smear the disc into a
      // striped band. There the ray is taken at its closest pass by the centre instead: the disc's light at that
      // point in space, times the length of the path through the disc. The two views are blended by tilt, and the
      // edge-on one is kept to the last few degrees: a disc ten degrees from edge-on is already a clear ellipse.
      // (The sheet's detail is filtered by the pixel's footprint on the plane, which a low tilt stretches.)
      let wE = 1.0 - smoothstep(0.06, 0.15, abs(dot(d, n)));
      if (wE < 1.0 && t > 0.0) {
        let q = vec3f(dot(hit, ax), dot(hit, ay), 0.0);
        // fine structure comes in gradually with size, so a small galaxy is a smooth smudge and never a few noise cells
        let v = galEmit(q, q, Ps, sd, detail, 10.0, foot / ka, 0.0);
        // the bulge's share of v, exactly as galEmit adds it (outer cut included: without it the difference goes
        // negative past r = 1 and the disc ends in a hard edge)
        let rq = dot(q.xy, q.xy);
        let spher = OLD * P.fb / (9.8696 * P.qz * P.rb * P.rb * P.rb) * pow(1.0 + rq / (P.rb * P.rb), -2.0) * (1.0 - smoothstep(1.0, 1.7, sqrt(rq)));
        em += (1.0 - wE) * max(v.rgb - spher, vec3f(0.0)) * 2.0 * P.hz * P.col / ka * exp(-v.a * 12.0 * P.hz / ka);
      }
      if (wE > 0.0) {
        let qe = vec3f(dot(off, ax), dot(off, ay), dot(off, n));
        var Pe = Ps; Pe.armC *= 0.3;                                         // arms wash out along the line of sight
        let v = galEmit(qe, qe, Pe, sd, detail * 0.5, 10.0, foot, 1.0);
        let s2 = dot(qe.xy, qe.xy) + qe.z * qe.z / (P.qz * P.qz);
        let spher = OLD * P.fb / (9.8696 * P.qz * P.rb * P.rb * P.rb) * pow(1.0 + s2 / (P.rb * P.rb), -2.0) * (1.0 - smoothstep(1.0, 1.7, sqrt(s2)));
        // path through an exponential disc passing a distance b from the centre: 2 b K1(b / h), near enough
        let bb = length(qe.xy); let path = 2.0 * P.h * sqrt(1.0 + 1.2 * bb / P.h);
        // dust and stars are mixed along the path, so the light that gets out is the column times (1 - e^-tau) / tau:
        // deep in the lane only the near edge of the disc shows. (90: set by eye to match the volume march's lane.)
        let tau = max(v.a * 90.0 * path, 1e-3);
        // the bulge sits behind the near half of the lane
        em *= mix(1.0, 0.06 + 0.94 * exp(-0.5 * tau), wE);
        em += wE * max(v.rgb - spher, vec3f(0.0)) * path * (1.0 - exp(-tau)) / tau;
      }
    }
    col += em * i.prm.y * omega * i.prm.z;
  }
  return vec4f(col, 1.0);
}`;

const VOLUME = /*wgsl*/`
${GLOBALS}
${NOISE_TEX}
${MODEL}
struct Vol { c: vec3f, R: f32, ax: vec3f, lum: f32, ay: vec3f, flat: f32, n: vec3f, weight: f32, id: vec4u }
struct Vols { v: array<Vol, 4>, steps: f32, count: f32, kappa: f32, pix: f32, occ: vec4f }   // occ: direction to the planet that hides part of the view, and the cosine of the hidden cone (2: none)
@group(0) @binding(1) var<uniform> V: Vols;
struct VO { @builtin(position) pos: vec4f, @location(0) ndc: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  o.pos = vec4f(p, 0.0, 1.0); o.ndc = p; return o;
}
fn ign(p: vec2f) -> f32 { return 0.25 + 0.5 * fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let d = normalize(G.right * i.ndc.x * G.aspect / G.focal + G.up * i.ndc.y / G.focal + G.fwd);
  // behind the planet the camera is close to: its disc is drawn over this pixel later, so nothing marched here would show
  if (dot(d, V.occ.xyz) > V.occ.w) { return vec4f(0.0); }
  let omega = OMEGA;
  let jit = ign(i.pos.xy);
  var sum = vec3f(0.0); var stars = vec3f(0.0);
  let nv = u32(V.count);
  for (var g = 0u; g < nv; g++) {
    let v = V.v[g];
    if (v.weight <= 0.0) { continue; }
    // ray against the bounding sphere (radius 1.7 R), in units of R
    let oc = -v.c / v.R;
    let b = dot(oc, d); let cc = dot(oc, oc) - 2.89; let disc = b * b - cc;
    if (disc <= 0.0) { continue; }
    let sq = sqrt(disc);
    var t0 = max(-b - sq, 0.0); var t1 = -b + sq;
    if (t1 <= t0) { continue; }
    let tSph = t1;
    let P = galParams(v.id.x, v.flat, v.id.y);
    let ro = vec3f(dot(oc, v.ax), dot(oc, v.ay), dot(oc, v.n));
    let rd = vec3f(dot(d, v.ax), dot(d, v.ay), dot(d, v.n));
    // discs: only the slab around the mid-plane (and the central bulge) holds anything worth sampling
    if (P.fb < 0.999) {
      let zs = max(max(select(P.hz * 7.0, P.hz * 3.2, P.irr > 0.5), P.hzt * 2.8), P.rb * 2.2 * P.qz * step(0.01, P.fb) + 0.02);
      if (abs(rd.z) > 1e-5) {
        let ta = (-zs - ro.z) / rd.z; let tb = (zs - ro.z) / rd.z;
        t0 = max(t0, min(ta, tb)); t1 = min(t1, max(ta, tb));
      } else if (abs(ro.z) > zs) { continue; }
      if (t1 <= t0) { continue; }
    }
    // From inside the disc the samples sit on spheres around the camera, crowded toward it: the same distances in
    // every direction, so each one shows the clouds at that distance as they are. (Spacing them along each ray's own
    // path through the slab would put them on planes parallel to the disc, which seen edge-on are ruled streaks.)
    let within = t0 <= 0.0;
    let N = V.steps;
    var acc = vec3f(0.0); var tr = 1.0; var prev = t0;
    let sd = f32(v.id.y & 1023u);
    for (var s = 0.0; s < N; s += 1.0) {
      var t: f32; var ts: f32; var dt: f32;
      if (within) {
        let x0 = s / N; let x1 = (s + 1.0) / N;
        let e0 = tSph * x0 * x0 * x0; let e1 = min(tSph * x1 * x1 * x1, t1);
        if (e1 <= e0) { break; }
        dt = e1 - e0; t = e0 + dt * jit; ts = e0 + dt * 0.5;
      } else {
        let tn = t0 + (t1 - t0) * (s + 1.0) / N; t = t0 + (t1 - t0) * (s + jit) / N; dt = tn - prev; prev = tn;
        ts = t0 + (t1 - t0) * (s + 0.5) / N;
      }
      var e = galEmit(ro + rd * t, ro + rd * ts, P, sd, 1.0, ts, ts * V.pix, 1.0);
      // the camera's own neighbourhood is left to individual stars (catalogued or fill): the model supplies only
      // the light from farther off, which keeps the sky dark away from the plane
      e = vec4f(e.rgb * smoothstep(0.0, 0.05, t), e.a);
      let a = exp(-e.a * V.kappa * dt);
      acc += tr * e.rgb * dt * (1.0 + a) * 0.5;
      tr *= a;
      if (tr < 0.01) { break; }
    }
    sum += acc * v.lum * omega * v.weight;
    // From inside a galaxy's disc its glow is the light of stars that a camera would begin to resolve. Only from
    // inside: the grain is fixed on the sky, and seen from outside, where the galaxy slides past, dots that do
    // not move with it read as dust hanging in the air in front of it.
    let inDisc = (1.0 - smoothstep(0.85, 1.15, length(ro.xy))) * (1.0 - smoothstep(0.03, 0.10, abs(ro.z)));
    stars += acc * v.lum * omega * v.weight * inDisc;
  }
  // alpha: how much of this pixel is such starlight (the blit turns that share into grain)
  return vec4f(sum * G.exposure * G.diffuse * G.proc, dot(stars, vec3f(0.3333)) * G.exposure * G.diffuse * G.proc);
}`;
const BLIT = /*wgsl*/`
${GLOBALS}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO { var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o; }
fn hash3(p: vec3f) -> vec3f {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yxx) * q.zyx);
}
// Star grain. A galaxy's glow seen from inside is millions of stars too faint to draw one by one; a camera shows
// them as grain, not as smooth haze. Part of the glow is gathered into faint dots fixed on the sky (cells on a cube
// around the camera, a few pixels each, one dot per cell with its own place and brightness), keeping the total.
// Procedural: the dots are not stars from any catalogue.
// One lattice of dots. px: cell size in pixels; occ: the share of cells holding a dot (thinned or crowded by crowd,
// around 1); tail: how steeply brightness falls off among them (high: a few bright, most faint). Mean 1 over the sky.
fn dots(uv: vec2f, face: f32, pix: f32, px: f32, occ: f32, tail: f32, crowd: f32) -> f32 {
  let cell = exp2(ceil(log2(pix * px) * 2.0) * 0.5);           // px to 1.4 px pixels, in steps so the pattern holds still
  let g = uv / cell; let id = floor(g); let h = hash3(vec3f(id, face * 17.0 + 3.0));
  let o = min(occ * crowd, 0.95);
  if (h.z > o) { return 0.0; }
  let r = length(fract(g) - (0.2 + 0.6 * h.xy)) * cell / pix;   // pixels from this cell's dot
  let n = cell / pix; let u = h.z / o;
  return pow(u, tail) * (tail + 1.0) * exp(-r * r / 0.98) * n * n / (3.08 * occ);   // sigma 0.7 px
}
// star counts are never even: a slow unevenness (patches some tens of pixels across) crowds the dots here and thins them there
fn crowding(uv: vec2f, face: f32, pix: f32) -> f32 {
  let g = uv / (pix * 46.0); let id = floor(g); var f = fract(g); f = f * f * (3.0 - 2.0 * f);
  let a = hash3(vec3f(id, face + 31.0)).x; let b = hash3(vec3f(id + vec2f(1.0, 0.0), face + 31.0)).x;
  let c = hash3(vec3f(id + vec2f(0.0, 1.0), face + 31.0)).x; let e = hash3(vec3f(id + vec2f(1.0, 1.0), face + 31.0)).x;
  return 0.35 + 1.3 * mix(mix(a, b, f.x), mix(c, e, f.x), f.y);
}
fn grain(d: vec3f) -> f32 {
  let a = abs(d); var uv: vec2f; var face: f32;
  if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; face = select(0.0, 1.0, d.x < 0.0); }
  else if (a.y >= a.z) { uv = d.xz / a.y; face = select(2.0, 3.0, d.y < 0.0); }
  else { uv = d.xy / a.z; face = select(4.0, 5.0, d.z < 0.0); }
  let pix = 2.0 / (G.focal * G.viewport.y);                    // one pixel, in radians
  let cr = crowding(uv, face, pix);
  let uv2 = vec2f(uv.x * 0.857 - uv.y * 0.515, uv.x * 0.515 + uv.y * 0.857);
  let uv3 = vec2f(uv.x * 0.438 + uv.y * 0.899, -uv.x * 0.899 + uv.y * 0.438);
  // three lattices turned against one another, so no grid shows: many faint dots, fewer brighter ones, and a
  // scattering brighter still, all kept below the faintest catalogued stars
  return 0.6 * dots(uv, face, pix, 2.1, 0.55, 1.5, cr) + 0.3 * dots(uv2, face + 7.0, pix, 3.6, 0.34, 2.2, cr) + 0.1 * dots(uv3, face + 13.0, pix, 6.0, 0.3, 3.5, cr);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  // a wide tent over the reduced-resolution haze: the march's sampling pattern does not survive it
  let t = 1.25 / vec2f(textureDimensions(src));
  var c = textureSampleLevel(src, smp, i.uv, 0.0) * 0.2;
  c += (textureSampleLevel(src, smp, i.uv + t * vec2f(1.0, 0.4), 0.0) + textureSampleLevel(src, smp, i.uv + t * vec2f(-1.0, -0.4), 0.0)
      + textureSampleLevel(src, smp, i.uv + t * vec2f(-0.4, 1.0), 0.0) + textureSampleLevel(src, smp, i.uv + t * vec2f(0.4, -1.0), 0.0)) * 0.2;
  // only where there is glow enough to be a crowd of stars: away from the band the sky keeps its few real ones
  let lum = dot(c.rgb, vec3f(0.3333));
  let share = clamp(c.a / max(lum, 1e-6), 0.0, 1.0) * 0.38 * smoothstep(0.0015, 0.009, lum);
  if (share > 0.01) {
    let ndc = (i.pos.xy / G.viewport * 2.0 - 1.0) * vec2f(1.0, -1.0);
    let d = normalize(G.right * ndc.x * G.aspect / G.focal + G.up * ndc.y / G.focal + G.fwd);
    return vec4f(c.rgb * (1.0 - share + share * grain(d)), 1.0);
  }
  return vec4f(c.rgb, 1.0);
}`;

export async function initGalaxies(gpu, globalsBuf, base, quality) {
  const { device, queue } = gpu;
  const [meta, bin] = await Promise.all([fetch(base + 'galaxies.json').then((r) => r.json()), fetch(base + 'galaxies.bin').then((r) => r.arrayBuffer())]);
  const N = meta.count, HALF = meta.half, STEP = meta.step, u = new Uint32Array(bin), f = new Float32Array(bin);
  const inst = device.createBuffer({ size: bin.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  queue.writeBuffer(inst, 0, bin);
  const add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  // the noise texture: seeded, so every visit sees the same galaxies
  const noiseTex = device.createTexture({ size: [NOISE_N, NOISE_N, NOISE_N], dimension: '3d', format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  {
    const d = new Uint8Array(NOISE_N ** 3); let a = 0x9e3779b9;
    for (let i = 0; i < d.length; i++) { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; d[i] = (t ^ (t >>> 14)) >>> 24; }
    queue.writeTexture({ texture: noiseTex }, d, { bytesPerRow: NOISE_N, rowsPerImage: NOISE_N }, [NOISE_N, NOISE_N, NOISE_N]);
  }
  const noiseView = noiseTex.createView(), noiseSmp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
  const noiseL = [{ binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } }, { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: {} }];
  const noiseB = [{ binding: 2, resource: noiseView }, { binding: 3, resource: noiseSmp }];
  const gl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }, ...noiseL] });
  const ll = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }] });
  const im = device.createShaderModule({ code: IMPOSTOR });
  const impostor = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [gl, ll] }),
    vertex: { module: im, entryPoint: 'vs', buffers: [{ arrayStride: 40, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'uint32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }, { shaderLocation: 2, offset: 32, format: 'float32' }, { shaderLocation: 3, offset: 36, format: 'uint32' }] }] },
    fragment: { module: im, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] }, primitive: { topology: 'triangle-strip' },
  });
  const gBind = device.createBindGroup({ layout: gl, entries: [{ binding: 0, resource: { buffer: globalsBuf } }, ...noiseB] });
  const layerData = new ArrayBuffer(80), lf = new Float32Array(layerData), li = new Int32Array(layerData);
  const layerBuf = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const lBind = device.createBindGroup({ layout: ll, entries: [{ binding: 0, resource: { buffer: layerBuf } }] });

  const vl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }, { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }, ...noiseL] });
  const vm = device.createShaderModule({ code: VOLUME });
  const volume = device.createRenderPipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [vl] }), vertex: { module: vm, entryPoint: 'vs' }, fragment: { module: vm, entryPoint: 'fs', targets: [{ format: HDR }] } });
  const volData = new ArrayBuffer(4 * 80 + 32), vf = new Float32Array(volData), vu = new Uint32Array(volData);
  vf[87] = 2;   // no planet in the way (see occlude)
  const volBuf = device.createBuffer({ size: volData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const vBind = device.createBindGroup({ layout: vl, entries: [{ binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: { buffer: volBuf } }, ...noiseB] });
  const bm = device.createShaderModule({ code: BLIT });
  const blit = device.createRenderPipeline({ layout: 'auto', vertex: { module: bm, entryPoint: 'vs' }, fragment: { module: bm, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] } });
  const fl2 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }] });
  const fm = device.createShaderModule({ code: FILL });
  const fillPipe = device.createRenderPipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [vl, fl2] }), vertex: { module: fm, entryPoint: 'vs' }, fragment: { module: fm, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] }, primitive: { topology: 'triangle-strip' } });
  const fills = CLASSES.map((c, level) => {
    const data = new ArrayBuffer(80), buf = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    return { c, level, data, f: new Float32Array(data), i: new Int32Array(data), buf, bind: device.createBindGroup({ layout: fl2, entries: [{ binding: 0, resource: { buffer: buf } }] }) };
  });
  const FN = quality.fillGrid;
  let fillOn = false, fillDrawn = 0, fillAll = 0, tanX = 1, tanY = 1;
  const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  let volTex, volAttach, blitBind, volH = 1;
  // w, h: the size of the volume target itself. It no longer follows the render scale: the frame loop sizes it from
  // the tier's own resolution and the pacing policy's volume lever, so the glow can be traded without the stars.
  function resize(w, h) {
    volTex?.destroy();
    volH = Math.max(1, h);
    volTex = device.createTexture({ size: [Math.max(1, w), Math.max(1, h)], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    const view = volTex.createView();
    volAttach = { colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }] };
    blitBind = device.createBindGroup({ layout: blit.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: view }, { binding: 2, resource: smp }] });
  }

  // the (up to) four galaxies that loom largest: these are ray-marched
  const volId = new Int32Array(4).fill(-1), volSize = new Float64Array(4);
  const near = { id: -1, dist: Infinity, edge: Infinity, spacing: Infinity };       // nearest galaxy: for flight speed and the HUD
  let nVol = 0;
  const pos = (i, a) => u[i * 10 + a] * STEP - HALF;
  let fillGain = 1;
  function update(W, H, pxScale, pointGain, starGain) {
    fillGain = starGain;
    const px = cam.p[0], py = cam.p[1], pz = cam.p[2], k = (1 / Math.tan(cam.fov / 2)) * (H / pxScale) * 0.5;
    let best = Infinity;
    volId.fill(-1); volSize.fill(0); near.dist = Infinity; near.edge = Infinity; near.id = -1;
    for (let i = 0; i < N; i++) {
      const o = i * 10, dx = u[o] * STEP - HALF - px, dy = u[o + 1] * STEP - HALF - py, dz = u[o + 2] * STEP - HALF - pz;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz), R = f[o + 4], size = (R / Math.max(d, 1e-9)) * k;
      // the dominant galaxy is the one that looms largest (smallest distance in its own radii); edge is how far the
      // nearest galaxy's body is, whichever galaxy that is
      if (d - R * 0.6 < near.edge) near.edge = d - R * 0.6;
      if (d / R < best) { best = d / R; near.dist = d; near.id = i; }
      if (size < 170) continue;
      let m = 0; for (let s = 1; s < 4; s++) if (volSize[s] < volSize[m]) m = s;
      if (size > volSize[m]) { volSize[m] = size; volId[m] = i; }
    }
    nVol = 0;
    for (let s = 0; s < 4; s++) {
      const i = volId[s]; if (i < 0) continue;
      const o = i * 10, b = nVol * 20, R = f[o + 4];
      let nx = f[o + 5], ny = f[o + 6], nz = f[o + 7];
      // any two axes perpendicular to the disc normal (must match the impostor's choice)
      let tx = Math.abs(nx) > 0.7 ? 0 : 1, ty = Math.abs(nx) > 0.7 ? 1 : 0, tz = 0;
      let ax = ny * tz - nz * ty, ay = nz * tx - nx * tz, az = nx * ty - ny * tx; const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
      const bx = ny * az - nz * ay, by = nz * ax - nx * az, bz = nx * ay - ny * ax;
      const absmag = (u[o + 3] >>> 16) * 0.001 - 40;
      vf[b] = pos(i, 0) - px; vf[b + 1] = pos(i, 1) - py; vf[b + 2] = pos(i, 2) - pz; vf[b + 3] = R;
      vf[b + 4] = ax; vf[b + 5] = ay; vf[b + 6] = az; vf[b + 7] = Math.pow(10, -0.4 * absmag) * 100 / (R * R);
      vf[b + 8] = bx; vf[b + 9] = by; vf[b + 10] = bz; vf[b + 11] = f[o + 8];
      vf[b + 12] = nx; vf[b + 13] = ny; vf[b + 14] = nz; vf[b + 15] = Math.max(0, Math.min(1, (volSize[s] - 170) / 130));
      vu[b + 16] = (u[o + 3] >>> 8) & 255; vu[b + 17] = u[o + 9];
      nVol++;
    }
    vf[80] = quality.volSteps; vf[81] = nVol; vf[82] = 46; vf[83] = 2 * Math.tan(cam.fov / 2) / volH;   // angle of one pixel of the volume target
    queue.writeBuffer(volBuf, 0, volData);
    // fill stars: hosted by the looming galaxy the camera is in or close to
    let host = -1;
    for (let s = 0, k = 0; s < 4; s++) { if (volId[s] < 0) continue; if (volId[s] === near.id && near.dist < 1.8 * f[near.id * 10 + 4]) host = k; k++; }
    fillOn = host >= 0;
    // the sides of the view, pushed out by the widest sprite a fill star can have (96 CSS pixels): only the part of
    // the fill lattice that is in view is drawn (see cull.js)
    tanY = Math.tan(cam.fov / 2) * (1 + 96 / (H / pxScale * 0.5)); tanX = Math.tan(cam.fov / 2) * (W / H + 96 / (H / pxScale * 0.5));
    if (fillOn) for (const L of fills) {
      const c = L.c.size;
      // In the Milky Way the fill shows only stars the catalogue cannot have: fainter than magnitude 10 as seen from
      // the Sun. Close to the Sun the whole lattice of a class can lie inside the catalogue's reach, and then none of
      // its stars would be drawn: the class is left out. (The faintest star of a class is 1.5 magnitudes below its
      // mean; the lattice reaches half its width along each axis.)
      L.off = near.id === 0 && (Math.hypot(px, py, pz) + 1.7321 * (FN / 2) * c) * 1.02 < 10 ** ((15 - L.c.mag - 1.5) / 5);
      for (let a = 0; a < 3; a++) { const g = cam.p[a] / c, q = Math.floor(g); L.i[a] = q; L.f[4 + a] = g - q; L.f[8 + a] = -cam.p[a]; }
      L.i[3] = FN; L.f[7] = c; L.f[11] = L.c.mag;
      L.i[12] = L.c.per; L.i[13] = L.level; L.f[14] = L.c.dens * c * c * c / L.c.per; L.f[15] = fillGain;
      L.i[16] = host; L.i[17] = near.id === 0 ? 1 : 0;
      queue.writeBuffer(L.buf, 0, L.data);
    }
    // typical distance between neighbouring fill stars here (for the flight model); Infinity outside galaxies
    near.spacing = Infinity;
    if (fillOn) {
      const o = near.id * 10, R = f[o + 4], dx = px - pos(near.id, 0), dy = py - pos(near.id, 1), dz = pz - pos(near.id, 2);
      const z = dx * f[o + 5] + dy * f[o + 6] + dz * f[o + 7], r = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - z * z)) / R;
      const base = (u[o + 3] >>> 8) & 15, fb = [1, 0.55, 0.42, 0.34, 0.26, 0.18, 0.12, 0.08, 0.04, 0][Math.min(base, 9)], hz = base === 9 ? 0.1 : base === 1 ? 0.035 : 0.022;
      const disc = (1 - fb) / (12.566 * 0.0729 * hz) * Math.exp(-r / 0.27 - Math.abs(z / R) / hz);
      const rb = base === 0 ? 0.12 : 0.045 + 0.12 * fb, s2 = r * r + (z / R) * (z / R) / 0.36, bul = fb / (9.8696 * 0.6 * rb * rb * rb) / ((1 + s2 / (rb * rb)) ** 2);
      const rho = (disc + bul) * (Math.pow(10, -0.4 * ((u[o + 3] >>> 16) * 0.001 - 40)) * 100 / (R * R * R)) / 0.02296;
      if (rho > 1e-6) near.spacing = Math.pow(0.012 * rho, -1 / 3);
    }
    let inside = true;
    for (let a = 0; a < 3; a++) if (Math.abs(cam.p[a]) >= HALF) inside = false;
    for (let a = 0; a < 3; a++) {
      if (inside) { const g = (cam.p[a] + HALF) / STEP, q = Math.floor(g); li[a] = q; lf[4 + a] = g - q; lf[8 + a] = 0; }
      else { li[a] = 0; lf[4 + a] = 0; lf[8 + a] = -HALF - cam.p[a]; }
    }
    lf[7] = STEP; lf[11] = 40; lf[12] = 1.0; lf[13] = pointGain;
    li[16] = volId[0]; li[17] = volId[1]; li[18] = volId[2]; li[19] = volId[3];
    queue.writeBuffer(layerBuf, 0, layerData);
  }
  // the reduced-resolution volume pass (its own render pass), then blit + impostors inside the scene pass
  // deep: the nebula layer, whose large members share this target
  function drawVolumes(enc, timestampWrites, deep, web) {
    const extra = deep && deep.hasBig(), glow = web && web.on();
    if (!nVol && !extra && !glow) return false;
    volAttach.timestampWrites = timestampWrites;
    const p = enc.beginRenderPass(volAttach);
    if (nVol) { p.setPipeline(volume); p.setBindGroup(0, vBind); p.draw(3); }
    if (extra) deep.drawBig(p);
    if (glow) web.draw(p);
    p.end();
    return true;
  }
  function draw(pass, hadVol, skip) {
    if (hadVol) { pass.setPipeline(blit); pass.setBindGroup(0, blitBind); pass.draw(3); }
    if (fillOn && !skip.fill) {
      pass.setPipeline(fillPipe); pass.setBindGroup(0, vBind); fillDrawn = 0; fillAll = 0;
      for (const L of fills) { fillAll += FN * FN * FN * L.c.per; if (L.off && !skip.nocull) continue; pass.setBindGroup(1, L.bind); if (skip.nocull) { pass.draw(4, FN * FN * FN * L.c.per); fillDrawn += FN * FN * FN * L.c.per; } else fillDrawn += drawLattice(pass, FN, L.c.per, L.c.size, L.f[4], L.f[5], L.f[6], cam.fwd, cam.right, cam.up, tanX, tanY); }
    } else if (!fillOn) fillDrawn = fillAll = 0;
    if (skip.imp) return;
    pass.setPipeline(impostor); pass.setBindGroup(0, gBind); pass.setBindGroup(1, lBind); pass.setVertexBuffer(0, inst); pass.draw(4, N);
  }
  // fill: fill-star instances submitted in the last frame, of fillAll in the lattice; imp: galaxy impostors
  const counts = { fill: 0, fillAll: 0, imp: N };
  // A planet big in the view hides the sky behind it, and the march need not run there. x, y, z: the unit direction to
  // its centre; ang: the angular radius of its solid disc (0 or less: nothing hidden). The cone is drawn in by three
  // pixels of the volume target, so that where the blit blends neighbouring texels at the limb none of them is a
  // skipped one. Takes effect at the next update.
  function occlude(x, y, z, ang) {
    const a = ang - 3 * vf[83];
    vf[84] = x; vf[85] = y; vf[86] = z; vf[87] = a > 0.02 ? Math.cos(a) : 2;
  }
  return { noise: { view: noiseView, sampler: noiseSmp }, stats: () => { counts.fill = fillOn ? fillDrawn : 0; counts.fillAll = fillOn ? fillAll : 0; return counts; }, occlude, update, drawVolumes, draw, resize, near, normal: (i, a) => f[i * 10 + 5 + a], names: meta.names, count: N, pos, radius: (i) => f[i * 10 + 4], absmag: (i) => (u[i * 10 + 3] >>> 16) * 0.001 - 40 };
}
