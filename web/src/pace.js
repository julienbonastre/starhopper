// Frame pacing: which rate to aim for, and what to trade for it. A pure state machine (no DOM, no GPU, no allocation
// per frame), fed frame intervals and GPU times by the frame loop and tested against simulated devices in
// tests/pace.test.mjs.
//
// Three things are decided here:
//  - The target rate. A display's own rate is not always reachable (a phone with a 120 Hz panel that renders in 11 ms).
//    Then the next whole divisor is aimed for instead (120 -> 60 -> 40 -> 30): every second, third or fourth refresh is
//    rendered, evenly, and a frame is only "late" against that. The way back up needs measured headroom.
//  - The two levers, render scale and the star limit, as before: resolution first, then fewer (fainter) stars, in
//    small steps, stepping back up when frames have been on time for a while.
//  - Whether a lever works. Each step down is a trial: the GPU time before and after is compared with what the step
//    would save if the load went with the pixels (or the stars). A step that saved next to nothing is undone and that
//    lever is left alone for a while; so is one that helps but, carried to its floor, still would not reach the rate.
//    When no lever is left and a good share of frames are late, the rate drops instead. The picture never sits
//    blurred for nothing.
export const SCALE_MIN = 0.45, MAG_MIN = -2;
const SCALE_SOFT = 0.6, MAG_SOFT = -1;   // as far as the levers go while a slower rate of 50 fps or more is still on offer
const DOWN = 0.9, UP = 1.06, MAG_DOWN = 0.25, MAG_UP = 0.125;
const LATE = 0.04, CALM = 0.01;          // share of late frames that calls for a step down; that allows a step up
const RATE_LATE = 0.2;                   // ... that calls for a slower rate once no lever is left: an occasional late frame at 120 beats a steady 60
const RATES = [24, 25, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 240];   // a measured refresh rate within 4% of one of these is that one
const HELP_SCALE = 0.35, HELP_MAG = 0.15;   // share of the ideal saving a step must deliver to count as helping
const STARS = 0.45;                      // star counts go about as 10^(0.45 m) with the limiting magnitude
const BENCH = 120, HOLD0 = 6, HOLD_MAX = 300, RATE_HOLD0 = 30, RATE_HOLD_MAX = 600, RATE_CALM = 8, HEADROOM = 0.7;

