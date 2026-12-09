import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { UsageError, lockPath, pidAlive, readLock, removeLock, writeLock } from '../scripts/e2e-helpers.mjs';
import { ATTEMPT_PATTERN, attemptTime, cleanupMain, parseCleanupArgs, parseDuration } from '../scripts/e2e-cleanup.mjs';

const productRoot = path.resolve(import.meta.dirname, '..');
const A = 'squad-heroes-e2e-20261201100724';
const B = 'squad-heroes-e2e-20261201112732';
const OLD = 'squad-heroes-e2e-20261130131606';
const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
const fail = (stderr = 'boom') => ({ status: 1, stdout: '', stderr });
const NOW = new Date('2026-12-01T12:00:00Z');

// In-memory GitHub/tmux/git: records every mutating call so tests can assert what was (not) deleted.
function world({ active = 'example-account', scopes = 'delete_repo, project, repo, workflow', repos = [], projects = [], sessions = [], failRepoDelete = new Set(), goneOnDelete = new Set() } = {}) {
  const w = { active, repos: [...repos], projects: [...projects], sessions: [...sessions], deleted: [], calls: [], switches: [] };
  w.run = (command, args) => {
    const text = [command, ...args].join(' ');
    w.calls.push(text);
    if (text === 'gh api user --jq .login') return ok(`${w.active}\n`);
    if (text === 'gh api -i user') return ok(`HTTP/2.0 200 OK\nX-Oauth-Scopes: ${scopes}\n\n{}`);
    if (text.startsWith('gh auth switch')) { w.active = args[args.indexOf('-u') + 1]; w.switches.push(w.active); return ok(); }
    if (text.startsWith('gh repo list')) return ok(JSON.stringify(w.repos.map((repo) => ({ name: repo.name, isPrivate: repo.isPrivate ?? true, owner: { login: repo.owner ?? 'example-account' } }))));
    if (text.startsWith('gh project list')) return ok(JSON.stringify({ projects: w.projects }));
    if (text.startsWith('gh repo delete')) {
      const slug = args[2];
      if (failRepoDelete.has(slug)) return fail('HTTP 500: server error');
      if (goneOnDelete.has(slug)) return fail('GraphQL: Could not resolve to a Repository');
      w.repos = w.repos.filter((repo) => `${repo.owner ?? 'example-account'}/${repo.name}` !== slug);
      w.deleted.push(`repo:${slug}`);
      return ok();
    }
    if (text.startsWith('gh repo view')) return w.repos.some((repo) => `${repo.owner ?? 'example-account'}/${repo.name}` === args[2]) ? ok('{}') : fail('GraphQL: Could not resolve to a Repository');
    if (text.startsWith('gh project delete')) {
      w.projects = w.projects.filter((project) => String(project.number) !== args[2]);
      w.deleted.push(`project:${args[2]}`);
      return ok();
    }
    if (command === 'tmux' && args[0] === 'list-sessions') return w.sessions.length ? ok(w.sessions.map((s) => `${s.name}|${s.path}`).join('\n')) : fail('no server');
    if (command === 'tmux' && args[0] === 'kill-session') {
      w.sessions = w.sessions.filter((s) => `=${s.name}` !== args[2]);
      w.deleted.push(`tmux:${args[2]}`);
      return ok();
    }
    if (command === 'tmux' && args[0] === 'has-session') return w.sessions.some((s) => `=${s.name}` === args[2]) ? ok() : fail();
    if (command === 'git' && args[0] === 'worktree') return args[1] === 'list' ? ok('worktree /repo\n') : ok();
    throw new Error(`unexpected call: ${text}`);
  };
  return w;
}

