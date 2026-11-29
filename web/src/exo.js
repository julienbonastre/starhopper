// The planets of other stars, drawn as illustrations when the camera is in their system: a plain sphere of the
// measured size for each, on a circle of the measured radius, lit by its star, with the orbit traced. What is
// measured: the size (or an estimate from the mass, as the archive gives it), the distance from the star and the
// period. What is not, and is made up here so that there is something to look at: where on its orbit each planet is
// today, which way the orbit is tilted (it is laid through our line of sight, as a transiting planet's must be, and
// turned about it by an arbitrary angle), and any colour or surface (three flat tints by size, no markings). Orbits
// are drawn as circles. Procedural, hidden by the "measured only" toggle.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';

import { AU_PC, RE_PC, orbitPlane, orbitAU, planetPos } from './exo-orbits.js';
export { AU_PC, RE_PC, orbitPlane, orbitAU, planetPos };

const SHADER = /*wgsl*/`
${GLOBALS}
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) prm: vec4f, @location(2) @interpolate(flat) sun: vec3f }
const TINT = array<vec3f, 4>(vec3f(0.60, 0.54, 0.48), vec3f(0.52, 0.68, 0.78), vec3f(0.42, 0.58, 0.88), vec3f(0.84, 0.72, 0.56));
// a planet: p = place from the camera and radius (pc); q = direction to its star and size class
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) p: vec4f, @location(1) q: vec4f) -> VO {
  var o: VO;
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  let c = project(p.xyz);
  if (c.z > 1.0 || p.w <= 0.0) { o.pos = vec4f(0.0, 0.0, 2.0, 1.0); return o; }
  let rpx = p.w / length(p.xyz) * G.focal * G.viewport.y * 0.5;      // the disc's radius in pixels
  let half = max(rpx, 2.5 * G.pxScale) + 1.5;
  o.pos = vec4f(c.xy + corner * half * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner * half; o.prm = vec4f(rpx, q.w, 0.0, 0.0); o.sun = q.xyz;
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let tint = TINT[u32(i.prm.y)] * G.proc;
  let rpx = i.prm.x; let r = length(i.uv);
  // too small to be a disc: a soft dot of fixed size, so that the planet can be found at all
  let speck = tint * 0.55 * exp(-r * r / (2.2 * G.pxScale * G.pxScale));
  if (rpx < 1.0) { return vec4f(speck, 0.0); }
  let p = i.uv / rpx; let r2 = dot(p, p);
  let cover = clamp((1.0 - sqrt(r2)) * rpx + 0.5, 0.0, 1.0);
  let n = G.right * p.x + G.up * p.y - G.fwd * sqrt(max(1.0 - r2, 0.0));
  let lit = max(dot(n, i.sun), 0.0);
  let disc = vec4f(tint * (0.015 + 0.75 * lit) * cover, cover);
  let w = smoothstep(1.0, 2.5, rpx);
  return mix(vec4f(speck, 0.0), disc, w);
}
// an orbit: a circle of 1440 segments about the star (a quarter of a degree each: close to a planet on a wide
// orbit, fewer show as corners)
struct RO { @builtin(position) pos: vec4f, @location(0) a: f32 }
@vertex fn rvs(@builtin(vertex_index) vi: u32, @location(0) c: vec4f, @location(1) e1: vec4f, @location(2) e2: vec4f) -> RO {
  var o: RO;
  let t = f32(vi) * 0.00436332313;
  let rel = c.xyz + (e1.xyz * cos(t) + e2.xyz * sin(t)) * c.w;
  let s = project(rel);
  o.pos = vec4f(s.xy, s.z, 1.0); o.a = e1.w;
  return o;
}
@fragment fn rfs(i: RO) -> @location(0) vec4f { return vec4f(vec3f(0.20, 0.42, 0.50) * i.a * G.proc, 1.0); }
`;

