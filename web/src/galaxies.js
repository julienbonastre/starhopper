// Detailed galaxies: every catalogued galaxy with a known size, tilt and Hubble type (and the Milky Way itself).
// Far away each is a point; closer, a cheap analytic disc-and-bulge impostor; the few that fill the view are
// ray-marched as volumes with spiral arms, star-forming knots and dust lanes (at reduced resolution).
// The same light model, normalised to the catalogued luminosity, is used at every tier so they cross-fade cleanly.
// A disc that is big on screen also gets fine structure (dust veins, star clouds, knots) from a texture laid on its
// plane: see DETAIL and galdetail.js.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';
import { T1, CELLS, REACH, INNER0, INNER1, FADE, PEAK, CEIL, LUM0, LUM1, SIGMA, PIECES, GLOW0, GLOW1, GLOWAT, shellBox, layers, keepPerRho, candidates } from './farstars.js';
import { drawLattice } from './cull.js';
import { markFamous } from './famous.js';
import { DETAIL_N, DETAIL_TA, DETAIL_TB, DETAIL_VARY, detailWeight, ownFrames, outside } from './galdetail.js';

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
struct GalP { fb: f32, rb: f32, h: f32, hz: f32, hzt: f32, col: f32, pitch: f32, arms: f32, armC: f32, clump: f32, bar: f32, qz: f32, wind: f32, phase: f32, wob: f32, irr: f32, seed: f32, rag: f32, ins: f32, dk: f32, g: vec4f }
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
  p.ins = 0.0; p.rag = 0.0;                                   // how ragged the disc's outer edge is (see galEmit): set by what looks at it from outside
  // irregulars (type 9) are drawn by irrLight: 1 any, 2 the Large Magellanic Cloud (bit 6), 3 the Small (bit 7)
  p.irr = 0.0; p.seed = f32(seed & 16777215u);
  // four numbers of its own for the arms (see galArm): the same wherever in the galaxy, so they are drawn here, once
  let us = (seed & 16777215u) * 5u; p.g = vec4f(rnd(us + 1u), rnd(us + 2u), rnd(us + 3u), rnd(us + 4u));
  p.dk = 1.0;                                    // how much dust the thin disc carries, as a multiple of the usual
  if (b == 9u) { p.irr = select(select(1.0, 2.0, (t & 64u) != 0u), 3.0, (t & 128u) != 0u); p.bar = 0.0; }
  // The two famous spirals (marked in the table by markFamous, famous.js; bits 6 and 7 of a spiral's type are free)
  if (b != 9u && b != 0u && (t & 64u) != 0u) {          // M 104, the Sombrero: a big bright bulge, a thin disc, one hard dust lane
    p.fb = 0.62; p.rb = 0.14; p.qz = 0.72; p.h = 0.3; p.hz = 0.02; p.hzt = 0.05; p.col = 1.0 / (THIN + (1.0 - THIN) * p.hz / p.hzt);
    p.armC = 0.1; p.clump = 0.0; p.bar = 0.0; p.dk = 30.0;
  } else if (b != 9u && b != 0u && (t & 128u) != 0u) {  // M 51, the Whirlpool: two strong, tightly wound grand-design arms
    p.fb = 0.1; p.armC = 1.0; p.clump = 0.3; p.bar = 0.0; p.arms = 2.0; p.pitch = 1.0 / tan(radians(21.0));
  }
  return p;
}
// Surface brightness is shown as the flux falling on one pixel of a reference view (1000 px tall, 60 degrees), so the
// balance between stars and extended light does not depend on the window size.
const OMEGA = 1.3333e-6;
const OLD = vec3f(1.0, 0.79, 0.54);
const YOUNG = vec3f(0.66, 0.80, 1.0);
const HII = vec3f(1.0, 0.28, 0.42);
// Seen from inside a disc (the Milky Way from the Sun) the dust is a third as opaque as the model has it from outside:
// at full strength the lane near the Sun hid the bulge and the whole band behind a broad black slab. And the light is
// lifted and made near-neutral (HOMEGAIN), as a photograph's white balance would, so the band is not brown smoke.
const KIN = 0.28;
const HOMEGAIN = vec3f(1.6, 1.75, 1.95);
const BL_A = 0.16; const BL_B = 0.55; const BL_SOFT = 0.02; const BUL_STEEP = 0.0; const BL_C0 = 4.0; const BL_K = 3.2; const EXP_LO = 0.4;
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
fn irrLight(q0: vec2f, p: GalP, nf: f32, detail: f32) -> vec3f {
  // the Large Cloud's shapes below were written for a smaller galaxy than its catalogued 10 degrees: draw them at 0.7 of
  // the scale (and scale the light by the square of it at the end, so the total stays near the catalogued one)
  var q = q0; if (p.irr > 1.5 && p.irr < 2.5) { q = q0 * 0.7; }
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
    c += mid * 0.50 * gs2(rot2(q - vec2f(0.07, -0.04), 0.35), vec2f(0.43, 0.34)) * mot * mix(1.0, lop0, smoothstep(0.05, 0.4, length(q - vec2f(0.07, -0.04))));
    c += OLD * 0.22 * gs2(rot2(q, 0.14), vec2f(0.2, 0.08)) * mix(1.0, mot, 0.7);   // the bar: about 3 by 1 degrees, not a bright streak
    // 30 Doradus (the Tarantula): beyond the bar's eastern end and a little north of it, wrapped in glowing gas
    let dor = vec2f(0.32, 0.09);
    c += mix(YOUNG, HII * 1.4, 0.55) * 0.03 * gs2(q - dor, vec2f(0.036, 0.036));
    c += HII * 0.018 * gs2(q - dor, vec2f(0.07, 0.06));
    // other knots, most of them on the eastern side as in the real cloud
    for (var i = 0u; i < 7u; i++) {
      let k = sd + 40u + i * 5u;
      let pk = vec2f(0.0 + 0.5 * rnd(k), -0.30 + 0.6 * rnd(k + 1u));
      let w = 0.011 * (0.2 + 1.8 * rnd(k + 2u) * rnd(k + 2u));
      let sk = 0.035 + 0.075 * rnd(k + 4u) * rnd(k + 4u); let el = 0.55 + 0.45 * rnd(k + 5u);
      c += mix(YOUNG, HII, smoothstep(0.6, 1.0, rnd(k + 3u)) * 0.8) * w * gs2(rot2(q - pk, 6.2831853 * rnd(k + 6u)), vec2f(sk, sk * el)) * mot * mot;
    }
    // one patchy arm, off the bar's western end and round to the south: a few knots along a logarithmic arc, some missing
    // and each of its own brightness, with only a trace of light between them
    let ctr = vec2f(0.03, -0.02);
    for (var j = 0u; j < 8u; j++) {
      let k = sd + 120u + j * 3u;
      let ph = 0.25 + 0.26 * f32(j) + (rnd(k) - 0.5) * 0.2; let ra = 0.30 * exp(0.5 * ph) * (1.0 + (rnd(k + 1u) - 0.5) * 0.12);
      let pk = ctr + ra * vec2f(cos(3.0 + ph), sin(3.0 + ph)) + (vec2f(rnd(k + 1u), rnd(k + 2u)) - 0.5) * 0.14;
      let w = 0.009 * smoothstep(0.3, 0.7, rnd(k + 2u)) * (0.3 + 1.4 * rnd(k + 1u));
      let sk = 0.05 + 0.07 * rnd(k + 2u); let el = 0.5 + 0.5 * rnd(k);
      c += mix(YOUNG, OLD, 0.5) * w * gs2(rot2(q - pk, 3.0 + ph), vec2f(sk * 1.4, sk * el)) * mot * mot;
    }
    // the faint outer envelope: its centre is off the bar's, and its edge swells and sags
    let ec = q - vec2f(0.05, 0.0); let ea = atan2(ec.y, ec.x);
    let lop = clamp(1.0 + 0.32 * cos(ea - 0.9) + 0.22 * cos(2.0 * ea + 2.1 + 0.002 * p.seed) + 0.14 * cos(3.0 * ea + 0.7), 0.35, 1.8);
    c += OLD * 0.10 * gs2(ec - vec2f(-0.04, 0.06), vec2f(0.55, 0.47)) * lop;
    // a broad lopsided patchy diffuse disc under the knots, so they sit in light rather than on black
    c += mid * 0.10 * gs2(q - vec2f(0.12, 0.02), vec2f(0.30, 0.22)) * mot * mot;
    return c * 0.39;   // 0.49 for the scale, and a further 0.8: the Cloud is fainter than the band beside it
  }
  // Small Magellanic Cloud: a stubby wedge, about two to one, a little bent: broad and brighter at its south-western
  // end (x < 0), narrower toward the north-east, and clumpy along its whole length, with no peak at the middle
  // (drawn at 0.55 of the scale the shapes below are written in, so the wedge fills the SMC's 5 degrees: the catalogued
  // radius is right, and the shapes were only filling half of it; the result is scaled by the square of that so the total light stays the catalogued one)
  let r = rot2(q, 0.4) * 0.55;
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
  return c * 0.3025;
}
// A galaxy's arm pattern at a point q of its plane (r: its distance from the centre), shared by everything that
// follows the arms: the light and dust of galEmit, the fine structure of galDetail and the knots.
// Each galaxy's arms are its own, from its seed (the same in every frame and at every tier): a lopsided, slightly
// off-centre disc, a pitch that opens and closes with radius, arms of unequal strength that fade in and out, and
// spurs that come and go. (The pitch term is the integral of a bounded variation, so the phase never turns back.)
// wd: how much of the arms' slow wander is shown (see galEmit).
// ph: the arm phase (a crest where its cosine is 1), wob: the wander in it; lr, th: log radius and angle about the arms' own centre qa;
// inner: where the arms are (they are held off the bulge and the bar, and calm down toward the rim); c4: the main
// arms' crest; arm: main arms and spurs together, mean about 1 around the circle; nz: the slow noise behind the
// wander (about 0); edge: how far out the disc's light reaches here, against the mean (see galEmit).
struct Arm { ph: f32, wob: f32, lr: f32, th: f32, qa: vec2f, inner: f32, c4: f32, arm: f32, nz: f32, edge: f32 }
// The disc's light with radius: surface density of a disc of unit light, exponential, drawn to nothing by 1.65 radii.
fn discRad(r: f32, p: GalP) -> f32 { return (1.0 - p.fb) / (12.566 * p.h * p.h) * exp(-r / p.h) * (1.0 - smoothstep(0.75, 1.65, r)); }
// The same for the thin disc as it is seen from outside (p.rag: 0 to 1). A real disc has no clean circular edge:
// its light reaches farther out along the arms than between them, on one side more than the other, and in
// scallops. An even cut at one radius, seen tilted, is a smooth arc, and reads as the limb of a solid body.
// ex: the exponential alone; rad: with the even cut (discRad). (Inside 0.56 radii neither cut has begun.)
fn thinRad(r: f32, p: GalP, A: Arm, ex: f32, rad: f32) -> f32 {
  if (p.rag <= 0.0 || r < 0.56) { return rad; }
  let e = clamp(A.edge, 0.75, 1.4); let far = min(1.65 * e, 1.68);
  return mix(rad, ex * clamp((far - r) / (far - 0.75 * e), 0.0, 1.0), p.rag);
}
fn galArm(q: vec2f, r: f32, p: GalP, sd: f32, wd: f32) -> Arm {
  let g1 = p.g.x; let g2 = p.g.y; let g3 = p.g.z; let g4 = p.g.w;
  let qa = q - (vec2f(g3, g4) - 0.5) * 0.14 * smoothstep(0.05, 0.5, r);
  let ra = length(qa);
  let lr = log(max(ra, 0.02));
  let th = atan2(qa.y, qa.x) * p.wind;
  var wob = 0.0; var nz = 0.0;
  // real arms are not ruled spirals: a slow wander in phase bends, forks and breaks them (on a lattice turned
  // away from the axes)
  if (wd > 0.0) { nz = vnoise(vec3f(q.x * 1.9 + q.y * 1.6, q.y * 1.9 - q.x * 1.6, 0.37) + sd * 1.3) - 0.5; wob = nz * (2.4 + 2.6 * g1) * wd; }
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
  // the outer edge: farther out along the arms than between them, lopsided, and scalloped by the slow noise
  let edge = 1.0 + 0.35 * (c4 - 0.375) * p.armC + 0.55 * nz + 0.08 * cos(th - 6.283 * g4);
  return Arm(ph, wob, lr, th, qa, inner, c4, c4 * 2.05 * strength + c2 * c2 * 1.17 * spur, nz, edge);      // main arms + spurs
}
// The spheroid's light along the stretches of a ray that the volume march does not sample. The spheroid reaches well
// beyond the slab about the mid-plane that the march keeps to (it still has some 3% of its central density at the
// slab's faces), and a slab that ended it cut its glow off along a clean arc, which on a tilted disc lay just along
// the far rim: a limb. Its density is K / (1 + s2 / rb2)^2 with s2 a quadratic along the ray, so its column between
// two points of the ray has a closed form: c times the difference of bulgeAt at the two.
struct BulRay { aa: f32, mid: f32, m2: f32, k: f32, c: f32 }
fn bulgeRay(ro: vec3f, rd: vec3f, p: GalP) -> BulRay {
  let O = vec3f(ro.xy, ro.z / p.qz); let D = vec3f(rd.xy, rd.z / p.qz);
  let aa = dot(D, D); let mid = dot(O, D) / aa; let m2 = p.rb * p.rb + max(dot(O, O) - mid * mid * aa, 0.0);
  return BulRay(aa, mid, m2, sqrt(aa / m2), p.fb * p.rb / (9.8696 * p.qz * 2.0 * m2));
}
fn bulgeAt(B: BulRay, t: f32) -> f32 { let u = t + B.mid; return u / (B.aa * u * u + B.m2) + atan(u * B.k) / (B.m2 * B.k); }
// An elliptical's light. A single Plummer sphere has a flat centre a sixth of the radius wide, and its middle is so
// bright that the tone map clips it to a white disc with a hard edge. A real elliptical keeps rising toward the middle.
// Here three Plummer-like terms of different widths (weights sum to 1, so the galaxy's total light is as before) add up
// to a profile that climbs steadily, from a broad body (0.3 R) to a small bright nucleus (0.012 R); a fourth slot is spare. Each term keeps
// the closed forms the single one had: density (1 + s2/a2)^-2 projects to (1 + rr/a2)^-1.5, and a ray's column through
// it is bulgeAt's, so the volume pass sums an elliptical exactly, with no marching to alias the nucleus.
const ELA = vec4f(0.012, 0.04, 0.3, 0.3);
const ELW = vec4f(0.0016, 0.0020, 0.9964, 0.0);
// density at squared radius s2 (the flattening q z is applied by the caller, as for the single sphere)
fn ellSph(s2: f32) -> f32 { let a2 = ELA * ELA; let t = 1.0 / (1.0 + s2 / a2); return dot(ELW / (9.8696 * a2 * ELA) * t * t, vec4f(1.0)); }
// surface brightness at squared projected radius rr (before the apparent axis ratio)
fn ellPrj(rr: f32) -> f32 { let a2 = ELA * ELA; let t = 1.0 / (1.0 + rr / a2); return dot(ELW / (6.2831853 * a2) * t * sqrt(t), vec4f(1.0)); }
// the column of an elliptical along a ray (in galaxy units) between t0 and t1
fn ellRay(ro: vec3f, rd: vec3f, p: GalP, t0: f32, t1: f32) -> f32 {
  let O = vec3f(ro.xy, ro.z / p.qz); let D = vec3f(rd.xy, rd.z / p.qz);
  let aa = dot(D, D); let mid = dot(O, D) / aa; let d = max(dot(O, O) - mid * mid * aa, 0.0);
  var sum = 0.0;
  for (var i = 0; i < 4; i++) {
    let a = ELA[i]; let m2 = a * a + d; let B = BulRay(aa, mid, m2, sqrt(aa / m2), 0.0);
    sum += ELW[i] * a / m2 * (bulgeAt(B, t1) - bulgeAt(B, t0));
  }
  // (the sphere the sum is cut to has a rim; fading by the closest pass keeps it from showing, as the density's own cut does)
  return sum * p.fb / (19.7392 * p.qz) * (1.0 - smoothstep(0.9, 1.7, sqrt(d)));
}
// The nucleus of a disc galaxy: the column along a ray (galaxy units) between t0 and t1 of four Plummer terms with widths
// from 0.002 R (27 pc in the Milky Way) to 0.054 R, each carrying the same light (see the call in the volume march).
const NUC_A = vec4f(0.0012, 0.003, 0.008, 0.02);
const NUC_W = vec4f(0.55, 0.3, 0.12, 0.03);
const NUC_GAIN = 0.003; const NUC_TINT = vec3f(1.25, 1.0, 0.75);
// Exposure for the last 200 pc: closer than that the camera is inside the nucleus and the light would wash the whole sky
// and drown the stars (and the black hole's own close-up); it eases off with the square of the distance, to a floor.
// 0.015 R is 200 pc: from there outward the factor is exactly 1.
fn NUC_INNER(r: f32) -> f32 { let k = min(r / 0.015, 1.0); return max(k * k, 0.0005); }
fn nucRay(ro: vec3f, rd: vec3f, p: GalP, t0: f32, t1: f32) -> f32 {
  let O = vec3f(ro.xy, ro.z / p.qz); let D = vec3f(rd.xy, rd.z / p.qz);
  let aa = dot(D, D); let mid = dot(O, D) / aa; let d = max(dot(O, O) - mid * mid * aa, 0.0);
  var sum = 0.0;
  for (var i = 0; i < 4; i++) {
    let a = NUC_A[i]; let m2 = a * a + d; let B = BulRay(aa, mid, m2, sqrt(aa / m2), 0.0);
    sum += NUC_W[i] * a / m2 * (bulgeAt(B, t1) - bulgeAt(B, t0));
  }
  return sum * p.fb / (19.7392 * p.qz);
}
// detail 0 skips the noise (used by the impostor's bulge-only path and by low settings).
// qn: where the noise is looked up (the volume march keeps it on unjittered shells, so cloud detail finer than a
// step survives; everything smooth uses the jittered q)
// wide: 1 in the volume march, where a dust layer thinner than a pixel is spread over the pixel (same column), so a
// distant edge-on lane is a soft dark band and not a row of specks; 0 where the mid-plane value itself is wanted.
fn galEmit(q: vec3f, qn: vec3f, p: GalP, sd: f32, detail: f32, t: f32, foot: f32, wide: f32) -> vec4f {
  let r2 = dot(q.xy, q.xy); let r = sqrt(r2);
  let s2 = r2 + q.z * q.z / (p.qz * p.qz);
  var bul = p.fb / (9.8696 * p.qz * p.rb * p.rb * p.rb) * pow(1.0 + s2 / (p.rb * p.rb), -2.0 - BUL_STEEP * p.ins) * (1.0 - smoothstep(1.0, 1.7, sqrt(s2)));
  if (p.fb >= 0.999) { bul = p.fb / p.qz * ellSph(s2) * (1.0 - smoothstep(1.0, 1.7, sqrt(s2))); return vec4f(OLD * bul, 0.0); }
  let az = abs(q.z);
  let ex = (1.0 - p.fb) / (12.566 * p.h * p.h) * exp(-r / p.h);
  let rad = ex * (1.0 - smoothstep(0.75, 1.65, r));
  let thick = rad * (1.0 - THIN) / p.hzt * exp(-az / p.hzt);            // the thick disc: old stars, featureless
  let zt = THIN / p.hz * exp(-az / p.hz);                               // the thin disc's fall with height
  // (the thin disc, before its outer edge is known: enough to tell where there is nothing at all)
  if (select(rad, ex * step(r, 1.68), p.rag > 0.0) * zt + thick < 1e-4 && bul < 1e-4 && p.irr < 0.5) { return vec4f(0.0); }
  var n1 = 0.5; var n2 = 0.5; var nf = 0.5; var nc = 0.5;
  let A = galArm(q.xy, r, p, sd, max(detail, p.wob));
  let disc = thinRad(r, p, A, ex, rad) * zt;                            // the thin disc: arms, young stars, gas
  let qa = A.qa; let ph = A.ph; let inner = A.inner; let c4 = A.c4; let arm = A.arm;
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
  let dust = (1.0 - p.fb) * hd0 / hd * exp(-r / (p.h * 1.5) - zd / hd) * (0.2 + 7.0 * lane * laneK * smoothstep(0.18, 0.45, r) * (1.0 - 0.95 * smoothstep(0.45, 0.9, r)) * inner * p.armC + p.clump) * 1.9 * cloud * (1.0 - smoothstep(1.0, 1.5, r)) * select(1.0, 0.15, p.irr > 0.5) * p.dk;
  return vec4f(col, dust);
}
`;

// Fine structure. The volume march runs at a fraction of the scene's resolution and is blurred on its way to the
// screen, and the model it marches has little in it finer than a few hundred parsecs anyway: a galaxy that fills the
// view was a soft glow (marching it at the full resolution changes next to nothing). The fine structure is a layer
// of its own, laid on the disc's mid-plane (where the thin sheet of dust and young stars is) and looked up for each
// pixel of the scene where its ray crosses that plane. So it has a place in the galaxy: it holds still as the camera
// turns, and slides with the disc as the camera moves.
// It is a small repeating texture (DETAIL_GEN makes it, once) with four patterns in it: veins and smoke of dust,
// star clouds, bright blue knots (associations, clusters, down to single specks), and pink knots (H II regions).
// It is laid flat on the plane, in the plane's own coordinates: turned, scaled and shifted, and nothing else, so a
// tile is the same size and shape wherever it lies. (It was first mapped in the arms' coordinates, across and along
// them. That stretched every tile along the arm and shrank the tiles toward the centre: the disc looked spun on a
// wheel, with grooves like a record's round the bulge, and streaks where an arm bent.) Two layers, one about four
// and a half times finer than the other, each in a frame of its own drawn from the galaxy's seed (see galdetail.js):
// no two galaxies lay the pattern the same way up or at the same size, the layers never line up with one another,
// and there is something to see from two radii out down to a tenth of one.
// It follows the arms by where it is let show, not by being bent along them: the dust most along the inner side of
// each arm, where the model's lane is; the knots along the crests (galArm). The filaments themselves lie at every
// angle to the arm, as they do. The texture is read through its mip chain with the pixel's own footprint on the plane
// (a tilted disc is foreshortened one way only, so the filter is anisotropic): nothing finer than the pixels is ever
// asked for, so nothing shimmers, and detail comes in by degrees as the galaxy grows. Each pattern is used less its
// mean, so the layer moves light about without adding any: a galaxy neither brightens nor dims as its detail comes in.
// layers: 2, or 1 on the lowest detail level (the coarse layer alone, and a narrower filter)
const DETAIL_FINE = /*wgsl*/`d += F.own.x * (textureSampleGrad(detT, detS, detTurn(F.b, q) + F.b.zw, detTurn(F.b, vL), detTurn(F.b, vS)) - mean);`;
const DETAIL = (layers) => /*wgsl*/`
@group(0) @binding(6) var detT: texture_2d<f32>;
@group(0) @binding(7) var detS: sampler;
// The texture's mean (its smallest mip), read once a draw in the vertex stage.
fn detailMean() -> vec4f { return textureSampleLevel(detT, detS, vec2f(0.5), 20.0); }
// A layer's frame in a galaxy's plane, from the galaxy's seed (see frame in galdetail.js): a turn and a scale
// (x, y: the cosine and sine of the turn times the tiles to the radius) and an offset (z, w).
fn detFrame(i: u32, tiles: f32) -> vec4f {
  let a = 6.2831853 * rnd(i); let k = tiles * (${1 - DETAIL_VARY / 2} + ${DETAIL_VARY} * rnd(i + 1u));
  return vec4f(cos(a) * k, sin(a) * k, rnd(i + 2u), rnd(i + 3u));
}
// All that is a galaxy's own in how it wears the pattern: the two layers' frames; own.x: how strong the fine layer
// is, own.y: its leaning toward dust (above 0) or toward knots (below). The same for every pixel of a galaxy, so it
// is worked out once: by the page for the marched galaxies (ownFrames in galdetail.js), in the vertex stage for an
// impostor (detFrames, the same arithmetic).
struct DetF { a: vec4f, b: vec4f, own: vec4f }
fn detFrames(seed: u32) -> DetF {
  let us = (seed & 16777215u) * 5u;
  return DetF(detFrame(us + 11u, ${DETAIL_TA}), detFrame(us + 15u, ${DETAIL_TB}), vec4f(0.55 + 0.4 * rnd(us + 19u), rnd(us + 20u) - 0.5, 0.0, 0.0));
}
fn detTurn(f: vec4f, v: vec2f) -> vec2f { return vec2f(f.x * v.x + f.y * v.y, f.x * v.y - f.y * v.x); }
// col: the soft light at this pixel; q: where its ray meets the mid-plane (galaxy radii); fS, fL: the pixel's
// footprint on the plane across and along the tilt; e: the tilt's direction in the plane; share: how much of col is
// the thin sheet's own light (0 to 1). Returns the light with the fine structure in it.
fn galDetail(col: vec3f, q: vec2f, p: GalP, sd: f32, fS: f32, fL: f32, e: vec2f, mean: vec4f, share: f32, F: DetF) -> vec3f {
  let r = length(q);
  let gas = p.armC + p.clump * 0.6;          // none in an elliptical or a lenticular: they stay smooth
  if (p.fb >= 0.999 || p.irr > 0.5 || gas <= 0.0 || r > 1.45 || r < 0.05) { return col; }
  // (the bulge is old stars and stays smooth, and the disc gives out at the rim)
  let rw = smoothstep(0.06, 0.22, r) * (1.0 - smoothstep(0.85, 1.3, r)) * share;
  let A = galArm(q, r, p, sd, 1.0);
  // the footprint's two axes on the plane (a little wide, which steadies the smallest knots as the camera moves),
  // and each layer's own frame there
  let vL = e * (fL * 1.4); let vS = vec2f(-e.y, e.x) * (fS * 1.4);
  var d = textureSampleGrad(detT, detS, detTurn(F.a, q) + F.a.zw, detTurn(F.a, vL), detTurn(F.a, vS)) - mean;
  ${layers > 1 ? DETAIL_FINE : ''}
  let band = smoothstep(0.3, 0.95, 0.5 + 0.5 * cos(A.ph - 1.2));       // the inner side of each arm
  let lane = p.armC * A.inner * band; let crest = p.armC * A.inner * A.c4;
  // a galaxy is dustier or more given to knots than the next (its seed), and so is one part of it than another (the
  // slow noise that bends its arms)
  let lean = F.own.y;
  let dusty = (1.0 + 0.5 * lean) * clamp(1.0 + 1.4 * A.nz, 0.45, 1.6); let starry = (1.0 - 0.5 * lean) * clamp(1.0 - 1.1 * A.nz, 0.5, 1.5);
  // dust: a thin sheet with stars on both sides of it, so it can take away the light from behind and no more (the
  // texture holds the share it takes, 0 to 1); it reddens what it lets through. Between the arms, and toward the
  // rim, there is little of it.
  let kd = 0.7 * min(1.0, rw * dusty * (0.11 + 0.3 * p.clump + 1.2 * lane) * (1.0 - 0.6 * smoothstep(0.55, 1.1, r)));
  var c = col * (1.0 - kd * d.r * vec3f(0.85, 1.0, 1.2));
  // star clouds, a little bluer than the light around them
  c *= 1.0 + 0.8 * rw * (0.25 + 0.5 * p.clump + 0.8 * crest) * d.g * vec3f(0.92, 1.0, 1.12);
  // knots, as bright as the light they stand in makes them
  let l = (col.r + col.g + col.b) * 0.3333 * rw * starry;
  c += l * ((0.12 + 0.6 * p.clump + 1.6 * crest) * 3.5 * d.b * vec3f(0.72, 0.86, 1.0) + (0.05 + 0.5 * p.clump + 1.4 * crest) * 2.4 * d.a * vec3f(1.0, 0.3, 0.45));
  return max(c, vec3f(0.0));
}
// The same, for a ray: ro, rd in the galaxy's frame and radii (z along the disc's normal); pix: the angle of a pixel.
// Nothing where the disc is seen nearly edge-on (there is no sheet to see: a flat pattern at a grazing angle is
// drawn out into streaks along the horizon, where a real disc's clouds, which have depth, pile up into a haze), nor
// from so close to the plane that the disc's thickness shows.
// unit: the light on this pixel of a unit column of the galaxy's model.
// The pixel's light is not all the sheet's: the spheroid and the thick disc lie in front of it and behind, and over
// the far rim of a tilted disc they are most of it. The fine structure is given the sheet's share and no more, so it
// thins out where the disc does and has no edge of its own (it had one, at a set radius, and on the foreshortened
// far side that drew the rim as a line).
fn rayDetail(col: vec3f, ro: vec3f, rd: vec3f, p: GalP, sd: f32, pix: f32, mean: vec4f, weight: f32, unit: f32, F: DetF) -> vec3f {
  let k = abs(rd.z);
  if (k < 0.05 || ro.z * rd.z >= 0.0) { return col; }
  let t = -ro.z / rd.z;
  let w = weight * smoothstep(0.07, 0.26, k) * smoothstep(1.5 * p.hz, 5.0 * p.hz, t);
  if (w <= 0.0) { return col; }
  let l = length(rd.xy); let q = ro.xy + rd.xy * t;
  let share = smoothstep(0.05, 0.3, discRad(length(q), p) * THIN / k * unit / max((col.r + col.g + col.b) * 0.3333, 1e-9));
  if (share <= 0.0) { return col; }
  return mix(col, galDetail(col, q, p, sd, t * pix, t * pix / k, rd.xy / max(l, 1e-4), mean, share, F), w);
}
`;
// The texture itself: drawn once, on the GPU, from hashed lattices that repeat with the tile.
//   r  dust: veins (ridges of gradient noise, each octave showing where the one before it does, so they branch),
//      strong in some places and faint in others, over a thinner smoke
//   g  star clouds: fractal noise
//   b  blue knots: Gaussian dots on jittered grids of two sizes, crowded into complexes, most of them faint
//   a  pink knots: the same, fewer and larger
const DETAIL_GEN = /*wgsl*/`
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO { var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o; }
fn h2(p: vec2u, s: u32) -> u32 {
  var x = (p.x * 1664525u + 1013904223u) ^ ((p.y + s * 2654435769u) * 22695477u + 1u);
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; x = (x >> 22u) ^ x;
  x = x * 747796405u + 2891336453u; x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; return (x >> 22u) ^ x;
}
fn wrap(c: vec2i, per: i32) -> vec2u { return vec2u(((c % per) + per) % per); }
fn rf(h: u32) -> f32 { return f32(h >> 8u) / 16777216.0; }
fn grad(c: vec2i, per: i32, s: u32) -> vec2f { let a = rf(h2(wrap(c, per), s)) * 6.2831853; return vec2f(cos(a), sin(a)); }
// gradient noise that repeats every per cells, about -1 to 1
fn gn(p: vec2f, per: i32, s: u32) -> f32 {
  let fl = floor(p); let i = vec2i(fl); let f = p - fl; let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = dot(grad(i, per, s), f); let b = dot(grad(i + vec2i(1, 0), per, s), f - vec2f(1.0, 0.0));
  let c = dot(grad(i + vec2i(0, 1), per, s), f - vec2f(0.0, 1.0)); let d = dot(grad(i + vec2i(1, 1), per, s), f - vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.5;
}
fn fbm(p: vec2f, per0: i32, oct: i32, gain: f32, s: u32) -> f32 {
  var sum = 0.0; var a = 1.0; var per = per0;
  for (var o = 0; o < oct; o++) { sum += a * gn(p * f32(per), per, s + u32(o)); a *= gain; per *= 2; }
  return sum;
}
// where star formation is: complexes, with gaps between them
fn complexes(p: vec2f) -> f32 { return smoothstep(-0.15, 0.75, fbm(p, 4, 3, 0.55, 131u)); }
// dots on a jittered grid of n cells a side: sigma between s0 and s1 cells, a share dens of the cells in a complex
fn dots(p: vec2f, n: i32, s0: f32, s1: f32, dens: f32, s: u32) -> f32 {
  let g = p * f32(n); let ci = vec2i(floor(g)); var sum = 0.0;
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let c = ci + vec2i(i, j); let m = wrap(c, n);
    let h = h2(m, s); let hb = h2(m, s + 1u); let hc = h2(m, s + 2u);
    let pos = vec2f(c) + vec2f(rf(h), rf(hb));
    if (rf(hc) < dens * complexes(pos / f32(n))) {
      let u = rf(h2(m, s + 3u)); let v = rf(h2(m, s + 4u));
      let sg = mix(s0, s1, u * u); let dd = g - pos;
      sum += (0.2 + 0.8 * v * v * v) * exp(-0.5 * dot(dd, dd) / (sg * sg));
    }
  } }
  return sum;
}
fn pattern(p: vec2f) -> vec4f {
  let wp = p + 0.035 * vec2f(fbm(p, 3, 4, 0.55, 11u), fbm(p, 3, 4, 0.55, 23u));
  let smoke = fbm(wp, 4, 6, 0.6, 71u);
  // veins: the coarse ones are lanes with some width, the fine ones that branch off them hairs; and a place has
  // more of the one or of the other
  let lanes = smoothstep(-0.5, 0.5, fbm(p, 2, 3, 0.5, 57u));
  var veins = 0.0; var a = 1.0; var w = 1.0; var per = 5;
  for (var o = 0; o < 6; o++) {
    let x = f32(o) / 5.0;
    var n = max(1.0 - abs(gn(wp * f32(per), per, 40u + u32(o))), 0.0);
    n = pow(n, mix(6.5, 10.0, x));
    veins += a * w * n * mix(0.45, 1.55, mix(lanes, 1.0 - lanes, x)); w = clamp(n * 2.5, 0.0, 1.0); a *= 0.68; per *= 2;
  }
  // star formation clears the dust about it: less inside a complex of knots, and a rim of it round the edge
  let cx = complexes(p);
  let swept = 1.0 - 0.5 * smoothstep(0.55, 0.95, cx) + 0.35 * smoothstep(0.15, 0.45, cx) * (1.0 - smoothstep(0.45, 0.75, cx));
  let dust = (0.75 * veins * (0.04 + 0.96 * smoothstep(-0.2, 0.7, smoke)) + 0.38 * smoothstep(0.2, 1.3, smoke)) * swept;
  let clouds = 0.5 + 0.3 * fbm(p + 0.02 * vec2f(smoke, -smoke), 4, 6, 0.6, 91u);
  let blue = dots(p, 40, 0.1, 0.3, 0.55, 201u) + 0.8 * dots(p, 128, 0.2, 0.36, 0.5, 301u);
  let pink = dots(p, 26, 0.08, 0.27, 0.3, 401u) + 0.8 * dots(p, 72, 0.15, 0.32, 0.18, 501u);
  // (dust: the share of the light behind it that it takes)
  return clamp(vec4f(1.0 - exp(-3.5 * dust), clouds, blue, pink), vec4f(0.0), vec4f(1.0));
}
@fragment fn fs(i: VO) -> @location(0) vec4f { return pattern(i.uv); }
// (and its mips: each the mean of four texels of the one before)
@group(0) @binding(0) var mipT: texture_2d<f32>;
@group(0) @binding(1) var mipS: sampler;
@fragment fn mip(i: VO) -> @location(0) vec4f { return textureSampleLevel(mipT, mipS, i.uv, 0.0); }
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
  // pushed past the true colour for richer stars; never below zero, or a red star's glow takes blue out of the sky
  return max(mix(vec3f(1.0), c / dot(c, vec3f(0.2126, 0.7152, 0.0722)), 1.25), vec3f(0.0));
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO; o.pos = vec4f(0.0, 0.0, 2.0, 1.0);
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  let ci = ii / F.per; let n = u32(F.n);
  let g = vec3i(i32(ci % n), i32((ci / n) % n), i32(ci / (n * n))) - F.n / 2;
  let wc = F.cell + g;
  // (the star's number within its cell goes in beside the cell's z, not added to its x: added to x, star k of a cell would
  // be star 0 of the cell k along, the same jitter and brightness, and the stars would stand in straight rows along x)
  let wu = bitcast<vec3u>(wc);
  let h = pcg3(vec3u(wu.x + F.level * 7919u, wu.y + F.level * 104729u, wu.z * 64u + ii % F.per));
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

