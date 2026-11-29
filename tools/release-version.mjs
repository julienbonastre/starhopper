// The number of the next release. Every pull request merged since the last release tag counts, not only the one
// whose merge started the run: when two merge close together the first one's run is cancelled, and its label
// would otherwise never be seen. The highest label among them decides the step: "major" for a change that breaks
// saved places or links, "enhancement" for a new feature, anything else a fix.
//
//   node tools/release-version.mjs                    the workflow: v<last tag>..HEAD, writes to $GITHUB_OUTPUT
//   node tools/release-version.mjs --from v0.10.5 --to v0.10.6     what that range would have been numbered
//
// Reads the repository with git and the pull requests with gh (GH_TOKEN, read-only). It never creates a tag.

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const VERSION = /^v(\d+)\.(\d+)\.(\d+)$/;

// ---- the pure part

// The highest version tag in a list of tag names, or '' when there is none.
export function latestTag(tags) {
  const key = (t) => t.match(VERSION).slice(1).map(Number);
  return tags.filter((t) => VERSION.test(t)).sort((a, b) => {
    const x = key(a), y = key(b);
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  }).pop() || '';
}

// The pull request a commit on main names in its subject: "Title (#12)" for a squash or rebase merge,
// "Merge pull request #12 from ..." for a merge commit. 0 when it names none.
export function prNumber(subject) {
  const m = subject.match(/^Merge pull request #(\d+) /) || subject.match(/\(#(\d+)\)\s*$/);
  return m ? Number(m[1]) : 0;
}

// The step for a set of merged pull requests, each given as its list of label names.
export function bumpFor(labelLists) {
  const all = new Set(labelLists.flat());
  return all.has('major') ? 'major' : all.has('enhancement') ? 'minor' : 'patch';
}

// The version after `last` ('' when nothing has been released yet).
export function nextVersion(last, bump) {
  if (!last) return 'v0.1.0';
  const m = last.match(VERSION);
  if (!m) throw new Error(`not a release tag: ${last}`);
  const [ma, mi, pa] = m.slice(1).map(Number);
  if (bump === 'major') return `v${ma + 1}.0.0`;
  if (bump === 'minor') return `v${ma}.${mi + 1}.0`;
  if (bump === 'patch') return `v${ma}.${mi}.${pa + 1}`;
  throw new Error(`not a step: ${bump}`);
}

// ---- the part that reads git and GitHub

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const lines = (s) => (s ? s.split('\n') : []);

// A gh api call as parsed JSON; null when GitHub answers 404. Anything else that fails is tried three times and
// then thrown, because a release numbered without its labels cannot be renumbered afterwards.
function api(path) {
  for (let attempt = 1; ; attempt++) {
    try {
      return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }));
    } catch (e) {
      const said = `${e.stderr || ''}${e.stdout || ''}`;
      if (/HTTP 404/.test(said)) return null;
      if (attempt === 3) throw new Error(`gh api ${path}: ${said.trim() || e.message}`);
    }
  }
}

// The pull requests merged in from..to (from '' means the whole history), oldest first. Only main's own line of
// commits is read, so the commits a merged branch brought with it are not mistaken for merges.
export function mergedPulls(repo, from, to) {
  const range = from ? `${from}..${to}` : to;
  const commits = lines(git('log', '--first-parent', '--reverse', '--format=%H %s', range)).map((l) => {
    const i = l.indexOf(' ');
    return { sha: l.slice(0, i), subject: l.slice(i + 1) };
  });
  const pulls = new Map();
  const add = (p) => { if (p && p.merged_at && !pulls.has(p.number)) pulls.set(p.number, { number: p.number, title: p.title, labels: p.labels.map((l) => l.name) }); };
  for (const c of commits) {
    const n = prNumber(c.subject);
    // a number that is an issue, or a pull request that was never merged, is not counted
    if (n) { if (!pulls.has(n)) add(api(`repos/${repo}/pulls/${n}`)); }
    // a commit that names no pull request: ask GitHub whether one put it there (a direct push has none)
    else for (const p of api(`repos/${repo}/commits/${c.sha}/pulls?per_page=100`) || []) add(p);
  }
  return { commits: commits.length, pulls: [...pulls.values()] };
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i < 0 ? '' : argv[i + 1]; };
  const dry = argv.includes('--from') || argv.includes('--to');
  const repo = process.env.GITHUB_REPOSITORY || execFileSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { encoding: 'utf8' }).trim();
  const to = arg('--to') || 'HEAD';
  const tags = (ref) => lines(git('tag', '--points-at', ref, '--list', 'v[0-9]*.[0-9]*.[0-9]*'));

  // A commit that already has its tag keeps that number: a rebuild for the previews, or a run tried again.
  const here = dry ? '' : latestTag(tags(to));
  const last = dry ? arg('--from') : latestTag(lines(git('tag', '--list', 'v[0-9]*.[0-9]*.[0-9]*')));
  let release = here, bump = '', found = { commits: 0, pulls: [] };
  if (!here) {
    if (last) found = mergedPulls(repo, last, to);
    bump = bumpFor(found.pulls.map((p) => p.labels));
    release = nextVersion(last, bump);
  }

  if (here) console.log(`${to} is already ${here}`);
  else {
    console.log(`${last || 'no release yet'} -> ${release} (${last ? bump : 'first release'}): ${found.commits} commits, ${found.pulls.length} pull requests`);
    for (const p of found.pulls) console.log(`  #${p.number} [${p.labels.join(', ')}] ${p.title}`);
    if (dry) console.log(`  it was tagged ${latestTag(tags(to)) || 'nothing'}`);
  }
  if (!dry && process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `release=${release}\nnew=${here ? 0 : 1}\nprevious=${here ? '' : last}\n`);
    console.log(`::notice::this build is ${release}${here ? '' : ' (new)'}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main(process.argv.slice(2));
