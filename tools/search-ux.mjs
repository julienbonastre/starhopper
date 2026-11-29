// Drives the menu's search box and asserts its behaviour; screenshots go to --out (default docs/pr-search-ux).
//   node tools/search-ux.mjs [--out docs/pr-search-ux]      Needs `npm run data && npm run build:dev` first.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), oi = args.indexOf('--out');
const out = path.resolve(oi < 0 ? path.join(root, 'docs/pr-search-ux') : args[oi + 1]); mkdirSync(out, { recursive: true });
const port = 8000 + Math.floor(Math.random() * 1000);
const { chromium } = createRequire(import.meta.url)('playwright');
const server = spawn(process.execPath, [path.join(root, 'web', 'serve.mjs'), String(port)], { stdio: 'ignore' });
let fails = 0;
const ok = (c, m, d) => { console.log((c ? 'ok   ' : 'FAIL ') + m + (c || !d ? '' : ' ' + JSON.stringify(d))); if (!c) fails++; };
try {
  await new Promise((r) => setTimeout(r, 500));
  const browser = await chromium.launch({ headless: true, ...(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : { channel: 'chrome' }), args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const modes = [['phone', { viewport: { width: 780, height: 360 }, hasTouch: true, isMobile: true }, true], ['kbd', { viewport: { width: 780, height: 360 }, hasTouch: true, isMobile: true }, true, 190], ['land', { viewport: { width: 2000, height: 932 }, hasTouch: true, isMobile: true }, true], ['small', { viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true }, true], ['desk', { viewport: { width: 1280, height: 800 } }, false]];
  for (const [name, opts, touch, kb] of modes) {
    const compact = (opts.viewport.height < 520) || kb;
    console.log('--- ' + name);
    const ctx = await browser.newContext({ deviceScaleFactor: 1, ...opts }), page = await ctx.newPage();
    page.on('pageerror', (e) => { console.log('pageerror: ' + e.message.slice(0, 300)); fails++; });
    await page.goto(`http://localhost:${port}/?offscreen&q=0`);
    await page.waitForFunction(() => window.SH && window.SH.ready, null, { timeout: 120000 });
    const st = () => page.evaluate(() => ({ menu: !document.body.classList.contains('fly'), val: document.getElementById('find').value, rows: document.querySelectorAll('#sug div').length, sugText: document.getElementById('sug').textContent, active: document.activeElement.id, x: !document.getElementById('fx').hidden }));
    const tap = async (sel) => { await page.locator(sel).first().scrollIntoViewIfNeeded(); const b = await page.locator(sel).first().boundingBox(); const hit = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e && (e.id || e.tagName); }, [b.x + b.width / 2, b.y + b.height / 2]); if (process.env.DBG) console.log('tap', sel, 'hits', hit); if (touch) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); else await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
    const openMenu = async () => { await unkb(); if (!(await st()).menu) { if (touch) await tap('#menu'); else await page.keyboard.press('Escape'); await page.waitForTimeout(500); } };
    const shot = (n) => page.screenshot({ path: path.join(out, `${name}-${n}.png`) });
    const resize = (h) => page.setViewportSize({ width: opts.viewport.width, height: h });
    const unkb = async () => { if (kb) { await resize(opts.viewport.height); await page.waitForTimeout(200); } };
    const vis = () => page.evaluate(() => { const h = innerHeight, i = document.getElementById('find').getBoundingClientRect(); return { h, input: i.top >= 0 && i.bottom <= h, rows: [...document.querySelectorAll('#sug div')].filter((r) => { const b = r.getBoundingClientRect(); return b.top >= 0 && b.bottom <= h; }).length }; });
    const type = async (t) => { if (kb) { await resize(kb); await page.waitForTimeout(200); } await tap('#find'); await page.keyboard.type(t, { delay: 30 }); };
    let s = await st(); ok(s.menu && !s.x, 'starts in the menu, no X');
    const a = await page.evaluate(() => { const f = document.getElementById('find'); return [f.type, f.enterKeyHint, f.autocomplete, f.autocapitalize, f.spellcheck, document.getElementById('fx').getAttribute('aria-label')]; });
    ok(a.join() === 'search,search,off,none,false,Clear search', 'attributes ' + a.join());
    // typing: list opens, X shows, flight keys do not leak
    await type('ert'); await page.keyboard.type('0/'); await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');
    s = await st(); ok(s.rows > 0 && s.x && s.menu && s.active === 'find', `typing shows ${s.rows} suggestions, X, menu still open, focus kept`); await shot('1-typing');
    if (compact) { const v = await vis(); ok(v.input && v.rows >= 2, `compact: input and ${v.rows} suggestions inside the ${v.h}px viewport`, v); }
    const xb = await page.locator('#fx').boundingBox(); ok(xb.width >= 44 && xb.height >= 44, `X is ${xb.width}x${xb.height}`);
    // X clears and keeps focus
    await tap('#fx'); s = await st(); ok(!s.val && !s.rows && !s.x && s.active === 'find', 'X clears text and list, keeps focus');
    // outside tap closes the list but keeps the text
    await page.keyboard.type('ert', { delay: 30 });
    ok((await st()).rows > 0, 'typing again reopens the list');
    if (compact) { await page.mouse.click(4, 100); await page.waitForTimeout(300); s = await st(); ok(!s.rows && s.menu && s.val === 'ert', 'tap beside the card closes the list, text stays, menu stays open'); } else { await tap('h1'); s = await st(); ok(!s.rows && s.val === 'ert', 'tap outside closes the list, text stays'); } await shot('2-outside');
    // Enter with no match
    await page.fill('#find', 'zzqqxx'); await tap('#find'); await page.keyboard.press('Enter'); s = await st();
    ok(s.menu && s.val === 'zzqqxx' && /No match/.test(s.sugText), 'no match: text kept, message shown, menu open', s); await shot('3-nomatch');
    // Escape closes the list first, second Escape closes the menu (desktop)
    if (!touch) { await page.evaluate(() => document.getElementById('go').click()); await page.waitForTimeout(500); await openMenu(); await page.waitForTimeout(500); await type('zzqqxx'); await page.keyboard.press('Enter'); await page.keyboard.press('Escape'); s = await st(); ok(s.menu && !s.rows, 'Esc closes list only'); await page.keyboard.press('Escape'); await page.waitForTimeout(800); ok(!(await st()).menu, 'second Esc closes the menu'); await openMenu(); s = await st(); ok(!s.val && !s.rows, 'reopened empty'); }
    // Enter picks the top match
    await page.fill('#find', ''); await type('ert'); const top = await page.evaluate(() => document.querySelector('#sug span').textContent);
    await page.keyboard.press('Enter'); await page.waitForTimeout(800); await unkb(); s = await st();
    const tgt = await page.evaluate(() => document.getElementById('tbn').textContent);
    ok(!s.menu && !s.val && !s.rows && s.active !== 'find' && tgt.startsWith(top), `Enter: target "${tgt}" = top "${top}", menu closed, cleared, blurred`); await shot('4-after-enter');
    await openMenu(); s = await st(); ok(s.menu && !s.val && !s.rows && !s.x, 'reopened: empty box, no list, no X'); await shot('5-reopened');
    // tapping a suggestion behaves the same
    await type('vega'); await shot('6-vega'); await tap('#sug div:nth-child(1) span'); await page.waitForTimeout(800); s = await st();
    ok(!s.menu && !s.val && !s.rows && s.active !== 'find', 'tap on suggestion: closed, cleared, blurred');
    await openMenu(); s = await st(); ok(s.menu && !s.val && !s.rows, 'reopened empty again');
    // closing the menu with a half-typed word clears it
    await type('sat'); await page.evaluate(() => document.getElementById('go').click()); await page.waitForTimeout(500);
    ok(!(await st()).menu, 'menu closed with a half-typed word');
    await openMenu(); s = await st(); ok(s.menu && !s.val && !s.rows, 'half-typed word gone after reopening');
    await ctx.close();
  }
  await browser.close();
} finally { server.kill(); }
console.log(fails ? `${fails} FAILED` : 'all passed'); process.exit(fails ? 1 : 0);
