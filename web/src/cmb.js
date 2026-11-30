// The wall at the edge of the map: the cosmic microwave background, the oldest light there is, released 380,000
// years after the Big Bang and reaching us now from 45 billion light years away in every direction. It is drawn as
// the inside of a sphere of that radius about the Sun, painted with WMAP's nine-year map of its temperature (false
// colour: blue a little cooler than the mean, red a little warmer, by up to 200 millionths of a degree).
//
// Measured, not procedural: this is the sky as WMAP saw it from here. Two liberties are taken. It is the Earth's
// own background: every place in the universe sees a different one, and flying up to ours is a convention of this
// map. And it is faded in with distance from home, so that it does not tint the sky of the Milky Way.
//
// The map is held as the six faces of a cube about the Sun in the map's own axes (the pipeline lays WMAP's Mollweide
// picture out onto it), and is looked up by direction alone: no longitude, no latitude, so no pole to pinch at and
// no meridian to tear along. It is smoothed to one degree by its makers, and from near the wall that is what shows:
// broad soft patches, not grain.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';
import { EDGE } from './cosmo.js';

const SHADER = /*wgsl*/`
${GLOBALS}
struct Cmb { cam: vec3f, gain: f32 }
@group(0) @binding(1) var<uniform> C: Cmb;
@group(0) @binding(2) var tex: texture_cube<f32>;
@group(0) @binding(3) var smp: sampler;
struct VO { @builtin(position) pos: vec4f, @location(0) ndc: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  o.pos = vec4f(p, 0.0, 1.0); o.ndc = p; return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let d = normalize(G.right * i.ndc.x * G.aspect / G.focal + G.up * i.ndc.y / G.focal + G.fwd);
  // where this line of sight meets the sphere (the camera is inside it; lengths in units of its radius)
  let b = dot(C.cam, d); let t = -b + sqrt(max(b * b - dot(C.cam, C.cam) + 1.0, 0.0));
  let s = normalize(C.cam + d * t);
  let col = textureSampleLevel(tex, smp, s, 0.0).rgb;
  return vec4f(col * C.gain, 1.0);
}`;

// base: where the data files are. The picture (1.3 MB, six square faces side by side) is fetched the first time the camera is far enough out to see it.
export function initCmb(gpu, globalsBuf, base) {
  const { device, queue } = gpu;
  const module = device.createShaderModule({ code: SHADER });
  const add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  const pipeline = device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] } });
  const data = new Float32Array(4), buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let bind = null, asked = false, gain = 0, shown = 0;
  function load() {
    asked = true;
    fetch(base + 'cmb.png').then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => createImageBitmap(b, { colorSpaceConversion: 'none' })).then((img) => {
      const n = img.height;
      if (img.width !== 6 * n) throw 0;                       // an older copy of the picture (one flat map) from a cache: no wall, not a wrong one
      const tex = device.createTexture({ size: [n, n, 6], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      for (let f = 0; f < 6; f++) queue.copyExternalImageToTexture({ source: img, origin: [f * n, 0] }, { texture: tex, origin: [0, 0, f] }, [n, n]);
      bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: { buffer: buf } }, { binding: 2, resource: tex.createView({ dimension: 'cube' }) },
        { binding: 3, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) }] });
    }).catch(() => {});
  }
  // Nothing until 20 billion light years out, where the galaxies have thinned to almost none, then slowly up to a
  // dim backdrop by the end: it is the destination, and should never be louder than what is flown through.
  function update(dt) {
    const far = Math.hypot(cam.p[0], cam.p[1], cam.p[2]), x = Math.max(0, Math.min(1, (far - 6e9) / 7e9));
    gain = x * x * (3 - 2 * x);
    if (far > 4e9 && !asked) load();
    shown = bind ? Math.min(1, shown + dt * 0.7) : 0;         // eased in when the picture arrives
    if (gain <= 0 || !bind) return;
    data[0] = cam.p[0] / EDGE; data[1] = cam.p[1] / EDGE; data[2] = cam.p[2] / EDGE; data[3] = 0.035 * gain * shown;
    queue.writeBuffer(buf, 0, data);
  }
  return { update, on: () => gain > 0 && !!bind, draw(pass) { if (gain <= 0 || !bind) return; pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.draw(3); } };
}
