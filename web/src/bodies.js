// The Solar System up close: the Sun and planets as lit spheres at their positions for the date, and the Earth with
// its Blue Marble face, a thin rim of atmosphere and, on its night side, the lights of its cities. Far away each body is a point of reflected sunlight with the
// right brightness; as it grows past a pixel it becomes a ray-traced sphere.
// Positions are float64 parsecs; each frame they are made camera-relative and scaled to the body's own radius on
// the CPU, so the shader's arithmetic stays exact from low orbit out to the edge of the system.
import { GLOBALS, HDR } from './gpu.js';
import { cam, PC_AU } from './camera.js';
import { GLOW_CAP, SIGMA_MIN, SLOPE, REACH, FADE0, FADE1, END0, END1, NEAR0, NEAR1, sunShows } from './planet-lod.js';
import { SUN, PLANETS, MOON, planetPos, moonPos, bodyFrame } from './solar.js';
import { ringWgsl, GRAIN_BASE, R_KM, SHADOW_FLOOR, FLIGHT_FLOOR_M, ringDistance, ringContext, initRingParticles } from './rings.js';

const KM_PC = 1 / 3.0856775814913673e13;
// geometric albedos (visual): how much sunlight each planet sends back at full phase
const ALBEDO = [0.142, 0.689, 0.434, 0.170, 0.538, 0.499, 0.488, 0.442, 0.12];   // the planets, then the Moon
// The Earth's night side, in the picture's own units (1 is paper white before the tone curve). Real city lights are
// about a millionth of the sunlit ground and the cloud deck by starlight far less; both are drawn as a camera exposed
// for the night would show them, since the day side is not in the same view to compare.
const CITY = '2.6', NIGHT_CLOUD = '0.009', AIRGLOW = 0.03;
const L_SUN = Math.pow(10, -0.4 * 4.83) * 100;     // the Sun in the star shader's units (absolute magnitude 4.83)

