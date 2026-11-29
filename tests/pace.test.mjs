// The pacing policy against simulated devices: it must settle, stay settled, and end at the sharpest picture that
// holds the rate it chose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPacer } from '../web/src/pace.js';

// A device: a display of hz refreshes a second, and a GPU whose time for a frame is gpu(scale, mag, t) milliseconds.
// A frame occupies the page until it is done, so the next one starts at the first refresh after that; refreshes the
// pacer sits out cost nothing. The GPU time fed back is smoothed as the frame loop smooths it.
function run({ hz, gpu, startScale = 1, secs = 1800, cpu = 1, timed = true, noise = 0.005, shown = hz, hitch = 0, limit = 0, over = 0 }) {
  const p = createPacer({ startScale }), tick = 1 / shown, log = [];
  if (limit) p.limit(limit);
  let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
  let t = 0, lastRaf = 0, lastFrame = 0, busy = 0, ema = 0, emaVol = 0, emaPix = 0, changes = 0, frames = 0, lateFrames = 0;
  // the page first sees the display at its own rate (behind the menu, before anything heavy is on screen)
  for (let i = 0; i < 200; i++) p.raf(1 / hz);
  while (t < secs) {
    t += tick;
    if (t < busy - 1e-9) continue;
    p.raf(t - lastRaf); lastRaf = t;
    if (p.skip(t - lastFrame + 1e-9)) continue;
    const dt = t - lastFrame; lastFrame = t;
    // a device is a total, or a total with the volume pass's part and the part that goes with the render scale
    const dev = gpu(p.scale, p.mag, t, p.vol), jit = 1 + noise * 2 * rnd(), g = (dev.total ?? dev) * jit;
    emaVol += ((dev.vol ?? 0) * jit - emaVol) * 0.1; emaPix += ((dev.pix ?? 0) * jit - emaPix) * 0.1;
    ema += (g - ema) * 0.1; busy = t + (cpu + g + over) / 1000 + (rnd() + 0.5 < hitch ? tick : 0);   // hitch: this share of frames takes a refresh longer, whatever is drawn
    if (t > secs - 300) { frames++; if (dt > p.lateOver) lateFrames++; }
    if (timed) p.frame(dt, ema, emaVol, emaPix); else p.frame(dt, 0);
    if (p.changes !== changes) { changes = p.changes; log.push({ t: +t.toFixed(1), div: p.div, scale: +p.scale.toFixed(3), mag: p.mag, vol: +p.vol.toFixed(3) }); }
  }
  const tail = log.filter((e) => e.t > secs - 600);
  return { p, log, tail, gpu: ema, late: lateFrames / Math.max(1, frames), settled: log.length ? log.findLast((e, i) => i === 0 || e.div !== log[i - 1].div).t : 0 };
}
const quiet = (r, what) => {
  assert.ok(r.tail.length <= 4, `${what}: ${r.tail.length} changes in the last ten minutes: ${JSON.stringify(r.tail)}`);
  assert.ok(r.tail.every((e) => e.div === r.p.div), `${what}: the rate still changes late on`);
  assert.ok(r.late < 0.02, `${what}: ${(r.late * 100).toFixed(1)}% of frames late in the last five minutes`);
};

test('a pixel-bound GPU on a 120 Hz display that can hold 120 at scale 0.7 ends there', () => {
  const cost = (s) => 14 * s * s, r = run({ hz: 120, gpu: cost });
  const best = Math.sqrt((1000 / 120 - 1) / 14);                     // 0.72
  assert.equal(r.p.div, 1, 'stays at the display rate');
  assert.equal(r.p.mag, 0);
  assert.ok(r.p.scale <= best && r.p.scale > best / 1.07, `scale ${r.p.scale} is not within a step of ${best}`);
  quiet(r, 'pixel-bound');
});

test('a GPU that takes 10.5 ms whatever the scale or the star count, on a 120 Hz display', () => {
  const r = run({ hz: 120, gpu: () => 10.5, startScale: 0.85 });
  assert.equal(r.p.div, 2, 'aims for 60');
  assert.equal(r.p.scale, 0.85, 'at the full scale of its tier');
  assert.equal(r.p.mag, 0, 'with all its stars');
  assert.ok(r.settled < 15, `took ${r.settled} s to settle on 60`);
  assert.ok(Math.min(...r.log.map((e) => e.scale)) > 0.76, 'never went below one trial step');
  assert.ok(Math.min(...r.log.map((e) => e.mag)) >= -0.25, 'never cut more than one trial step of stars');
  assert.equal(r.log.filter((e) => e.t > 30).length, 0, 'and nothing changes after that');
  assert.match(r.p.scaleNote, /^flat/); assert.match(r.p.magNote, /^flat/);
  quiet(r, 'flat');
});

