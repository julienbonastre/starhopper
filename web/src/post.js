// HDR scene target, bloom (downsample / upsample chain) and the final tone-mapped, dithered composite
import { HDR } from './gpu.js';

const FS_TRI = /*wgsl*/`
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o;
}
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
`;
const DOWN = FS_TRI + /*wgsl*/`
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(src));
  // 13-tap downsample: wide enough that single bright pixels do not flicker between mips
  let a = textureSampleLevel(src, smp, i.uv + t * vec2f(-2.0, -2.0), 0.0).rgb; let b = textureSampleLevel(src, smp, i.uv + t * vec2f(0.0, -2.0), 0.0).rgb;
  let c = textureSampleLevel(src, smp, i.uv + t * vec2f(2.0, -2.0), 0.0).rgb;  let d = textureSampleLevel(src, smp, i.uv + t * vec2f(-2.0, 0.0), 0.0).rgb;
  let e = textureSampleLevel(src, smp, i.uv, 0.0).rgb;                         let f = textureSampleLevel(src, smp, i.uv + t * vec2f(2.0, 0.0), 0.0).rgb;
  let g = textureSampleLevel(src, smp, i.uv + t * vec2f(-2.0, 2.0), 0.0).rgb;  let h = textureSampleLevel(src, smp, i.uv + t * vec2f(0.0, 2.0), 0.0).rgb;
  let k = textureSampleLevel(src, smp, i.uv + t * vec2f(2.0, 2.0), 0.0).rgb;   let l = textureSampleLevel(src, smp, i.uv + t * vec2f(-1.0, -1.0), 0.0).rgb;
  let m = textureSampleLevel(src, smp, i.uv + t * vec2f(1.0, -1.0), 0.0).rgb;  let n = textureSampleLevel(src, smp, i.uv + t * vec2f(-1.0, 1.0), 0.0).rgb;
  let o = textureSampleLevel(src, smp, i.uv + t * vec2f(1.0, 1.0), 0.0).rgb;
  return vec4f(e * 0.125 + (a + c + g + k) * 0.03125 + (b + d + f + h) * 0.0625 + (l + m + n + o) * 0.125, 1.0);
}`;
const UP = FS_TRI + /*wgsl*/`
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(src));
  var c = textureSampleLevel(src, smp, i.uv, 0.0).rgb * 4.0;
  c += (textureSampleLevel(src, smp, i.uv + t * vec2f(-1.0, 0.0), 0.0).rgb + textureSampleLevel(src, smp, i.uv + t * vec2f(1.0, 0.0), 0.0).rgb
      + textureSampleLevel(src, smp, i.uv + t * vec2f(0.0, -1.0), 0.0).rgb + textureSampleLevel(src, smp, i.uv + t * vec2f(0.0, 1.0), 0.0).rgb) * 2.0;
  c += textureSampleLevel(src, smp, i.uv + t * vec2f(-1.0, -1.0), 0.0).rgb + textureSampleLevel(src, smp, i.uv + t * vec2f(1.0, -1.0), 0.0).rgb
     + textureSampleLevel(src, smp, i.uv + t * vec2f(-1.0, 1.0), 0.0).rgb + textureSampleLevel(src, smp, i.uv + t * vec2f(1.0, 1.0), 0.0).rgb;
  return vec4f(c / 16.0, 1.0);
}`;
// When the scene is rendered below the screen's resolution, the final pass is also the upscale. Plain bilinear stair-steps
// edges and smears detail. Here a Catmull-Rom filter (five taps) supplies the luminance, held within the luminance range of
// the four nearest texels so that no star or the Sun can ring or grow a halo; the colour stays that of the bilinear sample,
// so a one-texel speck of odd colour (a marker ring crossing a saturated star) is not sharpened into a saturated dot.
const SHARP = /*wgsl*/`
fn lum(v: vec3f) -> f32 { return dot(v, vec3f(0.2126, 0.7152, 0.0722)); }
fn tx(uv: vec2f) -> vec3f { return max(textureSampleLevel(src, smp, uv, 0.0).rgb, vec3f(0.0)); }
fn ld(p: vec2i) -> f32 { return lum(max(textureLoad(src, p, 0).rgb, vec3f(0.0))); }
fn scene(uv: vec2f) -> vec3f {
  let dims = vec2f(textureDimensions(src));
  let pos = uv * dims;
  let c = floor(pos - 0.5) + 0.5;
  let f = pos - c;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let t0 = (c - 1.0) / dims;
  let t3 = (c + 2.0) / dims;
  let t12 = (c + w2 / w12) / dims;
  var r = tx(vec2f(t12.x, t0.y)) * (w12.x * w0.y)
        + tx(vec2f(t0.x, t12.y)) * (w0.x * w12.y)
        + tx(t12) * (w12.x * w12.y)
        + tx(vec2f(t3.x, t12.y)) * (w3.x * w12.y)
        + tx(vec2f(t12.x, t3.y)) * (w12.x * w3.y);
  r = r / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y);
  let hi = vec2i(textureDimensions(src)) - 1;
  let p = vec2i(c - 0.5);
  let a = ld(clamp(p, vec2i(0), hi));
  let b = ld(clamp(p + vec2i(1, 0), vec2i(0), hi));
  let d = ld(clamp(p + vec2i(0, 1), vec2i(0), hi));
  let e = ld(clamp(p + vec2i(1, 1), vec2i(0), hi));
  let y = clamp(lum(r), min(min(a, b), min(d, e)), max(max(a, b), max(d, e)));
  let bil = tx(uv);
  return bil * clamp(y / max(lum(bil), 1e-5), 0.0, 3.0);
}`;
const FINAL = FS_TRI + /*wgsl*/`
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var<uniform> P: vec4f;   // bloom strength, time, unused, unused
@group(0) @binding(4) var<uniform> LD: array<vec4f, 2>;   // black hole lens: screen centre (0..1), shadow radius (fractions of the height), amount; radius 0 = no lens
fn discLight(rho0: f32, ang: f32, faint: f32) -> vec3f {
  // the quiet one (Sgr A*) is a smaller disc: the same profile squeezed to 3/4 of the width
  let rho = select(rho0, 1.5 + (rho0 - 1.5) * 1.35, faint > 0.5);
  // one point of a thin disc of gas in orbit: radius rho in shadow radii, azimuth ang in the disc's own plane.
  // Hot and white-blue at the inner edge, orange outside; streaked along the orbit; the side coming towards us is 3 times brighter.
  let f = pow(1.5 / max(rho, 0.5), 3.4) * smoothstep(1.3, 1.75, rho) * (1.0 - smoothstep(3.6, 5.8, rho));
  let tx = 0.72 + 0.18 * sin(rho * 7.0 + 2.5 * sin(2.0 * ang + rho * 1.5)) + 0.1 * sin(rho * 17.0 + 2.0 * cos(3.0 * ang - rho));
  let t = clamp((rho - 1.5) / 3.5, 0.0, 1.0);
  var col = mix(vec3f(0.8, 1.0, 1.7), vec3f(1.0, 0.38, 0.07), pow(t, 0.45));
  if (faint > 0.5) { col = mix(vec3f(1.0, 0.45, 0.12), vec3f(0.9, 0.18, 0.04), t); }
  return col * f * tx * (1.0 + 0.5 * cos(ang));
}
fn hash(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
@fragment fn fs(i: VO) -> @location(0) vec4f {
  var uvl = i.uv;
  var shade = 1.0;
  var ring = 0.0;
  var disc = vec3f(0.0);
  let L = LD[0];
  let D = LD[1];
  if (L.z > 0.0) {
    // A black hole close by: the sky behind it is bent as by a point mass. A ray that reaches the eye at distance b from the
    // centre comes from b - te*te/b (a negative value: the far side of the sky, the second image). Inside the shadow radius
    // nothing arrives. The bending is faded out between 4 and 10 shadow radii so the lens ends without a seam.
    let dims = vec2f(textureDimensions(src));
    let asp = dims.x / dims.y;
    let q = (i.uv - L.xy) * vec2f(asp, 1.0);
    let b = max(length(q), 1e-6);
    let te = L.z * 1.2;
    let win = 1.0 - smoothstep(L.z * 4.0, L.z * 10.0, b);
    let beta = b - win * te * te / b;
    uvl = L.xy + q * (beta / b) / vec2f(asp, 1.0);
    let e = 1.5 / dims.y;
    shade = smoothstep(L.z - e, L.z + e, b);
    let w = L.z * 0.012 + 0.8 / dims.y;
    ring = exp(-pow((b - L.z * 1.04) / w, 2.0)) * L.w;
    if (D.x > 0.0) {
      // The disc, tilted about 74 degrees from face-on (an ellipse 0.28 as tall), inner edge 1.5 and outer about 5.5 shadow radii.
      // Seen directly outside the shadow; its near half passes in front of the shadow; its far half is bent up over the top of
      // the shadow as a halo (1.05 to 1.6 radii, brightest at the top), with a fainter thin arc under the bottom.
      let pq = q / L.z;
      let ca = cos(D.y);
      let sa = sin(D.y);
      let x = pq.x * ca - pq.y * sa;
      let y = -(pq.x * sa + pq.y * ca);
      let r = length(vec2f(x, y));
      let phi = atan2(y, x);
      let rho = length(vec2f(x, y / 0.28));
      let nw = select(0.12, 0.3, D.z > 0.5);   // the quiet disc's front edge over the shadow is soft
      let near = smoothstep(nw, -nw, y);
      let direct = near + (1.0 - near) * smoothstep(1.2, 2.6, r);
      var d = discLight(rho, atan2(y / 0.28, x), D.z) * direct * select(1.0, smoothstep(1.0, 1.25, r), D.z > 0.5);   // the quiet disc leaves the shadow dark
      let up = clamp(y / max(r, 1e-4), -1.0, 1.0);
      let rhoT = 1.5 + (r - 1.05) / 0.8 * 4.0;
      let top = smoothstep(1.0, 1.08, r) * (1.0 - smoothstep(1.5, 2.0, r)) * (0.22 + 0.78 * pow(max(up, 0.0), 1.1));
      d += discLight(rhoT, phi, D.z) * top * 4.0;
      let rhoB = 1.5 + (r - 1.03) / 0.22 * 4.0;
      let bot = smoothstep(1.0, 1.06, r) * (1.0 - smoothstep(1.14, 1.28, r)) * pow(max(-up, 0.0), 1.5) * 0.35;
      d += discLight(rhoB, phi, D.z) * bot;
      disc = d * D.x * L.w * 4.0;
    }
  }
  var c = (SCENE + textureSampleLevel(bloom, smp, uvl, 0.0).rgb * P.x) * shade + vec3f(1.0, 0.92, 0.78) * ring * 0.6 + disc;
  c = c * c / (c + 0.020);                  // toe: keeps the sky black under the faint diffuse light
  c = 1.0 - exp(-c);                        // filmic shoulder: bright cores go to white, colours stay in the skirts
  c = pow(c, vec3f(1.0 / 2.2));
  let n = hash(i.pos.xy + fract(P.y) * 61.0) + hash(i.pos.yx + 17.0 + fract(P.y) * 37.0) - 1.0; // triangular dither against banding
  return vec4f(c + n / 255.0, 1.0);
}`;