// Far stars: see farstars.js. A compute pass goes through the candidate stars of each shell's box of cells, in the
// host galaxy's frame, and writes those that are stars in view to a buffer; the scene pass then draws that buffer
// as sprites. (Deciding in the sprites' own vertex shader would run it three times for every candidate, and all but
// one in fifteen come to nothing: half a million vertices for a few thousand stars.) A candidate is kept with a chance
// that follows the galaxy's light at its own place (clouds, arms and knots included). Dust: the volume pass leaves,
// in its target's alpha, how far along each pixel's ray the host's dust reaches optical depth 1; a star's own depth
// follows from that and the model's smooth dust layer between the camera and the star. So the dark clouds painted in
// the glow hide the stars behind them and leave those in front. Brightness depends on distance alone (not on the
// exposure, as with the catalogue's stars seen from outside the disc), and goes to nothing smoothly at both ends of
// a shell: nothing pops.
// The stars read the glow and its dust from a small blurred copy of the volume target made in the frame before
// (FAR_MAP), at the place each star had on screen then. Reading this frame's own would make everything that follows
// wait for the volume pass to finish, which costs more GPU time than all the stars do.
const FAR_MAX = 32768;      // stars the buffer holds (32 bytes each): several times what a frame has
const FAR_PLACE = /*wgsl*/`
${GLOBALS}
${NOISE_TEX}
${MODEL}
struct Vol { c: vec3f, R: f32, ax: vec3f, lum: f32, ay: vec3f, flat: f32, n: vec3f, weight: f32, id: vec4u }
struct Vols { v: array<Vol, 4>, steps: f32, count: f32, kappa: f32, pix: f32 }
@group(0) @binding(1) var<uniform> V: Vols;
// org, dim: the box of cells (first cell, cells along each axis); per: candidates in a cell; camF: the camera, in
// cells from the box's corner; geo: cell size across the plane, the slab's half-thickness, the warp, 2 / layers
struct Far { org: vec3i, per: i32, dim: vec3i, level: i32, camF: vec3f, t1: f32, geo: vec4f, cq: vec3f, gain: f32, keep: f32, host: u32, p0: u32, p1: u32 }
@group(1) @binding(0) var<uniform> S: Far;
@group(2) @binding(0) var volT: texture_2d<f32>;
@group(2) @binding(1) var volS: sampler;
// the view of the frame before (its camera, and how far the camera has moved since, in parsecs)
struct Before { right: vec3f, focal: f32, up: vec3f, aspect: f32, fwd: vec3f, pad: f32, moved: vec3f, pad1: f32 }
@group(2) @binding(5) var<uniform> B: Before;
struct Star { a: vec4f, b: vec4f }       // place on screen (clip x, y), peak, unused; colour
struct Count { n: atomic<u32> }
@group(2) @binding(2) var<storage, read_write> stars: array<Star>;
@group(2) @binding(3) var<storage, read_write> count: Count;
@group(2) @binding(4) var<storage, read_write> indirect: array<u32, 4>;
fn pcg3(v: vec3u) -> vec3u {
  var x = v * 1664525u + 1013904223u;
  x.x += x.y * x.z; x.y += x.z * x.x; x.z += x.x * x.y; x ^= x >> vec3u(16u);
  x.x += x.y * x.z; x.y += x.z * x.x; x.z += x.x * x.y; return x;
}
// the smooth dust layer's column from a to b along a ray (see dustColumn in farstars.js)
fn dustI(z: f32, hd: f32) -> f32 { return sign(z) * hd * (1.0 - exp(-abs(z) / hd)); }
fn dustCol(ro: vec3f, rd: vec3f, a: f32, b: f32, hd: f32, hr: f32) -> f32 {
  var sum = 0.0;
  for (var i = 0.0; i < ${PIECES}.0; i += 1.0) {
    let s0 = a + (b - a) * i / ${PIECES}.0; let s1 = a + (b - a) * (i + 1.0) / ${PIECES}.0; let m = (s0 + s1) * 0.5;
    let z0 = ro.z + rd.z * s0; let z1 = ro.z + rd.z * s1;
    var seg = exp(-abs(z0) / hd) * (s1 - s0);
    if (abs(rd.z) > 1e-4) { seg = (dustI(z1, hd) - dustI(z0, hd)) / rd.z; }
    sum += exp(-length(ro.xy + rd.xy * m) / hr) * seg;
  }
  return sum;
}
@compute @workgroup_size(64) fn place(@builtin(global_invocation_id) gid: vec3u) {
  let ii = gid.x; let per = u32(S.per); let nx = u32(S.dim.x); let ny = u32(S.dim.y); let ci = ii / per;
  if (ci >= nx * ny * u32(S.dim.z)) { return; }
  let g = vec3i(i32(ci % nx), i32((ci / nx) % ny), i32(ci / (nx * ny)));
  let wc = bitcast<vec3u>(S.org + g); let lv = u32(S.level);
  let h = pcg3(vec3u(wc.x + lv * 7919u, wc.y + lv * 104729u, wc.z * 64u + ii % per));
  let u1 = vec3f(h) / 4294967296.0;
  // height: the layers are thin near the mid-plane and thick far from it (see warp in farstars.js)
  let wz = (f32(S.org.z + g.z) + u1.z) * S.geo.w - 1.0; let wz4 = wz * wz * wz * wz;
  let relq = vec3f((vec2f(g.xy) + u1.xy - S.camF.xy) * S.geo.x, S.geo.y * wz * (S.geo.z + (1.0 - S.geo.z) * wz4) - S.cq.z);   // from the camera, in the galaxy's frame and radii
  let t = length(relq); let x = t / S.t1;
  if (x >= ${REACH} || x <= ${INNER0}) { return; }
  let v = V.v[S.host];
  let rel = (v.ax * relq.x + v.ay * relq.y + v.n * relq.z) * v.R;
  let p = project(rel);
  if (p.z > 1.0 || abs(p.x) > 1.01 || abs(p.y) > 1.02) { return; }
  let u2 = vec3f(pcg3(h)) / 4294967296.0;
  let lm = u2.y * u2.y; let pk0 = ${PEAK} * (${LUM0} + ${LUM1}.0 * lm * lm) / (x * x);
  var pk = pk0 * inverseSqrt(1.0 + pk0 * pk0 / ${CEIL * CEIL}) * (1.0 - smoothstep(${FADE * REACH}, ${REACH}, x)) * smoothstep(${INNER0}, ${INNER1}, x) * S.gain * G.proc;
  if (pk < 0.0012) { return; }
  let P = galParams(v.id.x, v.flat, v.id.y);
  let ro = S.cq; let rd = relq / t;
  // where the star was on screen a frame ago (where it is now, if it was behind the camera then)
  let was = rel + B.moved; let wv = vec3f(dot(was, B.right), dot(was, B.up), dot(was, B.fwd));
  var uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  if (wv.z > 0.0) { uv = vec2f(wv.x * B.focal / B.aspect / wv.z * 0.5 + 0.5, 0.5 - wv.y * B.focal / wv.z * 0.5); }
  let vt = textureSampleLevel(volT, volS, uv, 0.0);
  let wall = vt.a;
  // a stand-in is a share of the glow behind it: brighter in the bright star clouds (where a faint point would be
  // lost), fainter over dark sky (where the measured stars are the picture)
  pk *= ${GLOW0} + ${GLOW1} * smoothstep(0.0, ${GLOWAT}, dot(vt.rgb, vec3f(0.3333)));
  // dust: the volume pass says how far along this pixel's ray its dust reaches optical depth 1 (the dark clouds
  // painted in the glow are near walls); the star's own depth is that, scaled by the model's smooth dust layer
  // summed to the star against the same sum to the wall
  if (wall > 1e-5 && P.fb < 0.999) {
    let b = dot(ro, rd); var tE = -b + sqrt(max(b * b - dot(ro, ro) + 2.89, 0.0));
    let zs = max(max(select(P.hz * 7.0, P.hz * 3.2, P.irr > 0.5), P.hzt * 2.8), P.rb * 2.2 * P.qz * step(0.01, P.fb) + 0.02);
    if (abs(rd.z) > 1e-5) { tE = min(tE, max((-zs - ro.z) / rd.z, (zs - ro.z) / rd.z)); }
    let hd = P.hz * 0.32; let hr = P.h * 1.5;
    let tau = min(1.0, tE * wall) * dustCol(ro, rd, 0.0, min(t, tE), hd, hr) / max(dustCol(ro, rd, 0.0, min(1.0 / wall, tE), hd, hr), 1e-12);
    // (dust only ever dims: a column that comes out negative or not a number would otherwise brighten the star
    // without limit, and one such star floods the bloom across a block of the screen)
    pk *= exp(-clamp(tau, 0.0, 30.0));
  }
  if (!(pk >= 0.0012 && pk < 1.0)) { return; }
  // the galaxy's light where the star is (a property of the place, the same from wherever it is seen)
  let sd = f32(v.id.y & 1023u); let q = ro + relq;
  let e = galEmit(q, q, P, sd, 1.0, 10.0, 0.0, 0.0);
  // (kept from going below zero or dividing by next to nothing: one star with an enormous or negative colour
  // floods the bloom across a block of the screen)
  let er = max(e.rgb, vec3f(0.0));
  let l = dot(er, vec3f(0.3333));
  if (u2.x >= S.keep * (S.geo.z + 5.0 * (1.0 - S.geo.z) * wz4) * l * v.lum / v.R / 0.02296) { return; }
  // colour: the light it stands for (old and warm, young and blue in the arms), each star a little its own
  var col = mix(er / max(l, 1e-9), mix(vec3f(1.0, 0.76, 0.5), vec3f(0.7, 0.83, 1.0), u2.z * u2.z), 0.4);
  col = clamp(mix(vec3f(1.0), col / max(dot(col, vec3f(0.2126, 0.7152, 0.0722)), 1e-3), 0.85), vec3f(0.0), vec3f(4.0));
  let k = atomicAdd(&count.n, 1u);
  if (k < ${FAR_MAX}u) { stars[k] = Star(vec4f(p.xy, pk, 0.0), vec4f(col, 0.0)); }
}
// after the last shell: how many stars there are, for the draw; and the count back to nothing for the next frame
@compute @workgroup_size(1) fn finish() {
  indirect[0] = 3u; indirect[1] = min(atomicLoad(&count.n), ${FAR_MAX}u); indirect[2] = 0u; indirect[3] = 0u;
  atomicStore(&count.n, 0u);
}`;
const FAR_DRAW = /*wgsl*/`
${GLOBALS}
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) col: vec3f, @location(2) prm: vec2f }
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) a: vec4f, @location(1) b: vec4f) -> VO {
  var o: VO;
  // (one triangle round the sprite)
  let corner = vec2f(f32(vi) - 1.0, select(-1.0, 2.0, vi == 1u)) * vec2f(1.7320508, 1.0);
  let sigma = max(${SIGMA} * G.pxScale, 0.75);
  let half = sigma * clamp(sqrt(2.0 * log(max(a.z / 0.0006, 1.2))), 0.9, 3.2) + 1.0;
  o.pos = vec4f(a.xy + corner * half * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner * half; o.col = b.rgb; o.prm = vec2f(a.z, sigma);
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  return vec4f(i.col * i.prm.x * exp(-0.5 * dot(i.uv, i.uv) / (i.prm.y * i.prm.y)), 1.0);
}`;
// The far stars' map: the volume target at half its size under the blit's own tent (so the march's sampling pattern
// does not reach the stars), alpha and all. Two of them, written turn about: a frame's stars read the one written
// in the frame before.
const FAR_MAP = /*wgsl*/`
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO { var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o; }
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let t = 1.25 / vec2f(textureDimensions(src));
  return (textureSampleLevel(src, smp, i.uv, 0.0) + textureSampleLevel(src, smp, i.uv + t * vec2f(1.0, 0.4), 0.0) + textureSampleLevel(src, smp, i.uv + t * vec2f(-1.0, -0.4), 0.0)
      + textureSampleLevel(src, smp, i.uv + t * vec2f(-0.4, 1.0), 0.0) + textureSampleLevel(src, smp, i.uv + t * vec2f(0.4, -1.0), 0.0)) * 0.2;
}`;

