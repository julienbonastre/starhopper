// Black holes (Gaia DR4 and a few famous ones) as a layer of small marks. A black hole gives off no light, so the mark
// is only a place: a thin pale ring with a dark disc inside it, constant in size on the screen, as the exoplanet
// host rings are. Nothing glows and no disc or jet is invented. Positions are made camera-relative on the CPU.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';

const SHADER = /*wgsl*/`
${GLOBALS}
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) a: f32 }
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) p: vec4f) -> VO {
  var o: VO;
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  let c = project(p.xyz);
  if (c.z > 1.0 || p.w <= 0.003) { o.pos = vec4f(0.0, 0.0, 2.0, 1.0); return o; }
  let half = 9.0 * G.pxScale;
  o.pos = vec4f(c.xy + corner * half * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner * 9.0; o.a = p.w;
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let r = length(i.uv);
  let ring = clamp(1.0 - abs(r - 5.2) / 0.8, 0.0, 1.0) * i.a;
  let disc = clamp((4.6 - r) / 1.0, 0.0, 1.0) * i.a * 0.8;
  // premultiplied: the ring adds a little pale light, the disc only hides what is behind it
  return vec4f(vec3f(0.62, 0.58, 0.9) * ring * 0.55, max(ring * 0.55, disc));
}`;

export function initHoles(gpu, globalsBuf, holes) {
  const { device, queue } = gpu;
  const N = holes.length, pos = new Float64Array(N * 3);
  holes.forEach((h, i) => { pos[i * 3] = h[1]; pos[i * 3 + 1] = h[2]; pos[i * 3 + 2] = h[3]; });
  const module = device.createShaderModule({ code: SHADER });
  const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }] });
  const blend = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
  const pipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: 16, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }] },
    fragment: { module, entryPoint: 'fs', targets: [{ format: HDR, blend }] },
    primitive: { topology: 'triangle-strip' },
  });
  const bind = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: globalsBuf } }] });
  const out = new Float32Array(Math.max(1, N) * 4), buf = device.createBuffer({ size: out.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  function update() {
    const px = cam.p[0], py = cam.p[1], pz = cam.p[2];
    for (let i = 0; i < N; i++) {
      const x = pos[i * 3] - px, y = pos[i * 3 + 1] - py, z = pos[i * 3 + 2] - pz, d = Math.sqrt(x * x + y * y + z * z), o = i * 4;
      out[o] = x; out[o + 1] = y; out[o + 2] = z;
      // always there, until the Milky Way is a smudge: gone between 50 and 200 kiloparsecs
      out[o + 3] = Math.max(0, Math.min(1, (5.3 - Math.log10(Math.max(d, 1))) / 0.6));
    }
    queue.writeBuffer(buf, 0, out);
  }
  function draw(pass) { if (!N) return; pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.setVertexBuffer(0, buf); pass.draw(4, N); }
  return { update, draw, count: N };
}