export function initPost(gpu, quality) {
  const { device, format, queue } = gpu;
  const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const mk = (code, fmt, blend) => device.createRenderPipeline({
    layout: 'auto', vertex: { module: device.createShaderModule({ code }), entryPoint: 'vs' },
    fragment: { module: device.createShaderModule({ code }), entryPoint: 'fs', targets: [{ format: fmt, blend }] },
  });
  const add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  const down = mk(DOWN, HDR), up = mk(UP, HDR, add);
  const fin = mk(FINAL.replace('SCENE', 'textureSampleLevel(src, smp, uvl, 0.0).rgb'), format), finUp = mk(SHARP + FINAL.replace('SCENE', 'scene(uvl)'), format);
  let upscale = false, finUpBind;
  const prm = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), prmData = new Float32Array(4);
  const lensBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), lensData = new Float32Array(8);
  let scene, sceneView, mips = [], downBind = [], upBind = [], finBind, attach;
  const MIPS = quality.bloomMips;

  function resize(w, h, ow = w, oh = h) {
    upscale = ow !== w || oh !== h;
    scene?.destroy(); mips.forEach((m) => m.tex.destroy());
    scene = device.createTexture({ size: [w, h], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    sceneView = scene.createView();
    mips = []; downBind = []; upBind = [];
    let mw = w, mh = h;
    for (let i = 0; i < MIPS; i++) {
      mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1);
      const tex = device.createTexture({ size: [mw, mh], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      mips.push({ tex, view: tex.createView() });
    }
    const bg = (p, view) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: view }, { binding: 1, resource: smp }] });
    for (let i = 0; i < MIPS; i++) downBind.push(bg(down, i ? mips[i - 1].view : sceneView));
    for (let i = MIPS - 1; i > 0; i--) upBind.push(bg(up, mips[i].view));
    finBind = device.createBindGroup({ layout: fin.getBindGroupLayout(0), entries: [{ binding: 0, resource: sceneView }, { binding: 1, resource: smp }, { binding: 2, resource: mips[0].view }, { binding: 3, resource: { buffer: prm } }, { binding: 4, resource: { buffer: lensBuf } }] });
    finUpBind = device.createBindGroup({ layout: finUp.getBindGroupLayout(0), entries: [{ binding: 0, resource: sceneView }, { binding: 1, resource: smp }, { binding: 2, resource: mips[0].view }, { binding: 3, resource: { buffer: prm } }, { binding: 4, resource: { buffer: lensBuf } }] });
    // render pass descriptors are built once and reused every frame
    attach = {
      scene: { colorAttachments: [{ view: sceneView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }] },
      more: { colorAttachments: [{ view: sceneView, loadOp: 'load', storeOp: 'store' }] },   // the scene pass continued (only when it is split up to time its layers)
      down: mips.map((m) => ({ colorAttachments: [{ view: m.view, loadOp: 'clear', storeOp: 'store' }] })),
      up: mips.map((m) => ({ colorAttachments: [{ view: m.view, loadOp: 'load', storeOp: 'store' }] })),
      fin: { colorAttachments: [{ view: null, loadOp: 'clear', storeOp: 'store' }] },
    };
  }
  const tri = (enc, desc, pipe, bind) => { const p = enc.beginRenderPass(desc); p.setPipeline(pipe); p.setBindGroup(0, bind); p.draw(3); p.end(); };
  // timestampWrites: for the final pass; bloomOpen and bloomClose: for the first and last passes of the bloom chain.
  // bloom false leaves the chain out (the final pass then adds nothing from it): for measuring what it costs.
  function run(enc, target, time, strength, timestampWrites, bloomOpen, bloomClose, bloom = true) {
    attach.down[0].timestampWrites = bloomOpen; attach.up[0].timestampWrites = bloomClose;
    if (bloom) {
      for (let i = 0; i < MIPS; i++) tri(enc, attach.down[i], down, downBind[i]);
      for (let i = MIPS - 1, k = 0; i > 0; i--, k++) tri(enc, attach.up[i - 1], up, upBind[k]);
    }
    prmData[0] = bloom ? strength : 0; prmData[1] = time; queue.writeBuffer(prm, 0, prmData);
    queue.writeBuffer(lensBuf, 0, lensData);
    attach.fin.colorAttachments[0].view = target;
    attach.fin.timestampWrites = timestampWrites;
    tri(enc, attach.fin, upscale ? finUp : fin, upscale ? finUpBind : finBind);
  }
  // lens: [centre x, centre y, shadow radius, amount] of the nearest black hole, from holes.js; radius 0 means none
  const setLens = (l) => lensData.set(l);
  return { resize, run, setLens, sceneAttach: () => attach.scene, sceneMore: () => attach.more };
}