function sandbox() {
  const dir = mkdtempSync(path.join(productRoot, 'e2e-test-'));
  mkdirSync(path.join(dir, 'e2e-logs'));
  mkdirSync(path.join(dir, 'e2e-work'));
  const attempt = (name, { workdir = true, log = true, state = true } = {}) => {
    if (workdir) mkdirSync(path.join(dir, 'e2e-work', name, name), { recursive: true });
    if (log) writeFileSync(path.join(dir, 'e2e-logs', `${name}.log`), 'x');
    if (state) writeFileSync(path.join(dir, 'e2e-logs', `state-${name}.json`), JSON.stringify({ name, owner: 'example-account', project: 1 }));
  };
  const has = (rel) => existsSync(path.join(dir, rel));
  return { dir, attempt, has, done: () => rmSync(dir, { recursive: true, force: true }) };
}

async function runCleanup(box, w, argv, { answer = 'n', isTTY = true, isAlive = () => false, env = { HEROES_E2E_ACCOUNT: 'example-account' } } = {}) {
  const out = [];
  const asked = [];
  const code = await cleanupMain({
    argv, run: w.run, cwd: box.dir, now: NOW, isTTY, isAlive, env, say: (line) => out.push(line),
    ask: async (prompt) => { asked.push(prompt); return answer; }, retry: { sleep: () => {}, log: () => {} },
  });
  return { code, out: out.join('\n'), asked };
}

const attemptRepos = [{ name: A }, { name: B }];
const attemptProjects = [{ number: 11, title: A }, { number: 12, title: B }];

test('only the exact generated name pattern matches', () => {
  for (const name of [A, B, OLD]) assert.match(name, ATTEMPT_PATTERN);
  for (const name of ['squad-heroes', 'squad-heroes-snake', 'squad-heroes-e2e', 'squad-heroes-e2e-2026120111273', 'squad-heroes-e2e-202612011127321', `${A}-real`,
    `x${A}`, `${A}\n`, 'squad-heroes-e2e-debug-202611301540', 'Squad-Heroes-E2E-20261201100724']) {
    assert.doesNotMatch(name, ATTEMPT_PATTERN, name);
  }
  assert.equal(attemptTime(A).toISOString(), '2026-12-01T10:07:24.000Z');
  assert.equal(attemptTime('squad-heroes-e2e-20261301100724'), null);
});

test('parseCleanupArgs validates switches, --only names and durations', () => {
  const options = parseCleanupArgs(['--dry-run', '--yes', '--only', `${A},${B}`, '--older-than', '2d', '--remote-only']);
  assert.deepEqual([options.dryRun, options.yes, options.only, options.olderThan, options.remoteOnly], [true, true, [A, B], 172_800_000, true]);
  assert.equal(parseCleanupArgs([], {}).account, null);
  assert.equal(parseCleanupArgs([], { HEROES_E2E_ACCOUNT: ' example-account ' }).account, 'example-account');
  assert.equal(parseCleanupArgs(['--account', 'other-account'], { HEROES_E2E_ACCOUNT: 'example-account' }).account, 'other-account');
  assert.throws(() => parseCleanupArgs(['--only', 'squad-heroes']), UsageError);
  assert.throws(() => parseCleanupArgs(['--local-only', '--remote-only']), UsageError);
  assert.throws(() => parseCleanupArgs(['--older-than', 'soon']), UsageError);
  assert.throws(() => parseCleanupArgs(['--bogus']), /Unbekannter/u);
  assert.equal(parseDuration('90m'), 5_400_000);
});

