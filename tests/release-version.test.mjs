// The release number: which pull request a commit names, the step a set of labels gives, and the next version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latestTag, prNumber, bumpFor, nextVersion } from '../tools/release-version.mjs';

test('the latest tag is the highest version, compared as numbers', () => {
  assert.equal(latestTag(['v0.9.2', 'v0.10.5', 'v0.10.17', 'v0.10.6']), 'v0.10.17');
  assert.equal(latestTag(['v1.0.0', 'v0.99.99']), 'v1.0.0');
  assert.equal(latestTag(['nightly', 'v1.2', 'v1.2.3-rc1']), '');
  assert.equal(latestTag([]), '');
});

test('a commit names its pull request in either merge style', () => {
  assert.equal(prNumber('Quasars: the far universe gets its beacons (#42)'), 42);
  assert.equal(prNumber('Merge pull request #48 from julienbonastre/saturn-bugs'), 48);
  assert.equal(prNumber('Give back the cost PR 45 added (#52)'), 52);
  assert.equal(prNumber('Fix what (#12) broke, again (#57)'), 57);
});

test('a commit that names no pull request gives none', () => {
  assert.equal(prNumber('Tidy the README'), 0);
  assert.equal(prNumber('See (#12) for why this is here'), 0);
  assert.equal(prNumber("Merge branch 'main' into quasars"), 0);
});

test('the highest label among the merged pull requests decides the step', () => {
  assert.equal(bumpFor([]), 'patch');
  assert.equal(bumpFor([[], []]), 'patch');
  assert.equal(bumpFor([['bug'], ['documentation']]), 'patch');
  assert.equal(bumpFor([['bug'], ['enhancement'], []]), 'minor');
  assert.equal(bumpFor([['enhancement'], ['enhancement']]), 'minor');
  assert.equal(bumpFor([['enhancement'], ['bug', 'major']]), 'major');
});

test('the next version steps on from the last tag', () => {
  assert.equal(nextVersion('v0.10.17', 'patch'), 'v0.10.18');
  assert.equal(nextVersion('v0.10.17', 'minor'), 'v0.11.0');
  assert.equal(nextVersion('v0.10.17', 'major'), 'v1.0.0');
  assert.equal(nextVersion('v0.9.9', 'patch'), 'v0.9.10');
});

test('the first release is v0.1.0 whatever the labels', () => {
  assert.equal(nextVersion('', 'patch'), 'v0.1.0');
  assert.equal(nextVersion('', 'major'), 'v0.1.0');
});

test('a tag or step it does not know is an error, not a guess', () => {
  assert.throws(() => nextVersion('nightly', 'patch'));
  assert.throws(() => nextVersion('v1.2.3', 'huge'));
});

// The quasars pull request was labelled "enhancement" and merged seconds before two others, so its own run was
// cancelled and the release that followed (v0.10.5 to v0.10.6) only looked at the last of the three.
test('three merges close together: the enhancement among them is counted', () => {
  const merged = [['enhancement'], [], []];
  assert.equal(nextVersion('v0.10.5', bumpFor(merged)), 'v0.11.0');
});
