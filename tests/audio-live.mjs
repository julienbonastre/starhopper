// Manual: the real graph in real time under CPU throttling, tapped with an AudioWorklet and scanned for dropouts.
//   node tests/audio-live.mjs [path/to/audio.js] [seconds]
// A worklet on the output posts every 128-frame block to the page; we count blocks against the context's own clock
// (missed render quanta), runs of exact zeros once the fade-in is over, repeated blocks, and clicks (findClicks).
// Under CDP throttling the main thread is slowed, which is the load a phone's busy page puts on the machine; the
// render thread itself is only slowed by a real device, so playbackStats / renderCapacity are printed too.
import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync } from 'node:fs';
const file = process.argv[2] || 'web/src/audio.js', secs = +(process.argv[3] || 20);
const raw = readFileSync(file, 'utf8'), src = /_out = /.test(raw) ? raw : raw + '\nexport const _ctx = () => ctx, _out = () => out;\n';
const srv = http.createServer((q, r) => { if (q.url.startsWith('/audio.js')) { r.setHeader('content-type', 'text/javascript'); r.end(src); } else { r.setHeader('content-type', 'text/html'); r.end('<html></html>'); } }).listen(0);
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
for (const rate of [1, 4, 6]) {
  const p = await b.newPage(); await p.goto('http://localhost:' + srv.address().port + '/');
  const cdp = await p.context().newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const r = await p.evaluate(`(async()=>{
    const A = await import('/audio.js'); A.setSound(true); A.setVolume(0.5); const c = A._ctx();
    const wk = 'registerProcessor("tap", class extends AudioWorkletProcessor { process(i) { const x = i[0][0]; if (x) this.port.postMessage(x.slice()); return true; } });';
    await c.audioWorklet.addModule(URL.createObjectURL(new Blob([wk], { type: 'text/javascript' })));
    const tap = new AudioWorkletNode(c, 'tap', { numberOfOutputs: 0 }); A._out().connect(tap);
    const blocks = []; tap.port.onmessage = (e) => blocks.push(e.data);
    const t0 = performance.now(), c0 = c.currentTime; let i = 0;
    await new Promise((res) => { const f = () => { const ph = i / 60; A.updateSound(Math.abs(Math.sin(ph / 2.5)) * (0.5 + 0.5 * Math.sin(ph * 3.1)), Math.floor(ph / 6) % 5, 0.5); i++; if (performance.now() - t0 < ${secs} * 1000) setTimeout(f, 16); else res(); }; f(); });
    const elapsed = c.currentTime - c0, st = A.audioStats ? A.audioStats() : { underrunEvents: c.playbackStats ? c.playbackStats.underrunEvents : null, underrunMs: c.playbackStats ? Math.round(c.playbackStats.underrunDuration * 1000) : null, baseLatencyMs: c.baseLatency * 1000 };
    const all = new Float32Array(blocks.length * 128); blocks.forEach((b, k) => all.set(b, k * 128));
    return { elapsed, n: blocks.length, all: Array.from(all), st, rate: c.sampleRate };
  })()`);
  const a = Float32Array.from(r.all), skip = 4 * r.rate; let zeroRuns = 0, run = 0, repeats = 0;
  for (let k = skip; k < a.length; k++) { if (a[k] === 0) { run++; if (run === 64) zeroRuns++; } else run = 0; }
  for (let k = Math.ceil(skip / 128); k < a.length / 128 - 1; k++) { let same = true; for (let j = 0; j < 128; j++) if (a[k * 128 + j] !== a[(k + 1) * 128 + j]) { same = false; break; } if (same) repeats++; }
  const { findClicks } = await import(new URL('../web/src/audio.js', import.meta.url));
  const clicks = findClicks(a.slice(skip), r.rate);
  console.log(JSON.stringify({ file, throttle: rate, secs: +r.elapsed.toFixed(1), blocks: r.n, expectedBlocks: Math.round(r.elapsed * r.rate / 128), missingBlocks: Math.round(r.elapsed * r.rate / 128) - r.n, zeroRuns, repeatedBlocks: repeats, clicks: clicks.count, worst: clicks.worst.slice(0, 2), stats: r.st }));
  await p.close();
}
await b.close(); srv.close();