test('discovers attempts from logs, work dirs, repos, Projects and tmux, and ignores everything else', async () => {
  const box = sandbox();
  try {
    box.attempt(A);
    writeFileSync(path.join(box.dir, 'e2e-logs/squad-heroes-e2e-debug-202611301540.log'), 'x');
    mkdirSync(path.join(box.dir, 'e2e-work/other-dir'));
    const w = world({
      repos: [...attemptRepos, { name: 'squad-heroes' }, { name: 'squad-heroes-snake' }, { name: OLD, owner: 'someone-else' }, { name: `${A}-real` }],
      projects: [...attemptProjects, { number: 3, title: 'squad-heroes-snake' }],
      sessions: [{ name: 'IS1', path: path.join(box.dir, 'e2e-work', A, A) }, { name: 'IS329', path: '/home/x/CRAFT' }],
    });
    const { code, out } = await runCleanup(box, w, ['--dry-run']);
    assert.equal(code, 0, out);
    for (const expected of [A, B, `Repository example-account/${A}`, `Repository example-account/${B}`, 'Project #11', 'Project #12', 'tmux-Session IS1', `e2e-work/${A}`, `e2e-logs/state-${A}.json`]) assert.ok(out.includes(expected), expected);
    for (const unexpected of ['squad-heroes-snake', 'IS329', 'debug', 'other-dir', 'someone-else', `${A}-real`, 'Repository example-account/squad-heroes ']) assert.ok(!out.includes(unexpected), unexpected);
    assert.doesNotMatch(out, new RegExp(`${OLD}`, 'u'));
  } finally { box.done(); }
});

test('a repo that is not private is not touched', async () => {
  const box = sandbox();
  try {
    const w = world({ repos: [{ name: A, isPrivate: false }] });
    const { code, out } = await runCleanup(box, w, ['--yes']);
    assert.equal(code, 0);
    assert.match(out, /nicht privat/u);
    assert.deepEqual(w.deleted, []);
  } finally { box.done(); }
});

test('--dry-run deletes nothing', async () => {
  const box = sandbox();
  try {
    box.attempt(A);
    const w = world({ repos: attemptRepos, projects: attemptProjects });
    const { code, out, asked } = await runCleanup(box, w, ['--dry-run', '--yes']);
    assert.equal(code, 0);
    assert.match(out, /--dry-run: nichts gelöscht/u);
    assert.deepEqual([w.deleted, asked], [[], []]);
    assert.ok(box.has(`e2e-work/${A}`) && box.has(`e2e-logs/${A}.log`));
  } finally { box.done(); }
});

test('the confirmation defaults to No and without TTY --yes is required', async () => {
  const box = sandbox();
  try {
    box.attempt(A);
    const w = world({ repos: attemptRepos, projects: attemptProjects });
    for (const answer of ['', 'n', 'nein', 'x']) {
      const { code, out, asked } = await runCleanup(box, w, [], { answer });
      assert.equal(code, 0);
      assert.match(asked[0], /\[j\/N\]/u);
      assert.match(out, /Abgebrochen/u);
    }
    assert.deepEqual(w.deleted, []);
    assert.ok(box.has(`e2e-work/${A}`));
    const noTty = await runCleanup(box, w, [], { isTTY: false });
    assert.equal(noTty.code, 64);
    assert.deepEqual(w.deleted, []);
    const yes = await runCleanup(box, w, [], { answer: 'j' });
    assert.equal(yes.code, 0, yes.out);
    assert.ok(w.deleted.includes(`repo:example-account/${A}`));
  } finally { box.done(); }
});

test('--yes removes everything remote and local, and a second run finds nothing', async () => {
  const box = sandbox();
  try {
    box.attempt(A);
    box.attempt(B);
    const w = world({ repos: [...attemptRepos, { name: 'squad-heroes' }], projects: attemptProjects, sessions: [{ name: 'IS1', path: path.join(box.dir, 'e2e-work', B) }] });
    const first = await runCleanup(box, w, ['--yes']);
    assert.equal(first.code, 0, first.out);
    assert.deepEqual(w.deleted.sort(), [`project:11`, `project:12`, `repo:example-account/${A}`, `repo:example-account/${B}`, 'tmux:=IS1'].sort());
    assert.deepEqual(w.repos.map((repo) => repo.name), ['squad-heroes']);
    for (const name of [A, B]) assert.ok(!box.has(`e2e-work/${name}`) && !box.has(`e2e-logs/${name}.log`) && !box.has(`e2e-logs/state-${name}.json`));
    const before = w.deleted.length;
    const second = await runCleanup(box, w, ['--yes']);
    assert.equal(second.code, 0);
    assert.match(second.out, /nichts zu löschen/u);
    assert.equal(w.deleted.length, before);
  } finally { box.done(); }
});

