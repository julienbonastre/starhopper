// The deep point layer: about 750,000 SDSS DR16Q quasars, each a point where its redshift puts it now. Separate from
// the galaxy grid (which ends at 537 Mpc): quasars sit at gigaparsecs, so this layer is coarser and drawn on its own.
// Nothing is invented: a point is a quasar, and the survey's footprint (wedges of sky it did not observe) shows.
//
// It is fetched (4.5 MB) only once the camera is a couple of hundred megaparsecs out, and goes to the GPU as it came:
// two arrays of 16-bit numbers that the vertex shader unpacks. It fades in with the camera's distance from the Sun, so
// the sky of home and the nearby universe are not covered in dots (from the Earth there would be 75 of them in every
// square degree). It does so by showing a growing subset, not by dimming them all: a hash of each quasar's index is
// compared with the gain, so at first a few of them show, each as a distinct point, and by full gain all do (very
// faint points all over the frame would read as sensor noise). The subset only hides quasars; nothing is added or
// moved. Each point also fades out as the camera comes up to it, and from far out the subset thins and the points
// shrink and dim with distance, so that where the whole survey is a small patch of sky they stay points.
//
// Seen in bulk (from outside the survey, or down the length of it on a small screen) hundreds of thousands of points
// land on the same pixels and add up to white. So the shader also works out, for each point, how much light the
// layer would sum to on one CSS pixel along that line of sight, and past a knee it thins the subset so the sum stays
// bounded. Where the sum is under the knee (the view from inside on a desktop) nothing changes.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';

