// Black holes (Gaia DR4 and a few famous ones) as a layer of small marks. A black hole gives off no light, so the mark
// is only a place: a thin pale ring with a dark disc inside it, constant in size on the screen, as the exoplanet
// host rings are. Nothing glows and no disc or jet is invented. Positions are made camera-relative on the CPU.
// Close to the nearest one (a fly-to stops 200 AU out) the mark gives way to a look: its companion star as a coloured
// glow, for the three X-ray binaries a hot disc, and (in the final pass, post.js) the lensed sky around a black shadow.
// THE SHADOW AND THE DISC ARE EXAGGERATED IN SIZE FOR VISIBILITY (see holelook.js): the true shadow is tens of
// kilometres across. The Gaia ones are dormant and have no disc, which is the honest point.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';
import { shadowRadius, discStrength, companionLook, lensAmount, markerFade } from './holelook.js';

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

// Companion star and accretion disc: a quad each, in the scene, so the final pass lenses them with everything else.
// Instance: a = (camera-relative position, strength), b = (colour, size in pixels), c = (kind 0 star / 1 disc, shadow radius in pixels, disc angle, unused)
const SPRITE = /*wgsl*/`
${GLOBALS}
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) a: vec4f, @location(2) b: vec4f, @location(3) c: vec4f }
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) a: vec4f, @location(1) b: vec4f, @location(2) c: vec4f) -> VO {
  var o: VO;
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  let k = project(a.xyz);
  if (k.z > 1.0 || a.w <= 0.0) { o.pos = vec4f(0.0, 0.0, 2.0, 1.0); return o; }
  let S = select(b.w, c.y * 4.6, c.x > 0.5);
  o.pos = vec4f(k.xy + corner * S * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner; o.a = a; o.b = b; o.c = c;
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let r = length(i.uv);
  if (i.c.x < 0.5) {
    // star: a hard core and a soft glare, both gone before the quad's edge
    let px = r * i.b.w;
    let s0 = i.b.w * 0.045;
    let v = (exp(-px * px / (2.0 * s0 * s0)) * 7.0 + 0.45 / (1.0 + px * px / (9.0 * s0 * s0))) * (1.0 - smoothstep(0.35, 1.0, r)) * i.a.w;
    return vec4f(i.b.rgb * v, 0.0);
  }
  // disc: seen nearly edge on (an ellipse 0.24 as tall), in units of the shadow radius; hot and white-blue inside, orange outside,
  // brighter on the side that turns towards us
  let S = i.c.y * 4.6;
  let ca = cos(i.c.z);
  let sa = sin(i.c.z);
  let x = i.uv.x * S;
  let y = i.uv.y * S;
  let xr = x * ca + y * sa;
  let yr = (-x * sa + y * ca) / 0.24;
  let rho = length(vec2f(xr, yr)) / i.c.y;
  let edge = smoothstep(1.0, 1.3, rho) * (1.0 - smoothstep(3.2, 4.4, rho));
  let t = clamp((rho - 1.1) / 2.9, 0.0, 1.0);
  var col = mix(vec3f(0.8, 1.0, 1.7) * 3.0, vec3f(1.0, 0.38, 0.07), pow(t, 0.45));
  if (i.c.w > 0.5) { col = vec3f(1.0, 0.4, 0.1) * 2.0; }
  let dop = 1.0 + 0.6 * xr / max(rho * i.c.y, 1.0);
  let v = edge * pow(max(rho, 1.0), -2.2) * dop * i.a.w * 1.1;
  return vec4f(col * v, 0.0);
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
  // the sprites: one companion and one disc, for the nearest hole
  const spriteModule = device.createShaderModule({ code: SPRITE });
  const add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  const spritePipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module: spriteModule, entryPoint: 'vs', buffers: [{ arrayStride: 48, stepMode: 'instance', attributes: [0, 1, 2].map((k) => ({ shaderLocation: k, offset: 16 * k, format: 'float32x4' })) }] },
    fragment: { module: spriteModule, entryPoint: 'fs', targets: [{ format: HDR, blend: add }] },
    primitive: { topology: 'triangle-strip' },
  });
  const sprites = new Float32Array(24), spriteBuf = device.createBuffer({ size: sprites.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  // the lens for the final pass: screen centre (0..1), shadow radius (fractions of the screen height), amount
  const lens = new Float32Array(4);
  let spritesOn = false;
  function update(W = 1600, H = 1000) {
    const px = cam.p[0], py = cam.p[1], pz = cam.p[2];
    let near = -1, nd = Infinity;
    for (let i = 0; i < N; i++) {
      const x = pos[i * 3] - px, y = pos[i * 3 + 1] - py, z = pos[i * 3 + 2] - pz, d = Math.sqrt(x * x + y * y + z * z), o = i * 4;
      out[o] = x; out[o + 1] = y; out[o + 2] = z;
      // always there, until the Milky Way is a smudge: gone between 50 and 200 kiloparsecs
      out[o + 3] = Math.max(0, Math.min(1, (5.3 - Math.log10(Math.max(d, 1))) / 0.6));
      if (d < nd) { nd = d; near = i; }
    }
    lens[2] = 0; lens[3] = 0; spritesOn = false;
    if (near >= 0) {
      // the nearest one, in double precision: where it is on the screen and how big its shadow is drawn (1/distance)
      const h = holes[near], x = out[near * 4], y = out[near * 4 + 1], z = out[near * 4 + 2];
      const vx = x * cam.right[0] + y * cam.right[1] + z * cam.right[2], vy = x * cam.up[0] + y * cam.up[1] + z * cam.up[2], vz = x * cam.fwd[0] + y * cam.fwd[1] + z * cam.fwd[2];
      const f = 1 / Math.tan(cam.fov / 2), aspect = W / H;
      const rh = vz > 0 ? Math.min(0.45, 0.5 * f * shadowRadius(h) / vz) : 0;   // radius as a fraction of the screen height
      const rpx = rh * H, amt = lensAmount(rpx);
      out[near * 4 + 3] *= markerFade(rpx);
      if (vz > 0 && amt > 0) {
        lens[0] = 0.5 + 0.5 * vx * f / aspect / vz; lens[1] = 0.5 - 0.5 * vy * f / vz; lens[2] = rh; lens[3] = amt;
        const Rd = shadowRadius(h), k = H / 1000, s = discStrength(h), co = companionLook(h);
        sprites.fill(0);
        if (co) {
          // beside the hole by five shadow radii, in a fixed direction for each one (their real separation is about an AU)
          const a = near * 2.399, b = 1.1 + 0.37 * near, ox = Math.cos(a) * Math.sin(b), oy = Math.sin(a) * Math.sin(b), oz = Math.cos(b), m = 5 * Rd;
          sprites.set([x + ox * m, y + oy * m, z + oz * m, co.gain * amt, ...co.rgb, 44 * co.size * k, 0, 0, 0, 0], 0);
        }
        if (s > 0) sprites.set([x, y, z, s * amt, 1, 1, 1, 0, 1, rpx, ((near * 1.7) % 1 - 0.5) * 0.5, s < 0.5 ? 1 : 0], 12);
        queue.writeBuffer(spriteBuf, 0, sprites); spritesOn = true;
      }
    }
    queue.writeBuffer(buf, 0, out);
  }
  function draw(pass) {
    if (!N) return;
    pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.setVertexBuffer(0, buf); pass.draw(4, N);
    if (spritesOn) { pass.setPipeline(spritePipe); pass.setBindGroup(0, bind); pass.setVertexBuffer(0, spriteBuf); pass.draw(4, 2); }
  }
  return { update, draw, count: N, lens, list: holes };
}
