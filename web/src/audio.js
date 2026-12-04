// Ambient sound, synthesised with Web Audio: nothing is loaded. A low drone whose pitch follows the scale you are at,
// a breath of filtered noise that opens up with speed, and a faint high shimmer close to things. Over that, music
// that is composed as it plays and never repeats: slow chords that melt into one another and now and then a few
// bell notes, in a long reverberation. Its key follows the scale you are at.
let ctx = null, master, drone = [], droneGain, noiseFilter, noiseGain, shimmer = [], shimmerGain, on = false, volume = 0.7, engine = 1;
let out, meter, music, nextChord = 0, nextBell = 0, chordI = 0, seed = 7, hpHz = 40, lastAim = -1, reverbSecs = 2.5;
const stat = { writes: 0, skipped: 0, since: 0, rate: 0, load: null, peakLoad: null, underrun: null };
// The master gain at full slider. The slider is perceptual: gain goes as its 1.5 power (each halving of the slider is -9 dB, not -6),
// so the lower half is usable. Halfway puts the mix near -22 LUFS with its peaks under -3 dBFS (see SH.audioTest).
const LEVEL = 0.72;
const gainOf = (v) => LEVEL * Math.pow(v, 1.5);
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
// chords as semitones above the root, spread wide: I add 9, vi 7, IV maj 7, V sus, iii 7, IV add 9
const CHORDS = [[0, 7, 14, 16, 23], [-3, 4, 12, 16, 19], [5, 12, 16, 21, 28], [-5, 2, 9, 14, 19], [4, 11, 14, 19, 23], [-7, 0, 9, 12, 19]];
const BELLS = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];   // the major pentatonic, two octaves
// root note per scale: Solar System, stellar neighbourhood, Milky Way, Local Group, cosmic web (falling fifths)
const ROOT = [110, 82.41, 65.41, 49, 36.71];