test('things that vanish between listing and deleting count as already gone, not as errors', async () => {
  const box = sandbox();
  try {
    box.attempt(A, { workdir: false });
    const w = world({ repos: [{ name: A }], goneOnDelete: new Set([`example-account/${A}`]) });
    w.repos = [{ name: A }];
    const run = w.run;
    w.run = (command, args) => { // the repo disappears right when the delete is attempted
      const result = run(command, args);
      if (args[0] === 'repo' && args[1] === 'delete') w.repos = [];
      return result;
    };
    const { code, out } = await runCleanup(box, w, ['--yes']);
    assert.equal(code, 0, out);
    assert.match(out, /war schon weg/u);
  } finally { box.done(); }
});

test('a failing step does not stop the others, keeps that attempt\'s logs and exits non-zero', async () => {
  const box = sandbox();
  try {
    box.attempt(A);
    box.attempt(B);
    const w = world({ repos: attemptRepos, projects: attemptProjects, failRepoDelete: new Set([`example-account/${A}`]) });
    const { code, out } = await runCleanup(box, w, ['--yes']);
    assert.equal(code, 1);
    assert.match(out, /1 fehlgeschlagen/u);
    assert.ok(w.deleted.includes(`repo:example-account/${B}`) && w.deleted.includes('project:11'));
    assert.ok(box.has(`e2e-logs/state-${A}.json`) && !box.has(`e2e-work/${A}`));
    assert.ok(!box.has(`e2e-logs/state-${B}.json`));
  } finally { box.done(); }
});

test('a running attempt (live lock) is skipped, a stale lock is removed with the attempt', async () => {
  const box = sandbox();
  try {
    box.attempt(A);
    box.attempt(B);
    writeFileSync(lockPath(path.join(box.dir, 'e2e-logs'), A), JSON.stringify({ pid: 4242 }));
    writeFileSync(lockPath(path.join(box.dir, 'e2e-logs'), B), JSON.stringify({ pid: 4343 }));
    const w = world({ repos: attemptRepos, projects: attemptProjects });
    const { code, out } = await runCleanup(box, w, ['--yes', '--remote-only'], { isAlive: (pid) => pid === 4242 });
    assert.equal(code, 0, out);
    assert.match(out, new RegExp(`Übersprungen: ${A} \\(läuft noch \\(PID 4242\\)\\)`, 'u'));
    assert.deepEqual(w.deleted.sort(), ['project:12', `repo:example-account/${B}`].sort());
    const local = await runCleanup(box, w, ['--yes', '--local-only'], { isAlive: (pid) => pid === 4242 });
    assert.equal(local.code, 0);
    assert.ok(box.has(`e2e-work/${A}`) && box.has(`e2e-logs/lock-${A}.json`));
    assert.ok(!box.has(`e2e-work/${B}`) && !box.has(`e2e-logs/lock-${B}.json`));
  } finally { box.done(); }
});

test('--only and --older-than narrow the plan', async () => {
  const box = sandbox();
  try {
    box.attempt(A);
    box.attempt(B);
    box.attempt(OLD);
    const w = world({ repos: [...attemptRepos, { name: OLD }], projects: attemptProjects });
    const only = await runCleanup(box, w, ['--yes', '--only', B]);
    assert.equal(only.code, 0);
    assert.deepEqual(w.deleted.sort(), ['project:12', `repo:example-account/${B}`].sort());
    assert.ok(box.has(`e2e-work/${A}`) && box.has(`e2e-work/${OLD}`) && !box.has(`e2e-work/${B}`));
    const older = await runCleanup(box, w, ['--yes', '--older-than', '12h']);
    assert.equal(older.code, 0);
    assert.ok(w.deleted.includes(`repo:example-account/${OLD}`) && !w.deleted.includes(`repo:example-account/${A}`));
    assert.ok(box.has(`e2e-work/${A}`) && !box.has(`e2e-work/${OLD}`));
  } finally { box.done(); }
});