const shader = (q) => /*wgsl*/`
${GLOBALS}
@group(0) @binding(1) var earthTex: texture_2d<f32>;
@group(0) @binding(2) var earthSmp: sampler;
@group(0) @binding(3) var noiseTex: texture_3d<f32>;
@group(0) @binding(4) var noiseSmp: sampler;
@group(0) @binding(5) var nightTex: texture_2d<f32>;   // the Earth's city lights (one channel); black for every other body
fn vnoise(p: vec3f) -> f32 {
  let i = floor(p); var f = p - i; f = f * f * (3.0 - 2.0 * f);
  return textureSampleLevel(noiseTex, noiseSmp, (i + f + 0.5) / 64.0, 0.0).r;
}
// The same noise with the trilinear mix done in the shader. The sampler's own filter weighs the two texels with only
// 8 bits (256 steps a texel); on the coarse cloud octaves, where a cell is thousands of kilometres, that is a step every
// few kilometres, and the steep cloud-cover threshold turns each into a visible block from low orbit.
var<private> exactNoise = false;
fn vnoiseP(p: vec3f) -> f32 {
  if (!exactNoise) { return vnoise(p); }
  let i = floor(p); var f = p - i; f = f * f * (3.0 - 2.0 * f);
  let b = vec3i(i) & vec3i(63);
  let c = (b + vec3i(1)) & vec3i(63);
  let x0 = mix(textureLoad(noiseTex, vec3i(b.x, b.y, b.z), 0).r, textureLoad(noiseTex, vec3i(c.x, b.y, b.z), 0).r, f.x);
  let x1 = mix(textureLoad(noiseTex, vec3i(b.x, c.y, b.z), 0).r, textureLoad(noiseTex, vec3i(c.x, c.y, b.z), 0).r, f.x);
  let x2 = mix(textureLoad(noiseTex, vec3i(b.x, b.y, c.z), 0).r, textureLoad(noiseTex, vec3i(c.x, b.y, c.z), 0).r, f.x);
  let x3 = mix(textureLoad(noiseTex, vec3i(b.x, c.y, c.z), 0).r, textureLoad(noiseTex, vec3i(c.x, c.y, c.z), 0).r, f.x);
  return mix(mix(x0, x1, f.y), mix(x2, x3, f.y), f.z);
}
struct VO {
  @builtin(position) pos: vec4f, @location(0) uv: vec2f,
  @location(1) @interpolate(flat) c: vec4f,        // centre in body radii (camera at the origin), kind
  @location(2) @interpolate(flat) col: vec4f,      // colour, radius in device pixels
  @location(3) @interpolate(flat) sun: vec4f,      // unit vector to the Sun, prime meridian angle
  @location(4) @interpolate(flat) ring: vec4f,     // north pole, ring inner radius (body radii); outer in psf.z
  @location(5) @interpolate(flat) psf: vec4f,      // point tier: peak, sigma; ring outer radius; sphere weight
  @location(7) @interpolate(flat) fa: vec4f,       // the camera's foot on the ring plane, for fine grain: whole bases and remainder of the first in-plane axis, then of the second
  @location(8) @interpolate(flat) fb: vec4f,       // the same for the foot's distance from the axis
  @location(6) @interpolate(flat) mp: vec3f,       // 1 once the body's map has arrived; the ring plane's offset from the camera along the pole (body radii, exact); the window of ring chunks in cells, 0 when none are drawn
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) c: vec4f, @location(1) col: vec4f, @location(2) sun: vec4f, @location(3) ring: vec4f, @location(4) ex: vec4f, @location(5) fa: vec4f, @location(6) fb: vec4f) -> VO {
  var o: VO;
  let corner = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u) * 2.0 - 1.0);
  let d = length(c.xyz);                             // distance in body radii
  let sinA = min(1.0 / d, 0.999);
  let rpx = sinA / sqrt(1.0 - sinA * sinA) * G.focal * G.viewport.y * 0.5;
  // reflected (or, for the Sun, no) point light; ex.x is the luminosity over distance squared
  let e = G.exposure * ex.x * G.pxScale * G.pxScale;
  let s0 = 0.62 * G.pxScale;
  // A planet close by would outshine everything at the exposure the stars are drawn at, so the point is a soft ball
  // whose size grows with its brightness up to a modest cap. As the true disc grows the ball's edge is pulled in to
  // the limb more slowly than the disc grows (planet-lod.js), so the apparent size never shrinks and the glow
  // sharpens into the disc; the glow and the lit disc cross-fade over the same few pixels.
  // all thresholds are in CSS pixels (q), so the hand-over looks the same at any render scale; sizes are in render pixels
  let q = rpx / G.pxScale;
  let sg0 = min(max(s0, sqrt(e / (6.2831853 * 2.6))), ${GLOW_CAP} * G.pxScale);
  let sigma = G.pxScale * max(${SIGMA_MIN}, sg0 / G.pxScale - ${SLOPE} * q);
  let w = smoothstep(${FADE0}, ${FADE1}, q);
  // the glow keeps the brightness it had far away, so that its visible edge does not retreat as its soft skirt narrows
  let peak = min(e / (6.2831853 * sg0 * sg0), 2.6);
  let p = project(c.xyz);
  o.c = c; o.col = vec4f(col.rgb, rpx); o.sun = sun; o.ring = ring; o.psf = vec4f(peak, sigma, ex.y, w); o.mp = vec3f(ex.z, ex.w, col.a); o.fa = fa; o.fb = fb;
  if ((peak * (1.0 - smoothstep(${END0}, ${END1}, q)) < 0.0035 && w <= 0.0) || (p.z > 1.0 && sinA < 0.2)) { o.pos = vec4f(0.0, 0.0, 2.0, 1.0); return o; }
  if (sinA > 0.2) { o.pos = vec4f(corner, 0.5, 1.0); o.uv = corner * G.viewport; return o; }   // looming: cover the view
  // room for the limb glow or rings, and for the stretch of a sphere's outline toward the edge of a wide view
  // A wide view stretches everything off the axis: a disc at angle theta from the view axis is sec(theta)^2 longer along the
  // line outward from the centre of the screen, so the rings' quad grows with 1 + tan(theta)^2, or their far end is cut off.
  let tn = vec2f(p.x * G.aspect, p.y) / G.focal;
  let half = max(rpx + sigma * ${REACH + 0.5} + 1.0, select(0.0, rpx * max(1.7, ex.y * 1.25) * (1.0 + dot(tn, tn)) + 2.0, w > 0.0));
  o.pos = vec4f(p.xy + corner * half * 2.0 / G.viewport, 0.5, 1.0);
  o.uv = corner * half;
  return o;
}
${ringWgsl(q)}
// Ringshine: the light the rings throw onto the globe's night side. Two bands of the rings (B, and A; the faint C ring adds
// about 3 percent) at their mean radius r and width dr in planet radii are summed round their circle at angles measured from
// the point's own meridian (so the sampling never ripples with longitude, and the near side is sampled finest). Each element
// radiates like the ring pixel does (reflection on the Sun's side of the plane, the light that gets through on the other,
// blended over a few degrees of latitude as the rings have some thickness), has a floor on its cosine to the ring plane for
// the same reason, is dropped smoothly when under the horizon of the point or inside the planet's shadow, and reaches the
// point as cos(point) cos(ring) / d^2. c, sn: cosine and sine of the point's azimuth in the ring plane.
fn ringElem(n: vec3f, s: vec3f, ex: vec3f, ey: vec3f, lq: vec3f, l: vec3f, r: f32, ca: f32, sa: f32) -> f32 {
  let q = (ex * ca + ey * sa) * r;
  let v = q - n; let d2 = dot(v, v); let vh = v * inverseSqrt(d2);
  let vs = dot(vh, s);
  let cn = smoothstep(0.0, 0.15, dot(n, vh));
  let cx = cross(q, lq);
  let sd2 = dot(cx, cx) / dot(lq, lq);
  let facing = select(0.0, 1.0, dot(q, l) < 0.0);
  return cn * sqrt(vs * vs + 0.0064) / d2 * (1.0 - facing * (1.0 - smoothstep(0.64, 1.44, sd2)));
}
fn ringBand(n: vec3f, s: vec3f, ex: vec3f, ey: vec3f, l: vec3f, lq: vec3f, c: f32, sn: f32, r: f32, dr: f32, op: f32, cb: f32, w: f32, sunF: f32) -> f32 {
  let lum = 2.0 * cb * mix((0.06 + 1.1 * op * (1.0 - op)) * sunF, op * sunF, w);
  // angular intervals 0.4 0.8 1.94 (summing to pi) either side of the meridian, sampled near their middles
  var acc = 0.0;
  acc += 0.4 * (ringElem(n, s, ex, ey, lq, l, r, c * 0.98007 - sn * 0.19867, sn * 0.98007 + c * 0.19867) + ringElem(n, s, ex, ey, lq, l, r, c * 0.98007 + sn * 0.19867, sn * 0.98007 - c * 0.19867));
  acc += 0.8 * (ringElem(n, s, ex, ey, lq, l, r, c * 0.69671 - sn * 0.71736, sn * 0.69671 + c * 0.71736) + ringElem(n, s, ex, ey, lq, l, r, c * 0.69671 + sn * 0.71736, sn * 0.69671 - c * 0.71736));
  acc += 1.94 * (ringElem(n, s, ex, ey, lq, l, r, -c * 0.56399 - sn * 0.82578, -sn * 0.56399 + c * 0.82578) + ringElem(n, s, ex, ey, lq, l, r, -c * 0.56399 + sn * 0.82578, -sn * 0.56399 - c * 0.82578));
  return acc * lum * r * dr / 3.14159265;
}
fn ringshine(n: vec3f, l: vec3f, s: vec3f) -> f32 {
  let ls = dot(l, s);
  let w = smoothstep(-0.12, 0.12, dot(n, s) * sign(ls));
  let sunF = 0.25 + 0.75 * abs(ls);
  let k = 1.0 / 0.902 - 1.0; let lq = l + s * (k * ls);
  let ex = normalize(cross(s, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(s.x) > 0.9)));
  let ey = cross(s, ex);
  let pc = vec2f(dot(n, ex), dot(n, ey)); let pn = pc * inverseSqrt(max(dot(pc, pc), 1e-8));
  let u = 1.0 / 58232.0;
  var e = ringBand(n, s, ex, ey, l, lq, pn.x, pn.y, 104800.0 * u, 25600.0 * u, 0.9, 0.52, w, sunF);
  e += ringBand(n, s, ex, ey, l, lq, pn.x, pn.y, 129500.0 * u, 14600.0 * u, 0.6, 0.5, w, sunF);
  return e;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  var out = vec3f(0.0);
  var alpha = 0.0;
  let kind = i.c.w;
  if (i.psf.x > 0.0) {
    // a ball of the disc's radius with a soft skirt (sigma); at radius 0 it is the plain Gaussian point
    let rho = length(i.uv); let rr0 = i.col.a;
    let skirt = max(rho - rr0, 0.0) / i.psf.y;
    // the glow is round, dimmed by the lit fraction; its colour and brightness converge on the lit disc's own, then it is gone
    let tq = rr0 / G.pxScale;
    let gout = 1.0 - smoothstep(${END0}, ${END1}, tq);
    let frac = 0.5 + 0.5 * dot(i.sun.xyz, -normalize(i.c.xyz));
    let farC = i.col.rgb / max(max(i.col.r, i.col.g), i.col.b) * i.psf.x;
    let nearC = min(i.col.rgb * 0.3 * (0.25 + 0.75 * frac), farC);
    // added over the disc (the disc is drawn at its own brightness, the glow's full round profile on top): the centre is never darker than its surroundings
    out += mix(farC, nearC, smoothstep(${NEAR0}, ${NEAR1}, tq)) * gout * exp(-0.5 * skirt * skirt);
  }
  if (i.psf.w > 0.0) {
    let ndc = (i.pos.xy / G.viewport * 2.0 - 1.0) * vec2f(1.0, -1.0);
    let d = normalize(G.right * ndc.x * G.aspect / G.focal + G.up * ndc.y / G.focal + G.fwd);
    let c = i.c.xyz;
    let b = dot(c, d);
    let p = c - d * b;                               // from the ray's closest point to the centre
    let p2 = dot(p, p);
    let l = i.sun.xyz;
    var body = vec3f(0.0); var cover = 0.0;
    if (p2 < 1.0 && b > 0.0) {
      let h = sqrt(1.0 - p2);
      let n = -p - d * h;                            // surface normal at the near hit
      let mu = max(dot(n, -d), 0.0);
      var lit = dot(n, l);
      if (i.psf.z > 0.0) {
        // the rings' shadow: follow the ray to the Sun from this point up to the ring plane, read the same profile there
        let lp = dot(l, i.ring.xyz);
        if (abs(lp) > 0.02) {
          let ts = -dot(n, i.ring.xyz) / lp;
          let rr = length(n + l * ts);
          let fwS = 2.0 / (G.focal * G.viewport.y) * length(c) / max(abs(lp), 0.1);
          if (ts > 0.0 && rr > i.ring.w && rr < i.psf.z) { lit *= 1.0 - 0.96 * ringProf(rr, fwS).a; }
        }
      }
      // into the body's own turning frame (north pole, prime meridian), then longitude and latitude on its map
      let pole = i.ring.xyz;
      let ex = normalize(select(vec3f(-pole.y, pole.x, 0.0), vec3f(0.0, 1.0, 0.0), abs(pole.z) > 0.99999));
      let ey = cross(pole, ex);
      let cs = cos(i.sun.w); let sn = sin(i.sun.w);
      let nx = dot(n, ex); let ny = dot(n, ey);
      let e = vec3f(nx * cs + ny * sn, ny * cs - nx * sn, dot(n, pole));
      let uv = vec2f(fract(atan2(e.y, e.x) / 6.2831853 + 0.5), 0.5 - asin(clamp(e.z, -1.0, 1.0)) / 3.1415927);
      // the wrap in longitude would make the derivative jump: give the gradients explicitly from the pixel size
      let px = 1.0 / max(i.col.a * 3.14159, 1.0);
      let t = textureSampleGrad(earthTex, earthSmp, uv, vec2f(px * 0.5, 0.0), vec2f(0.0, px)).rgb;
      // the maps run out of detail up close: a little grain keeps them from looking smeared
      let near = smoothstep(120.0, 900.0, i.col.a);
      if (kind == 2.0) {
        // the Sun: limb-darkened and far above white, so the bloom gives it its glare
        body = i.col.rgb * (0.4 + 0.6 * mu) * mix(vec3f(1.0, 0.55, 0.25), vec3f(1.0), mu) * 14.0;
      } else if (kind == 1.0) {
        // Weather: the Blue Marble is a cloud-free mosaic, so the clouds are a model. Fractal noise on the sphere,
        // swirled, and thickest along the equator and the two storm belts.
        exactNoise = i.col.a > 500.0;                    // only from close in, where the planet is wide on screen
        var cp = e * 2.6; cp += (vec3f(vnoiseP(cp * 0.9 + 4.0), vnoiseP(cp.yzx * 0.9 + 9.0), vnoiseP(cp.zxy * 0.9)) - 0.5) * 1.6;
        let cf = vnoiseP(cp) * 0.36 + vnoiseP(cp * 2.3 + 7.1) * 0.28 + vnoiseP(cp * 5.3 + 2.9) * 0.21 + (vnoiseP(cp * 12.1 + 5.5) * 0.15 - 0.075) * smoothstep(8.0, 60.0, i.col.a) + 0.075;
        let belt = 0.05 * cos(e.z * 10.5) - 0.07 * smoothstep(0.1, 0.45, abs(abs(e.z) - 0.42)) + 0.05;
        // fine structure once the clouds are close enough to show it
        let fine = (vnoiseP(cp * 27.0 + 1.7) - 0.5) * 0.10 + (vnoiseP(cp * 61.0 + 8.3) - 0.5) * 0.07;
        let cover = smoothstep(0.55, 0.66, cf + belt + fine * near) * 0.92;
        // the same field a little way toward the Sun: where it is cloudy there, this ground is in shadow
        let cps = cp + l * 0.035;
        let shade = smoothstep(0.55, 0.66, vnoiseP(cps) * 0.36 + vnoiseP(cps * 2.3 + 7.1) * 0.28 + vnoiseP(cps * 5.3 + 2.9) * 0.21 + 0.075 + belt) * near;
        let day = smoothstep(-0.08, 0.22, lit);
        let water = smoothstep(0.03, 0.12, t.b - max(t.r, t.g)) * (1.0 - cover);
        let hv = normalize(l - d);
        let glint = (pow(max(dot(n, hv), 0.0), 220.0) * 2.2 + pow(max(dot(n, hv), 0.0), 24.0) * 0.22) * water;
        // air: bluish scattering over everything, thickening toward the limb and warming at the terminator
        let air = pow(1.0 - mu, 4.0);
        // (the warm band is a few degrees wide, as the real terminator's is: the Sun is within about 6 degrees of the horizon)
        let sky = mix(vec3f(0.25, 0.48, 1.0), vec3f(1.0, 0.52, 0.26), smoothstep(0.11, -0.03, lit) * smoothstep(-0.2, 0.0, lit));
        // seen against the light (the Sun beyond the limb) the air scatters far more of it forward; never on the day side
        let fwd = 1.0 + 3.0 * pow(max(dot(d, l), 0.0), 12.0) * smoothstep(0.35, 0.1, lit);
        // the map runs out of detail up close: a little grain in the land keeps it from looking smeared
        let eg = 1.0 + (vnoise(e * 310.0) - 0.5) * 0.22 * near * (1.0 - water);
        let ground = mix(t * 1.12 * eg * (1.0 - 0.45 * shade), vec3f(0.93, 0.95, 1.0) * (0.86 + 0.28 * vnoise(cp * 14.0 + 3.0)), cover);
        body = (ground * max(lit, 0.0) + vec3f(1.0, 0.95, 0.85) * glint) * day;
        body = mix(body, sky * max(lit, 0.0) * 0.9, 0.09) + sky * air * 0.55 * smoothstep(-0.12, 0.15, lit) * fwd;
        if (lit < 0.1) {
          // The night side. City lights from NASA's Black Marble, coming on through dusk (the Sun about 6 degrees down)
          // and hidden under cloud; up close a little grain, as on the day side, since a texel is 11 km of ground.
          // The cloud deck by starlight and airglow, very faint, so the globe is not a hole in the sky. The airglow layer
          // itself, seen from above: thin, and brighter toward the limb where the line of sight runs along it.
          let dusk = smoothstep(0.06, -0.1, lit);
          let city = textureSampleGrad(nightTex, earthSmp, uv, vec2f(px * 0.5, 0.0), vec2f(0.0, px)).r;
          let lamp = vec3f(1.0, 0.76, 0.44) * city * ${CITY} * (1.0 - 0.85 * cover) * (1.0 + (vnoise(e * 2300.0) - 0.4) * 1.2 * near);
          let deck = vec3f(0.6, 0.72, 1.0) * ${NIGHT_CLOUD} * cover * (0.75 + 0.5 * vnoise(cp * 14.0 + 3.0));
          let glow = vec3f(0.4, 0.8, 0.35) * ${AIRGLOW * 0.02} / (mu + 0.15);
          body += (lamp + deck + glow) * dusk;
        }
      } else if (i.mp.x > 0.5) {
        // a mapped body. The maps are pictures exposed for the page, so each is scaled to its body's brightness.
        let grain = 1.0 + ((vnoise(e * 310.0) - 0.5) * 0.2 + (vnoise(e * 1270.0) - 0.5) * 0.12) * near;
        if (kind == 3.0) {
          // cloud tops: darkening toward the limb, and a soft terminator
          body = t * 1.9 * smoothstep(-0.06, 0.5, lit) * max(lit, 0.0) * (0.3 + 0.7 * mu);
        } else if (kind == 4.0) {
          // airless dust throws light back the way it came: lit almost flat to the limb, as the full Moon is
          body = t * grain * 0.95 * smoothstep(0.0, 0.07, lit) * (0.35 + 0.65 * max(lit, 0.0) / (max(lit, 0.0) + mu + 0.02) * 2.0) * (0.85 + 0.15 * mu);
        } else if (kind == 5.0) {
          // Venus in visible light: a nearly featureless pale cloud deck. The map's dark streaks are far stronger than the
          // eye or a camera sees (the bold Y and C shapes are ultraviolet), so keep only a faint, broad tonal variation of
          // it: its brightness pulled most of the way to the mean, its colour replaced by a flat pale yellow-white.
          let vl = dot(t, vec3f(0.3, 0.59, 0.11)) / 0.6;
          let pale = vec3f(1.0, 0.88, 0.6) * 1.05 * (1.0 + (vl - 1.0) * 0.35);
          body = pale * max(lit, 0.0) * (0.45 + 0.55 * mu);
        } else {
          body = t * grain * 1.7 * max(lit, 0.0) * (0.45 + 0.55 * mu);
        }
      } else {
        var alb = i.col.rgb;
        if (kind == 3.0) {
          // gas giants: latitude bands about the spin axis (a stand-in until the map arrives)
          let lat = dot(n, i.ring.xyz);
          alb *= 1.0 + 0.16 * sin(lat * 23.0 + 2.0 * sin(lat * 7.0)) + 0.08 * sin(lat * 61.0);
        }
        body = alb * 2.4 * max(lit, 0.0) * (0.35 + 0.65 * mu);      // a little limb darkening
        if (kind == 4.0) {
          // the Moon: dark seas and a rough, cratered look (a stand-in until the map arrives), lit flat to the limb as
          // the full Moon is
          let sea = smoothstep(0.43, 0.57, vnoise(n * 2.3 + 11.0) * 0.6 + vnoise(n * 5.1 + 3.0) * 0.4);
          let rough = (0.86 + 0.28 * vnoise(n * 23.0)) * (0.92 + 0.16 * vnoise(n * 71.0));
          body = i.col.rgb * mix(0.5, 1.0, sea) * rough * 1.5 * max(lit, 0.0) * (0.8 + 0.2 * mu);
        }
      }
      // ringshine on the dark side of a ringed planet, tinted by its own surface; gone where the Sun lights the ground
      if (i.psf.z > 0.0 && lit < 0.12) {
        let rs = ringshine(n, l, i.ring.xyz) * (1.0 - smoothstep(-0.05, 0.12, lit));
        body += select(i.col.rgb * 1.7, t * 1.9, i.mp.x > 0.5) * rs * (0.3 + 0.7 * mu);
      }
      // soften the limb over a pixel, so that a small disc is round and not a few square steps
      let ew = max(0.5, 1.7 * i.psf.y); cover = smoothstep(-ew, ew, (1.0 - sqrt(p2)) * i.col.a); body *= cover;
    } else if (kind == 1.0 && b > 0.0) {
      // glow of the atmosphere just outside the limb (scale height stretched so it is a visible thread)
      let hgt = sqrt(p2) - 1.0;
      if (hgt < 0.16) {
        let nl = dot(normalize(-p), l);
        // What sunlight reaches the air on this line of sight. Past the terminator it has first grazed the Earth, at a
        // height g above the ground: below zero the air is in the Earth's shadow, just above it the light has come
        // through the thick low air and is red, higher it is white. So the lit rim thins, lifts off the limb and
        // reddens toward the night, and is gone about 18 degrees past the terminator, as twilight is.
        let sn = min(nl, 0.0);
        let g = (1.0 + hgt) * sqrt(1.0 - sn * sn) - 1.0;
        let tau = exp(-max(g, 0.0) / 0.012) * smoothstep(0.12, -0.02, nl);
        let sunT = exp(-vec3f(0.7, 1.8, 4.4) * tau) * smoothstep(-0.004, 0.006, g + max(nl, 0.0));
        // looking toward the Sun the air (and the haze in it, which is white) scatters far more light forward
        let fsc = 3.0 * pow(max(dot(d, l), 0.0), 12.0) * smoothstep(0.35, 0.1, nl);
        body = (vec3f(0.35, 0.6, 1.0) * exp(-hgt / 0.0045) * 0.9 + vec3f(0.2, 0.4, 1.0) * exp(-hgt / 0.016) * 0.3) * (1.0 + fsc) * sunT + vec3f(0.5) * exp(-hgt / 0.007) * fsc * sunT;
        // airglow: a thin shell about 95 km up, seen edge-on as a faint green line above the night limb
        let ag = hgt - 0.015;
        body += vec3f(0.4, 0.8, 0.35) * ${AIRGLOW} * exp(-abs(ag) / select(0.005, 0.0025, ag > 0.0)) * smoothstep(0.15, -0.1, nl);
      }
    } else if (kind == 2.0 && b > 0.0) {
      let hgt = sqrt(p2) - 1.0;
      body = i.col.rgb * (0.9 * exp(-hgt / 0.06) + 0.12 / (1.0 + hgt * hgt * 6.0)) * 1.5;   // inner corona
    }
    if (i.psf.z > 0.0) {
      // rings: where the ray meets the ring plane, in front of the planet or beside it
      let pole = i.ring.xyz;
      let dn = dot(d, pole);
      if (abs(dn) > 1e-5) {
        // (the plane's offset comes from the CPU in double precision: metres from the plane, single precision in body radii
        // would not know which side of it the camera is on)
        let t = i.mp.y / dn;
        let hit = d * t - c; let rr = length(hit);
        let front = t > 0.0 && (cover == 0.0 || t < b - sqrt(max(1.0 - p2, 0.0)));
        let fw = t * 2.0 / (G.focal * G.viewport.y) / max(abs(dn), 0.05);
        // the inner and outer edges fade over a pixel, so they are smooth and not a row of steps
        let edge = clamp((rr - i.ring.w) / fw + 0.5, 0.0, 1.0) * clamp((i.psf.z - rr) / fw + 0.5, 0.0, 1.0);
        if (front && edge > 0.0) {
          var pr = ringProf(rr, fw); pr.a *= edge;
          // between the broad bands and the chunks: grain at kilometre to hundred-metre scale, handed over to the chunks as they come in
          var gw = 1.0;
          if (i.mp.z > 0.0) { gw = smoothstep(0.1, 0.8, t * ${R_KM * 1000}.0 / (11.9 * (i.mp.z - 2.0))); }
          // under about fifty metres a pixel, hit in single precision is too coarse to place the finest grain: work from the camera's foot
          var gr = 0.0;
          if (fw * 58232.0 < 0.05 && i.fb.x != 0.0) {
            let ax = normalize(cross(pole, select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(pole.z) > 0.9))); let ay = cross(pole, ax);
            let dl = d * t * 58232.0;
            let da = vec2f(dot(dl, ax), dot(dl, ay));
            let fv = vec2f(i.fa.x * ${GRAIN_BASE}.0 + i.fa.y, i.fa.z * ${GRAIN_BASE}.0 + i.fa.w);
            let rho = i.fb.x * ${GRAIN_BASE}.0 + i.fb.y;
            let aa = dot(da, fv) / rho; let bb = da.x * fv.y / rho - da.y * fv.x / rho;
            let rp = rho + aa;
            let dr = aa + bb * bb / (rp + sqrt(rp * rp + bb * bb));
            gr = ringGrainL(i.fb.x, i.fb.y + dr, vec2f(i.fa.x, i.fa.z), vec2f(i.fa.y + da.x, i.fa.w + da.y), fw * 58232.0 * 2.0);
          } else { gr = ringGrain(hit, pole, fw); }
          let grain = gr * gw * smoothstep(0.08, 0.35, pr.a);
          pr.a = clamp(pr.a * (1.0 + 0.4 * grain), 0.0, 1.0); pr.rgb *= 1.0 + 0.5 * grain;
          // close by, part of the ring is drawn as chunks of ice (rings.js): the sheet keeps the opacity they have not taken
          var al = pr.a; var deep = 1.0;
          if (i.mp.z > 0.0) { let tp = ringChunkT(al, t * ${R_KM * 1000}.0, i.mp.z); al = ringThin(ringResidual(al, tp), tp); deep = ringDeep(tp); }
          // opacity grows as the ray crosses the ring more obliquely: 1 - exp(-tau / cos), so a slanted view of the A ring
          // hides more of the sky behind it. Shadow takes away the ring's light below, never its opacity.
          let dens = 1.0 - pow(1.0 - min(al, 0.999), 1.0 / max(abs(dn), 0.18));
          // the planet's shadow, soft-edged (ringShade)
          let shade = ringShade(hit, l, pole, fw);
          // lit from the camera's side: reflection. From the far side: only light that gets through, so the thin rings
          // glow and the dense B ring goes dark
          let ls = dot(l, pole); let cs = dot(-d, pole);
          let same = ls * cs > 0.0;
          let refl = 0.25 + 0.75 * abs(ls);
          let trans = (0.06 + 1.1 * pr.a * (1.0 - pr.a)) * (0.25 + 0.75 * abs(ls));
          // In the planet's shadow the ring is not black: sunlight bent and scattered through the planet's limb, the
          // night side glowing in ringshine and the sunlit rest of the rings all reach it. Together that is of the order
          // of a hundredth of full sunlight; it is drawn at ${SHADOW_FLOOR} of the lit face so that a phone screen shows it.
          let rc = pr.rgb * 2.0 * (select(trans, refl, same) * shade + ${SHADOW_FLOOR} * refl * (1.0 - shade)) * deep;
          body = mix(body, rc, dens); cover = max(cover, dens);
        }
      }
    }
    // premultiplied: solid parts replace what is behind them, glows add
    out += body * i.psf.w;
    alpha = cover * i.psf.w;
  }
  return vec4f(out, alpha);
}`;
const COPY = /*wgsl*/`
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO { var o: VO; let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o; }`;
const MIP = COPY + /*wgsl*/`
@fragment fn fs(i: VO) -> @location(0) vec4f { return textureSampleLevel(src, smp, i.uv, 0.0); }`;
// The lights alone, from NASA's Black Marble picture: that is a colour composite, the lights laid over a dim blue
// rendering of the land, sea and ice by moonlight. A lamp is at least as red as it is blue; the base is always bluer
// than red and never brighter than 0.06 in blue. So red, less the blue up to that cap, leaves the lamps and nothing of
// the base (measured on the 2016 map: zero over the ice caps, the Sahara and the open ocean).
const LIGHTS = COPY + /*wgsl*/`
@fragment fn fs(i: VO) -> @location(0) vec4f { let c = textureSampleLevel(src, smp, i.uv, 0.0).rgb; return vec4f(max(c.r - min(0.8 * c.b, 0.06), 0.0), 0.0, 0.0, 1.0); }`;