// opt: startScale (the tier's own scale: the ceiling), adapt (false: watch only), window (seconds between decisions),
// fps (pin the rate to the whole fraction of the display's nearest to this; the levers still work)
export function createPacer(opt = {}) {
  const startScale = opt.startScale ?? 1, win = opt.window ?? 1.5, pin = opt.fps || 0;
  const dts = new Float32Array(128), sorted = new Float32Array(128);
  const trial = { on: false, scale: false, scale0: 1, mag0: 0, gpu0: 0, late0: 0 };
  const climb = { on: false, scale0: 1, mag0: 0, gpu0: 0 };
  let k = 0, winT = 0, winN = 0, winLate = 0, settle = 0, cap = Infinity;
  const topScale = () => Math.min(startScale, cap);
  let hold = HOLD0, holdT = 0, calm = 0, ceilGpu = 0;
  let benchScale = 0, benchMag = 0, rateHold = RATE_HOLD0, rateT = 0, probe = 0, top = 0, stuck = 0, blind = false;
  const p = {
    native: 1 / 30,        // the display's refresh period in seconds (see decide)
    div: 1,                // every div-th refresh is rendered
    scale: startScale, mag: 0,
    adapt: opt.adapt ?? true,
    late: 0,               // share of late frames in the last window
    scaleNote: '', magNote: '',   // what the last trial of each lever found (for the statistics panel)
    changes: 0,            // how many times anything was changed (the tests count these)
    get period() { return p.native * p.div; },
    get lateOver() { return p.native * (p.div + 0.6); },
    get maxDiv() { return Math.max(1, Math.floor(1 / 29.5 / p.native + 1e-6)); },
    // one refresh went by (rendered or not), dt seconds after the one before
    raf(dt) { if (dt > 0 && dt < 0.25) dts[k++ & 127] = dt; },
    // the largest scale that still changes anything (above it the frame loop's pixel cap gives the same picture)
    limit(c) { cap = c > 0 ? c : Infinity; if (p.scale > cap) p.scale = cap; },
    // true if this refresh is one to sit out: since is the time since the last rendered frame
    skip(since) { return p.div > 1 && since < (p.div - 0.5) * p.native; },
    // one frame was rendered, dt seconds after the last; gpuMs is the smoothed GPU time (0 if it cannot be measured)
    frame(dt, gpuMs) {
      if (!(dt > 0)) return;
      winN++; if (dt > p.lateOver) winLate++;
      winT += dt; holdT -= dt; rateT -= dt; benchScale -= dt; benchMag -= dt;
      if (winT > win) decide(gpuMs);
    },
  };
  // The floors of the two levers at this rate. While a slower rate that is still fluid exists, a sharp picture at
  // that rate is worth more than a blurred one at this: the levers stop early and the rate gives way instead.
  const soft = () => p.div < p.maxDiv && 1 / (p.native * (p.div + 1)) >= 50;
  const minScale = () => Math.min(topScale(), soft() ? SCALE_SOFT : SCALE_MIN), minMag = () => (soft() ? MAG_SOFT : MAG_MIN);
  const changed = () => { p.changes++; settle = 1; };
  const toRate = (div) => { p.div = div; trial.on = climb.on = false; benchScale = benchMag = 0; hold = HOLD0; holdT = 0; calm = top = 0; ceilGpu = 0; changed(); };
  // (where the GPU cannot be timed, the way back up is tried blind, so it is tried four times less often)
  const slower = () => { if (pin || p.div >= p.maxDiv) return false; toRate(p.div + 1); rateT = rateHold * (blind ? 4 : 1); return true; };

  function decide(gpu) {
    let late = p.late = winLate / Math.max(1, winN); const timed = gpu > 0;
    blind = !timed;
    winT = 0; winN = winLate = 0;
    // The display's refresh period. Intervals between refreshes are whole multiples of it (a page that cannot keep up
    // sees a mix of one and two), give or take a couple of milliseconds: so take the shortest interval that is common
    // (the 20th percentile) and the median of the intervals around it. Only ever revised downward, so a slow spell
    // is not mistaken for a slower display.
    if (k >= 128) {
      sorted.set(dts); sorted.sort();
      const q = sorted[25]; let lo = 0, hi = 127;
      while (sorted[lo] < q * 0.6) lo++;
      while (sorted[hi] > q * 1.4) hi--;
      let m = sorted[(lo + hi) >> 1];
      let near = 0.04; const raw = m;
      for (let i = 0; i < RATES.length; i++) { const e = Math.abs(raw * RATES[i] - 1); if (e < near) { near = e; m = 1 / RATES[i]; } }
      if (m < p.native) p.native = m;
    }
    if (!p.adapt) return;
    if (pin) { const d = Math.max(1, Math.min(p.maxDiv, Math.round(1 / (p.native * pin)))); if (d !== p.div) { toRate(d); return; } }
    if (settle > 0) { settle--; return; }        // the window in which something changed is not evidence of anything
    const budget = p.period * 1000;
    // a rate that was stepped up to is on trial for a few windows: back down at once if it does not hold
    if (probe > 0) {
      if (late > LATE) { probe = 0; rateHold = Math.min(RATE_HOLD_MAX, rateHold * 2); slower(); return; }
      if (--probe === 0) rateHold = RATE_HOLD0;
    }
    // a step up that brought late frames is taken back exactly, and not tried again for twice as long
    if (climb.on) {
      climb.on = false;
      if (late > LATE) { p.scale = climb.scale0; p.mag = climb.mag0; ceilGpu = climb.gpu0; holdT = hold; hold = Math.min(HOLD_MAX, hold * 2); calm = 0; changed(); return; }
    }
    // a step down is judged by what it saved
    if (trial.on) {
      trial.on = false;
      const x0 = trial.scale ? trial.scale0 * trial.scale0 : 10 ** (STARS * trial.mag0), x1 = trial.scale ? p.scale * p.scale : 10 ** (STARS * p.mag);
      const ideal = 1 - x1 / x0, saved = timed && trial.gpu0 > 0 ? (trial.gpu0 - gpu) / trial.gpu0 : 0;
      // where the GPU can be timed, its time is the evidence (late frames come and go for other reasons too, and a step
      // kept for a coincidence is never given back while they last); where it cannot, fewer late frames must do
      let ok = timed ? saved >= (trial.scale ? HELP_SCALE : HELP_MAG) * ideal : late <= trial.late0 * 0.5, note = ok ? 'helps' : 'flat';
      // it helps, but frames are still late: would this lever, taken to its floor, get there at all?
      if (ok && timed && late > LATE && saved > 0) {
        const xf = trial.scale ? minScale() ** 2 : 10 ** (STARS * minMag());
        if (gpu - (trial.gpu0 - gpu) / (x0 - x1) * (x1 - xf) > budget * 0.95) { ok = false; note = 'short'; }
      }
      if (timed) note += ' ' + Math.max(0, saved * 100).toFixed(0) + '/' + (ideal * 100).toFixed(0) + '%';
      if (trial.scale) p.scaleNote = note; else p.magNote = note;
      if (!ok) {
        // undone: the picture is back as it was before the step, and so is what was measured then, so the next
        // thing to try (the other lever, or a slower rate) can start at once
        p.scale = trial.scale0; p.mag = trial.mag0; late = trial.late0; gpu = trial.gpu0;
        if (trial.scale) benchScale = BENCH; else benchMag = BENCH;
        changed();
      } else ceilGpu = gpu;      // what the GPU takes at the setting that works: well under this later, and the scene has become lighter
    }
    if (late > LATE && (!timed || gpu > budget * 0.55)) {
      calm = top = stuck = 0;
      const canScale = benchScale <= 0 && p.scale > minScale() + 1e-3, canMag = benchMag <= 0 && p.mag > minMag() + 1e-3;
      // resolution first; from 0.6 down, fewer stars before fewer pixels
      const lever = canScale && (p.scale > 0.6 || !canMag) ? 1 : canMag ? 2 : 0;
      if (!lever) { if (late > RATE_LATE) slower(); return; }
      trial.on = true; trial.scale = lever === 1; trial.scale0 = p.scale; trial.mag0 = p.mag; trial.gpu0 = gpu; trial.late0 = late;
      if (lever === 1) p.scale = Math.max(minScale(), p.scale * DOWN); else p.mag = Math.max(minMag(), p.mag - MAG_DOWN);
      holdT = hold; hold = Math.max(hold, Math.min(blind ? 60 : HOLD_MAX, hold * 2));
      changed();
    } else if (late > 0.5) {
      // most frames late with the GPU idle: the refreshes are not arriving (a window moved to a slower display, a
      // browser holding the page back). Nothing here can fix that; after a few such windows, aim for what arrives.
      calm = top = 0; if (++stuck >= 4) { stuck = 0; slower(); }
    } else if (late < CALM) {
      calm++; stuck = 0;
      const full = p.mag >= 0 && p.scale >= topScale();
      if (full) { if (calm > 20) hold = HOLD0; }                       // long quiet at full quality: forget the back-off
      // the last step up failed with the GPU as busy as it is now: wait the hold out (it doubles each time);
      // a scene that has become clearly lighter is worth trying at once
      else if (timed && ceilGpu > 0 && gpu < ceilGpu * 0.8) { holdT = 0; hold = HOLD0; ceilGpu = 0; }
      if (!full && holdT <= 0) {
        climb.on = true; climb.scale0 = p.scale; climb.mag0 = p.mag; climb.gpu0 = gpu;
        if (p.mag < 0) p.mag = Math.min(0, p.mag + MAG_UP); else p.scale = Math.min(topScale(), p.scale * UP);
        changed();
      } else if (full && !pin && p.div > 1 && (blind || gpu < HEADROOM * p.native * (p.div - 1) * 1000 || (top = 0)) && ++top >= RATE_CALM && rateT <= 0 && probe === 0) {
        // sharp, on time, and the GPU measured well inside the faster rate's budget, all for a good while: try it
        toRate(p.div - 1); probe = 3;
      }
    } else calm = top = stuck = 0;
  }
  return p;
}
