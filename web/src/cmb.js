// The wall at the edge of the map: the cosmic microwave background, the oldest light there is, released 380,000
// years after the Big Bang and reaching us now from 45 billion light years away in every direction. It is drawn as
// the inside of a sphere of that radius about the Sun, painted with WMAP's nine-year map of its temperature (false
// colour: blue a little cooler than the mean, red a little warmer, by up to 200 millionths of a degree).
//
// Measured, not procedural: this is the sky as WMAP saw it from here. Two liberties are taken. It is the Earth's
// own background: every place in the universe sees a different one, and flying up to ours is a convention of this
// map. And it is faded in with distance from home, so that it does not tint the sky of the Milky Way.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';
import { EDGE } from './cosmo.js';
import { GX, GY, GZ } from './cmb-sky.js';

const v3 = (a) => `vec3f(${a.map((x) => x.toFixed(8)).join(', ')})`;
const SHADER = /*wgsl*/`
${GLOBALS}
struct Cmb { cam: vec3f, gain: f32 }
@group(0) @binding(1) var<uniform> C: Cmb;
@group(0) @binding(2) var tex: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;
struct VO { @builtin(position) pos: vec4f, @location(0) ndc: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  o.pos = vec4f(p, 0.0, 1.0); o.ndc = p; return o;
}
const GX = ${v3(GX)}; const GY = ${v3(GY)}; const GZ = ${v3(GZ)};
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let d = normalize(G.right * i.ndc.x * G.aspect / G.focal + G.up * i.ndc.y / G.focal + G.fwd);
  // where this line of sight meets the sphere (the camera is inside it; lengths in units of its radius)
  let b = dot(C.cam, d); let t = -b + sqrt(max(b * b - dot(C.cam, C.cam) + 1.0, 0.0));
  let s = normalize(C.cam + d * t);
  // Galactic longitude and latitude of that point as seen from the Sun, then its place on the Mollweide picture
  let l = atan2(dot(s, GY), dot(s, GX)); let sb = clamp(dot(s, GZ), -1.0, 1.0);
  var a = asin(sb);
  for (var k = 0; k < 5; k++) { let c = 2.0 + 2.0 * cos(2.0 * a); if (c > 1e-4) { a -= (2.0 * a + sin(2.0 * a) - 3.14159265 * sb) / c; } }
  // (kept a little inside the oval: outside it the picture is white paper. The oval's left and right edges are the
  // same meridian, longitude 180: close to it the two are averaged, so that no crease shows where they meet.)
  let ca = 0.494 * cos(a); let v = 0.5 - 0.494 * sin(a);
  var col = textureSampleLevel(tex, smp, vec2f(0.5 - (l / 3.14159265) * ca, v), 0.0).rgb;
  let seam = smoothstep(3.14159265 - 0.02, 3.14159265, abs(l));
  if (seam > 0.0) { col = mix(col, textureSampleLevel(tex, smp, vec2f(0.5 + (l / 3.14159265) * ca, v), 0.0).rgb, 0.5 * seam); }
  return vec4f(col * C.gain, 1.0);
}`;

// base: where the data files are. The picture (1.2 MB) is fetched the first time the camera is far enough out to see it.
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
      const tex = device.createTexture({ size: [img.width, img.height], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      queue.copyExternalImageToTexture({ source: img }, { texture: tex }, [img.width, img.height]);
      bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: { buffer: buf } }, { binding: 2, resource: tex.createView() },
        { binding: 3, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' }) }] });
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
