// The deep point layer: about 750,000 SDSS DR16Q quasars, each a point where its redshift puts it now. Separate from
// the galaxy grid (which ends at 537 Mpc): quasars sit at gigaparsecs, so this layer is coarser and drawn on its own.
// Nothing is invented: a point is a quasar, and the survey's footprint (wedges of sky it did not observe) shows.
//
// It is fetched (4.5 MB) only once the camera is a couple of hundred megaparsecs out, and goes to the GPU as it came:
// two arrays of 16-bit numbers that the vertex shader unpacks. It fades in with the camera's distance from the Sun, so
// the sky of home and the nearby universe are not covered in dots (from the Earth there would be 75 of them in every
// square degree). It does so by showing a growing subset, not by dimming them all: a hash of each quasar's index is
// compared with the gain, so at first a few of them show, each as a distinct point, and by full gain all do (very
// faint points all over the frame would read as sensor noise). The newest of the subset are part way in, so a point
// arrives by brightening, not by switching on. The subset only hides quasars; nothing is added or moved. Each point
// also fades out as the camera comes up to it, and from far out the subset thins and the points shrink and dim with
// distance, so that where the whole survey is a small patch of sky they stay points.
//
// What a point looks like comes from the catalogue, through display choices that are named here:
//  - its light goes as the square root of the flux it would have at the camera: the catalogue's own luminosity (the
//    absolute magnitude M_i, carried in half magnitudes) over the square of its distance from the camera. The square
//    root is a display choice (the true range is thousands to one). Past 5 Gpc from the camera the light falls faster
//    than that, a display choice too, so that the survey seen whole stays points. The redshift of the light as the
//    camera would see it is not worked out: the camera is not an observer anywhere real.
//  - a point is a smooth round blob, never narrower than MIN_HALF render pixels in half width (about 10 across): a
//    narrower one would be sampled by the pixel grid at a few pixels only, and jump from one to the next as the view
//    turns (a sheet of 300,000 of them sparkles). Its light is spread over that area, so the blob is as dim as it is
//    wide: the light is kept, the peak falls. A brighter point is wider only where its light would ask for more than
//    the floor, which on a desktop screen few do; mostly it is brighter at its centre.
//  - its colour follows its redshift, roughly as the survey itself saw it: blue-white up to a redshift of about 2,
//    then warmer as the absorption by hydrogen along the way (the Lyman-alpha forest) moves into visible light,
//    through yellow near 3 to orange and red past 4. The steps are a display choice; the order is real.
//
// Seen in bulk (from outside the survey, or down the length of it on a small screen) hundreds of thousands of points
// land on the same pixels and add up to white. So the shader also works out, for each point, how much light the
// layer would sum to on one CSS pixel along that line of sight, and past a knee it thins the subset so the sum stays
// bounded. Where the sum is under the knee (the view from inside on a desktop) nothing changes.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';

