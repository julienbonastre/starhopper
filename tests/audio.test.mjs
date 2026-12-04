// The ambient sound: no clicks under a session's worth of control traffic, and a sane loudness. The detector and the
// loudness meter are plain arithmetic and run anywhere; the render itself needs a browser's Web Audio, so it runs in
// headless Chromium and is skipped where none is installed (npx playwright install chromium).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { findClicks, loudness, truePeak, noiseData } from '../web/src/audio.js';

const RATE = 44100;
const tone = (secs, amp = 0.2) => { const a = new Float32Array(RATE * secs); for (let i = 0; i < a.length; i++) a[i] = amp * (Math.sin(i * 0.02) + 0.5 * Math.sin(i * 0.05)) + 0.003 * Math.sin(i * 1.3); return a; };

test('the click detector finds a step and a splice, and not a smooth signal', () => {
  const clean = tone(4);
  assert.equal(findClicks(clean, RATE).count, 0);
  const step = tone(4); for (let i = 100000; i < step.length; i++) step[i] += 0.15;          // a parameter jumped
  const sc = findClicks(step, RATE); assert.equal(sc.count, 1); assert.ok(Math.abs(sc.worst[0].at - 100000 / RATE) < 0.01);
  const splice = tone(4); splice.copyWithin(50000, 90000, 90000 + 20000);                    // a loop whose ends do not meet
  assert.ok(findClicks(splice, RATE).count >= 1);
  const noise = new Float32Array(RATE * 4); let s = 1; for (let i = 0; i < noise.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; noise[i] = (s / 4294967296 - 0.5) * 0.2; }
  assert.equal(findClicks(noise, RATE).count, 0, 'steady noise is not a click');
});

test('the loudness meter reads a known level', () => {
  // a 1 kHz sine of amplitude 0.1 in both channels: BS.1770 gives -0.691 + 10 log10(2 * 0.005 * ~1.17 shelf gain) near -20 LUFS
  const a = new Float32Array(RATE * 6); for (let i = 0; i < a.length; i++) a[i] = 0.1 * Math.sin(2 * Math.PI * 1000 * i / RATE);
  const l = loudness([a, a], RATE).integrated; assert.ok(l > -20.5 && l < -18.5, 'got ' + l);
  assert.ok(Math.abs(20 * Math.log10(truePeak([a])) - -20) < 0.2);
});

async function browser() {
  let chromium; try { ({ chromium } = await import('playwright')); const b = await chromium.launch(); return b; } catch { return null; }
}

test('a session of control traffic renders without clicks, at a sensible loudness', async (t) => {
  const b = await browser(); if (!b) return t.skip('no Chromium installed');
  const srv = http.createServer((q, r) => { if (q.url.startsWith('/audio.js')) { r.setHeader('content-type', 'text/javascript'); r.end(readFileSync(new URL('../web/src/audio.js', import.meta.url))); } else { r.setHeader('content-type', 'text/html'); r.end('<html></html>'); } }).listen(0);
  try {
    const p = await b.newPage(); await p.goto('http://localhost:' + srv.address().port + '/');
    const run = (vol, traffic) => p.evaluate(`(async()=>{const A=await import('/audio.js');return A.renderTest(60,0,2,${vol},1,40,{traffic:${traffic}});})()`);
    const dflt = await run(0.5, true), full = await run(1, true), still = await run(0.5, "'still'");
    for (const [n, r] of [['default', dflt], ['full', full], ['still', still]]) assert.equal(r.clicks, 0, `${n}: clicks ${JSON.stringify(r.worstClicks)}`);
    assert.ok(dflt.lufs >= -24 && dflt.lufs <= -20, 'default slider integrated loudness ' + dflt.lufs);
    assert.ok(dflt.truePeakDb < -3, 'default slider true peak ' + dflt.truePeakDb);
    assert.ok(full.over === 0 && full.truePeakDb < 0.5, 'full slider peak ' + full.truePeakDb);
    assert.ok(dflt.paramWrites / 60 < 30, 'parameter writes per second ' + dflt.paramWrites / 60);
  } finally { srv.close(); await b.close(); }
});

test('the one looped buffer (2 s of noise) has a seam no bigger than its own neighbour steps', () => {
  for (const rate of [44100, 48000]) {
    const d = noiseData(rate * 2); let worst = 0, sum = 0; for (let i = 1; i < d.length; i++) { const x = Math.abs(d[i] - d[i - 1]); worst = Math.max(worst, x); sum += x; }
    const seam = Math.abs(d[0] - d[d.length - 1]);
    assert.ok(seam <= worst, `seam step ${seam} vs largest ${worst}`);
    assert.ok(seam < 6 * sum / d.length, 'seam step is within the usual spread of a neighbour step');
    assert.ok(Math.abs(d[0]) <= 1 && Math.abs(d[d.length - 1]) <= 1);
  }
});

import { soundAllowed, IDLE_S, BLUR_GRACE_S } from '../web/src/audio.js';
test('the sound gate: each rule alone stops it, the user setting always wins', () => {
  const ok = { visible: true, focused: true, menuOpen: false, idleS: 5, userEnabled: true };
  assert.equal(soundAllowed(ok), true);
  assert.equal(soundAllowed({ ...ok, visible: false }), false, 'hidden tab');
  assert.equal(soundAllowed({ ...ok, focused: false }), false, 'focus lost past the grace');
  assert.equal(soundAllowed({ ...ok, menuOpen: true }), false, 'menu open');
  assert.equal(soundAllowed({ ...ok, idleS: IDLE_S - 1 }), true);
  assert.equal(soundAllowed({ ...ok, idleS: IDLE_S }), false, 'ten minutes without input');
  assert.equal(soundAllowed({ ...ok, userEnabled: false }), false, 'muted by the user');
  assert.equal(soundAllowed({ visible: true, focused: true, menuOpen: false, idleS: 0, userEnabled: false }), false);
  assert.equal(BLUR_GRACE_S, 20); assert.equal(IDLE_S, 600);
});
