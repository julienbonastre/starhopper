// WebGPU device and small helpers shared by every pass
export const $ = (id) => document.getElementById(id);
export const fail = (m) => { throw new Error(m, { cause: 1 }); }; // cause marks a message shown as it is

export async function initGpu(canvas) {
  if (!navigator.gpu) fail('Starhopper needs WebGPU. Try a current Chrome or Edge.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) fail('No WebGPU adapter found.');
  const hasTS = adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({ requiredFeatures: hasTS ? ['timestamp-query'] : [] });
  device.addEventListener('uncapturederror', (e) => console.error('GPU: ' + e.error.message));
  // ?offscreen renders into a texture instead of the canvas: for headless test rigs that cannot present WebGPU
  const offscreen = new URLSearchParams(location.search).has('offscreen');
  const ctx = offscreen ? null : canvas.getContext('webgpu'), format = offscreen ? 'rgba8unorm' : navigator.gpu.getPreferredCanvasFormat();
  if (ctx) ctx.configure({ device, format, alphaMode: 'opaque' });
  return { adapter, device, ctx, format, hasTS, offscreen, queue: device.queue };
}

export const HDR = 'rgba16float';

// One uniform block shared by all passes. JS writes it through f32/i32 views of the same buffer.
export const GLOBALS = /*wgsl*/`
struct Globals {
  right: vec3f, focal: f32,      // camera basis (world axes) and 1/tan(fov/2)
  up: vec3f, aspect: f32,
  fwd: vec3f, exposure: f32,
  viewport: vec2f, time: f32, pxScale: f32,   // pxScale: device pixels per CSS pixel
  diffuse: f32, proc: f32, pad0: f32, pad1: f32,   // gain for extended light; 1 while procedural fill is shown
  motion: vec3f, pad2: f32,      // how far the camera travelled while the shutter was open (parsecs): streaks the stars
}
@group(0) @binding(0) var<uniform> G: Globals;
// camera-relative parsecs -> clip space (z is unused: nothing here needs a depth buffer)
fn project(rel: vec3f) -> vec4f {
  let v = vec3f(dot(rel, G.right), dot(rel, G.up), dot(rel, G.fwd));
  if (v.z <= 0.0) { return vec4f(0.0, 0.0, 2.0, 1.0); }
  return vec4f(v.x * G.focal / G.aspect / v.z, v.y * G.focal / v.z, 0.5, 1.0);
}
`;
export const GLOBALS_SIZE = 96;

// Per-pass GPU timing: a pair of timestamp queries for each named slot, resolved together and read back a frame or
// two late. slot(i) is a pass's timestampWrites; open(i) and close(i) are for a slot that spans several passes (the
// first and the last). The total runs from the first slot's start to the last one's end, so it includes whatever the
// GPU did in between. Chrome rounds timestamps to 0.1 ms unless its WebGPU developer features are switched on.
export function initTimer(device, names) {
  const n = names.length, set = device.createQuerySet({ type: 'timestamp', count: 2 * n });
  const resolve = device.createBuffer({ size: 16 * n, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size: 16 * n, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const both = names.map((_, i) => ({ querySet: set, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 }));
  const begin = names.map((_, i) => ({ querySet: set, beginningOfPassWriteIndex: 2 * i })), end = names.map((_, i) => ({ querySet: set, endOfPassWriteIndex: 2 * i + 1 }));
  const used = new Uint8Array(n), sent = new Uint8Array(n);
  const t = {
    names, busy: false, ms: new Float64Array(n), last: new Float64Array(n), total: 0, onTotal: null,
    start() { used.fill(0); },
    slot(i) { used[i] = 1; return both[i]; }, drop(i) { used[i] = 0; }, open(i) { used[i] = 1; return begin[i]; }, close(i) { return end[i]; },
    finish(enc) { enc.resolveQuerySet(set, 0, 2 * n, resolve, 0); enc.copyBufferToBuffer(resolve, 0, read, 0, 16 * n); },
    collect() { t.busy = true; sent.set(used); read.mapAsync(GPUMapMode.READ).then(done, fail); },
  };
  const fail = () => { t.busy = false; };
  // nanoseconds, as a double, of query q relative to the first query that was written (64-bit values read as two halves:
  // no BigInt is made)
  const at = (a, q, hi0) => (a[2 * q + 1] - hi0) * 4294967296 + a[2 * q];
  const done = () => {
    const a = new Uint32Array(read.getMappedRange());
    let first = Infinity, lastEnd = -Infinity, hi0 = -1;
    for (let i = 0; i < n; i++) if (sent[i]) { if (hi0 < 0) hi0 = a[4 * i + 1]; const b = at(a, 2 * i, hi0), e = at(a, 2 * i + 1, hi0), ms = (e - b) / 1e6; if (b < first) first = b; if (e > lastEnd) lastEnd = e; t.last[i] = ms > 0 && ms < 500 ? ms : 0; } else t.last[i] = 0;
    read.unmap(); t.busy = false;
    const total = (lastEnd - first) / 1e6;
    if (!(total > 0 && total < 500)) return;
    for (let i = 0; i < n; i++) t.ms[i] += (t.last[i] - t.ms[i]) * 0.1;
    t.total = total; if (t.onTotal) t.onTotal(total);
  };
  return t;
}
