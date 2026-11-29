// The deep point layer: about 750,000 SDSS DR16Q quasars, each a point where its redshift puts it now. Separate from
// the galaxy grid (which ends at 537 Mpc): quasars sit at gigaparsecs, so this layer is coarser and drawn on its own.
// Nothing is invented: a point is a quasar, and the survey's footprint (wedges of sky it did not observe) shows.
//
// It is fetched (4.5 MB) only once the camera is a couple of hundred megaparsecs out, and goes to the GPU as it came:
// two arrays of 16-bit numbers that the vertex shader unpacks. It fades in with the camera's distance from the Sun, so
// the sky of home and the nearby universe are not covered in dots (from the Earth there would be 75 of them in every
// square degree), and each point fades out as the camera comes up to it, so none swells into a blob.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';

const SHADER = /*wgsl*/`
${GLOBALS}
struct Q { gain: f32, step: f32, count: f32, px: f32, cam: vec3f, pad: f32 }
@group(0) @binding(1) var<uniform> Qu: Q;
@group(0) @binding(2) var<storage, read> angles: array<u32>;
@group(0) @binding(3) var<storage, read> dists: array<u32>;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) amp: f32 }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO; o.pos = vec4f(0.0, 0.0, 2.0, 1.0);
  let a = angles[ii]; let dw = dists[ii >> 1u]; let dq = (dw >> ((ii & 1u) * 16u)) & 0xffffu;
  let ra = f32(a & 0xffffu) * (6.2831853 / 65536.0); let dec = (f32(a >> 16u) / 65535.0 - 0.5) * 3.14159265;
  let r = f32(dq) * Qu.step; let c = cos(dec);
  let rel = vec3f(c * cos(ra), c * sin(ra), sin(dec)) * r - Qu.cam;
  let dist = length(rel);
  // not near the camera: the galaxy grid and the fill own that part of the sky
  // and dimmer the farther they are, so that from out near the wall, where the whole survey is a small patch of sky,
  // the points do not pile up into a white blob
  let amp = Qu.gain * smoothstep(3.0e8, 1.2e9, dist) * pow(5.0e9 / max(dist, 5.0e9), 2.5);
  if (amp <= 0.0) { return o; }
  let p = project(rel);
  if (p.z > 1.0) { return o; }
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  let half = 1.6 * Qu.px;
  o.pos = vec4f(p.xy + corner * half * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner * half / Qu.px;
  // a little spread in brightness that is only a hash of the index: the catalogue gives no magnitude here
  o.amp = amp * (0.55 + 0.45 * fract(f32(ii) * 0.61803399));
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
    data[0] = 0.5 * gain * shown; data[3] = pxScale; data[4] = cam.p[0]; data[5] = cam.p[1]; data[6] = cam.p[2];
    queue.writeBuffer(buf, 0, data);
  }
  return { update, count: () => count, on: () => gain > 0 && !!bind, draw(pass) { if (gain <= 0 || !bind) return; pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.draw(4, count); } };
}