// The plain model the shader bounds the summed light with: the survey as a ball of radius R_GPC around the Sun, evenly
// filled with DENSITY quasars per cubic gigaparsec (what the catalogue has inside its footprint out to 6 Gpc), each
// giving POINT_LIGHT (its brightness times its area in CSS pixels, at full size). LIGHT is the two multiplied.
// The pile is the summed brightness on one CSS pixel (1 is white before the tone curve), counted apart for the points
// within 5 Gpc of the camera (full size, NEAR) and for those beyond (shrunk and dimmed, DEEP: en masse they are a haze,
// so their bound is lower). Each is [knee, bound, shoulder]: up to the knee nothing changes; past it the shown subset
// is thinned so that the sum still grows with the real depth of the survey along the line of sight, but ever more
// slowly, and never reaches the bound.
export const R_GPC = 6.2, DENSITY = 2500, POINT_LIGHT = 2.64, LIGHT = DENSITY * POINT_LIGHT, NEAR = [0.6, 1.2, 1.5], DEEP = [0.1, 0.22, 1.0];
// the same two sums and the same curve as the shader's, for the tests: a and b are where the line of sight enters and
// leaves the ball (Gpc from the camera), px the angle of one CSS pixel (radians)
export const piles = (a, b, px, gain = 1) => {
  a = Math.max(a, 0.75); b = Math.max(b, a);
  const an = Math.min(a, 5), bn = Math.min(b, 5), af = Math.max(a, 5), bf = Math.max(b, 5), k = LIGHT * gain * px * px;
  return [k * (bn ** 3 - an ** 3) / 3, k * 2795.08 * (af ** -2.5 - bf ** -2.5)];
};
export const squeeze = (p, [k, b, h]) => { const q = Math.max(p, 1e-6), x = Math.max(q - k, 0); return (Math.min(q, k) + (b - k) * x / (x + h)) / q; };
const SHADER = /*wgsl*/`
${GLOBALS}
struct Q { gain: f32, step: f32, count: f32, px: f32, cam: vec3f, bright: f32 }
@group(0) @binding(1) var<uniform> Qu: Q;
@group(0) @binding(2) var<storage, read> angles: array<u32>;
@group(0) @binding(3) var<storage, read> dists: array<u32>;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) amp: f32 }
// the share of points to keep so that a pile p of light comes out as itself up to k, then rises ever more slowly towards b
fn squeeze(p: f32, k: f32, b: f32, h: f32) -> f32 { let q = max(p, 1.0e-6); let x = max(q - k, 0.0); return (min(q, k) + (b - k) * x / (x + h)) / q; }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO; o.pos = vec4f(0.0, 0.0, 2.0, 1.0);
  let a = angles[ii]; let dw = dists[ii >> 1u]; let dq = (dw >> ((ii & 1u) * 16u)) & 0xffffu;
  let ra = f32(a & 0xffffu) * (6.2831853 / 65536.0); let dec = (f32(a >> 16u) / 65535.0 - 0.5) * 3.14159265;
  let r = f32(dq) * Qu.step; let c = cos(dec);
  let rel = vec3f(c * cos(ra), c * sin(ra), sin(dec)) * r - Qu.cam;
  let dist = length(rel);
  // a growing subset (see the file comment): the same quasars every time, hidden or shown by their index
  // (and from far out, the subset thins with distance as the patch of sky shrinks, so the same few points per
  // square degree stay on screen: a survey seen from the wall is a shape drawn in points, not a glow)
  let h1 = fract(f32(ii) * 0.61803399);
  let far = 5.0e9 / max(dist, 5.0e9);
  let shown = Qu.gain * far * far;
  if (h1 >= shown) { return o; }
  // How much light the layer would pile on one CSS pixel along this line of sight, from a plain model of the survey
  // (see LIGHT below), and the share of the subset that keeps it under the bound. The pile depends on the viewport:
  // a point is a fixed number of CSS pixels wide, so a small screen has the same points on fewer pixels.
  let u = rel / dist; let cg = Qu.cam * 1.0e-9; let bq = dot(cg, u);
  let disc = bq * bq - dot(cg, cg) + ${R_GPC * R_GPC};
  var keep = 1.0;
  if (disc > 0.0) {
    let sq = sqrt(disc); let a = max(-bq - sq, 0.75); let b = max(sq - bq, a);
    let an = min(a, 5.0); let bn = min(b, 5.0); let af = max(a, 5.0); let bf = max(b, 5.0);
    let px = 2.0 * G.pxScale / (G.focal * G.viewport.y); let k = ${LIGHT} * Qu.gain * px * px;
    let near = k * (bn * bn * bn - an * an * an) / 3.0;
    let deep = k * 2795.08 * (1.0 / (af * af * sqrt(af)) - 1.0 / (bf * bf * sqrt(bf)));
    keep = mix(squeeze(near, ${NEAR[0]}, ${NEAR[1]}, ${NEAR[2]}), squeeze(deep, ${DEEP[0]}, ${DEEP[1]}, ${DEEP[2]}), smoothstep(4.5e9, 5.5e9, dist));
  }
  if (h1 >= shown * keep) { return o; }
  // not near the camera: the galaxy grid and the fill own that part of the sky
  let amp = smoothstep(3.0e8, 1.2e9, dist) * far * sqrt(far);
  if (amp <= 0.0) { return o; }
  let p = project(rel);
  if (p.z > 1.0) { return o; }
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  // a point is never drawn smaller than a pixel or so; below that it keeps its light and loses brightness instead
  let want = 1.7 * far; let wide = max(want, 1.05); let half = wide * Qu.px;
  o.pos = vec4f(p.xy + corner * half * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner * half / Qu.px;
  // a little spread in brightness that is only a hash of the index: the catalogue gives no magnitude here
  o.amp = amp * (want * want) / (wide * wide) * Qu.bright * (0.6 + 0.4 * fract(f32(ii) * 0.75487767));
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  // quasars are blue: a mostly blue-white point
  return vec4f(vec3f(0.62, 0.78, 1.0) * i.amp * exp(-2.2 * dot(i.uv, i.uv)), 1.0);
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
      if (h.getUint32(0, true) !== 0x314f5351) return;       // 'QSO1'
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
    // nothing until the camera is well outside the local universe; full by five gigaparsecs
    const x = Math.max(0, Math.min(1, (far - 2e8) / 5e9));
    gain = x * x * (3 - 2 * x);
    if (far > 1.5e8 && !asked) load();
    shown = bind ? Math.min(1, shown + dt * 0.7) : 0;
    if (gain <= 0 || !bind) return;
    data[0] = gain * shown; data[7] = 0.8; data[3] = pxScale; data[4] = cam.p[0]; data[5] = cam.p[1]; data[6] = cam.p[2];
    queue.writeBuffer(buf, 0, data);
  }
  return { update, count: () => count, on: () => gain > 0 && !!bind, drawn: () => (gain > 0 && bind ? count : 0), draw(pass) { if (gain <= 0 || !bind) return; pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.draw(4, count); } };
}
