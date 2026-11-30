// The cosmic web as light: the survey's galaxies as a density grid made by the pipeline (each galaxy spread over its
// own neighbourhood, and weighted for how the survey thins out with distance: see pipeline/web.mjs), marched through
// as a faint glow. Knots and strands brighten and voids stay black, which thousands of separate points cannot show
// on their own. Drawn into the reduced-resolution volume target, and only out in intergalactic space. Hidden by the
// "measured only" toggle: the points are the measurement, this is a rendering of their density.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';

export const CUT = 3;            // the glow starts at 2^CUT (eight) times the survey's mean density
export const BLOCKS = 128;       // the grid of blocks the march skips by, along each side

// How far the march may skip. The grid is cut into blocks (n / C cells a side); a block is "lit" if any cell in it,
// or within a cell of it (the texture filter reaches that far), holds at least thr. For every block: 0 if it is lit,
// else how many blocks away the nearest lit one is, counting diagonal steps as one (so a ray anywhere in a block that
// says k can go k - 1 blocks' width in any direction and still be in the dark). Two sweeps, exact.
export function freeBlocks(bytes, n, C, thr) {
  const B = n / C, P = C + 2, pad = new Uint8Array(P * P * P).fill(255);      // (a border of "far" all round: no edge tests)
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) {
    const row = (z * n + y) * n;
    for (let x = 0; x < n; x++) {
      if (bytes[row + x] < thr) continue;
      const x0 = Math.max(0, x - 1) / B | 0, x1 = Math.min(n - 1, x + 1) / B | 0, y0 = Math.max(0, y - 1) / B | 0, y1 = Math.min(n - 1, y + 1) / B | 0, z0 = Math.max(0, z - 1) / B | 0, z1 = Math.min(n - 1, z + 1) / B | 0;
      for (let k = z0; k <= z1; k++) for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) pad[((k + 1) * P + j + 1) * P + i + 1] = 0;
    }
  }
  // the thirteen neighbours a sweep has already been through (the other sweep takes the other thirteen)
  const before = [];
  for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (c * 9 + b * 3 + a < 0) before.push((c * P + b) * P + a);
  for (const s of [1, -1]) {
    for (let k = 0; k < C; k++) for (let j = 0; j < C; j++) {
      const z = s > 0 ? k : C - 1 - k, y = s > 0 ? j : C - 1 - j; let o = ((z + 1) * P + y + 1) * P + (s > 0 ? 1 : C);
      for (let i = 0; i < C; i++, o += s) {
        let m = pad[o]; if (!m) continue;
        for (let q = 0; q < 13; q++) { const v = pad[o + s * before[q]] + 1; if (v < m) m = v; }
        pad[o] = m;
      }
    }
  }
  const free = new Uint8Array(C * C * C);
  for (let z = 0; z < C; z++) for (let y = 0; y < C; y++) free.set(pad.subarray(((z + 1) * P + y + 1) * P + 1, ((z + 1) * P + y + 1) * P + 1 + C), (z * C + y) * C);
  return free;
}