export function initBodies(gpu, globalsBuf, base, jd, noise, texWidth = 0, level = 0) {
  const { device, queue } = gpu;
  const BODY = [SUN, ...PLANETS, MOON], NB = BODY.length, F = 28, EARTH = 3, LUNA = NB - 1;
  // heliocentric positions, and which way each body faces (north pole and prime meridian angle), for a date
  const pos = new Float64Array(NB * 3), radius = new Float64Array(NB), tmp = new Float64Array(4);
  const frame = new Float64Array(NB * 4); frame[2] = 1;
  radius[0] = SUN.radius * KM_PC; PLANETS.forEach((p, i) => { radius[i + 1] = p.radius * KM_PC; }); radius[LUNA] = MOON.radius * KM_PC;
  function place(t) {
    for (let i = 0; i < PLANETS.length; i++) { planetPos(i, t, tmp); pos[(i + 1) * 3] = tmp[0]; pos[(i + 1) * 3 + 1] = tmp[1]; pos[(i + 1) * 3 + 2] = tmp[2]; }
    moonPos(t, tmp); for (let a = 0; a < 3; a++) pos[LUNA * 3 + a] = pos[EARTH * 3 + a] + tmp[a];   // the Moon, around the Earth
    for (let i = 1; i < NB; i++) { bodyFrame(BODY[i].name, t, tmp); frame[i * 4] = tmp[0]; frame[i * 4 + 1] = tmp[1]; frame[i * 4 + 2] = tmp[2]; frame[i * 4 + 3] = tmp[3]; }
  }
  place(jd);
  // Move everything to another date. A camera close to a body is carried along with it (not turned with it), so
  // that running the clock fast shows the planet spin and its moon go round instead of leaving it behind.
  function setTime(t) {
    // which body, if any, the camera is beside now (it may have been moved since the last update())
    let i = -1, best = Infinity;
    for (let k = 1; k < NB; k++) { const alt = Math.hypot(pos[k * 3] - cam.p[0], pos[k * 3 + 1] - cam.p[1], pos[k * 3 + 2] - cam.p[2]) - radius[k]; if (alt < best) { best = alt; i = k; } }
    const ride = i > 0 && best < radius[i] * 300, ox = pos[i * 3], oy = pos[i * 3 + 1], oz = pos[i * 3 + 2];
    place(t);
    if (ride) { cam.p[0] += pos[i * 3] - ox; cam.p[1] += pos[i * 3 + 1] - oy; cam.p[2] += pos[i * 3 + 2] - oz; }
  }
  const names = BODY.map((p) => p.name);

  const module = device.createShaderModule({ code: shader(level) });
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } }, { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: {} }] });
  const attrs = [0, 1, 2, 3, 4, 5, 6].map((k) => ({ shaderLocation: k, offset: k * 16, format: 'float32x4' }));
  // bodies are opaque where they are solid: they hide the stars behind them
  const pipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: F * 4, stepMode: 'instance', attributes: attrs }] },
    fragment: { module, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] },
    primitive: { topology: 'triangle-strip' },
  });
  const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'clamp-to-edge' });
  // Every body has a map. Until one arrives (or if it never does) the body is drawn from its stand-in pattern,
  // the Earth as a plain blue ball. The Earth's comes with the page; the others are fetched on the way to them.
  const blank = device.createTexture({ size: [1, 1], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  queue.writeTexture({ texture: blank }, new Uint8Array([28, 60, 120, 255]), {}, [1, 1]);
  const dark = device.createTexture({ size: [1, 1], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  queue.writeTexture({ texture: dark }, new Uint8Array([0]), {}, [1, 1]);
  const mkBind = (tex, lights = dark) => device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: globalsBuf } }, { binding: 1, resource: tex.createView() }, { binding: 2, resource: smp }, { binding: 3, resource: noise.view }, { binding: 4, resource: noise.sampler }, { binding: 5, resource: lights.createView() }] });
  const blankBind = mkBind(blank);
  const binds = new Array(NB).fill(blankBind), mapped = new Uint8Array(NB), asked = new Uint8Array(NB);
  const quad = (code, format) => { const m = device.createShaderModule({ code }); return device.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'vs' }, fragment: { module: m, entryPoint: 'fs', targets: [{ format }] } }); };
  const mp = quad(MIP, 'rgba8unorm-srgb');
  const ms = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  // one pass from a texture view into another: a mip level from the one above, or the lights out of their picture
  const blit = (enc, pipe, from, to) => {
    const p = enc.beginRenderPass({ colorAttachments: [{ view: to, loadOp: 'clear', storeOp: 'store' }] });
    p.setPipeline(pipe); p.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: from }, { binding: 1, resource: ms }] }));
    p.draw(3); p.end();
  };
  const mipView = (t, l) => t.createView({ baseMipLevel: l, mipLevelCount: 1 });
  let earthMap = blank, earthLights = dark, lightsAsked = false;
  function loadMap(i) {
    asked[i] = 1;
    const url = base + (i === EARTH ? 'earth.jpg' : 'maps/' + BODY[i].name.toLowerCase() + '.jpg');
    const fit = i === EARTH && texWidth ? { resizeWidth: texWidth, resizeHeight: texWidth / 2, resizeQuality: 'high' } : {};
    fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', ...fit })).then((img) => {
      const w = img.width, h = img.height, levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
      const t = device.createTexture({ size: [w, h], mipLevelCount: levels, format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      queue.copyExternalImageToTexture({ source: img }, { texture: t }, [w, h]);
      // mip chain, so the body does not shimmer when it is small
      const enc = device.createCommandEncoder();
      for (let l = 1; l < levels; l++) blit(enc, mp, mipView(t, l - 1), mipView(t, l));
      queue.submit([enc.finish()]);
      if (i === EARTH) earthMap = t;
      binds[i] = i === EARTH ? mkBind(t, earthLights) : mkBind(t); mapped[i] = 1; img.close();
    }).catch(() => {});
  }
  loadMap(EARTH);
  // The Earth's city lights: NASA's Black Marble, fetched once the day map is in and the Earth is near. The picture is
  // decoded (and, as the day map is, brought down to the tier's width), the lights are taken out of it into a
  // one-channel texture with its mip chain, and the picture is let go. Without it the night side simply has no lamps.
  function loadLights() {
    lightsAsked = true;
    const fit = texWidth && texWidth < 3600 ? { resizeWidth: texWidth, resizeHeight: texWidth / 2, resizeQuality: 'high' } : {};
    fetch(base + 'earth-night.jpg').then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', ...fit })).then((img) => {
      const w = img.width, h = img.height, levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
      const pic = device.createTexture({ size: [w, h], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      queue.copyExternalImageToTexture({ source: img }, { texture: pic }, [w, h]);
      const t = device.createTexture({ size: [w, h], mipLevelCount: levels, format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
      const enc = device.createCommandEncoder();
      blit(enc, quad(LIGHTS, 'r8unorm'), pic.createView(), mipView(t, 0));
      const np = quad(MIP, 'r8unorm');
      for (let l = 1; l < levels; l++) blit(enc, np, mipView(t, l - 1), mipView(t, l));
      queue.submit([enc.finish()]);
      pic.destroy(); img.close();
      earthLights = t; binds[EARTH] = mkBind(earthMap, t);
    }).catch(() => {});
  }

  const out = new Float32Array(NB * F), buf = device.createBuffer({ size: out.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const order = new Int32Array(NB), dist = new Float64Array(NB), slot = new Int32Array(NB);
  // nearest body: altitude above its surface (pc), for the flight model and the HUD
  // ring: what the flight eases in to near a ring (pc): the distance to the ring material when that is close, never
  // below a floor, and Infinity away from the rings; ringAlt: the plain distance to the ring material, for the HUD
  // sun: how much of the Sun's disc the camera can see past the planets and the Moon (1: all of it, 0: none), for the exposure
  const near = { id: -1, alt: Infinity, dist: Infinity, ring: Infinity, ringAlt: Infinity, sun: 1 };
  let live = 0;
  // the rings seen from close by: chunks of ice (rings.js)
  const chunks = initRingParticles(gpu, globalsBuf, level), relKm = new Float64Array(3), poleV = new Float64Array(3), sunV = new Float64Array(3);
  let chunky = false;

  function sunSeen() {
    let seen = 1; const sd = dist[0];
    for (let i = 1; i < NB && sd > 0; i++) {
      const d = dist[i]; if (d >= sd || d > 0.02) continue;
      const c = ((pos[i * 3] - cam.p[0]) * (pos[0] - cam.p[0]) + (pos[i * 3 + 1] - cam.p[1]) * (pos[1] - cam.p[1]) + (pos[i * 3 + 2] - cam.p[2]) * (pos[2] - cam.p[2])) / (d * sd);
      seen = Math.min(seen, sunShows(Math.acos(Math.max(-1, Math.min(1, c))), Math.asin(Math.min(1, radius[i] / d)), Math.asin(Math.min(1, radius[0] / sd))));
    }
    return seen;
  }
  function update() {
    near.alt = Infinity; near.id = -1; near.ring = near.ringAlt = Infinity; chunky = false;
    for (let i = 0; i < NB; i++) {
      const dx = pos[i * 3] - cam.p[0], dy = pos[i * 3 + 1] - cam.p[1], dz = pos[i * 3 + 2] - cam.p[2];
      dist[i] = Math.sqrt(dx * dx + dy * dy + dz * dz); order[i] = i;
      if (dist[i] - radius[i] < near.alt) { near.alt = dist[i] - radius[i]; near.id = i; near.dist = dist[i]; }
    }
    // never inside a body: hold the camera just above the surface
    if (near.id >= 0 && near.alt < radius[near.id] * 0.004) {
      const i = near.id, k = radius[i] * 1.004 / Math.max(dist[i], 1e-30);
      for (let a = 0; a < 3; a++) cam.p[a] = pos[i * 3 + a] + (cam.p[a] - pos[i * 3 + a]) * k;
      dist[i] = radius[i] * 1.004; near.alt = radius[i] * 0.004;
    }
    near.sun = sunSeen();
    // far to near, so a nearer body covers a farther one (insertion sort: nine items, already nearly ordered)
    for (let a = 1; a < NB; a++) { const v = order[a]; let b = a - 1; while (b >= 0 && dist[order[b]] < dist[v]) { order[b + 1] = order[b]; b--; } order[b + 1] = v; }
    live = 0;
    for (let k = 0; k < NB; k++) {
      const i = order[k], R = radius[i], o = live * F, d = dist[i];
      if (d > 0.02) continue;                                            // beyond a few thousand AU the catalogue Sun is all there is
      if (i > 0 && !asked[i] && d < R * 1500) loadMap(i);                // about a pixel across: time to fetch its face
      if (i === EARTH && !lightsAsked && mapped[i] && d < R * 300) loadLights();
      out[o] = (pos[i * 3] - cam.p[0]) / R; out[o + 1] = (pos[i * 3 + 1] - cam.p[1]) / R; out[o + 2] = (pos[i * 3 + 2] - cam.p[2]) / R;
      const P = BODY[i];
      out[o + 3] = i === 0 ? 2 : i === EARTH ? 1 : i >= 5 && i <= 8 ? 3 : i === LUNA ? 4 : i === 2 ? 5 : 0;
      out[o + 4] = P.color[0]; out[o + 5] = P.color[1]; out[o + 6] = P.color[2]; out[o + 7] = 0;
      const ds = Math.hypot(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]) || 1;
      const lx = -pos[i * 3] / ds, ly = -pos[i * 3 + 1] / ds, lz = -pos[i * 3 + 2] / ds;
      out[o + 8] = lx; out[o + 9] = ly; out[o + 10] = lz; out[o + 11] = frame[i * 4 + 3];
      out[o + 12] = frame[i * 4]; out[o + 13] = frame[i * 4 + 1]; out[o + 14] = frame[i * 4 + 2]; out[o + 15] = P.ring ? P.ring.inner / P.radius : 0;
      // reflected sunlight as a point: phase angle between the Sun and the camera, seen from the planet
      let lum = 0;
      if (i > 0) {
        const cosA = -((pos[i * 3] - cam.p[0]) * lx + (pos[i * 3 + 1] - cam.p[1]) * ly + (pos[i * 3 + 2] - cam.p[2]) * lz) / Math.max(d, 1e-30);
        const al = Math.acos(Math.max(-1, Math.min(1, cosA))), phase = (Math.sin(al) + (Math.PI - al) * Math.cos(al)) / Math.PI;
        lum = L_SUN * ALBEDO[i - 1] * (R / ds) * (R / ds) * phase / (d * d);
      }
      out[o + 16] = lum; out[o + 17] = P.ring ? P.ring.outer / P.radius : 0; out[o + 18] = mapped[i]; out[o + 19] = 0; out[o + 24] = 0;
      if (P.ring) {
        // where the camera is against the ring plane, in double precision: height above it, distance from the axis
        let h = 0;
        for (let a = 0; a < 3; a++) { relKm[a] = (cam.p[a] - pos[i * 3 + a]) / KM_PC; poleV[a] = frame[i * 4 + a]; h += relKm[a] * poleV[a]; }
        sunV[0] = lx; sunV[1] = ly; sunV[2] = lz;
        const rho = Math.sqrt(Math.max(d / KM_PC * (d / KM_PC) - h * h, 0));
        const rd = ringDistance(rho, h, P.ring.inner, P.ring.outer);
        near.ringAlt = rd * KM_PC; near.ring = Math.max(ringContext(rd, P.ring.outer), FLIGHT_FLOOR_M * 1e-3) * KM_PC;
        out[o + 19] = -h / P.radius;
        // the camera's foot on the ring plane in the shader's two axes, as whole grain bases and a remainder (ringGrainL)
        const px = poleV[0], py = poleV[1], pz = poleV[2], sx = Math.abs(pz) > 0.9 ? 1 : 0, sz = sx ? 0 : 1;
        let ax = py * sz - pz * 0, ay = pz * sx - px * sz, az = px * 0 - py * sx; const an = Math.hypot(ax, ay, az) || 1; ax /= an; ay /= an; az /= an;
        const bx = py * az - pz * ay, by = pz * ax - px * az, bz = px * ay - py * ax;
        const fx = relKm[0] * ax + relKm[1] * ay + relKm[2] * az, fy = relKm[0] * bx + relKm[1] * by + relKm[2] * bz;
        const base = (v) => Math.round(v / GRAIN_BASE);
        out[o + 20] = base(fx); out[o + 21] = fx - base(fx) * GRAIN_BASE; out[o + 22] = base(fy); out[o + 23] = fy - base(fy) * GRAIN_BASE;
        const rh = Math.hypot(fx, fy); out[o + 24] = base(rh) || 1e-30; out[o + 25] = rh - base(rh) * GRAIN_BASE;
        out[o + 7] = chunks.update(relKm, poleV, sunV, P.ring.inner, P.ring.outer);
        chunky = out[o + 7] > 0;
      }
      slot[live] = i;
      live++;
    }
    if (live) queue.writeBuffer(buf, 0, out, 0, live * F);
  }
  // is a point (camera-relative, pc) hidden behind the nearest body? Used to drop labels of things below the horizon.
  function hides(dx, dy, dz) {
    const i = near.id; if (i < 0 || near.alt > radius[i] * 60) return false;
    const cx = pos[i * 3] - cam.p[0], cy = pos[i * 3 + 1] - cam.p[1], cz = pos[i * 3 + 2] - cam.p[2];
    const d2 = dx * dx + dy * dy + dz * dz, t = (cx * dx + cy * dy + cz * dz) / d2;
    if (t <= 0 || t >= 1) return false;
    const ex = cx - dx * t, ey = cy - dy * t, ez = cz - dz * t;
    return ex * ex + ey * ey + ez * ez < radius[i] * radius[i];
  }
  function draw(pass) {
    if (!live) return;
    pass.setPipeline(pipeline); pass.setVertexBuffer(0, buf);
    for (let k = 0; k < live; k++) { pass.setBindGroup(0, binds[slot[k]]); pass.draw(4, 1, 0, k); }
    if (chunky) chunks.draw(pass);   // always nearer than any body: they are only drawn within a few kilometres
  }

  // Where the flight begins: a few hundred kilometres up over whichever well-known stretch of coast is in the
  // best daylight right now, looking across it to the Earth's limb with the Sun off to one side.
  // Returns position, look-at point and up vector.
  const SITES = [[12, 41], [-80, 24], [103, 8], [138, 35], [-5, 36], [33, 26], [78, 18], [-114, 29], [150, -30], [-43, -18], [-70, -42], [22, -30]];   // east longitude, latitude, in order of preference
  function launch(altKm = 2000) {
    const e = EARTH * 3, ex = pos[e], ey = pos[e + 1], ez = pos[e + 2], ds = Math.hypot(ex, ey, ez);
    const u = [-ex / ds, -ey / ds, -ez / ds];                              // to the Sun
    let S = null, best = -2;
    for (const [lon, lat] of SITES) {
      const a = frame[EARTH * 4 + 3] + Math.PI / 2 + lon * Math.PI / 180, b = lat * Math.PI / 180, v = [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)];
      const lit = v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
      // the first site in good daylight wins; failing that, the best lit
      if (best < 0.6 && lit > best) { best = lit; S = v; }
    }
    const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
    const t = unit([S[1] * u[2] - S[2] * u[1], S[2] * u[0] - S[0] * u[2], S[0] * u[1] - S[1] * u[0]]);   // along the ground, square to the Sun
    const ca = Math.cos(0.3), sa = Math.sin(0.3);
    const r = unit([S[0] * ca - t[0] * sa, S[1] * ca - t[1] * sa, S[2] * ca - t[2] * sa]);                // stand back from the site
    const R = radius[EARTH], d = R + altKm * KM_PC;
    const p = [ex + r[0] * d, ey + r[1] * d, ez + r[2] * d];
    const k = S[0] * r[0] + S[1] * r[1] + S[2] * r[2], f = unit([S[0] - r[0] * k, S[1] - r[1] * k, S[2] - r[2] * k]);
    const c = Math.cos(0.4), s = Math.sin(0.4);
    return { p, at: [p[0] + (f[0] * c - r[0] * s) * R, p[1] + (f[1] * c - r[1] * s) * R, p[2] + (f[2] * c - r[2] * s) * R], up: r };
  }
  // The night sky from above the Earth's dark side: looking at whichever showpiece of the sky is highest at local
  // midnight today (Orion, the galactic centre, the Southern Cross or Cygnus), north up
  function night() {
    const e = EARTH * 3, ds = Math.hypot(pos[e], pos[e + 1], pos[e + 2]), away = [pos[e] / ds, pos[e + 1] / ds, pos[e + 2] / ds];
    let v = away, best = -2;
    for (const [ra, dec] of [[84, -2], [266, -29], [187, -60], [305, 40]]) {
      const a = ra * Math.PI / 180, b = dec * Math.PI / 180, c = [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)], k = c[0] * away[0] + c[1] * away[1] + c[2] * away[2];
      if (k > best) { best = k; v = c; }
    }
    const R = radius[EARTH] * 1.6, p = [pos[e] + v[0] * R, pos[e + 1] + v[1] * R, pos[e + 2] + v[2] * R];
    return { p, at: [p[0] + v[0], p[1] + v[1], p[2] + v[2]], up: [0, 0, 1] };
  }
  return { update, draw, near, chunks: () => (chunky ? chunks.drawn() : 0), setTime, launch, night, hides, names, count: NB, pos: (i, a) => pos[i * 3 + a], radius: (i) => radius[i], AU: 1 / PC_AU };
}