test('the same where the GPU cannot be timed: judged by late frames alone', () => {
  const r = run({ hz: 120, gpu: () => 10.5, startScale: 0.85, timed: false, secs: 900 });
  assert.equal(r.p.scale, 0.85); assert.equal(r.p.mag, 0);
  // the way back up can only be tried blind: rarely, and each failure doubles the wait
  assert.equal(r.p.div, 2);
  assert.ok(r.log.filter((e) => e.div === 1 && e.t > 20).length <= 3, 'few blind tries of 120');
});

test('a desktop with headroom is left alone', () => {
  const r = run({ hz: 120, gpu: (s) => 4.35 * s * s });
  assert.equal(r.p.changes, 0); assert.equal(r.p.div, 1); assert.equal(r.p.scale, 1); assert.equal(r.p.mag, 0);
  quiet(r, 'desktop');
});

test('a weak device on a 60 Hz display settles on 30 at the sharpest scale that holds it', () => {
  const cost = (s) => 14 + 30 * s * s, r = run({ hz: 60, gpu: cost, startScale: 0.85 });
  const best = Math.sqrt((1000 / 30 - 1 - 14) / 30);                 // 0.78
  assert.equal(r.p.div, 2, 'aims for 30');
  assert.ok(r.p.scale <= best && r.p.scale > best * 0.9, `scale ${r.p.scale} is not close under ${best}`);
  assert.ok(r.settled < 30, `took ${r.settled} s to settle on 30`);
  assert.ok(Math.min(...r.log.map((e) => e.scale)) > 0.7, 'it did not go down to the floor first');
  quiet(r, 'weak');
});

test('a star-bound GPU gives up stars, not pixels', () => {
  const r = run({ hz: 120, gpu: (s, m) => 2 + 7 * 10 ** (0.45 * m) });
  assert.equal(r.p.div, 1); assert.equal(r.p.scale, 1);
  assert.ok(r.p.mag < 0 && r.p.mag >= -0.5, `mag ${r.p.mag}`);
  quiet(r, 'star-bound');
});

test('a pixel-bound GPU that would need less than scale 0.6 for 120 takes a sharp 60 instead', () => {
  const r = run({ hz: 120, gpu: (s) => 30 * s * s });
  assert.equal(r.p.div, 2);
  assert.ok(r.p.scale > 0.65, `scale ${r.p.scale}`);
  quiet(r, 'heavy pixel-bound');
});

test('the rate comes back up when there is measured headroom, and only then', () => {
  // heavy for two minutes (it settles on 60), then light
  const r = run({ hz: 120, gpu: (s, m, t) => (t < 120 ? 10.5 : 3), startScale: 0.85, secs: 900 });
  assert.equal(r.log.find((e) => e.div === 2) !== undefined, true);
  assert.equal(r.p.div, 1); assert.equal(r.p.scale, 0.85);
  const back = r.log.find((e) => e.t > 120 && e.div === 1).t;
  assert.ok(back > 130 && back < 200, `back at 120 after ${back} s`);
});

test('a window moved to a 60 Hz display: frames arrive at 60 and nothing is traded away for it', () => {
  const r = run({ hz: 120, shown: 60, gpu: (s) => 4 * s * s });
  assert.equal(r.p.div, 2); assert.equal(r.p.scale, 1); assert.equal(r.p.mag, 0);
});

test('40 and 30 are on offer after 60, and nothing below 30', () => {
  const r = run({ hz: 120, gpu: () => 27 });
  assert.equal(r.p.div, 4); assert.equal(r.p.maxDiv, 4);
  const r2 = run({ hz: 120, gpu: () => 20 });
  assert.equal(r2.p.div, 3);
  const r3 = run({ hz: 60, gpu: () => 60, secs: 300 });
  assert.equal(r3.p.div, 2); assert.equal(r3.p.maxDiv, 2);
});

test('a few late frames that no lever cures are lived with: the rate is not halved for them', () => {
  const r = run({ hz: 120, gpu: () => 5.5, hitch: 0.06, secs: 900 });
  assert.equal(r.p.div, 1); assert.equal(r.p.scale, 1); assert.equal(r.p.mag, 0);
  assert.ok(r.log.every((e) => e.div === 1), 'never left 120');
  assert.ok(r.log.length <= 40, `${r.log.length} changes in fifteen minutes`);
});