// hosts and planets as baked (data/exoplanets.json). REACH: how near its star the camera must be for a system to be drawn.
export const REACH = 0.02;
export function initExo(gpu, globalsBuf, hosts, planets) {
  const { device, queue } = gpu, MAX = 12;
  const module = device.createShaderModule({ code: SHADER });
  const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }] });
  const pl = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const over = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
  const add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  const spheres = device.createRenderPipeline({
    layout: pl, vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: 32, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }] }] },
    fragment: { module, entryPoint: 'fs', targets: [{ format: HDR, blend: over }] }, primitive: { topology: 'triangle-strip' },
  });
  const rings = device.createRenderPipeline({
    layout: pl, vertex: { module, entryPoint: 'rvs', buffers: [{ arrayStride: 48, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }, { shaderLocation: 2, offset: 32, format: 'float32x4' }] }] },
    fragment: { module, entryPoint: 'rfs', targets: [{ format: HDR, blend: add }] }, primitive: { topology: 'line-strip' },
  });
  const bind = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: globalsBuf } }] });
  const sd = new Float32Array(MAX * 8), rd = new Float32Array(MAX * 12);
  const sBuf = device.createBuffer({ size: sd.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const rBuf = device.createBuffer({ size: rd.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  // the system the camera is in: its host's index (-1: none), and each planet's place (pc from the Sun) and radius
  const active = { host: -1, n: 0, pos: Array.from({ length: MAX }, () => [0, 0, 0]), radius: new Float64Array(MAX), has: new Uint8Array(MAX), dist: Infinity };
  const plane = { e1: [0, 0, 0], e2: [0, 0, 0] };
  let nS = 0, nR = 0, fade = 0;
  // gain: 1 while procedural fill is shown. Finds the nearest host, and if the camera is within REACH of it places its planets.
  function update(jd, dt) {
    let best = -1, bd = REACH * REACH;
    for (let i = 0; i < hosts.length; i++) {
      const h = hosts[i], x = h[1] - cam.p[0], y = h[2] - cam.p[1], z = h[3] - cam.p[2], d = x * x + y * y + z * z;
      if (d < bd) { bd = d; best = i; }
    }
    if (best !== active.host) { active.host = best; fade = 0; if (best >= 0) orbitPlane(hosts[best], plane); }
    nS = nR = 0; active.n = 0; active.dist = Math.sqrt(bd);
    if (best < 0) return;
    fade = Math.min(1, fade + dt * 1.5);
    const h = hosts[best], ps = planets[best];
    active.n = Math.min(ps.length, MAX);
    // the orbits fade out close to the star's distance scale, where they would fill the view with lines
    const lines = fade * 0.9;
    for (let k = 0; k < active.n; k++) {
      const p = ps[k], at = planetPos(h, plane, p, jd, active.pos[k]);
      active.has[k] = at ? 1 : 0; active.radius[k] = p[3] !== null ? p[3] * RE_PC : 0;
      if (!at) continue;
      const a = orbitAU(p) * AU_PC, o = nR * 12;
      rd[o] = h[1] - cam.p[0]; rd[o + 1] = h[2] - cam.p[1]; rd[o + 2] = h[3] - cam.p[2]; rd[o + 3] = a;
      rd[o + 4] = plane.e1[0]; rd[o + 5] = plane.e1[1]; rd[o + 6] = plane.e1[2]; rd[o + 7] = lines;
      rd[o + 8] = plane.e2[0]; rd[o + 9] = plane.e2[1]; rd[o + 10] = plane.e2[2]; rd[o + 11] = 0;
      nR++;
      if (p[3] === null) continue;
      const s = nS * 8, sx = h[1] - at[0], sy = h[2] - at[1], sz = h[3] - at[2], sl = Math.hypot(sx, sy, sz) || 1;
      sd[s] = at[0] - cam.p[0]; sd[s + 1] = at[1] - cam.p[1]; sd[s + 2] = at[2] - cam.p[2]; sd[s + 3] = p[3] * RE_PC;
      sd[s + 4] = sx / sl; sd[s + 5] = sy / sl; sd[s + 6] = sz / sl; sd[s + 7] = p[3] < 1.6 ? 0 : p[3] < 4 ? 1 : p[3] < 8 ? 2 : 3;
      nS++;
    }
    if (nR) queue.writeBuffer(rBuf, 0, rd, 0, nR * 12);
    if (nS) queue.writeBuffer(sBuf, 0, sd, 0, nS * 8);
  }
  function draw(pass) {
    if (!nR && !nS) return;
    pass.setBindGroup(0, bind);
    if (nR) { pass.setPipeline(rings); pass.setVertexBuffer(0, rBuf); pass.draw(1441, nR); }
    if (nS) { pass.setPipeline(spheres); pass.setVertexBuffer(0, sBuf); pass.draw(4, nS); }
  }
  return { update, draw, active, MAX };
}