// The only looped buffer in the sound: 2 s of white noise. White noise has no phase to match, so the seam (last sample
// to first) is as ordinary a step as any two neighbours in it, and the band-pass after it smooths that over; the test
// checks the seam against the buffer's own largest neighbour step.
export function noiseData(n) { const d = new Float32Array(n); let s = 12345; for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) | 0; d[i] = (s >>> 8) / 8388608 - 1; } return d; }
function build(c) {
  // 'playback': ask for a deep output buffer. The default ('interactive') keeps it as shallow as it can, for
  // instruments that must answer a key press at once; the price is that the sound skips whenever the machine is
  // busy for a moment, as it is here with a GPU at work. Nothing in this sound needs to be on time to the
  // millisecond.
  ctx = c || new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' }); drone = []; shimmer = [];
  master = ctx.createGain(); master.gain.value = 0;
  // a little space: two feedback delays into the output
  const wet = ctx.createGain(); wet.gain.value = 0.35;
  for (const [t, fb] of [[0.31, 0.45], [0.47, 0.38]]) { const d = ctx.createDelay(1), g = ctx.createGain(); d.delayTime.value = t; g.gain.value = fb; master.connect(d); d.connect(g); g.connect(d); d.connect(wet); }
  // Everything leaves through a high-pass and a light compressor. The high-pass takes out what lies below 40 Hz:
  // the drone's lowest notes are down there (18 Hz out in the cosmic web), no laptop or phone speaker can play
  // them, and driving one with them makes it distort and rattle while seeming to give no sound at all. The
  // compressor only leans on the loudest moments (the mix peaks at 0.6 of full scale on its own): set harder, it
  // ducked the whole mix each time a bell rang.
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = hpHz; hp.Q.value = 0.7;
  out = ctx.createDynamicsCompressor(); out.threshold.value = -9; out.knee.value = 12; out.ratio.value = 3; out.attack.value = 0.03; out.release.value = 0.5;
  meter = ctx.createAnalyser(); meter.fftSize = 2048; out.connect(ctx.destination); out.connect(meter);
  master.connect(hp); wet.connect(hp); hp.connect(out);
  // drone: root, a fifth and an octave, each slightly detuned against a twin so they beat slowly
  droneGain = ctx.createGain(); droneGain.gain.value = 0.09;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 0.4;
  for (const [ratio, det, g] of [[1, -4, 1], [1, 5, 1], [1.5, -3, 0.5], [2, 4, 0.35], [0.5, 0, 0.8]]) {
    const o = ctx.createOscillator(), og = ctx.createGain(); o.type = ratio < 1 ? 'sine' : 'triangle'; o.frequency.value = ROOT[0] * ratio; o.detune.value = det; og.gain.value = g;
    o.connect(og); og.connect(lp); o.start(); drone.push({ o, ratio });
  }
  lp.connect(droneGain); droneGain.connect(master);
  // noise: two seconds of white noise, looped, through a band-pass that speed sweeps upward
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); buf.copyToChannel(noiseData(ctx.sampleRate * 2), 0);
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
  noiseFilter = ctx.createBiquadFilter(); noiseFilter.type = 'bandpass'; noiseFilter.frequency.value = 180; noiseFilter.Q.value = 0.9;
  noiseGain = ctx.createGain(); noiseGain.gain.value = 0;
  src.connect(noiseFilter); noiseFilter.connect(noiseGain); noiseGain.connect(master); src.start();
  // shimmer: three high partials with their own slow tremolo
  shimmerGain = ctx.createGain(); shimmerGain.gain.value = 0;
  for (const [f, rate] of [[1318.5, 0.11], [1975.5, 0.17], [2637, 0.07]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(), l = ctx.createOscillator(), lg = ctx.createGain();
    o.frequency.value = f; g.gain.value = 0.5; l.frequency.value = rate; lg.gain.value = 0.5; l.connect(lg); lg.connect(g.gain);
    o.connect(g); g.connect(shimmerGain); o.start(); l.start(); shimmer.push(o);
  }
  shimmerGain.connect(master);
  // music: its own bus into a long reverberation (an impulse of decaying noise, different in each ear)
  music = ctx.createGain(); music.gain.value = 0.9;
  // A convolver costs the audio thread every block for the whole length of its impulse, in both ears: 5.5 s of it
  // was the heaviest thing in the graph and the prime suspect for dropouts on a phone. 2.5 s (the impulse already decays fast)
  // sounds much the same under the feedback delays and costs about half. Zero length turns it off.
  const len = Math.floor(ctx.sampleRate * reverbSecs), rev = ctx.createConvolver(), revGain = ctx.createGain(); revGain.gain.value = 0.7;
  if (len > 0) { const ir = ctx.createBuffer(2, len, ctx.sampleRate); for (let c = 0; c < 2; c++) { const a = ir.getChannelData(c); for (let i = 0; i < len; i++) a[i] = (rnd() * 2 - 1) * Math.pow(1 - i / len, 3.2) * (i < 600 ? i / 600 : 1); } rev.buffer = ir; }
  if (len > 0) { music.connect(rev); rev.connect(revGain); revGain.connect(master); }
  music.connect(master);
  watch(ctx);
}
const hz = (root, semi) => root * Math.pow(2, semi / 12);
// Every change to a live parameter goes through here: a glide (never a jump) of at least 40 ms, and only when the
// target has actually moved, so the list of pending changes the audio thread walks does not grow. Counted for
// audioStats. (Notes made fresh for a chord or bell schedule their own envelopes from silence; that is not a retarget.)
const aimed = new WeakMap();
function aim(param, value, t, tc) {
  if (aimed.get(param) === value) { stat.skipped++; return; }
  aimed.set(param, value); stat.writes++; param.setTargetAtTime(value, t, Math.max(tc, 0.04));
}
// Chrome's own account of the audio thread, where it offers one (renderCapacity; playbackStats in newer builds)
function watch(c) {
  try { if (c.renderCapacity && !(c instanceof OfflineAudioContext)) { c.renderCapacity.addEventListener('update', (e) => { stat.load = e.averageLoad; stat.peakLoad = e.peakLoad; stat.underrun = e.underrunRatio; }); c.renderCapacity.start({ updateInterval: 2 }); } } catch {}
}
// For the owner's phone: SH.audioStats() in the console, or the H panel. If it clicks, send these numbers.
export function audioStats() {
  const now = performance.now(), dt = Math.max(1, (now - stat.since) / 1000);
  if (now - stat.since > 1000) { stat.rate = stat.writes / dt; stat.since = now; stat.writes = 0; stat.skipped = 0; }
  if (!ctx) return { built: false };
  const ps = ctx.playbackStats || null;
  return { sampleRate: ctx.sampleRate, state: ctx.state, baseLatencyMs: +(ctx.baseLatency * 1000).toFixed(1), outputLatencyMs: ctx.outputLatency == null ? null : +(ctx.outputLatency * 1000).toFixed(1),
    paramWritesPerSec: +stat.rate.toFixed(2), renderLoad: stat.load == null ? null : +stat.load.toFixed(2), renderPeakLoad: stat.peakLoad == null ? null : +stat.peakLoad.toFixed(2), underrunRatio: stat.underrun == null ? null : +stat.underrun.toFixed(4),
    underrunEvents: ps && ps.underrunEvents != null ? ps.underrunEvents : null, underrunMs: ps && ps.underrunDuration != null ? Math.round(ps.underrunDuration * 1000) : null, reverbSecs, volume, gain: +gainOf(volume).toFixed(3) };
}
export const _ctx = () => ctx, _out = () => out, _master = () => master;
export function audioStatsLine() { const a = audioStats(); return a.built === false ? 'audio off' : `audio ${a.state} ${a.sampleRate} Hz  lat ${a.baseLatencyMs}/${a.outputLatencyMs} ms  writes ${a.paramWritesPerSec}/s  load ${a.renderLoad ?? '-'}  underruns ${a.underrunEvents ?? a.underrunRatio ?? '-'}`; }
// one chord: each note a pair of detuned voices through a soft low-pass, swelling for seconds and fading for longer
function chord(root, t) {
  const notes = CHORDS[chordI], hold = 15 + rnd() * 8;
  // move by a step or stay near: never the same chord twice
  chordI = (chordI + 1 + Math.floor(rnd() * 3)) % CHORDS.length;
  const lp = ctx.createBiquadFilter(), g = ctx.createGain(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.3;
  lp.frequency.setValueAtTime(500, t); lp.frequency.linearRampToValueAtTime(1300, t + hold * 0.5); lp.frequency.linearRampToValueAtTime(450, t + hold + 9);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.11, t + 6); g.gain.setValueAtTime(0.11, t + hold); g.gain.linearRampToValueAtTime(0, t + hold + 10);
  lp.connect(g); g.connect(music);
  for (let k = 0; k < notes.length; k++) for (const det of [-6, 6]) {
    const o = ctx.createOscillator(), og = ctx.createGain(); o.type = k < 2 ? 'sine' : 'triangle'; o.frequency.value = hz(root, notes[k]); o.detune.value = det + (rnd() - 0.5) * 4;
    og.gain.value = k < 2 ? 0.9 : 0.45 / (1 + k * 0.25); o.connect(og); og.connect(lp); o.start(t); o.stop(t + hold + 10.5);
  }
  return hold;
}
// a bell: a sine with a faint inharmonic partial, struck and left to ring, somewhere between the ears
function bell(root, t, semi, amp) {
  const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain(), g = ctx.createGain(), f = hz(root * 4, semi);
  if (pan.pan) pan.pan.value = rnd() * 1.4 - 0.7;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0004, t + 5.5);
  for (const [m, a] of [[1, 1], [2.01, 0.22], [3.02, 0.06]]) { const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.value = f * m; og.gain.value = a; o.connect(og); og.connect(g); o.start(t); o.stop(t + 5.6); }
  g.connect(pan); pan.connect(music);
}

