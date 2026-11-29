// The cosmic web as light: the survey's galaxies, counted into a density grid by the pipeline (corrected for how the
// survey thins out with distance, then smoothed), marched through as a faint glow. Filaments and clusters brighten
// and voids stay black, which thousands of separate points cannot show on their own. Drawn into the reduced-
// resolution volume target, and only out in intergalactic space. Hidden by the "measured only" toggle: the points
// are the measurement, this is a rendering of their density.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';

const SHADER = /*wgsl*/`
${GLOBALS}
struct Web { cam: vec3f, gain: f32, floor: f32 }
@group(0) @binding(1) var<uniform> W: Web;
@group(0) @binding(2) var tex: texture_3d<f32>;
@group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var blocks: texture_3d<f32>;
const COARSE = 32;
const BLOCK = 0.0625;   // 2 / COARSE, in grid units
const STEP = 0.011;     // a cell and a half
struct VO { @builtin(position) pos: vec4f, @location(0) ndc: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  o.pos = vec4f(p, 0.0, 1.0); o.ndc = p; return o;
}
fn hash(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
const COOL = vec3f(0.30, 0.44, 1.0);      // thin filaments: young, blue galaxies
const WARM = vec3f(0.74, 0.80, 1.0);      // knots: a neutral cool white (no data basis for a warmer tint here)
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let d = normalize(G.right * i.ndc.x * G.aspect / G.focal + G.up * i.ndc.y / G.focal + G.fwd);
  // the grid spans -1..1; the survey is a ball inside it
  let b = dot(W.cam, d); let c = dot(W.cam, W.cam) - 0.93; let disc = b * b - c;
  if (disc <= 0.0) { return vec4f(0.0); }
  let sq = sqrt(disc); let t0 = max(-b - sq, 0.0); let t1 = min(-b + sq, t0 + 1.6);
  if (t1 <= t0) { return vec4f(0.0); }
  // fine steps of about a cell and a half where there is something, and whole coarse blocks skipped where the
  // dilated block maximum says there is not (voids and the space outside the survey cost almost nothing)
  let jit = hash(i.pos.xy);
  var acc = vec3f(0.0);
  var t = t0 + jit * STEP;
  var it = 0;
  let tEnd = min(t1, t0 + 0.9);
  loop {
    if (t >= tEnd || it >= 64) { break; }
    it++;
    let p = (W.cam + d * t) * 0.5 + 0.5;
    let cc = clamp(vec3i(p * f32(COARSE)), vec3i(0), vec3i(COARSE - 1));
    if (textureLoad(blocks, cc, 0).r < sqrt(W.floor)) { t += BLOCK; continue; }
    let ds = STEP * (1.0 + 1.2 * t);
    let vr = textureSampleLevel(tex, smp, p, 0.0).r;
    // the grid holds the square root of the density, so square it back and cut the haze off: a void must go black
    let dn = vr * vr;
    // a soft knee on the log of the overdensity (floor is about the survey mean): filaments of roughly 1.5 to 8 times the
    // mean glow faintly and continuously, knots brighter on a graded profile, and only true voids go black
    let w = smoothstep(0.4, 5.5, log2(max(dn, 1e-5) / W.floor));
    let em = 2.0 * w * w * w + 0.45 * w * w;
    // near cells fade out (within about 130 Mpc) so that nothing ever fills a large part of the frame
    acc += mix(COOL, WARM, smoothstep(0.35, 0.95, w)) * em * exp(-(t - t0) * 1.8) * smoothstep(0.08, 0.5, t) * ds;
    t += ds;
  }
  return vec4f(acc * W.gain * G.proc, 0.0);   // alpha 0: no starlight for the grain
}`;

export async function initWeb(gpu, globalsBuf, base) {
  const { device, queue } = gpu;
  const meta = await fetch(base + 'web.json').then((r) => r.json());
  const res = await fetch(base + 'web.bin.gz');
  const bytes = new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const n = meta.n;
  const tex = device.createTexture({ size: [n, n, n], dimension: '3d', format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  queue.writeTexture({ texture: tex }, bytes, { bytesPerRow: n, rowsPerImage: n }, [n, n, n]);
  // coarse occupancy: the maximum of each block of cells and its neighbours, so a block that reads empty is safe to skip
  const C = 32, B = n / C, cmax = new Uint8Array(C * C * C), cdil = new Uint8Array(C * C * C);
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) {
    const row = (z * n + y) * n, ci = (((z / B) | 0) * C + ((y / B) | 0)) * C;
    for (let x = 0; x < n; x++) { const v = bytes[row + x], k = ci + ((x / B) | 0); if (v > cmax[k]) cmax[k] = v; }
  }
  for (let z = 0; z < C; z++) for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
    let m = 0;
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const X = x + i, Y = y + j, Z = z + k;
      if (X >= 0 && Y >= 0 && Z >= 0 && X < C && Y < C && Z < C) m = Math.max(m, cmax[(Z * C + Y) * C + X]);
    }
    cdil[(z * C + y) * C + x] = m;
  }
  const blocks = device.createTexture({ size: [C, C, C], dimension: '3d', format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  queue.writeTexture({ texture: blocks }, cdil, { bytesPerRow: C, rowsPerImage: C }, [C, C, C]);
  const module = device.createShaderModule({ code: SHADER });
  const add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  const pipeline = device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] } });
  const data = new Float32Array(8), buf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: { buffer: buf } }, { binding: 2, resource: tex.createView() },
    { binding: 3, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) }, { binding: 4, resource: blocks.createView() }] });
  let gain = 0;
  // g: 0 inside a galaxy .. 1 in the voids
  function update(g) {
    gain = g;
    if (g <= 0.002) return;
    data[0] = cam.p[0] / meta.half; data[1] = cam.p[1] / meta.half; data[2] = cam.p[2] / meta.half; data[3] = g * 0.75; data[4] = 0.025;
    queue.writeBuffer(buf, 0, data);
  }
  return { update, on: () => gain > 0.002, draw(pass) { pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.draw(3); } };
}
