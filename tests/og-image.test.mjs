// The link preview: the built page names an absolute og:image, and that picture is in the build and light enough.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const out = mkdtempSync(path.join(tmpdir(), 'og-'));
let html;
before(() => {
  // DATA_BASE keeps the build from copying the whole catalogue
  execFileSync(process.execPath, [path.join(root, 'web', 'build.mjs')], { env: { ...process.env, OUT: out, DATA_BASE: 'https://example.invalid/data/' }, stdio: 'ignore' });
  html = readFileSync(path.join(out, 'index.html'), 'utf8');
});

const meta = (k) => new RegExp(`<meta (?:property|name)="${k}" content="([^"]*)"`).exec(html)?.[1];

test('the page names an absolute https og:image and twitter:image', () => {
  assert.match(meta('og:image'), /^https:\/\/[^/]+\/\S+\.(jpg|png)$/);
  assert.equal(meta('twitter:image'), meta('og:image'));
  assert.equal(meta('twitter:card'), 'summary_large_image');
  assert.equal(meta('og:image:width'), '1200');
  assert.equal(meta('og:image:height'), '630');
  assert.ok(meta('og:image:alt').length > 10);
});

test('the image is in the build, under 300 kB, and is 1200 by 630', () => {
  const file = path.join(out, new URL(meta('og:image')).pathname);
  assert.ok(statSync(file).size < 300 * 1024, 'og image is too large');
  const b = readFileSync(file);
  if (b[0] === 0xff && b[1] === 0xd8) {   // JPEG: find the start-of-frame marker for its size
    let i = 2; while (i < b.length && !(b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2)) i += 2 + b.readUInt16BE(i + 2);
    assert.deepEqual([b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)], [1200, 630]);
  } else assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [1200, 630]);
});