// The plain model the shader bounds the summed light with: the survey as a ball of radius R_GPC around the Sun, evenly
// filled with DENSITY quasars per cubic gigaparsec (what the catalogue has inside its footprint out to 6 Gpc). A
// quasar of average luminosity 5 Gpc from the camera gives POINT_LIGHT (its brightness times its area in CSS pixels;
// 1 is white on one pixel before the tone curve); nearer than that the light goes as 5 Gpc over the distance, farther
// as that ratio to the power 2.5, with the shown subset thinned by its square. LIGHT is density times POINT_LIGHT.
// The pile is the summed brightness on one CSS pixel, counted apart for the points within 5 Gpc of the camera (NEAR)
// and for those beyond (DEEP: en masse they are a haze, so their bound is lower). Each is [knee, bound, shoulder]: up
// to the knee nothing changes; past it the shown subset is thinned so that the sum still grows with the real depth of
// the survey along the line of sight, but ever more slowly, and never reaches the bound.
export const R_GPC = 6.2, DENSITY = 2500, POINT_LIGHT = 0.5, LIGHT = DENSITY * POINT_LIGHT, NEAR = [0.2, 0.42, 0.5], DEEP = [0.1, 0.22, 1.0];
// the same two sums and the same curve as the shader's, for the tests: a and b are where the line of sight enters and
// leaves the ball (Gpc from the camera), px the angle of one CSS pixel (radians)
export const piles = (a, b, px, gain = 1) => {
  a = Math.max(a, 0); b = Math.max(b, a);
  const an = Math.min(a, 5), bn = Math.min(b, 5), af = Math.max(a, 5), bf = Math.max(b, 5), k = LIGHT * gain * px * px;
  return [k * 2.5 * (bn * bn - an * an), k * 931.695 * (af ** -1.5 - bf ** -1.5)];
};
export const squeeze = (p, [k, b, h]) => { const q = Math.max(p, 1e-6), x = Math.max(q - k, 0); return (Math.min(q, k) + (b - k) * x / (x + h)) / q; };
// The hash that orders the quasars for the subset, as the shader computes it (PCG, on the index as a whole number).
// It has to be even at every scale: the subset starts at a few quasars in a million. (It used to be the fraction of
// the index times a constant, in 32-bit floats, which for an index in the hundreds of thousands has only 32 values,
// one of them zero: about 15,000 quasars came on at full brightness the moment the gain left zero.)
export const hash = (i) => { let x = (Math.imul(i, 747796405) + 2891336453) >>> 0; x = Math.imul((x >>> ((x >>> 28) + 4)) ^ x, 277803737) >>> 0; return (((x >>> 22) ^ x) >>> 8) / 16777216; };
// How much of its light a quasar with hash h shows when the share e of the layer's light is wanted: all of it for
// the first of the subset, part of it for the newest (the last FADE of the subset at first, none of it once e is 1,
// when every quasar is fully on). Over all hashes this sums to e, so the bound above holds as before.
export const FADE = 0.5;
// The share of the quasars shown, by the camera's distance from the Sun in parsecs: nothing until it is well outside
// the local universe (200 Mpc), all of them by 5.2 Gpc, and slowly at first (50 or so by 225 Mpc, 1,000 by 300)
export const gainAt = (far) => { const x = Math.max(0, Math.min(1, (far - 2e8) / 5e9)); return x * x * (3 - 2 * x); };
export const share = (e, h) => { const w = FADE * (1 - e), t = e / (1 + 0.5 * w); return Math.max(0, Math.min(1, (t * (1 + w) - h) / Math.max(w * t, 1e-9))); };
// The catalogue's magnitude code (see pipeline/quasars.mjs) to the factor on a point's light: the square root of its
// luminosity (0.1 dex a code, which is half a magnitude), over the catalogue's mean of that, so that the average is 1.
export const LUM_MEAN_CODE = 7.5, lumOf = (code) => 10 ** (0.1 * (code - LUM_MEAN_CODE));
// the narrowest half width of a point, in render pixels: about 2 pixels across at least the gaussian's one-sigma core
export const MIN_HALF = 5.0;
const SHADER = /*wgsl*/`
${GLOBALS}
struct Q { gain: f32, step: f32, count: f32, px: f32, cam: vec3f, bright: f32 }
@group(0) @binding(1) var<uniform> Qu: Q;
@group(0) @binding(2) var<storage, read> angles: array<u32>;
@group(0) @binding(3) var<storage, read> dists: array<u32>;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) col: vec3f }
// the share of points to keep so that a pile p of light comes out as itself up to k, then rises ever more slowly towards b
fn squeeze(p: f32, k: f32, b: f32, h: f32) -> f32 { let q = max(p, 1.0e-6); let x = max(q - k, 0.0); return (min(q, k) + (b - k) * x / (x + h)) / q; }
// an even hash of the index, in whole numbers (the same as hash in the script: one worked out in floats is too coarse)
fn hash(i: u32) -> f32 { var x = i * 747796405u + 2891336453u; x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; x = (x >> 22u) ^ x; return f32(x >> 8u) * (1.0 / 16777216.0); }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO; o.pos = vec4f(0.0, 0.0, 2.0, 1.0);
  // a quasar that is outside the subset wherever it lies is dropped before it is unpacked (most of them, on the way out)
  let h1 = hash(ii);
  if (h1 >= Qu.gain * 1.2) { return o; }
  let a = angles[ii]; let dw = dists[ii >> 1u]; let dq = (dw >> ((ii & 1u) * 16u)) & 0xffffu;
  let ra = f32(a & 0xffffu) * (6.2831853 / 65536.0); let dec = (f32(a >> 16u) / 65535.0 - 0.5) * 3.14159265;
  let r = f32(dq & 0xfffu) * Qu.step; let c = cos(dec);
  let rel = vec3f(c * cos(ra), c * sin(ra), sin(dec)) * r - Qu.cam;
  let dist = length(rel);
  // a growing subset (see the file comment): the same quasars every time, hidden or shown by their index
  // (and from far out, the subset thins with distance as the patch of sky shrinks, so the same few points per
  // square degree stay on screen: a survey seen from the wall is a shape drawn in points, not a glow)
  let far = 5.0e9 / max(dist, 5.0e9);
  let shown = Qu.gain * far * far;
  if (h1 >= shown * 1.2) { return o; }
  // How much light the layer would pile on one CSS pixel along this line of sight, from a plain model of the survey
  // (see LIGHT in the script), and the share of the subset that keeps it under the bound. The pile depends on the
  // viewport: a point gives a fixed amount of light in CSS pixels, so a small screen has the same light on fewer pixels.
  let u = rel / dist; let cg = Qu.cam * 1.0e-9; let bq = dot(cg, u);
  let disc = bq * bq - dot(cg, cg) + ${R_GPC * R_GPC};
  var keep = 1.0;
  if (disc > 0.0) {
    let sq = sqrt(disc); let a = max(-bq - sq, 0.0); let b = max(sq - bq, a);
    let an = min(a, 5.0); let bn = min(b, 5.0); let af = max(a, 5.0); let bf = max(b, 5.0);
    let px = 2.0 * G.pxScale / (G.focal * G.viewport.y); let k = ${LIGHT} * Qu.gain * px * px;
    let near = k * 2.5 * (bn * bn - an * an);
    let deep = k * 931.695 * (1.0 / (af * sqrt(af)) - 1.0 / (bf * sqrt(bf)));
    keep = mix(squeeze(near, ${NEAR[0]}, ${NEAR[1]}, ${NEAR[2]}), squeeze(deep, ${DEEP[0]}, ${DEEP[1]}, ${DEEP[2]}), smoothstep(4.5e9, 5.5e9, dist));
  }
  // the newest of the subset are part way in (the same as share in the script): a point arrives by brightening
  let e = shown * keep; let w = ${FADE} * (1.0 - e); let t = e / (1.0 + 0.5 * w);
  let fade = clamp((t * (1.0 + w) - h1) / max(w * t, 1.0e-9), 0.0, 1.0);
  // not near the camera: the galaxy grid and the fill own that part of the sky
  let amp = smoothstep(3.0e8, 1.2e9, dist) * fade;
  if (amp <= 0.0) { return o; }
  let p = project(rel);
  if (p.z > 1.0) { return o; }
  // Its light (brightness times area in CSS pixels): the square root of its luminosity over the mean (0.1 dex for
  // each half magnitude of the catalogue's code), times the square root of the inverse square of its distance, which
  // is 5 Gpc over the distance; no brighter than at 1 Gpc, and falling faster past 5 (see the file comment)
  let lum = exp2(0.33219281 * (f32(dq >> 12u) - ${LUM_MEAN_CODE}));
  let light = amp * Qu.bright * lum * select(5.0e9 / max(dist, 1.0e9), far * far * sqrt(far), dist > 5.0e9);
  // A brighter point is wider and brighter in the middle (the width goes as the fourth root of the light). It is
  // never drawn narrower than ${MIN_HALF.toFixed(2)} render pixels in half width: below that it keeps its light by losing brightness
  // instead (the peak falls with the area), and its gaussian is wide enough (a sigma of 0.7 pixel or so) for the
  // pixel grid to sample it smoothly, so a point turning with the view fades from one pixel to the next and does not
  // jump between them.
  let wide = max(min(1.35 * sqrt(sqrt(light * 1.094)), 3.0), ${MIN_HALF.toFixed(2)} / Qu.px); let half = wide * Qu.px;
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  o.pos = vec4f(p.xy + corner * half * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner;
  // Colour by redshift (the distance from the Sun stands for it): blue-white to a redshift of 2.2 (5.6 Gpc), warm
  // white by 3.1 (6.6), orange by 4.3 (7.5), red by 5.8 (8.3)
  var col = mix(vec3f(0.62, 0.78, 1.0), vec3f(1.0, 0.86, 0.6), smoothstep(5.6e9, 6.6e9, r));
  col = mix(col, vec3f(1.0, 0.58, 0.3), smoothstep(6.6e9, 7.5e9, r));
  col = mix(col, vec3f(1.0, 0.34, 0.2), smoothstep(7.5e9, 8.3e9, r));
  // 0.785: the area under the round profile of the fragment shader (1 - r squared, cubed), for a point of half width 1
  o.col = col * (light / (0.785 * wide * wide));
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  // a round point that reaches zero, smoothly, at the edge of its square (a cheap stand-in for a gaussian: no exp)
  let q = max(1.0 - dot(i.uv, i.uv), 0.0);
  return vec4f(i.col * (q * q * q), 1.0);
}`;