const SHADER = /*wgsl*/`
${GLOBALS}
struct Web { cam: vec3f, gain: f32, floor: f32 }      // floor: the survey's mean density, in the grid's units
@group(0) @binding(1) var<uniform> W: Web;
@group(0) @binding(2) var tex: texture_3d<f32>;
@group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var blocks: texture_3d<f32>;
const COARSE = ${BLOCKS};
const BLOCK = ${2 / BLOCKS};   // a block's width, in grid units
const STEP = 0.0094;    // a cell and a fifth
const CUT = ${CUT}.0;
const NEAR0 = 0.12;     // nothing nearer than this glows (33 Mpc) ...
const NEAR1 = 0.6;      // ... and the glow is whole from here on (163 Mpc)
const REACH = 0.9;      // how far past its start the march goes
struct VO { @builtin(position) pos: vec4f, @location(0) ndc: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  o.pos = vec4f(p, 0.0, 1.0); o.ndc = p; return o;
}
// (interleaved gradient noise: neighbouring pixels start their marches at well spread depths, so the blit's tent,
// which averages five of them, sees a strand at five depths and not at one or two by chance)
fn ign(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
const COOL = vec3f(0.30, 0.44, 1.0);      // thin filaments: young, blue galaxies
const WARM = vec3f(0.74, 0.80, 1.0);      // knots: a neutral cool white (no data basis for a warmer tint here)
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let d = normalize(G.right * i.ndc.x * G.aspect / G.focal + G.up * i.ndc.y / G.focal + G.fwd);
  // the grid spans -1..1; the survey is a ball inside it
  let b = dot(W.cam, d); let c = dot(W.cam, W.cam) - 0.93; let disc = b * b - c;
  if (disc <= 0.0) { return vec4f(0.0); }
  // The march starts where the glow does. The field is only as fine as the survey's galaxies are close together (a
  // knot or a strand is 3 Mpc and more across), so anything near the camera is a soft patch many degrees wide. The
  // glow is kept for what is far enough to show as structure: it comes in from 33 to 163 Mpc, where a knot is a
  // degree or two across. Nearer than that the galaxies themselves are bright points, and they are the picture.
  let sq = sqrt(disc); let t0 = max(-b - sq, NEAR0); let t1 = min(-b + sq, t0 + REACH);
  if (t1 <= t0) { return vec4f(0.0); }
  // Steps of little more than a cell where there is something: a strand is a cell or two thick, and steps much
  // longer than that hit it from one pixel and miss it from the next, which is grain in a still and shimmer in
  // motion. Where there is nothing the march skips: each block of cells says how far the nearest lit one is (see
  // freeBlocks), and the ray goes on to the far side of its own block or by that many blocks, whichever is more.
  // Every turn of the loop looks at its block, moves on if it is dark, and takes one sample wherever that leaves it
  // (a sample in the dark adds nothing): one look and one sample a turn, for every pixel alike. (Two or three looks
  // a turn make fewer turns, and were slower.) The samples stay on one ladder of depths all the same (jittered from
  // pixel to pixel), whatever was skipped on the way.
  let rise = 2.0 / (-log2(W.floor) - CUT);     // (the grid's densest is 1 / floor times the mean: see the knee below)
  let inv = 2.0 / select(d, vec3f(1e-6), abs(d) < vec3f(1e-6));
  let ahead = step(vec3f(0.0), d);
  let first = t0 + ign(i.pos.xy) * STEP;
  var acc = vec2f(0.0);      // the light, and the share of it that is the knots' colour
  var t = first;
  for (var it = 0; it < 96 && t < t1; it++) {
    let q = (W.cam + d * t) * 0.5 + 0.5;
    let cc = clamp(vec3i(q * f32(COARSE)), vec3i(0), vec3i(COARSE - 1));
    let free = textureLoad(blocks, cc, 0).r * 255.0;
    let side = ((vec3f(cc) + ahead) / f32(COARSE) - q) * inv;
    let skip = max(min(side.x, min(side.y, side.z)), (free - 1.0) * BLOCK);
    t = select(t, first + ceil((t + skip - first) / STEP + 0.01) * STEP, free > 0.5);
    let vr = textureSampleLevel(tex, smp, (W.cam + d * t) * 0.5 + 0.5, 0.0).r;
    // By the log of the overdensity: nothing under eight times the survey's mean (the thin haze between the strands,
    // and any galaxy on its own: a void must go black), strands faint and continuous, knots brighter on a graded
    // profile up to the densest the grid holds. (The grid holds the square root of the density over its densest,
    // so the log of the density is twice the log of what is read, and w is 1 at the top of the range.)
    let w = clamp(1.0 + rise * log2(max(vr, 1e-3)), 0.0, 1.0);
    let e = w * w * exp(-(t - t0) * 1.2) * smoothstep(NEAR0, NEAR1, t) * step(t, t1);
    acc += vec2f(e, e * smoothstep(0.3, 0.9, w));
    t += STEP;
  }
  return vec4f((COOL * (acc.x - acc.y) + WARM * acc.y) * (2.45 * STEP * W.gain * G.proc), 0.0);   // alpha 0: no starlight for the grain
}`;

export async function initWeb(gpu, globalsBuf, base) {
  const { device, queue } = gpu;
  const meta = await fetch(base + 'web.json').then((r) => r.json());
  const res = await fetch(base + 'web.bin.gz');
  const bytes = new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const n = meta.n;
  const tex = device.createTexture({ size: [n, n, n], dimension: '3d', format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  queue.writeTexture({ texture: tex }, bytes, { bytesPerRow: n, rowsPerImage: n }, [n, n, n]);
  // what the march may skip: a cell under the cut-off gives no light (the bytes hold square roots of the density)
  const C = BLOCKS, free = freeBlocks(bytes, n, C, Math.floor(255 * Math.sqrt(meta.floor * 2 ** CUT)));
  const blocks = device.createTexture({ size: [C, C, C], dimension: '3d', format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  queue.writeTexture({ texture: blocks }, free, { bytesPerRow: C, rowsPerImage: C }, [C, C, C]);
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
    data[0] = cam.p[0] / meta.half; data[1] = cam.p[1] / meta.half; data[2] = cam.p[2] / meta.half; data[3] = g * 2.0; data[4] = meta.floor;
    queue.writeBuffer(buf, 0, data);
  }
  return { update, on: () => gain > 0.002, draw(pass) { pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.draw(3); } };
}
