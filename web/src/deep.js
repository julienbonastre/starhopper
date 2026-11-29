// Nebulae and star clusters from OpenNGC, at their catalogued position, size and brightness. Their shapes are a
// model (procedural fill): a short ray-march through a ball of noise whose recipe depends on the catalogued type.
// Open clusters near the Sun are left alone, since their stars are in the star catalogue already.
import { GLOBALS, HDR } from './gpu.js';
import { cam } from './camera.js';

const SHADER = /*wgsl*/`
${GLOBALS}
@group(0) @binding(1) var noiseTex: texture_3d<f32>;
@group(0) @binding(2) var noiseSmp: sampler;
const OMEGA = 1.3333e-6;     // solid angle of one reference pixel (see galaxies.js)
struct VO {
  @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(4) ndc: vec2f,
  @location(1) @interpolate(flat) c: vec4f,        // centre (camera-relative, pc), radius
  @location(2) @interpolate(flat) prm: vec4f,      // luminosity / R^2, kind, seed, weight of the resolved tier
  @location(3) @interpolate(flat) psf: vec2f,      // point tier: peak, sigma
}
fn vnoise(p: vec3f) -> f32 {
  let i = floor(p); var f = p - i; f = f * f * (3.0 - 2.0 * f);
  return textureSampleLevel(noiseTex, noiseSmp, (i + f + 0.5) / 64.0, 0.0).r;
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) c: vec4f, @location(1) prm: vec4f) -> VO {
  var o: VO;
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  let d2 = max(dot(c.xyz, c.xyz), 1e-12); let dist = sqrt(d2);
  let sizePx = c.w / dist * G.focal * G.viewport.y * 0.5;            // radius in device pixels
  let w = smoothstep(1.2, 3.0, sizePx / G.pxScale) * G.proc;
  let e = G.exposure * prm.x * c.w * c.w / d2 * (1.0 - w) * G.pxScale * G.pxScale;
  let s0 = 1.0 * G.pxScale;
  let sigma = min(max(s0, sqrt(e / (6.2831853 * 2.6))), 8.0 * G.pxScale);
  let peak = min(e / (6.2831853 * sigma * sigma), 12.0);
  o.c = c; o.prm = vec4f(prm.xyz, w); o.psf = vec2f(peak, sigma);
  let p = project(c.xyz);
  let inside = dist < c.w * 1.3;
  if ((peak < 0.0035 && w <= 0.0) || (p.z > 1.0 && !inside)) { o.pos = vec4f(0.0, 0.0, 2.0, 1.0); return o; }
  if (inside) { o.pos = vec4f(corner, 0.5, 1.0); o.uv = corner * G.viewport; o.ndc = corner; return o; }
  let half = max(sigma * 3.6 + 1.0, select(0.0, sizePx * 1.35 + 2.0, w > 0.0));
  o.pos = vec4f(p.xy + corner * half * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner * half; o.ndc = o.pos.xy;
  return o;
}
// per-pixel offset along the ray: plain white noise (no lattice to show through), smoothed away by the wide blit
fn ign(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
const HA = vec3f(1.0, 0.045, 0.13);        // hydrogen alpha with a little H beta: the pink of emission nebulae
const O3 = vec3f(0.12, 0.95, 0.70);       // doubly ionised oxygen: teal
const DUSTBLUE = vec3f(0.36, 0.56, 1.0);  // starlight scattered by dust
const OLDSTAR = vec3f(1.0, 0.84, 0.62);
const YOUNGSTAR = vec3f(0.72, 0.82, 1.0);
@fragment fn fs(i: VO) -> @location(0) vec4f {
  var col = vec3f(0.0);
  let kind = i.prm.y; let sd = i.prm.z;
  if (i.psf.x > 0.0) {
    let r2 = dot(i.uv, i.uv) / (i.psf.y * i.psf.y);
    var tint = HA;
    if (kind == 6.0 || kind == 11.0) { tint = DUSTBLUE; } else if (kind == 1.0) { tint = OLDSTAR; } else if (kind == 0.0) { tint = YOUNGSTAR; } else if (kind == 3.0) { tint = O3; }
    col += mix(vec3f(1.0), tint, 0.6) * i.psf.x * exp(-0.5 * r2);
  }
  if (i.prm.w > 0.0) {
    // the view ray comes from the interpolated clip position, so this works in a target of any resolution
    let d = normalize(G.right * i.ndc.x * G.aspect / G.focal + G.up * i.ndc.y / G.focal + G.fwd);
    let R = i.c.w; let c = i.c.xyz / R;
    let b = dot(c, d); let p = c - d * b; let p2 = dot(p, p);
    if (p2 < 1.0) {
      let h = sqrt(1.0 - p2);
      let t0 = max(b - h, 0.0); let t1 = b + h;
      if (t1 > t0) {
        let gas = kind != 6.0 && kind != 11.0;
        var N = select(18.0, 26.0, gas);
        if (kind == 10.0) { N = 24.0; } else if (kind == 11.0) { N = 32.0; }
        let jit = ign(i.pos.xy);
        var acc = vec3f(0.0); var tr = 1.0;
        var ta = t0; var dt = (t1 - t0) / N;
        if (kind == 11.0) {
          // the sheet is thin (a few tenths of a radius): march only the slab it occupies (beyond 0.6 radii off the
          // plane its weight is under 1e-3 of the peak) at a step no longer than three quarters of its width
          let ecs = vec3f(-0.50, -0.766, -0.409); let dc = dot(d, ecs); let cq = dot(c, ecs);
          var s0 = t0; var s1 = t1;
          if (abs(dc) > 1e-4) { let ta0 = (cq - 0.6) / dc; let ta1 = (cq + 0.6) / dc; s0 = max(t0, min(ta0, ta1)); s1 = min(t1, max(ta0, ta1)); }
          else if (abs(cq) > 0.6) { s1 = t0; }
          if (s1 > s0) { N = clamp(ceil((s1 - s0) / 0.09), 1.0, 32.0); ta = s0; dt = (s1 - s0) / N; } else { N = 0.0; }
        }
        for (var s = 0.0; s < N; s += 1.0) {
          let tc = ta + (s + jit) * dt;
          let q = d * tc - c;                                         // sample point, in radii from the centre
          let r = length(q);
          let w1 = q * 2.6 + sd;
          let w2 = vec3f(w1.y * 0.8 + w1.z * 0.6, w1.z * 0.8 - w1.x * 0.6, w1.x) * 2.7 + 11.3;
          let edge = 1.0 - smoothstep(0.75, 1.0, r);
          var em = vec3f(0.0); var dust = 0.0;
          if (kind == 1.0) {
            // globular cluster: a King-like core, grainy with unresolved stars
            em = OLDSTAR * (1.0 / 0.04) * pow(1.0 + r * r / 0.0144, -1.5) * (0.55 + 0.9 * vnoise(q * 37.0 + sd));
          } else if (kind == 0.0) {
            // distant open cluster: a loose, grainy glow
            em = YOUNGSTAR * (1.0 / 0.26) * exp(-r * r / 0.13) * (0.4 + 1.2 * vnoise(q * 31.0 + sd));
          } else if (kind == 3.0) {
            // planetary nebula: a shell, oxygen-teal inside and hydrogen-red at the rim
            let n1 = vnoise(w1); let n2 = vnoise(w2);
            let sh = exp(-(r - 0.62) * (r - 0.62) / 0.03) + 0.25 * exp(-r * r / 0.16);
            em = mix(O3, HA, smoothstep(0.5, 0.85, r)) * (1.0 / 1.6) * sh * (0.5 + n1 * 0.6 + n2 * 0.4);
          } else if (kind == 9.0) {
            // supernova remnant: a thin shell broken into filaments
            let n1 = vnoise(w1); let n2 = vnoise(w2);
            let sh = exp(-(r - 0.8) * (r - 0.8) / 0.012);
            let fil = pow(1.0 - abs(2.0 * n2 - 1.0), 6.0);
            em = mix(HA, O3, n1) * (1.0 / 0.22) * sh * fil + vec3f(0.5, 0.6, 1.0) * 0.25 * exp(-r * r / 0.05);
          } else if (gas) {
            // emission nebula: a cavity blown into a molecular cloud by the stars in its middle. Thin ionised gas
            // glows in the cavity in filaments; where the dense cloud begins there is a bright ionisation front,
            // and behind the front the cloud is dark and opaque, so its bays, pillars and globules have crisp edges.
            let wv = vec2f(vnoise(q * 1.05 + sd * 0.7), vnoise(q.zxy * 1.05 + sd * 0.7 + 23.0));
            let rr = r * (0.55 + 1.0 * wv.x);
            let a1 = (q + vec3f(wv.x - 0.5, wv.y - 0.5, 0.5 - wv.x) * 0.6) * 2.3 + sd; let m1 = vnoise(a1);
            let a2 = vec3f(a1.y * 0.8 + a1.z * 0.6, a1.z * 0.8 - a1.x * 0.6, a1.x) * 2.3 + 11.3; let m2 = vnoise(a2);
            let a3 = vec3f(a2.z * 0.6 - a2.x * 0.8, a2.y, a2.z * 0.8 + a2.x * 0.6) * 2.3 + 3.7; let m3 = vnoise(a3);
            // the finest octave only where a pixel can hold it
            let fine = 1.0 - smoothstep(0.12, 0.4, 28.0 * tc * 4.8 / (G.focal * G.viewport.y));
            let orion = kind == 10.0; let soft = select(1.0, 1.5, orion);
            let m4 = mix(0.5, vnoise(a3.yzx * 2.3 + 7.1), fine * select(1.0, 0.0, orion));   // M42: no finest octave, so no grain
            let f = m1 * 0.5 + m2 * 0.27 + m3 * 0.15 + m4 * 0.08;
            let thr = 0.5 + 0.09 * exp(-rr * rr / 0.05);
            let dense = smoothstep(thr, thr + 0.035 * soft, f);
            let front = exp(-(f - thr) * (f - thr) / (0.0008 * soft * soft));
            let fil = pow(1.0 - abs(2.0 * (m2 * 0.5 + m3 * 0.3 + m4 * 0.2) - 1.0), 6.0);
            let env = exp(-rr * rr / 0.42);
            let irr = 1.0 / (select(0.03, 0.07, kind == 10.0) + rr * rr);   // M42: the glow near the middle is capped, so from inside it stays graded
            dust = dense * 14.0 * exp(-rr * rr / 0.5) * smoothstep(0.05, 0.3, tc);
            let hot = mix(vec3f(0.5, 1.0, 0.8), vec3f(1.0, 0.07, 0.16), smoothstep(0.04, 0.36, rr));
            let cool = mix(mix(vec3f(0.3, 0.7, 1.0), HA, smoothstep(0.0, 0.3, rr)), vec3f(1.0, 0.012, 0.03), smoothstep(0.25, 0.85, rr));
            // starlight scattered blue by the dust just behind the front
            let veil = smoothstep(thr, thr + 0.05 * soft, f) * (1.0 - smoothstep(thr + 0.05 * soft, thr + 0.13 * soft, f));
            em = (cool * (1.0 - dense) * (0.04 + fil) * 0.3 + hot * front * 1.2 + DUSTBLUE * veil * 0.1)
              * env * irr * 4.0 * select(smoothstep(0.0, 0.2, tc), smoothstep(0.1, 0.75, tc), orion);   // M42: from inside, the gas right by the camera is faded
            if (orion) {
              // M42 specifics, in a frame facing the Sun: a bright green-white core round the Trapezium, the Bar as a
              // brighter ridge, and the Fish's Mouth as an irregular soft intrusion of dust reaching toward the core.
              // All broad and smooth; the broad z falloff keeps them present seen from behind and from the side.
              let ez = vec3f(-0.107, -0.990, 0.094); let ex = normalize(cross(vec3f(0.0, 0.0, 1.0), ez)); let ey = cross(ez, ex);
              let ox = dot(q, ex) - 0.02; let oy = dot(q, ey); let oz = dot(q, ez);
              let dd = ox * ox + oy * oy; let ln = sqrt(dd);
              let zf = exp(-oz * oz / 0.2);
              let nlo = vnoise(vec3f(ox * 2.2, oy * 2.2, oz * 1.0) + sd * 0.3 + 3.0);
              let core = exp(-dd / 0.012) + 0.35 * exp(-dd / 0.06);
              let bd = (-ox * 0.5 - oy * 0.866) - 0.3; let bl = (ox * 0.866 - oy * 0.5) - 0.05;
              let bar = exp(-bd * bd / 0.006) * exp(-bl * bl / 0.12) * (0.6 + 0.8 * nlo);
              em += (vec3f(0.8, 1.0, 0.9) * core * 5.0 + vec3f(1.0, 0.45, 0.5) * bar * 0.9) * zf * smoothstep(0.0, 0.2, tc);
              let da = atan2(oy, ox) - 2.35 + 0.9 * (nlo - 0.5);
              let mouth = exp(-da * da / (0.06 + 0.3 * ln)) * smoothstep(0.03, 0.16, ln) * (1.0 - smoothstep(0.3, 0.75, ln)) * (0.25 + 1.1 * smoothstep(0.25, 0.7, nlo));
              dust += mouth * 16.0 * exp(-(oz - 0.1) * (oz - 0.1) / 0.1);
            }
          } else if (kind == 11.0) {
            // the Pleiades' nebulosity: thin dust sheets lit by the cluster's stars, seen face-on from the Sun. Streaks
            // with one preferred direction, parallel striations like the ones around Merope, faint and patchy, with
            // no round puffs: the sheet is thin along the line of sight, so a ray crosses one set of streaks (a thick
            // volume of them averaged into a veil), and every octave is stretched along the same axis.
            let ec = vec3f(-0.50, -0.766, -0.409); let g = vec3f(0.62, -0.35, 0.70);
            let ua = normalize(g - dot(g, ec) * ec); let ub = cross(ec, ua);
            let aa = dot(q, ua); let bb = dot(q, ub); let cc = dot(q, ec);
            let ccw = cc + 0.18 * (vnoise(vec3f(aa * 1.1, bb * 1.8, 0.5) + sd + 17.0) - 0.5);
            let sheet = exp(-ccw * ccw / 0.03);
            let wp = (vnoise(vec3f(aa * 0.6, bb * 0.6, 0.2) + sd + 30.0) - 0.5) * 0.9;     // low-frequency warp: wisps curve gently
            let bw = bb + wp + 0.18 * aa * aa;
            let s1 = vnoise(vec3f(aa * 0.7, bw * 46.0, 0.4) + sd);
            let s2 = vnoise(vec3f(aa * 1.5 + bw * 0.4, bw * 80.0, 0.4) + sd + 9.0);
            let lenm = 0.3 + 0.7 * smoothstep(0.25, 0.65, vnoise(vec3f(aa * 2.2, bw * 50.0, 0.3) + sd + 21.0));   // wisps start and stop
            let pmask = 0.55 + 0.45 * smoothstep(0.36, 0.7, vnoise(vec3f(aa * 1.0, bb * 2.0, 0.3) + sd + 4.0));
            let str1 = pow(1.0 - abs(2.0 * s1 - 1.0), 1.6); let str2 = pow(1.0 - abs(2.0 * s2 - 1.0), 1.6);
            let reff = r * (0.75 + 0.6 * vnoise(q * 1.4 + sd * 0.5 + 40.0));                   // soft irregular outline
            let hug = exp(-reff * reff / 0.12) * (1.0 - smoothstep(0.4, 0.95, reff));
            em = mix(DUSTBLUE, vec3f(0.62, 0.76, 1.0), str1) * (0.5 + 0.35 * str1 * lenm + 0.25 * str2 * lenm) * pmask * sheet * hug * 7.0;
            dust = pmask * sheet * hug * 0.12;
          } else {
            // dust clouds lit by starlight. A slow warp of the radius gives lobes and bays instead of a round outline
            let n1 = vnoise(w1); let n2 = vnoise(w2);
            let n3 = vnoise(vec3f(w2.z * 0.6 - w2.x * 0.8, w2.y, w2.z * 0.8 + w2.x * 0.6) * 2.9 + 3.7);
            let rr = r * (0.6 + 0.95 * vnoise(q * 1.25 + sd * 0.7));
            let f = n1 * 0.5 + n2 * 0.3 + n3 * 0.2;
            let cloud = smoothstep(0.4, 0.62, f);
            let body = exp(-rr * rr / 0.13);
            dust = body * smoothstep(0.48, 0.68, vnoise(w1 * 1.7 + 5.0) * 0.6 + n3 * 0.4) * 22.0 * 0.4;
            // reflection: blue starlight on dust, in fine combed wisps
            let wisp = pow(1.0 - abs(2.0 * vnoise(vec3f(w2.x * 3.5, w2.y * 0.9, w2.z * 0.9)) - 1.0), 3.0);
            em = mix(DUSTBLUE, vec3f(0.62, 0.76, 1.0), cloud) * body * (0.1 + 1.3 * cloud * (0.35 + wisp)) * 3.0;
          }
          let a = exp(-dust * dt);
          acc += tr * em * edge * (1.0 + a) * 0.5;
          tr *= a;
        }
        col += acc * dt * i.prm.x * OMEGA * G.exposure * G.diffuse * 0.5 * i.prm.w;
      }
    }
  }
  return vec4f(col, 0.0);   // alpha: starlight for the volume target's grain; a nebula adds none
}`;