// base: where the data files are
export function initQuasars(gpu, globalsBuf, base) {
  const { device, queue } = gpu;
  const module = device.createShaderModule({ code: SHADER });
  const add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  const pipeline = device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] }, primitive: { topology: 'triangle-strip' } });
  const data = new Float32Array(8), buf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let bind = null, asked = false, count = 0, gain = 0, shown = 0;
  function load() {
    asked = true;
    fetch(base + 'quasars.bin').then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((ab) => {
      const h = new DataView(ab);
      if (h.getUint32(0, true) !== 0x324f5351) return;       // 'QSO2'
      count = h.getUint32(4, true); data[1] = h.getFloat32(8, true); data[2] = count;
      const make = (off, bytes) => { const b = device.createBuffer({ size: (bytes + 3) & ~3, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true }); new Uint8Array(b.getMappedRange()).set(new Uint8Array(ab, off, bytes)); b.unmap(); return b; };
      const angles = make(16, 4 * count), dists = make(16 + 4 * count, 4 * Math.ceil(count / 2));
      bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: { buffer: buf } },
        { binding: 2, resource: { buffer: angles } }, { binding: 3, resource: { buffer: dists } }] });
    }).catch(() => {});
  }
  function update(dt, pxScale) {
    const far = Math.hypot(cam.p[0], cam.p[1], cam.p[2]);
    gain = gainAt(far);
    if (far > 1.5e8 && !asked) load();
    shown = bind ? Math.min(1, shown + dt * 0.7) : 0;
    if (gain <= 0 || !bind) return;
    data[0] = gain * shown; data[7] = POINT_LIGHT; data[3] = pxScale; data[4] = cam.p[0]; data[5] = cam.p[1]; data[6] = cam.p[2];
    queue.writeBuffer(buf, 0, data);
  }
  return { update, count: () => count, on: () => gain > 0 && !!bind, drawn: () => (gain > 0 && bind ? count : 0), draw(pass) { if (gain <= 0 || !bind) return; pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.draw(4, count); } };
}