test('where the pixel cap already holds the scale down, the first step is a real one', () => {
  // a 5K window on a tier capped at 4K: scales above 0.75 all give the same picture
  const r = run({ hz: 120, gpu: (s) => 16 * Math.min(s, 0.75) ** 2, limit: 0.75 });
  assert.equal(r.p.div, 1, 'the scale lever is found to work, so 120 is kept');
  assert.ok(r.p.scale < 0.75 && r.p.scale > 0.6, `scale ${r.p.scale}`);
  assert.equal(r.p.mag, 0);
  quiet(r, 'capped');
});

test('the refresh rate is read off a jittery clock as a standard rate', () => {
  const p = createPacer({ adapt: false });
  let s = 99; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
  for (let i = 0; i < 4000; i++) { const dt = (i % 3 ? 1 : 2) / 120 + rnd() * 0.002; p.raf(dt); p.frame(dt, 0); }   // a third of the frames take two refreshes
  assert.equal(Math.round(1 / p.native), 120);
});

// The Galaxy S23 as its panel showed it (Medium, 120 Hz, above the Earth, render scale 0.5577, volume target following
// the scale): volume 4.92 ms, scene 3.90, final 2.00, bloom 0.56; 11.39 ms in all, 1.67 ms of JavaScript, 1% of frames
// late at 60. The step down from 0.62 had saved 13% of the GPU's time where a wholly pixel-bound frame would save 19%:
// so 7.25 ms went with the pixels (the volume, the bloom, 1.77 ms of the scene) and 4.13 did not (the scene's vertex
// work, 2.13, and the final pass at the screen's size). At 0.62, 13.1 ms, frames were still late: the phone needs
// about 2 to 3.5 ms a frame that no pass accounts for (over).
const s23 = ({ coupled = false, hidden = 0 }) => (s, m, t, vol) => {
  const r = (s / 0.5577) ** 2, v = 4.92 * (coupled ? r : (vol * 0.85 / 0.5577) ** 2 * (1 - hidden)), scene = 2.13 + 1.77 * r, bloom = 0.56 * r;
  return { total: v + scene + bloom + 2, vol: coupled ? 0 : v, pix: scene + bloom };
};
const S23 = { hz: 120, startScale: 0.85, cpu: 1.67, over: 2.75, secs: 1200 };

test('the S23 with the volume target following the render scale ends where its panel showed it: 60 at scale 0.56', () => {
  const r = run({ ...S23, gpu: s23({ coupled: true }) });
  assert.equal(r.p.div, 2);
  assert.ok(r.p.scale > 0.55 && r.p.scale < 0.6, `scale ${r.p.scale}`);
  assert.ok(Math.abs(r.gpu - 11.39) < 0.9, `GPU ${r.gpu.toFixed(2)} ms`);
});

test('the S23 with the volume on its own lever: 60 with the scene near its full scale, the Milky Way band in view', () => {
  const r = run({ ...S23, gpu: s23({}) });
  assert.equal(r.p.div, 2);
  assert.ok(r.p.scale >= 0.76, `scale ${r.p.scale}`);
  assert.ok(r.p.vol >= 0.5 && r.p.vol < 0.7, `volume ${r.p.vol}`);
  assert.equal(r.p.mag, 0);
  assert.ok(r.settled < 25, `took ${r.settled} s to settle on 60`);
  quiet(r, 'S23, band');
});

test('the S23 above the Earth, where the planet hides 45% of the volume: 60 at the full scale of its tier', () => {
  const r = run({ ...S23, gpu: s23({ hidden: 0.45 }) });
  assert.equal(r.p.div, 2); assert.equal(r.p.scale, 0.85); assert.equal(r.p.mag, 0);
  assert.ok(r.p.vol >= 0.5 && r.p.vol <= 0.75, `volume ${r.p.vol}`);
  quiet(r, 'S23, Earth');
});

test('a desktop that is on time keeps its volume whatever share of the frame it takes', () => {
  const r = run({ hz: 120, gpu: () => ({ total: 6.5, vol: 4.3, pix: 5 }) });
  assert.equal(r.p.changes, 0); assert.equal(r.p.vol, 1);
});

test('a step of the volume that buys nothing is undone like any other', () => {
  const r = run({ hz: 120, gpu: () => ({ total: 10.5, vol: 4, pix: 3 }), startScale: 0.85 });
  assert.equal(r.p.vol, 1); assert.equal(r.p.scale, 0.85); assert.equal(r.p.div, 2);
  assert.match(r.p.volNote, /^flat/);
});
