// Detail levels: the same universe with less in it. Chosen before anything is built, remembered between visits.
// localStorage.starhopper = "level"; starhopperLoad is set while loading, so a crash drops the next visit a level.
const mob = matchMedia('(pointer:coarse)').matches, mem = navigator.deviceMemory;
export const keep = (k, v) => { try { localStorage[k] = v; } catch {} };
// why: where the tier came from, shown in the H panel. A saved tier never expires; ?tier=auto (or Auto in the menu) clears it.
export const today = () => new Date().toISOString().slice(0, 10);
export const save = (v, why) => { keep('starhopper', v); keep('starhopperWhy', why + ' ' + today()); };
if (new URLSearchParams(location.search).get('tier') === 'auto') { try { localStorage.removeItem('starhopper'); localStorage.removeItem('starhopperLoad'); localStorage.removeItem('starhopperWhy'); } catch {} }
let saved = '', bad, why = '';
try { saved = localStorage.starhopper || ''; bad = localStorage.starhopperLoad; why = localStorage.starhopperWhy || ''; } catch {}
let origin = saved !== '' ? 'saved: ' + (why || 'menu or earlier visit, date unknown') : navigator.connection?.saveData ? 'automatic (browser data saver)' : 'automatic (' + (mob ? 'phone, ' + (mem ?? '?') + ' GB' : 'desktop, ' + (mem ?? '?') + ' GB') + ')';
// first visit: by device class and memory; a visitor who asked their browser to save data starts on Low
let lv = saved !== '' ? +saved : navigator.connection?.saveData ? 2 : mob ? (mem > 7 ? 1 : 2) : mem <= 4 ? 2 : 0;
if (bad && lv < 2) { save(++lv, 'dropped a level: the last load never finished'); origin = 'saved: dropped a level because the last load never finished, ' + today(); }
const q = new URLSearchParams(location.search).get('q');
if (q !== null && q !== '') { lv = Math.max(0, Math.min(2, +q || 0)); origin = 'forced by ?q='; }
export const LEVEL = lv, MOBILE = mob, ORIGIN = origin;
export const NAMES = ['High', 'Medium', 'Low'];
export const quality = [
  { starBudget: 2_600_000, bloomMips: 6, magBias: 0, maxPixels: 3840 * 2160, startScale: 1, volScale: 0.42, volSteps: 34, fillGrid: 32, farStars: 1, galDetail: 3 },
  { starBudget: 1_200_000, bloomMips: 5, magBias: -0.6, maxPixels: 2560 * 1440, startScale: 0.85, volScale: 0.4, volSteps: 26, fillGrid: 24, farStars: 0.5, galDetail: 2 },
  { starBudget: 500_000, bloomMips: 4, magBias: -1.3, maxPixels: 1280 * 720, startScale: 0.7, volScale: 0.34, volSteps: 16, fillGrid: 16, farStars: 0, galDetail: 1 },
][lv];