test('a wrong active account needs consent, is switched for the run and restored afterwards', async () => {
  const box = sandbox();
  try {
    const w = world({ active: 'example-user', repos: attemptRepos, projects: attemptProjects });
    const refused = await runCleanup(box, w, ['--yes'], { isTTY: false });
    assert.equal(refused.code, 2);
    assert.deepEqual([w.deleted, w.switches], [[], []]);
    const declined = await runCleanup(box, w, ['--yes'], { answer: 'n' });
    assert.equal(declined.code, 2);
    assert.deepEqual(w.switches, []);
    const run = await runCleanup(box, w, ['--yes', '--switch-account']);
    assert.equal(run.code, 0, run.out);
    assert.deepEqual(w.switches, ['example-account', 'example-user']);
    assert.equal(w.active, 'example-user');
    assert.equal(w.deleted.length, 4);
    assert.match(run.out, /wiederhergestellt: example-user/u);
  } finally { box.done(); }
});

test('missing delete_repo scope stops before anything is deleted and only names the refresh command', async () => {
  const box = sandbox();
  try {
    const w = world({ scopes: 'repo, project', repos: attemptRepos, projects: attemptProjects });
    const { code } = await runCleanup(box, w, ['--yes']);
    assert.equal(code, 2);
    assert.deepEqual(w.deleted, []);
    assert.ok(!w.calls.some((call) => call.startsWith('gh auth refresh')));
  } finally { box.done(); }
});

test('--local-only makes no gh call and keeps remote things', async () => {
  const box = sandbox();
  try {
    box.attempt(A);
    const w = world({ repos: attemptRepos, projects: attemptProjects });
    const { code } = await runCleanup(box, w, ['--yes', '--local-only']);
    assert.equal(code, 0);
    assert.ok(!w.calls.some((call) => call.startsWith('gh ')));
    assert.deepEqual(w.deleted, []);
    assert.ok(!box.has(`e2e-work/${A}`));
  } finally { box.done(); }
});

test('a failing remote listing deletes nothing at all', async () => {
  const box = sandbox();
  try {
    box.attempt(A);
    const w = world({ repos: attemptRepos });
    const run = w.run;
    w.run = (command, args) => (args[0] === 'repo' && args[1] === 'list' ? fail('HTTP 502') : run(command, args));
    const { code } = await runCleanup(box, w, ['--yes']);
    assert.equal(code, 2);
    assert.ok(box.has(`e2e-work/${A}`) && box.has(`e2e-logs/${A}.log`));
  } finally { box.done(); }
});

test('the run lock records the pid, is removed again and pidAlive tells live from dead processes', () => {
  const box = sandbox();
  try {
    const logDir = path.join(box.dir, 'e2e-logs');
    writeLock(logDir, A);
    assert.equal(readLock(lockPath(logDir, A)).pid, process.pid);
    assert.equal(pidAlive(process.pid), true);
    assert.equal(pidAlive(2 ** 22 + 12345), false);
    removeLock(logDir, A);
    assert.equal(box.has(`e2e-logs/lock-${A}.json`), false);
    removeLock(logDir, A);
  } finally { box.done(); }
});

test('cleanup without --account and HEROES_E2E_ACCOUNT stops before any gh call, unless it is local only', async () => {
  const box = sandbox();
  try {
    const w = world({ repos: [{ name: A }] });
    const remote = await runCleanup(box, w, ['--dry-run'], { env: {} });
    assert.equal(remote.code, 64);
    assert.equal(w.calls.length, 0);
    box.attempt(A, { log: true });
    const local = await runCleanup(box, w, ['--dry-run', '--local-only'], { env: {} });
    assert.equal(local.code, 0);
    assert.ok(!w.calls.some((call) => call.startsWith('gh ')), w.calls.join('\n'));
  } finally { box.done(); }
});