// brightness when the catalogue gives no magnitude: a typical surface brightness for the type, so luminosity scales
// with area (absolute magnitude at a reference radius in parsecs)
// (Reflection nebulae: an uncatalogued one is a faint one. At the surface brightness of the bright ones the Witch
// Head, 3 degrees across, came out brighter than the Orion Nebula; it is three magnitudes down from that.)
const DEFAULT = [[-2.5, 3], [-7, 20], [-3.5, 8], [-0.5, 0.2], [-4, 10], [-3, 5], [1, 2], [-0.5, 5], [0, 1], [-3, 10]];

export async function initDeep(gpu, globalsBuf, base, noise) {
  const { device, queue } = gpu;
  const data = await fetch(base + 'deep.json').then((r) => (r.ok ? r.json() : { kinds: [], objects: [] })).catch(() => ({ kinds: [], objects: [] }));
  // dark nebulae are not drawn (nothing here can dim what is behind them); the rest are
  const objs = data.objects.filter((o) => o[2] !== 8);
  // The catalogue's types do not always say what lights a nebula (it files the Maia nebula under HII regions and
  // the Merope nebula under plain "nebula"). Dust around stars too cool to ionise it shines blue by reflection:
  // everything in the Pleiades, and a few famous cases by name. The other plain nebulae are emission nebulae.
  const pl = objs.find((o) => o[0] === 'Pleiades'), REFL = /^(rho Oph|Iris|Witch Head|Merope|Maia)/;
  for (const o of objs) if ((o[2] === 4 || o[2] === 5 || o[2] === 7) && (REFL.test(o[0]) || (pl && Math.hypot(o[3] - pl[3], o[4] - pl[4], o[5] - pl[5]) < 12))) o[2] = 6;
  // the Pleiades' own nebulosity is lit by its bright B stars at close range and is among the brightest there is
  const lit = new Set(pl ? objs.filter((o) => o[2] === 6 && Math.hypot(o[3] - pl[3], o[4] - pl[4], o[5] - pl[5]) < 12) : []);
  // The Pleiades' reflection nebulosity is drawn as one patch round each bright star (brightness falls with distance
  // from the star that lights it), at the star's own catalogued position. The broad catalogue entries stay for search
  // and labels but are not drawn.
  const PLEIADES = { Merope: [3.6, -0.5], Maia: [3.2, -0.3], Alcyone: [2.8, -0.1], Electra: [2.6, 0.1], Taygeta: [2.2, 0.4], Atlas: [1.8, 0.9], Pleione: [1.8, 0.9], Asterope: [1.6, 1.0], Celaeno: [1.6, 1.0] };
  const patchMag = new Map(), hidden = new Set(lit);
  if (pl) {
    const names = await fetch(base + 'names.json').then((r) => (r.ok ? r.json() : { stars: [] })).catch(() => ({ stars: [] }));
    for (const n of names.stars || []) {
      const k = PLEIADES[n[0]]; if (!k || Math.hypot(n[2] - pl[3], n[3] - pl[4], n[4] - pl[5]) > 40) continue;
      const o = [n[0] + ' reflection nebula', 0, 6, n[2], n[3], n[4], k[0], null, (n[8] % 997) * 0.731];
      objs.push(o); lit.add(o); patchMag.set(o, k[1]);
    }
  }
  const N = objs.length;
  const pos = new Float64Array(N * 3), rad = new Float32Array(N), lum = new Float32Array(N), kind = new Uint8Array(N), seed = new Float32Array(N), absmag = new Float32Array(N);
  objs.forEach((o, i) => {
    pos[i * 3] = o[3]; pos[i * 3 + 1] = o[4]; pos[i * 3 + 2] = o[5]; rad[i] = o[6]; kind[i] = o[2]; seed[i] = (o[8] % 997) * 0.731;
    const d = Math.hypot(o[3], o[4], o[5]), def = lit.has(o) ? [-2 + (patchMag.get(o) || 0), 2] : DEFAULT[o[2]];
    absmag[i] = o[7] !== null ? o[7] - 5 * Math.log10(Math.max(d, 1) / 10) : def[0] - 5 * Math.log10(o[6] / def[1]);
    lum[i] = Math.pow(10, -0.4 * absmag[i]) * 100 / (o[6] * o[6]);
  });
  // recipes of their own in the shader (kind 10 and 11) for the Orion Nebula and the Pleiades' nebulosity
  const shade = Uint8Array.from(kind);
  objs.forEach((o, i) => { if (o[0] === 'Great Orion Nebula') shade[i] = 10; else if (lit.has(o) && !hidden.has(o)) shade[i] = 11; });
  const module = device.createShaderModule({ code: SHADER });
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } }, { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} }] });
  const pipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: 32, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }] }] },
    fragment: { module, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } } }] },
    primitive: { topology: 'triangle-strip' },
  });
  const bind = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: noise.view }, { binding: 2, resource: noise.sampler }] });
  const out = new Float32Array(Math.max(1, N) * 8), buf = device.createBuffer({ size: out.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  // objects that loom large are drawn into the reduced-resolution volume target instead (they are soft, and a
  // full-resolution march through one that fills the view costs milliseconds): up to BIG of them
  const BIG = 24, outBig = new Float32Array(BIG * 8), bufBig = device.createBuffer({ size: outBig.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  // nearest object: how far the camera is from its edge (pc), for the flight model
  const near = { id: -1, edge: Infinity };
  let live = 0, big = 0;
  // k: pixels (CSS) that one radian spans at the centre of the view
  function update(k) {
    live = 0; big = 0; near.edge = Infinity; near.id = -1;
    const px = cam.p[0], py = cam.p[1], pz = cam.p[2];
    for (let i = 0; i < N; i++) {
      const x = pos[i * 3] - px, y = pos[i * 3 + 1] - py, z = pos[i * 3 + 2] - pz, R = rad[i];
      const d = Math.sqrt(x * x + y * y + z * z);
      if (d - R * 0.5 < near.edge) { near.edge = d - R * 0.5; near.id = i; }
      // open clusters within reach of the star catalogue are made of real stars already
      if (shade[i] === 6 && hidden.has(objs[i])) continue;
      if (kind[i] === 0 && Math.hypot(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]) < 1800) continue;
      if (d > R * 6e4) continue;                                    // far too small and faint to matter
      const isBig = big < BIG && R / Math.max(d, 1e-9) * k > 70, a = isBig ? outBig : out, o = (isBig ? big++ : live++) * 8;
      a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = R;
      a[o + 4] = lum[i]; a[o + 5] = shade[i]; a[o + 6] = seed[i]; a[o + 7] = 0;
    }
    if (live) queue.writeBuffer(buf, 0, out, 0, live * 8);
    if (big) queue.writeBuffer(bufBig, 0, outBig, 0, big * 8);
  }
  function draw(pass) { if (!live) return; pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.setVertexBuffer(0, buf); pass.draw(4, live); }
  function drawBig(pass) { if (!big) return; pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.setVertexBuffer(0, bufBig); pass.draw(4, big); }
  const find = (name) => objs.findIndex((o) => o[0] === name);
  // Objects catalogued inside another galaxy (the pipeline gives each its host's distance) all sit at one distance
  // from the Earth: right from here, but seen from the side they float off the disc on a shell around us. Each is
  // moved along our line of sight onto its host's disc plane, which keeps its place in our sky. This is the usual
  // deprojection, an assumption: nothing measures their depth. Globulars are halo objects and stay put, as does
  // anything whose host is too nearly edge-on for the plane to pin it down. Returns how many were moved.
  function seat(gal) {
    let moved = 0;
    for (let i = 0; i < N; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], d = Math.hypot(x, y, z);
      if (d < 30000 || kind[i] === 1) continue;
      let host = -1, best = 1.5;
      for (let g = 0; g < gal.count; g++) {
        const gx = gal.pos(g, 0), gy = gal.pos(g, 1), gz = gal.pos(g, 2), gd = Math.hypot(gx, gy, gz);
        if (Math.abs(gd - d) > 0.3 * d) continue;
        const k = d / gd, off = Math.hypot(x - gx * k, y - gy * k, z - gz * k) / gal.radius(g);   // sky offset in host radii
        if (off < best) { best = off; host = g; }
      }
      if (host < 0) continue;
      const nx = gal.normal(host, 0), ny = gal.normal(host, 1), nz = gal.normal(host, 2);
      const dn = (x * nx + y * ny + z * nz) / d; if (Math.abs(dn) < 0.2) continue;
      const t = (gal.pos(host, 0) * nx + gal.pos(host, 1) * ny + gal.pos(host, 2) * nz) / dn;   // distance to the plane along our line
      const qx = x / d * t, qy = y / d * t, qz = z / d * t;
      if (Math.hypot(qx - gal.pos(host, 0), qy - gal.pos(host, 1), qz - gal.pos(host, 2)) > 1.6 * gal.radius(host)) continue;
      pos[i * 3] = qx; pos[i * 3 + 1] = qy; pos[i * 3 + 2] = qz; moved++;
    }
    return moved;
  }
  return { seat, update, draw, drawBig, hasBig: () => big > 0, near, find, count: N, name: (i) => objs[i][0], labelled: (i) => objs[i][1] === 1, pos: (i, a) => pos[i * 3 + a], radius: (i) => rad[i], absmag: (i) => absmag[i], kind: (i) => data.kinds[kind[i]] };
}