// ---- sound only while the app is in use ----
// The sound plays only while the tab is visible, the window has focus (or lost it less than BLUR_GRACE_S ago), the
// menu is closed and there was input in the last IDLE_S seconds. Otherwise it fades out, then the context is
// suspended; it resumes and fades in when all four hold again. The user's own sound setting always wins: a gate
// that never starts or un-mutes sound that is off.
export const BLUR_GRACE_S = 20, IDLE_S = 600, FADE_OUT_S = 1, FADE_IN_S = 1.5;
export const TIMING = { blurGraceS: BLUR_GRACE_S, idleS: IDLE_S, fadeOutS: FADE_OUT_S, fadeInS: FADE_IN_S };   // mutable, for tests
// the whole decision, pure: focused means focused or within the grace period; idleS is seconds since the last input
export function soundAllowed({ visible, focused, menuOpen, idleS, userEnabled }, idleLimit = IDLE_S) {
  return !!(userEnabled && visible && focused && !menuOpen && idleS < idleLimit);
}
const gate = { menuOpen: false, graceOver: false, lastInput: 0, blurTimer: 0, fadeTimer: 0, paused: false };
const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';
const nowS = () => performance.now() / 1000;
const gateInputs = () => ({ visible: !hasDom || document.visibilityState === 'visible', focused: !gate.graceOver, menuOpen: gate.menuOpen, idleS: nowS() - gate.lastInput, userEnabled: on });
export const _gate = () => ({ ...gateInputs(), paused: gate.paused });
function applyGate() {
  if (!ctx || !on) return;                                       // never started, or the user turned it off: nothing to do
  const allow = soundAllowed(gateInputs(), TIMING.idleS);
  if (!allow && !gate.paused) {
    gate.paused = true; clearTimeout(gate.fadeTimer);
    aimed.delete(master.gain); aim(master.gain, 0, ctx.currentTime, TIMING.fadeOutS / 4);
    gate.fadeTimer = setTimeout(() => { if (gate.paused && ctx) ctx.suspend?.(); }, TIMING.fadeOutS * 1000 + 100);
  } else if (allow && gate.paused) {
    gate.paused = false; clearTimeout(gate.fadeTimer);
    Promise.resolve(ctx.resume()).catch(() => {});
    aimed.delete(master.gain); aim(master.gain, gainOf(volume), ctx.currentTime, TIMING.fadeInS / 4);
    nextChord = Math.max(nextChord, ctx.currentTime + 0.3); nextBell = Math.max(nextBell, ctx.currentTime + 6);
  }
}
// the menu (the pause) is open or closed: main.js says so
export function setMenuOpen(open) { if (gate.menuOpen === open) return; gate.menuOpen = open; applyGate(); }
// real input only (an autopilot flight is not): resumes after an idle fade
export function noteInput() { gate.lastInput = nowS(); if (gate.paused) applyGate(); }
if (hasDom) {
  gate.lastInput = nowS(); gate.graceOver = false;
  for (const ev of ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart']) addEventListener(ev, noteInput, { passive: true, capture: true });
  document.addEventListener('visibilitychange', applyGate);
  addEventListener('blur', () => { clearTimeout(gate.blurTimer); gate.blurTimer = setTimeout(() => { gate.graceOver = true; applyGate(); }, TIMING.blurGraceS * 1000); });
  addEventListener('focus', () => { clearTimeout(gate.blurTimer); gate.graceOver = false; applyGate(); });
  setInterval(applyGate, 1000);                                  // the idle limit passes without any event
}

// turn the sound on or off (must be called from a user gesture the first time)
export function setSound(want) {
  if (want && !ctx) { try { build(); } catch { return false; } }
  if (!ctx) return false;
  on = want; clearTimeout(gate.fadeTimer);
  if (want) { gate.lastInput = nowS(); gate.paused = false; }
  const allow = !want || soundAllowed(gateInputs(), TIMING.idleS);
  if (want) { if (allow) ctx.resume(); else gate.paused = true; }
  aimed.delete(master.gain); aim(master.gain, want && allow ? gainOf(volume) : 0, ctx.currentTime, 0.6);
  if (want && allow) { nextChord = Math.max(nextChord, ctx.currentTime + 0.3); nextBell = Math.max(nextBell, ctx.currentTime + 6); }
  if (want && !allow) gate.fadeTimer = setTimeout(() => { if (gate.paused && ctx) ctx.suspend?.(); }, 1100);
  return on;
}
// how loud the engine is (the drone and the rush of speed) against the music, 0..1
export function setEngine(v) { engine = v; }
// 0..1; takes effect at once when the sound is on
export function setVolume(v) { volume = v; if (ctx && on && !gate.paused) { aimed.delete(master.gain); aim(master.gain, gainOf(volume), ctx.currentTime, 0.08); } }
// a few times a second: speed as a 0..1 measure of how fast the view is changing, scale 0..4, closeness 0..1
export function updateSound(speed, scale, close, at) {
  if (!on || gate.paused) return;
  const t = at ?? ctx.currentTime, root = ROOT[Math.max(0, Math.min(4, scale))];
  // Each of these is asked for only when its target has moved. Called five times a second with the same value, a
  // parameter's list of pending changes grew without end (tens of thousands an hour across nine parameters), which
  // the audio thread has to walk on every block: a known cause of crackle in a long session.
  // The render loop calls this every frame; the parameters are only retargeted ten times a second at most, each a
  // glide of 0.4 s or longer, so a fast pan changes the sound smoothly and costs a handful of writes, not sixty.
  if (t - lastAim >= 0.1 || t < lastAim) {
    lastAim = t; speed = Math.round(speed * 25) / 25; close = Math.round(close * 12) / 12;
    for (const d of drone) aim(d.o.frequency, root * d.ratio, t, 2.5);
    aim(noiseFilter.frequency, 160 + 2200 * speed * speed, t, 0.4);
    aim(noiseGain.gain, (0.02 + 0.22 * speed) * engine, t, 0.4);
    aim(droneGain.gain, 0.09 * engine, t, 0.4);
    aim(shimmerGain.gain, 0.012 * close, t, 1.2);
  }
  // the music: the next chord begins as the last one starts to fade; bells come singly or in twos and threes, with
  // silences between
  if (t >= nextChord) nextChord = t + chord(root * 2, t + 0.1) - 3;
  if (t >= nextBell) {
    const n = rnd() < 0.45 ? 1 : rnd() < 0.6 ? 2 : 3; let at = t + 0.1, i = Math.floor(rnd() * BELLS.length);
    for (let k = 0; k < n; k++) { bell(root * 2, at, BELLS[i], 0.05 + rnd() * 0.04); at += 0.5 + rnd() * 0.9; i = Math.max(0, Math.min(BELLS.length - 1, i + Math.floor(rnd() * 5) - 2)); }
    nextBell = at + 3 + rnd() * 9;
  }
}
// peak of the last few hundredths of a second, 0..1 (for tests)
export function level() { if (!meter) return 0; const a = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(a); let m = 0; for (const v of a) m = Math.max(m, Math.abs(v)); return m; }

// ---- measurement (tests and SH.audioTest) ----
// K-weighting as in ITU-R BS.1770 (a high shelf of +4 dB above 1.7 kHz, then a 38 Hz high-pass), for any sample rate
function kWeigh(a, rate) {
  const stage = (x, b, a_) => { const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a_[1] * y1 - a_[2] * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; } return y; };
  let G = 3.999843853973347, Q = 0.7071752369554196, K = Math.tan(Math.PI * 1681.9744509555319 / rate), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
  const s1b = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0], s1a = [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  Q = 0.5003270373238773; K = Math.tan(Math.PI * 38.13547087602444 / rate); a0 = 1 + K / Q + K * K;
  return stage(stage(a, s1b, s1a), [1, -2, 1], [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]);
}
// Integrated loudness (LUFS, gated as BS.1770-4: absolute -70, relative -10) and the loudest 3 s window (short-term),
// from K-weighted channels. Not a certified meter, but the same arithmetic.
export function loudness(chans, rate) {
  const w = chans.map((c) => kWeigh(c, rate)), n = w[0].length, blk = Math.round(0.4 * rate), hop = Math.round(0.1 * rate), ms = [];
  const sq = w.map((c) => { const p = new Float64Array(n + 1); for (let i = 0; i < n; i++) p[i + 1] = p[i] + c[i] * c[i]; return p; });
  const win = (from, len) => { let z = 0; for (const p of sq) z += (p[from + len] - p[from]) / len; return z; };
  for (let i = 0; i + blk <= n; i += hop) ms.push(win(i, blk));
  const lu = (z) => -0.691 + 10 * Math.log10(z + 1e-20), abs = ms.filter((z) => lu(z) > -70);
  if (!abs.length) return { integrated: -Infinity, shortTermMax: -Infinity };
  const rel = lu(abs.reduce((x, y) => x + y, 0) / abs.length) - 10, gated = abs.filter((z) => lu(z) > rel);
  let st = -Infinity; const sl = Math.round(3 * rate); for (let i = 0; i + sl <= n; i += hop) st = Math.max(st, lu(win(i, sl)));
  return { integrated: lu(gated.reduce((x, y) => x + y, 0) / gated.length), shortTermMax: st };
}
// True peak by 4x Catmull-Rom interpolation between samples (what a converter's reconstruction filter can reach)
export function truePeak(chans) {
  let m = 0; for (const a of chans) for (let i = 1; i < a.length - 2; i++) { m = Math.max(m, Math.abs(a[i])); const p0 = a[i - 1], p1 = a[i], p2 = a[i + 1], p3 = a[i + 2]; for (let k = 1; k < 4; k++) { const t = k / 4; m = Math.max(m, Math.abs(0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t))); } }
  return m;
}
// Clicks: a step or a splice in a smooth signal is a burst of high frequencies. Take the second difference (a high-pass
// that rises 12 dB per octave), the energy of it in blocks of 32 samples, and flag a block whose energy is over `ratio`
// times that of the 70 blocks (about 50 ms) either side of it. The mix's own noise is steady, so it scores 1 to 3; a
// click scores in the hundreds. Returns the count and the worst few, with their times.
export function findClicks(a, rate, ratio = 12, floor = 1e-9) {
  const B = 32, nb = Math.floor((a.length - 2) / B), e = new Float64Array(nb + 1), p = new Float64Array(nb + 1);
  for (let b = 0; b < nb; b++) { let z = 0; for (let i = b * B + 2; i < b * B + 2 + B; i++) { const d = a[i] - 2 * a[i - 1] + a[i - 2]; z += d * d; } e[b] = z; p[b + 1] = p[b] + z; }
  const out = [], R = 70, G = 3;
  for (let b = R; b < nb - R; b++) { const nbr = (p[b - G + 1] - p[b - R] + p[b + R + 1] - p[b + G]) / (2 * (R - G)); if (e[b] > floor && e[b] > ratio * nbr) out.push({ at: +((b * B) / rate).toFixed(3), ratio: Math.round(e[b] / Math.max(nbr, 1e-30)) }); }
  const merged = []; for (const c of out) { const l = merged[merged.length - 1]; if (l && c.at - l.at < 0.01) { if (c.ratio > l.ratio) { l.ratio = c.ratio; } } else merged.push({ ...c }); }
  return { count: merged.length, worst: merged.sort((x, y) => y.ratio - x.ratio).slice(0, 5) };
}
// A session's worth of control traffic: the view panned about without throttle (speed wanders, jumping now and then as a
// flick of the mouse does), the nearest star coming and going, the scale changing every 15 s, all fed in at 60 Hz as the
// render loop does.
export const sessionScript = (secs) => { let s = 99; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; const sp = [], cl = [], sc = []; let v = 0, c = 0.4; for (let i = 0; i < secs * 60; i++) { if (r() < 0.02) v = r() < 0.5 ? r() * 0.3 : v; v += (r() - 0.5) * 0.03; v = Math.max(0, Math.min(1, v)); c = Math.max(0, Math.min(1, c + (r() - 0.5) * 0.06)); sp.push(v); cl.push(c); sc.push(Math.floor(i / 60 / 15) % 5); } return { sp, cl, sc }; };
// For tests: play `secs` seconds of the whole mix into an offline context, as fast as the machine can, driven by the
// same parameter traffic as a session (60 Hz; `traffic` false gives the old five-a-second steady call), and report: peak
// and true peak (1 is the most a sound card can carry), integrated and loudest-3-seconds loudness (LUFS, K-weighted),
// clicks found, and how long the render took per second of sound (a stand-in for load on the audio thread).
export async function renderTest(secs = 120, speed = 0, scale = 2, vol = 1, eng = 1, hp = 40, o = {}) {
  const hpWas = hpHz, rvWas = reverbSecs; hpHz = hp; if (o.reverbSecs != null) reverbSecs = o.reverbSecs;
  const keep = [ctx, master, drone, droneGain, noiseFilter, noiseGain, shimmer, shimmerGain, on, volume, engine, out, meter, music, nextChord, nextBell, chordI, seed];
  const rate = 44100, off = new OfflineAudioContext(2, Math.floor(rate * secs), rate);
  build(off); on = true; volume = vol; engine = eng; master.gain.value = gainOf(vol); nextChord = 0; nextBell = 2; lastAim = -1;
  const w0 = stat.writes;
  if (o.traffic) { const S = sessionScript(secs); for (let i = 0; i < S.sp.length; i++) updateSound(o.traffic === 'still' ? 0 : S.sp[i], S.sc[i] ?? scale, S.cl[i], i / 60); } else for (let t = 0; t < secs; t += 0.2) updateSound(speed, scale, 0.5, t);
  const writes = stat.writes - w0, t0 = performance.now(), buf = await off.startRendering(), took = (performance.now() - t0) / 1000;
  const ch = [buf.getChannelData(0), buf.getChannelData(1)];
  let peak = 0, over = 0, first = -1, step = 0, stepAt = 0, sub = 0, all = 0; const mags = [];
  for (let c = 0; c < 2; c++) { const a = ch[c]; for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > peak) peak = v; if (v > 1) { over++; if (first < 0) first = i / rate; } if (i % 16 === 0) mags.push(v); if (i > 0) { const d = Math.abs(a[i] - a[i - 1]); if (d > step) { step = d; stepAt = i / rate; } } }
    // energy below about 30 Hz (four one-pole low-passes in a row), against all of it: what a small speaker cannot play
    let l1 = 0, l2 = 0, l3 = 0, l4 = 0; const k = 1 - Math.exp(-6.2831853 * 32 / rate); for (let i = 0; i < a.length; i++) { l1 += (a[i] - l1) * k; l2 += (l1 - l2) * k; l3 += (l2 - l3) * k; l4 += (l3 - l4) * k; sub += l4 * l4; all += a[i] * a[i]; } }
  mags.sort((x, y) => x - y);
  const L = loudness(ch, rate), tp = truePeak(ch), clicks = [findClicks(ch[0], rate), findClicks(ch[1], rate)];
  [ctx, master, drone, droneGain, noiseFilter, noiseGain, shimmer, shimmerGain, on, volume, engine, out, meter, music, nextChord, nextBell, chordI, seed] = keep; hpHz = hpWas; reverbSecs = rvWas;
  const db = (x) => +(20 * Math.log10(x + 1e-12)).toFixed(1);
  return { peak: +peak.toFixed(3), over, firstOverAt: first < 0 ? null : +first.toFixed(1), loud: +mags[Math.floor(mags.length * 0.999)].toFixed(3), biggestStep: +step.toFixed(3), stepAt: +stepAt.toFixed(1), below30Hz: Math.round(100 * sub / all) + '%',
    lufs: +L.integrated.toFixed(1), lufsShortMax: +L.shortTermMax.toFixed(1), truePeakDb: db(tp), clicks: clicks[0].count + clicks[1].count, worstClicks: [...clicks[0].worst, ...clicks[1].worst].sort((x, y) => y.ratio - x.ratio).slice(0, 3), paramWrites: writes, renderSecsPerSec: +(took / secs).toFixed(4) };
}
