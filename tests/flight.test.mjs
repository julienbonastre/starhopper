import test from 'node:test';
import assert from 'node:assert/strict';
import { cam, basis } from '../web/src/camera.js';
import { flight, flyTo, cancelGoto, updateFlight, initInput } from '../web/src/flight.js';

test('fly-to reports completion, but not a manual cancellation', () => {
  cam.p.fill(0); cam.q.set([0, 0, 0, 1]); basis();
  flight.thr = 0; flight.cruise = true; flight.vel.set([1, 2, 3]);
  flyTo(10, 0, 0, 1, 1);
  assert.equal(updateFlight(0.5), undefined);
  assert.equal(updateFlight(0.5), true);
  assert.equal(flight.goto, null);

  flyTo(20, 0, 0, 1, 1);
  cancelGoto();
  assert.equal(updateFlight(0), undefined);
  assert.equal(flight.cruise, true);
  assert.deepEqual([...flight.vel], [1, 2, 3]);
});

test('manual thrust cancels a fly-to without reporting completion', () => {
  const handlers = {};
  globalThis.addEventListener = (name, fn) => { (handlers[name] ||= []).push(fn); };
  globalThis.document = { addEventListener() {} };
  initInput({ addEventListener() {} }, () => {});
  cam.p.fill(0); cam.q.set([0, 0, 0, 1]); basis();
  flight.thr = 0; flight.cruise = true; flight.vel.set([1, 2, 3]);
  flyTo(10, 0, 0, 1, 1);
  for (const fn of handlers.keydown) fn({ code: 'KeyW', target: { tagName: 'BODY' } });
  assert.equal(updateFlight(0), undefined);
  assert.equal(flight.goto, null);
  assert.equal(flight.cruise, true);
  assert.deepEqual([...flight.vel], [1, 2, 3]);
  for (const fn of handlers.keyup) fn({ code: 'KeyW' });
  delete globalThis.addEventListener;
  delete globalThis.document;
});

test('a fly-to started with the scroll throttle pulled back still arrives', () => {
  cam.p.fill(0); cam.q.set([0, 0, 0, 1]); basis();
  flight.wheel = true; flight.thr = -1;            // the desktop throttle stays where it was left: here, full reverse
  flyTo(10, 0, 0, 1, 1);
  assert.equal(flight.thr, 0, 'the throttle is levelled when the flight starts');
  updateFlight(0.5);
  assert.equal(updateFlight(0.5), true, 'and the flight completes in its own time');
  // a finger held on the touch strip is a deliberate pace, and is left alone
  flight.wheel = false; flight.thr = -0.5;
  flyTo(20, 0, 0, 1, 1);
  assert.equal(flight.thr, -0.5);
  cancelGoto(); flight.thr = 0;
});

// Enter flies to the target; a second click of a double click in pointer lock must not let the target go
import { readFileSync as readSrc } from 'node:fs';
test('Enter flies to the target, the hint is desktop-and-captured only, and a double click does not deselect', () => {
  const m = readSrc('web/src/main.js', 'utf8'), h = readSrc('web/template.html', 'utf8');
  assert.match(m, /code === 'KeyG' \|\| \(code === 'Enter' && body\.classList\.contains\('fly'\) && document\.activeElement\?\.tagName !== 'BUTTON'\)/);
  assert.match(m, /e\.detail >= 2\) \{ if \(!target\.on\) pick\(/);
  assert.match(h, /@media \(pointer: fine\) \{.*body\.fly\.cap #tbk\.on \{ display: inline; \}/);
  assert.match(h, /#tbk \{ display: none;/);
});

test('Enter or Space launches from the start page', () => {
  const m = readSrc('web/src/main.js', 'utf8');
  assert.match(m, /\(code === 'Enter' \|\| code === 'Space'\) && !body\.classList\.contains\('fly'\)\) \{ if \(!\$\('go'\)\.disabled/);
});