const LAYER = /*wgsl*/`
struct Layer { camQ: vec3i, pad0: i32, camF: vec3f, step: f32, far: vec3f, magOff: f32, sigma0: f32, gain: f32, vol: vec4i }
@group(1) @binding(0) var<uniform> L: Layer;
`;
const IMPOSTOR = (layers) => /*wgsl*/`
${GLOBALS}
${LAYER}
${NOISE_TEX}
${MODEL}
${DETAIL(layers)}
struct VO {
  @builtin(position) pos: vec4f, @location(0) uv: vec2f,
  @location(1) @interpolate(flat) c: vec3f, @location(2) @interpolate(flat) n: vec3f,
  @location(3) @interpolate(flat) prm: vec4f,          // radius, flux at exposure, impostor weight, size in CSS px
  @location(4) @interpolate(flat) id: vec3u,            // type, seed, unused
  @location(5) @interpolate(flat) psf: vec2f,           // peak, sigma (point tier)
  @location(6) @interpolate(flat) mean: vec4f,          // the fine structure's mean (see DETAIL), for a disc big enough to show any
  @location(7) @interpolate(flat) fa: vec4f, @location(8) @interpolate(flat) fb: vec4f, @location(9) @interpolate(flat) own: vec4f,   // and its frames (DetF)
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
  if (sizePx * G.pxScale > 60.0) { o.mean = detailMean(); let F = detFrames(seed); o.fa = F.a; o.fb = F.b; o.own = F.own; }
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
    if (P.fb >= 0.999) { em = OLD * P.fb / qa * ellPrj(rr) * (1.0 - smoothstep(1.0, 1.7, sqrt(rr))); }
    if (P.fb < 0.999) {
      // face-on basis in the disc plane
      let ax = normalize(cross(n, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.x) > 0.7)));
      let ay = cross(n, ax);
      // A small galaxy is a smooth disc with a hint of arms: full-contrast arms with none of the fine structure that
      // breaks them up read as a drawn spiral. The arms come in with size, already bent and uneven (wob).
      var Ps = P; Ps.armC *= 0.35 + 0.65 * smoothstep(40.0, 170.0, i.prm.w); Ps.armC *= smoothstep(10.0, 40.0, i.prm.w); Ps.wob = smoothstep(12.0, 45.0, i.prm.w); Ps.rag = 1.0;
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
        var sheet = max(v.rgb - spher, vec3f(0.0)) * (2.0 * P.hz * P.col / ka * exp(-v.a * 12.0 * P.hz / ka));
        // fine structure, as the blit gives a marched galaxy (see DETAIL), once the disc is big enough to show any
        let big = smoothstep(60.0, 110.0, i.prm.w * G.pxScale) * smoothstep(0.07, 0.26, abs(dot(d, n)));
        if (big > 0.0) { let e = vec2f(dot(d, ax), dot(d, ay)); sheet = mix(sheet, galDetail(sheet, q.xy, Ps, sd, foot, foot / ka, e / max(length(e), 1e-4), i.mean, 1.0, DetF(i.fa, i.fb, i.own)), big); }
        em += (1.0 - wE) * sheet;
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

// outside: with what a camera outside a galaxy needs (the spheroid's light beyond the slab, the disc's ragged edge).
// While every marched galaxy is seen from within (the Milky Way from anywhere near the Sun), the pipeline that runs is
// the one built without: its shader is then the old one, to the last operation, and costs what it did.
const VOLUME = (outside) => /*wgsl*/`
${GLOBALS}
const OUTSIDE = ${outside ? 'true' : 'false'};
${NOISE_TEX}
${MODEL}
struct Vol { c: vec3f, R: f32, ax: vec3f, lum: f32, ay: vec3f, flat: f32, n: vec3f, weight: f32, id: vec4u }
struct Vols { v: array<Vol, 4>, steps: f32, count: f32, kappa: f32, pix: f32, occ: vec4f, det: vec4f }   // occ: direction to the planet that hides part of the view, and the cosine of the hidden cone (2: none); det: see BLIT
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
  var sum = vec3f(0.0); var wall = 0.0;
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
    // an elliptical is summed in closed form (see ellRay)
    if (P.fb >= 0.999) {
      sum += OLD * (ellRay(ro, rd, P, t0, t1) * v.lum * omega * v.weight);
      if (v.id.z == 1u) { wall = 0.0; }
      continue;
    }
    // discs: only the slab around the mid-plane (and the central bulge) holds anything worth sampling. What the
    // spheroid has outside it is summed without sampling (see bulgeRay): before the slab, behind it, or all the way
    // where the ray misses it. (outK: only for a camera that is itself outside the slab or the galaxy. From within,
    // the sky is as it was.)
    var outK = 0.0; var inW = 0.0; let tIn = t0; var Pm = P; var B: BulRay; var front = 0.0;
    if (P.fb < 0.999) {
      let zs = max(max(select(P.hz * 7.0, P.hz * 3.2, P.irr > 0.5), P.hzt * 2.8), P.rb * 2.2 * P.qz * step(0.01, P.fb) + 0.02);
      // inW: how far the camera is at home in this disc: 1 within the thin layer of stars and dust, easing to 0 a few
      // scale heights above it (well short of the slab's faces, which the bulge pushes far out) and past the rim
      inW = (1.0 - smoothstep(1.5 * P.hz, 4.0 * P.hz, abs(ro.z))) * (1.0 - smoothstep(1.3, 1.7, length(ro)));
      if (OUTSIDE) { outK = 1.0 - (1.0 - smoothstep(0.5 * zs, zs, abs(ro.z))) * (1.0 - smoothstep(1.3, 1.7, length(ro))); Pm.rag = outK; }
      var hit = true;
      if (abs(rd.z) > 1e-5) {
        let ta = (-zs - ro.z) / rd.z; let tb = (zs - ro.z) / rd.z;
        t0 = max(t0, min(ta, tb)); t1 = min(t1, max(ta, tb));
      } else if (abs(ro.z) > zs) { hit = false; }
      let halo = outK > 0.0 && P.fb > 0.01;
      if (halo) { B = bulgeRay(ro, rd, P); B.c *= outK; front = bulgeAt(B, tIn); }
      if (t1 <= t0 || !hit) {
        if (halo) { sum += OLD * (B.c * (bulgeAt(B, tSph) - front) * v.lum * omega * v.weight); }
        continue;
      }
      if (halo) { front = bulgeAt(B, t0) - front; }
    }
    // From inside the disc the samples sit on spheres around the camera, crowded toward it: the same distances in
    // every direction, so each one shows the clouds at that distance as they are. (Spacing them along each ray's own
    // path through the slab would put them on planes parallel to the disc, which seen edge-on are ruled streaks.)
    let within = t0 <= 0.0;
    let N = V.steps;
    let kap = V.kappa * mix(1.0, KIN, inW);
    let tint = mix(vec3f(1.0), HOMEGAIN, vec3f(inW));
    Pm.ins = select(0.0, 1.0 - smoothstep(BL_A, BL_B, length(ro)), within);
    var acc = vec3f(0.0); var tr = 1.0; var prev = t0; var tau = 0.0; var te = 0.0;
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
      var e = galEmit(ro + rd * t, ro + rd * ts, Pm, sd, 1.0, ts, ts * V.pix, 1.0);
      // the camera's own neighbourhood is left to individual stars (catalogued or fill): the model supplies only
      // the light from farther off, which keeps the sky dark away from the plane
      e = vec4f(e.rgb * tint * smoothstep(0.0, 0.05, t), e.a);
      let a = exp(-e.a * kap * dt);
      acc += tr * e.rgb * dt * (1.0 + a) * 0.5;
      tr *= a;
      // (for the far stars: where along the ray the dust's optical depth reaches 1)
      let dtau = e.a * kap * dt;
      if (te <= 0.0 && tau + dtau >= 1.0) { te = ts - dt * 0.5 + dt * (1.0 - tau) / dtau; }
      tau += dtau;
      if (tr < 0.01) { break; }
    }
    // Away from the plane the diffuse light is the old population's, still warm after the white balance above, and over
    // the whole sky it reads as a brown cast on black. Out of the band it is drained of colour; the band keeps its own.
    acc = mix(acc, vec3f(dot(acc, vec3f(0.3, 0.6, 0.1))), inW * smoothstep(0.12, 0.45, abs(rd.z)));
    if (outK > 0.0 && P.fb > 0.01 && P.fb < 0.999) { acc += OLD * (B.c * (front + tr * (bulgeAt(B, tSph) - bulgeAt(B, t1)))); }
    // Exposure: the camera (and the eye) adapts to how much brighter its surroundings are than at the Sun, so inside a
    // bulge the glow stays a glow. Exactly 1 from the Sun's radius outward, falling smoothly toward the centre.
    // Black level. Inside the Milky Way the light that arrives from every direction, even straight out of the plane, is
    // the column of the disc and the bulge above the camera, and it is nearly the same wherever the camera is within a
    // few kiloparsecs of the centre. Added to the band it is a grey wash that exposure alone cannot take out (dimming
    // everything dims the band as much). The eye and the camera set their black to the darkest sky: here the column
    // straight up out of the plane, in closed form, is taken off, fading out toward the Sun's radius, where it is
    // the dark sky of the Earth view and is left alone.
    if (within) {
      let ub = clamp((length(ro) - BL_A) / (BL_B - BL_A), 0.0, 1.0);
      let wb = (2.0 * (1.0 - pow(ub, 2.2)) + 1.8 * pow(1.0 - ub, 3.0)) * mix(0.7, 1.0, smoothstep(0.0, 0.1, length(ro)));
      let sg = select(1.0, -1.0, ro.z < 0.0);
      let rx = ro.xy; let r0 = length(rx); let z0 = abs(ro.z);
      let rad0 = (1.0 - P.fb) / (12.566 * P.h * P.h) * exp(-r0 / P.h) * (1.0 - smoothstep(0.75, 1.65, r0));
      let colD = rad0 * ((1.0 - THIN) * exp(-z0 / P.hzt) + THIN * 0.95 * exp(-z0 / P.hz));
      let Bv = bulgeRay(ro, vec3f(0.0, 0.0, sg), P);
      let colB = Bv.c * (bulgeAt(Bv, 1.7) - bulgeAt(Bv, 0.0));
      // (toward the centre the bulge is left to glow: that is where it is brightest)
      let cg = dot(rd, -ro) / max(length(ro), 1e-4);
      let keepB = pow(max(cg, 0.0), BL_C0);
      let bl = dot(OLD * HOMEGAIN, vec3f(0.3, 0.6, 0.1)) * (colD + colB * (1.0 - keepB)) * wb;
      // (taken off the brightness, with the colour kept: off each channel the rim of the glow turned orange)
      let L = dot(acc, vec3f(0.3, 0.6, 0.1)); let xl = L - bl;
      acc *= 0.5 * (xl + sqrt(xl * xl + bl * bl * BL_SOFT)) / max(L, 1e-6);
    }
    let expo = select(1.0, mix(EXP_LO, 1.0, pow(smoothstep(0.0, 0.55, length(ro)), 0.4)), within);
    sum += acc * (v.lum * omega * v.weight * expo);
    // The nucleus. The bulge above has a core a sixth of the disc's radius wide and its surface brightness is flat across
    // it, so near the centre the black level and exposure take more off than the flat core gives and the middle fades.
    // A real nucleus climbs steeply to the middle: four Plummer terms a factor of three apart in width, equal in light per
    // octave (a density falling as the inverse square of the distance), summed in closed form like an elliptical, from the
    // camera outward. Not taken through the black level or the exposure factor; faded out toward the Sun's radius, where
    // the sky is as it was (to a camera there the nucleus is a point).
    if (within && P.fb > 0.01 && P.fb < 0.999) {
      sum += OLD * NUC_TINT * (nucRay(ro, rd, P, 0.0, tSph) * NUC_GAIN * (1.0 - smoothstep(0.1, 0.4, length(ro))) * NUC_INNER(length(ro)) * v.lum * omega * v.weight);
    }
    if (v.id.z == 1u) { wall = select(tau / max(t1, 1e-6), 1.0 / max(te, 1e-6), te > 0.0); }
  }
  // alpha, for the far stars: one over the distance (in the host galaxy's radii) at which its dust reaches optical
  // depth 1 along this ray; where it never does, the depth it does reach over the length of the ray. 0: no dust.
  return vec4f(sum * G.exposure * G.diffuse * G.proc, wall);
}`;
// The volume target on its way to the scene, blurred. This is the whole of it while no marched galaxy shows any fine
// structure (from inside the Milky Way, say): BLIT, which adds that, is a pipeline of its own and is not run then.
const BLIT_PLAIN = /*wgsl*/`
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO { var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o; }
@fragment fn fs(i: VO) -> @location(0) vec4f {
  // a wide tent over the reduced-resolution haze: the march's sampling pattern does not survive it
  let t = 1.25 / vec2f(textureDimensions(src));
  var c = textureSampleLevel(src, smp, i.uv, 0.0) * 0.2;
  c += (textureSampleLevel(src, smp, i.uv + t * vec2f(1.0, 0.4), 0.0) + textureSampleLevel(src, smp, i.uv + t * vec2f(-1.0, -0.4), 0.0)
      + textureSampleLevel(src, smp, i.uv + t * vec2f(-0.4, 1.0), 0.0) + textureSampleLevel(src, smp, i.uv + t * vec2f(0.4, -1.0), 0.0)) * 0.2;
  return vec4f(c.rgb, 1.0);
}`;
// The same, and then the fine structure (see DETAIL) of each marched galaxy whose disc this pixel's ray crosses.
// V.det: how much of it each of the four shows (0: none).
const BLIT = (layers) => /*wgsl*/`
${GLOBALS}
${NOISE_TEX}
${MODEL}
${DETAIL(layers)}
struct Vol { c: vec3f, R: f32, ax: vec3f, lum: f32, ay: vec3f, flat: f32, n: vec3f, weight: f32, id: vec4u }
struct Vols { v: array<Vol, 4>, steps: f32, count: f32, kappa: f32, pix: f32, occ: vec4f, det: vec4f, frm: array<DetF, 4> }   // frm: each one's frames for the fine structure
@group(0) @binding(1) var<uniform> V: Vols;
@group(0) @binding(4) var src: texture_2d<f32>;
@group(0) @binding(5) var smp: sampler;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) mean: vec4f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y);
  o.mean = detailMean(); return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  // a wide tent over the reduced-resolution haze: the march's sampling pattern does not survive it
  let t = 1.25 / vec2f(textureDimensions(src));
  var c = textureSampleLevel(src, smp, i.uv, 0.0) * 0.2;
  c += (textureSampleLevel(src, smp, i.uv + t * vec2f(1.0, 0.4), 0.0) + textureSampleLevel(src, smp, i.uv + t * vec2f(-1.0, -0.4), 0.0)
      + textureSampleLevel(src, smp, i.uv + t * vec2f(-0.4, 1.0), 0.0) + textureSampleLevel(src, smp, i.uv + t * vec2f(0.4, -1.0), 0.0)) * 0.2;
  var col = c.rgb;
  if (V.det.x + V.det.y + V.det.z + V.det.w > 0.0 && col.r + col.g + col.b > 1e-4) {
    let ndc = vec2f(i.uv.x * 2.0 - 1.0, 1.0 - i.uv.y * 2.0);
    let d = normalize(G.right * ndc.x * G.aspect / G.focal + G.up * ndc.y / G.focal + G.fwd);
    let pix = 2.0 / (G.focal * G.viewport.y);
    for (var g = 0u; g < 4u; g++) {
      if (V.det[g] <= 0.0) { continue; }
      let v = V.v[g]; let oc = -v.c / v.R;
      col = rayDetail(col, vec3f(dot(oc, v.ax), dot(oc, v.ay), dot(oc, v.n)), vec3f(dot(d, v.ax), dot(d, v.ay), dot(d, v.n)), galParams(v.id.x, v.flat, v.id.y), f32(v.id.y & 1023u), pix, i.mean, V.det[g], v.lum * OMEGA * v.weight * G.exposure * G.diffuse * G.proc, V.frm[g]);
    }
  }
  return vec4f(col, 1.0);
}`;

export async function initGalaxies(gpu, globalsBuf, base, quality) {
  const { device, queue } = gpu;
  const [meta, bin] = await Promise.all([fetch(base + 'galaxies.json').then((r) => r.json()), fetch(base + 'galaxies.bin').then((r) => r.arrayBuffer())]);
  const N = meta.count, HALF = meta.half, STEP = meta.step, u = new Uint32Array(bin), f = new Float32Array(bin);
  markFamous(meta.names, u, f, (i) => [0, 1, 2].map((a) => u[i * 10 + a] * STEP - HALF));      // M 104 and M 51 (see famous.js), before the table goes to the GPU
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
  // the fine-structure texture (see DETAIL): drawn here once, then its mips, each from the one before
  const FS = GPUShaderStage.FRAGMENT;
  const detTex = device.createTexture({ size: [DETAIL_N, DETAIL_N], format: 'rgba8unorm', mipLevelCount: Math.log2(DETAIL_N) + 1, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  {
    const m = device.createShaderModule({ code: DETAIL_GEN }), lin = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const pipe = (entryPoint) => device.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'vs' }, fragment: { module: m, entryPoint, targets: [{ format: 'rgba8unorm' }] } });
    const gen = pipe('fs'), mip = pipe('mip'), enc = device.createCommandEncoder();
    for (let l = 0; l < detTex.mipLevelCount; l++) {
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: detTex.createView({ baseMipLevel: l, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(l ? mip : gen);
      if (l) pass.setBindGroup(0, device.createBindGroup({ layout: mip.getBindGroupLayout(0), entries: [{ binding: 0, resource: detTex.createView({ baseMipLevel: l - 1, mipLevelCount: 1 }) }, { binding: 1, resource: lin }] }));
      pass.draw(3); pass.end();
    }
    queue.submit([enc.finish()]);
  }
  const detSmp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', maxAnisotropy: [1, 2, 4, 8][quality.galDetail] });
  const detL = [{ binding: 6, visibility: GPUShaderStage.VERTEX | FS, texture: {} }, { binding: 7, visibility: GPUShaderStage.VERTEX | FS, sampler: {} }];
  const detB = [{ binding: 6, resource: detTex.createView() }, { binding: 7, resource: detSmp }];
  const gl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }, ...noiseL, ...detL] });
  const ll = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }] });
  const im = device.createShaderModule({ code: IMPOSTOR(quality.galDetail > 1 ? 2 : 1) });
  const impostor = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [gl, ll] }),
    vertex: { module: im, entryPoint: 'vs', buffers: [{ arrayStride: 40, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'uint32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }, { shaderLocation: 2, offset: 32, format: 'float32' }, { shaderLocation: 3, offset: 36, format: 'uint32' }] }] },
    fragment: { module: im, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] }, primitive: { topology: 'triangle-strip' },
  });
  const gBind = device.createBindGroup({ layout: gl, entries: [{ binding: 0, resource: { buffer: globalsBuf } }, ...noiseB, ...detB] });
  const layerData = new ArrayBuffer(80), lf = new Float32Array(layerData), li = new Int32Array(layerData);
  const layerBuf = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const lBind = device.createBindGroup({ layout: ll, entries: [{ binding: 0, resource: { buffer: layerBuf } }] });

  const vl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }, { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }, ...noiseL] });
  const volPipe = (outside) => { const vm = device.createShaderModule({ code: VOLUME(outside) }); return device.createRenderPipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [vl] }), vertex: { module: vm, entryPoint: 'vs' }, fragment: { module: vm, entryPoint: 'fs', targets: [{ format: HDR }] } }); };
  const volume = volPipe(false), volumeOut = volPipe(true);
  let volOut = false;      // some marched galaxy is seen from outside (see VOLUME)
  const volData = new ArrayBuffer(4 * 80 + 48 + 4 * 48), vf = new Float32Array(volData), vu = new Uint32Array(volData);   // four galaxies; steps, count, kappa, pix; occ; det; frm
  vf[87] = 2;   // no planet in the way (see occlude)
  const volBuf = device.createBuffer({ size: volData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const vBind = device.createBindGroup({ layout: vl, entries: [{ binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: { buffer: volBuf } }, ...noiseB] });
  const bl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: FS, buffer: {} }, { binding: 1, visibility: FS, buffer: {} }, ...noiseL, { binding: 4, visibility: FS, texture: {} }, { binding: 5, visibility: FS, sampler: {} }, ...detL] });
  const bpm = device.createShaderModule({ code: BLIT_PLAIN });
  const blitPlain = device.createRenderPipeline({ layout: 'auto', vertex: { module: bpm, entryPoint: 'vs' }, fragment: { module: bpm, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] } });
  const bm = device.createShaderModule({ code: BLIT(quality.galDetail > 1 ? 2 : 1) });
  const blit = device.createRenderPipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [bl] }), vertex: { module: bm, entryPoint: 'vs' }, fragment: { module: bm, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] } });
  const fl2 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }] });
  const fm = device.createShaderModule({ code: FILL });
  const fillPipe = device.createRenderPipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [vl, fl2] }), vertex: { module: fm, entryPoint: 'vs' }, fragment: { module: fm, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] }, primitive: { topology: 'triangle-strip' } });
  const fills = CLASSES.map((c, level) => {
    const data = new ArrayBuffer(80), buf = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    return { c, level, data, f: new Float32Array(data), i: new Int32Array(data), buf, bind: device.createBindGroup({ layout: fl2, entries: [{ binding: 0, resource: { buffer: buf } }] }) };
  });
  const FN = quality.fillGrid;
  let fillOn = false, fillDrawn = 0, fillAll = 0, tanX = 1, tanY = 1;
  // far stars: a compute pass that places them and a draw of what it placed (see FAR_PLACE); one small uniform
  // block a shell. The lowest detail level has none, and builds none of this.
  const FAR = quality.farStars > 0, CS = GPUShaderStage.COMPUTE;
  const fc0 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: CS, buffer: {} }, { binding: 1, visibility: CS, buffer: {} }, { binding: 2, visibility: CS, texture: { viewDimension: '3d' } }, { binding: 3, visibility: CS, sampler: {} }] });
  const fc1 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: CS, buffer: {} }] });
  const fc2 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: CS, texture: {} }, { binding: 1, visibility: CS, sampler: {} }, { binding: 2, visibility: CS, buffer: { type: 'storage' } }, { binding: 3, visibility: CS, buffer: { type: 'storage' } }, { binding: 4, visibility: CS, buffer: { type: 'storage' } }, { binding: 5, visibility: CS, buffer: {} }] });
  const farM = FAR && device.createShaderModule({ code: FAR_PLACE }), farLayout = device.createPipelineLayout({ bindGroupLayouts: [fc0, fc1, fc2] });
  const farPlace = FAR && device.createComputePipeline({ layout: farLayout, compute: { module: farM, entryPoint: 'place' } }), farFinish = FAR && device.createComputePipeline({ layout: farLayout, compute: { module: farM, entryPoint: 'finish' } });
  const farDM = FAR && device.createShaderModule({ code: FAR_DRAW });
  const farPipe = FAR && device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [gl] }),
    vertex: { module: farDM, entryPoint: 'vs', buffers: [{ arrayStride: 32, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }] }] },
    fragment: { module: farDM, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] },
  });
  const farBuf = device.createBuffer({ size: FAR ? FAR_MAX * 32 : 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX });
  const farCount = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE }), farInd = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT });
  const farMapM = FAR && device.createShaderModule({ code: FAR_MAP });
  const farMapPipe = FAR && device.createRenderPipeline({ layout: 'auto', vertex: { module: farMapM, entryPoint: 'vs' }, fragment: { module: farMapM, entryPoint: 'fs', targets: [{ format: HDR }] } });
  const farBefore = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), farBf = new Float32Array(16), farWas = new Float64Array(3);
  const farMaps = [null, null], farMapAttach = [null, null], farRead = [null, null];
  let farMapBind = null, farTurn = 0;
  const farB0 = device.createBindGroup({ layout: fc0, entries: [{ binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: { buffer: volBuf } }, ...noiseB] });
  const fars = T1.map((t1, k) => {
    const data = new ArrayBuffer(96), buf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    return { k, t1, n: 0, data, f: new Float32Array(data), i: new Int32Array(data), buf, bind: device.createBindGroup({ layout: fc1, entries: [{ binding: 0, resource: { buffer: buf } }] }) };
  });
  const farCq = new Float64Array(3), farFg = new Float64Array(3), farRg = new Float64Array(3), farUg = new Float64Array(3), farI = new Int32Array(6), farF = new Float32Array(2);
  const far = { on: true };      // (a switch for the tools: far.on = false leaves the far stars out)
  const detail = { on: quality.galDetail > 0 };      // (and one for the galaxies' fine structure)
  let farOn = false, farCand = 0, farReady = false;
  const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  let volTex, volAttach, blitBind, blitPlainBind, volH = 1;
  // w, h: the size of the volume target itself. It no longer follows the render scale: the frame loop sizes it from
  // the tier's own resolution and the pacing policy's volume lever, so the glow can be traded without the stars.
  function resize(w, h) {
    volTex?.destroy();
    volH = Math.max(1, h);
    volTex = device.createTexture({ size: [Math.max(1, w), Math.max(1, h)], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    const view = volTex.createView();
    volAttach = { colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }] };
    blitPlainBind = device.createBindGroup({ layout: blitPlain.getBindGroupLayout(0), entries: [{ binding: 1, resource: view }, { binding: 2, resource: smp }] });
    blitBind = device.createBindGroup({ layout: bl, entries: [{ binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: { buffer: volBuf } }, ...noiseB, { binding: 4, resource: view }, { binding: 5, resource: smp }, ...detB] });
    // the far stars' two maps of this target (see FAR_MAP)
    if (FAR) farMapBind = device.createBindGroup({ layout: farMapPipe.getBindGroupLayout(0), entries: [{ binding: 1, resource: view }, { binding: 2, resource: smp }] });
    for (let k = 0; FAR && k < 2; k++) {
      farMaps[k]?.destroy();
      farMaps[k] = device.createTexture({ size: [Math.max(1, volTex.width >> 1), Math.max(1, volTex.height >> 1)], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      const mv = farMaps[k].createView();
      farMapAttach[k] = { colorAttachments: [{ view: mv, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }] };
      farRead[k] = device.createBindGroup({ layout: fc2, entries: [{ binding: 0, resource: mv }, { binding: 1, resource: smp }, { binding: 2, resource: { buffer: farBuf } }, { binding: 3, resource: { buffer: farCount } }, { binding: 4, resource: { buffer: farInd } }, { binding: 5, resource: { buffer: farBefore } }] });
    }
  }

  // the (up to) four galaxies that loom largest: these are ray-marched
  const volId = new Int32Array(4).fill(-1), volSize = new Float64Array(4), volAx = new Float64Array(36);   // volAx: each one's disc axes, in full precision
  const near = { id: -1, dist: Infinity, edge: Infinity, spacing: Infinity };       // nearest galaxy: for flight speed and the HUD
  let nVol = 0;
  const pos = (i, a) => u[i * 10 + a] * STEP - HALF;
  const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  let fillGain = 1;
  function update(W, H, pxScale, pointGain, starGain) {
    fillGain = starGain;
    const px = cam.p[0], py = cam.p[1], pz = cam.p[2], k = (1 / Math.tan(cam.fov / 2)) * (H / pxScale) * 0.5;
    let best = Infinity;
    volId.fill(-1); volSize.fill(0); near.dist = Infinity; near.edge = Infinity; near.id = -1; volOut = false;
    vf[88] = vf[89] = vf[90] = vf[91] = 0;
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
      vu[b + 16] = (u[o + 3] >>> 8) & 255; vu[b + 17] = u[o + 9]; vu[b + 18] = i === near.id ? 1 : 0;   // (the last: the host, whose dust dims the far stars)
      // fine structure (see DETAIL): for discs with gas (Sa to Sm), seen from outside the layer of dust and young
      // stars (from within it there is no sheet to look at: the band of the Milky Way is left as it was)
      const base = (u[o + 3] >>> 8) & 15, cz = -(vf[b] * nx + vf[b + 1] * ny + vf[b + 2] * nz) / R;
      vf[88 + nVol] = detail.on ? detailWeight(base, vf[b + 15], cz) : 0;
      if (vf[88 + nVol] > 0) ownFrames(u[o + 9], vf, 92 + nVol * 12);
      if (outside(base, f[o + 8], cz, Math.hypot(vf[b], vf[b + 1], vf[b + 2]) / R) > 0) volOut = true;
      const x = nVol * 9; volAx[x] = ax; volAx[x + 1] = ay; volAx[x + 2] = az; volAx[x + 3] = bx; volAx[x + 4] = by; volAx[x + 5] = bz; volAx[x + 6] = nx; volAx[x + 7] = ny; volAx[x + 8] = nz;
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
    // far stars: hosted by the same galaxy, out to twice its radius (from farther off it is a smooth object again)
    farOn = false; farCand = 0; farReady = false;
    let fhost = -1;
    for (let s = 0, k = 0; s < 4; s++) { if (volId[s] < 0) continue; if (volId[s] === near.id) fhost = k; k++; }
    const farGain = fhost < 0 || !FAR || !far.on ? 0 : (1 - sm(1.5, 2.0, near.dist / f[near.id * 10 + 4])) * vf[fhost * 20 + 15];
    if (farGain > 0) {
      const o = near.id * 10, R = f[o + 4], base = (u[o + 3] >>> 8) & 15, q = f[o + 8];
      // the camera and the view direction in the galaxy's frame (axes as packed for the volume pass)
      for (let a = 0, x = fhost * 9; a < 3; a++, x += 3) {
        farCq[a] = ((px - pos(near.id, 0)) * volAx[x] + (py - pos(near.id, 1)) * volAx[x + 1] + (pz - pos(near.id, 2)) * volAx[x + 2]) / R;
        farFg[a] = cam.fwd[0] * volAx[x] + cam.fwd[1] * volAx[x + 1] + cam.fwd[2] * volAx[x + 2];
        farRg[a] = cam.right[0] * volAx[x] + cam.right[1] * volAx[x + 1] + cam.right[2] * volAx[x + 2];
        farUg[a] = cam.up[0] * volAx[x] + cam.up[1] * volAx[x + 1] + cam.up[2] * volAx[x + 2];
      }
      // the slab that holds the stars (as the volume pass's), the warp of its layers, and how many stars this screen
      // can show: the same number to the CSS pixel whatever its size
      const fb = [1, 0.55, 0.42, 0.34, 0.26, 0.18, 0.12, 0.08, 0.04, 0][Math.min(base, 9)], hz = base === 9 ? 0.1 : base === 1 ? 0.035 : 0.022, rb = base === 0 ? 0.17 : 0.045 + 0.12 * fb;
      const zmax = fb >= 0.999 ? 1.7 : Math.max(base === 9 ? hz * 3.2 : hz * 7, hz * (base === 9 ? 1 : 3) * 2.8, rb * 2.2 * q * (fb > 0.01 ? 1 : 0) + 0.02);
      const th = Math.tan(cam.fov / 2);
      const wc = Math.min(1, 1.25 * (base === 9 ? 3 : 1) * hz / zmax);
      const dens = Math.min(1.3, (H / pxScale / 1080) ** 2) * quality.farStars;
      // the camera of the frame before, and how far it has come since (for reading that frame's map)
      farBf[12] = px - farWas[0]; farBf[13] = py - farWas[1]; farBf[14] = pz - farWas[2];
      queue.writeBuffer(farBefore, 0, farBf);
      const per = candidates(dens);
      for (const L of fars) {
        L.n = shellBox(L.k, farCq, farRg, farUg, farFg, th * W / H * 1.03, th * 1.03, zmax, wc, farI, farF) * per;
        if (!L.n) continue;
        L.i[0] = farI[0]; L.i[1] = farI[1]; L.i[2] = farI[2]; L.i[3] = per;
        L.i[4] = farI[3]; L.i[5] = farI[4]; L.i[6] = farI[5]; L.i[7] = L.k;
        L.f[8] = farF[0]; L.f[9] = farF[1]; L.f[11] = L.t1;
        L.f[12] = L.t1 / CELLS; L.f[13] = zmax; L.f[14] = wc; L.f[15] = 2 / layers(L.k, zmax, wc);
        L.f[16] = farCq[0]; L.f[17] = farCq[1]; L.f[18] = farCq[2]; L.f[19] = farGain;
        L.f[20] = keepPerRho(L.k, zmax, wc, per, dens); L.i[21] = fhost;
        queue.writeBuffer(L.buf, 0, L.data);
        farOn = true; farCand += L.n;
      }
    }
    for (let a = 0; a < 3; a++) { farBf[a] = cam.right[a]; farBf[4 + a] = cam.up[a]; farBf[8 + a] = cam.fwd[a]; farWas[a] = cam.p[a]; }
    farBf[3] = 1 / Math.tan(cam.fov / 2); farBf[7] = W / H;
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
    if (nVol) { p.setPipeline(volOut ? volumeOut : volume); p.setBindGroup(0, vBind); p.draw(3); }
    if (extra) deep.drawBig(p);
    if (glow) web.draw(p);
    p.end();
    if (nVol) placeFar(enc);
    return true;
  }
  // The far stars of this frame: each shell's candidates, then the count (reading the map of the frame before);
  // and this frame's map of the volume target just drawn, for the next.
  function placeFar(enc) {
    if (farOn) {
      const c = enc.beginComputePass();
      c.setPipeline(farPlace); c.setBindGroup(0, farB0); c.setBindGroup(2, farRead[1 - farTurn]);
      for (const L of fars) if (L.n) { c.setBindGroup(1, L.bind); c.dispatchWorkgroups(Math.ceil(L.n / 64)); }
      c.setPipeline(farFinish); c.dispatchWorkgroups(1);
      c.end();
      farReady = true;
    }
    if (FAR && far.on) { const m = enc.beginRenderPass(farMapAttach[farTurn]); m.setPipeline(farMapPipe); m.setBindGroup(0, farMapBind); m.draw(3); m.end(); farTurn = 1 - farTurn; }
  }
  function draw(pass, hadVol, skip) {
    if (hadVol) { const fine = vf[88] + vf[89] + vf[90] + vf[91] > 0; pass.setPipeline(fine ? blit : blitPlain); pass.setBindGroup(0, fine ? blitBind : blitPlainBind); pass.draw(3); }
    // (the far stars go with the fill stars: both are procedural stars, and a frame split up for timing counts them together)
    if (farReady && !skip.fill) { farReady = false; pass.setPipeline(farPipe); pass.setBindGroup(0, gBind); pass.setVertexBuffer(0, farBuf); pass.drawIndirect(farInd, 0); }
    if (fillOn && !skip.fill) {
      pass.setPipeline(fillPipe); pass.setBindGroup(0, vBind); fillDrawn = 0; fillAll = 0;
      for (const L of fills) { fillAll += FN * FN * FN * L.c.per; if (L.off && !skip.nocull) continue; pass.setBindGroup(1, L.bind); if (skip.nocull) { pass.draw(4, FN * FN * FN * L.c.per); fillDrawn += FN * FN * FN * L.c.per; } else fillDrawn += drawLattice(pass, FN, L.c.per, L.c.size, L.f[4], L.f[5], L.f[6], cam.fwd, cam.right, cam.up, tanX, tanY); }
    } else if (!fillOn) fillDrawn = fillAll = 0;
    if (skip.imp) return;
    pass.setPipeline(impostor); pass.setBindGroup(0, gBind); pass.setBindGroup(1, lBind); pass.setVertexBuffer(0, inst); pass.draw(4, N);
  }
  // fill: fill-star instances submitted in the last frame, of fillAll in the lattice; imp: galaxy impostors
  // far: far-star candidates gone through by the compute pass in the last frame (the stars drawn are a tenth of them)
  const counts = { fill: 0, fillAll: 0, far: 0, imp: N };
  // A planet big in the view hides the sky behind it, and the march need not run there. x, y, z: the unit direction to
  // its centre; ang: the angular radius of its solid disc (0 or less: nothing hidden). The cone is drawn in by three
  // pixels of the volume target, so that where the blit blends neighbouring texels at the limb none of them is a
  // skipped one. Takes effect at the next update.
  function occlude(x, y, z, ang) {
    const a = ang - 3 * vf[83];
    vf[84] = x; vf[85] = y; vf[86] = z; vf[87] = a > 0.02 ? Math.cos(a) : 2;
  }
  return { noise: { view: noiseView, sampler: noiseSmp }, stats: () => { counts.fill = fillOn ? fillDrawn : 0; counts.fillAll = fillOn ? fillAll : 0; counts.far = farCand; return counts; }, far, detail, occlude, update, drawVolumes, draw, resize, near, normal: (i, a) => f[i * 10 + 5 + a], names: meta.names, count: N, pos, radius: (i) => f[i * 10 + 4], absmag: (i) => (u[i * 10 + 3] >>> 16) * 0.001 - 40 };
}
