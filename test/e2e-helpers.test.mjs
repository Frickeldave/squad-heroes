import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UsageError, addIssueToProject, parseArgs, parseScopes, preflightPassed, redact, refreshCommand, renderPreflight, renderResults,
  runPreflight, semverAtLeast, statusFromIssueQuery, teamMemberSlug, timestampName, guardCleanupTarget,
  latestReleaseLabelTime, packageProblem, projectSettingsProblems, waitForFreshReleaseRun,
  configureRunProblem, missingLabels, updateMainCheckout, waitForGoLabel, goLabelProblem, reqengGoLabelProblem, GO_LABEL_WORKFLOW, GO_LABEL_TOUCH_COMMENT, GO_LABEL_BOARD_STATUS, verifyGoLabelAfterMove,
} from '../scripts/e2e-helpers.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { STUB_REQENG_COMMENT } from '../scripts/e2e-snake-stub.mjs';

const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
const fail = (stderr = '') => ({ status: 1, stdout: '', stderr });

function fakeRun({ login = 'example-account', scopes = "'repo', 'project', 'delete_repo', 'workflow'", squad = '2.0.1', repoExists = false, calls = [] } = {}) {
  return Object.assign((command, args) => {
    const text = [command, ...args].join(' ');
    calls.push(text);
    if (command === 'git') return ok('git version 2.43.0');
    if (command === 'tmux') return fail();
    if (command === 'squad') return squad ? ok(`squad ${squad}`) : fail();
    if (command === 'copilot') return ok('copilot 1.0');
    if (text === 'gh --version') return ok('gh version 2.0.0');
    if (text.startsWith('gh api user')) return ok(`${login}\n`);
    if (text.startsWith('gh auth status')) return ok(`  - Token scopes: ${scopes}\n`);
    if (text.startsWith('gh api graphql')) return ok('{"data":{"viewer":{"projectsV2":{"totalCount":0}}}}');
    if (text.startsWith('gh repo view')) return repoExists ? ok('{}') : fail('not found');
    return ok('{}');
  }, { calls });
}
const base = { options: { stage: 'stubs', account: 'example-account', reviewerAccount: null }, repoName: 'x' };

test('parseArgs accepts the documented switches and rejects unknown or incomplete ones', () => {
  const options = parseArgs(['--stage', 'all', '--keep', '--yes-manual', '--reviewer-account', 'bob', '--timeout-minutes', '5']);
  assert.deepEqual([options.stage, options.keep, options.assumeManual, options.reviewerAccount, options.timeoutMinutes], ['all', true, true, 'bob', 5]);
  assert.equal(parseArgs(['--assume-manual-done']).assumeManual, true);
  assert.equal(parseArgs([]).language, 'de');
  assert.equal(parseArgs([], {}).account, null);
  assert.equal(parseArgs([], { HEROES_E2E_ACCOUNT: 'example-account' }).account, 'example-account');
  assert.equal(parseArgs(['--account', 'other-account'], { HEROES_E2E_ACCOUNT: 'example-account' }).account, 'other-account');
  assert.equal(parseArgs(['--language', 'en']).language, 'en');
  assert.throws(() => parseArgs(['--language', 'fr']), UsageError);
  assert.throws(() => parseArgs(['--stage', 'x']), UsageError);
  assert.throws(() => parseArgs(['--bogus']), /Unbekannter/u);
  assert.throws(() => parseArgs(['--only', 'work']), /--resume/u);
  assert.throws(() => parseArgs(['--only', 'nope', '--resume', 'n']), UsageError);
});

test('semver, scopes and refresh command helpers', () => {
  assert.equal(semverAtLeast('2.0.0', '2.0.0'), true);
  assert.equal(semverAtLeast('1.9.9', '2.0.0'), false);
  assert.deepEqual(parseScopes("  - Token scopes: 'repo', 'project'\n"), ['repo', 'project']);
  assert.deepEqual(parseScopes('Token scopes: repo, workflow'), ['repo', 'workflow']);
  assert.equal(refreshCommand(['project', 'delete_repo']), 'gh auth refresh -h github.com -s project,delete_repo');
});

test('preflight passes with everything present and reports optional gaps as warnings', () => {
  const checks = runPreflight({ ...base, run: fakeRun() });
  assert.equal(preflightPassed(checks), true);
  assert.equal(checks.find(({ id }) => id === 'tmux').level, 'warn');
  assert.equal(checks.find(({ id }) => id === 'reviewer').level, 'warn');
  assert.match(renderPreflight(checks), /Alle Pflicht-Voraussetzungen erfüllt/u);
});

test('preflight collects all failures with exact fix commands and creates nothing', () => {
  const run = fakeRun({ login: 'someone', scopes: "'repo'", squad: '', repoExists: true });
  const checks = runPreflight({ ...base, run });
  const red = checks.filter(({ level }) => level === 'fail').map(({ id }) => id);
  for (const id of ['squad', 'account', 'scopes', 'workflow-run', 'repo-create', 'collision']) assert.ok(red.includes(id), id);
  const text = renderPreflight(checks);
  assert.match(text, /gh auth switch -u example-account/u);
  assert.match(text, /gh auth refresh -h github\.com -s project,delete_repo,workflow/u);
  assert.equal(preflightPassed(checks), false);
  assert.ok(run.calls.every((call) => !/repo create|project create|auth switch|auth refresh/u.test(call)));
});

test('stage real requires the copilot CLI; stubs only warn', () => {
  const noCopilot = (command, args) => (command === 'copilot' ? fail() : fakeRun()(command, args));
  assert.equal(runPreflight({ ...base, run: noCopilot }).find(({ id }) => id === 'copilot').level, 'warn');
  assert.equal(runPreflight({ ...base, options: { ...base.options, stage: 'real' }, run: noCopilot }).find(({ id }) => id === 'copilot').level, 'fail');
});

test('reviewer account must be logged in', () => {
  const run = (command, args) => (args.includes('token') ? fail() : fakeRun()(command, args));
  const checks = runPreflight({ ...base, options: { ...base.options, reviewerAccount: 'bob' }, run });
  assert.equal(checks.find(({ id }) => id === 'reviewer').level, 'fail');
});

test('status query parsing picks the configured project item', () => {
  const payload = { data: { repository: { issue: { projectItems: { nodes: [
    { id: 'A', project: { id: 'P1', number: 2 }, fieldValueByName: { name: 'Done' } },
    { id: 'B', project: { id: 'P2', number: 7 }, fieldValueByName: { name: 'In Review' } },
  ] } } } } };
  assert.deepEqual(statusFromIssueQuery(payload, 7), { item: 'B', status: 'In Review', projectId: 'P2' });
  assert.deepEqual(statusFromIssueQuery(payload, 9), { item: null, status: null });
});

test('project settings: enabled status-writing built-ins and a hidden Labels field are reported, a Status-grouped Board with Labels is fine', () => {
  const view = (extra = {}) => ({ number: 1, layout: 'BOARD_LAYOUT', configuration: { visibleFields: { nodes: [{ name: 'Title' }, { name: 'Labels' }] } }, groupByFields: { nodes: [] }, verticalGroupByFields: { nodes: [{ name: 'Status' }] }, ...extra });
  const payload = (workflows, views) => ({ data: { node: { workflows: { nodes: workflows }, views: { nodes: views } } } });
  const clean = projectSettingsProblems(payload([{ name: 'Item added to project', enabled: true }, { name: 'Item closed', enabled: false }], [view()]));
  assert.deepEqual(clean, { workflows: [], view: [] });
  const bad = projectSettingsProblems(payload([{ name: 'Item closed', enabled: true }, { name: 'Pull request merged', enabled: true }], [view({ configuration: { visibleFields: { nodes: [{ name: 'Title' }] } }, groupByFields: { nodes: [{ name: 'Assignees' }] } })]));
  assert.match(bad.workflows[0], /Item closed, Pull request merged/u);
  assert.equal(bad.view.length, 2);
  assert.match(projectSettingsProblems({}).workflows[0], /nicht lesbar/u);
});

test('report, names, redaction and cleanup guard', () => {
  assert.match(renderResults([{ phase: 'repo', status: 'ok', ms: 65_000 }]), /repo\s+ok\s+1m 05s/u);
  assert.match(timestampName(new Date('2026-01-02T03:04:05Z')), /^squad-heroes-e2e-20260102030405$/u);
  assert.equal(teamMemberSlug('| Name | Role |\n|---|---|\n| nick | DevOps |'), 'nick');
  assert.equal(redact(`token ghp_${'a'.repeat(30)}`), 'token [redacted]');
  assert.equal(guardCleanupTarget('/w/e2e-work', '/w/e2e-work/x'), true);
  assert.equal(guardCleanupTarget('/w/e2e-work', '/w/e2e-work'), false);
  assert.equal(guardCleanupTarget('/w/e2e-work', '/w/other'), false);
});

test('stub model probes are read-only', async () => {
  const { existsSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const path = await import('node:path');
  const { cleanup, fixture } = await import('./helpers.mjs');
  const root = fixture();
  try {
    const result = spawnSync(process.execPath, [
      path.resolve(import.meta.dirname, '../scripts/e2e-stub-copilot.mjs'),
      'config', 'model', 'mai-code-2',
    ], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, E2E_STUB_FLOW: 'work' },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(path.join(root, 'src/snake.mjs')), false);
  } finally {
    cleanup(root);
  }
});

test('--preflight-only with the fake gh reports problems in one report and calls nothing mutating', async () => {
  const { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const path = await import('node:path');
  const productRoot = path.resolve(import.meta.dirname, '..');
  const dir = mkdtempSync(path.join(productRoot, 'e2e-test-'));
  try {
    mkdirSync(path.join(dir, 'bin'));
    writeFileSync(path.join(dir, 'bin/gh'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(productRoot, 'test/fake-gh.mjs')}" "$@"\n`);
    chmodSync(path.join(dir, 'bin/gh'), 0o755);
    const log = path.join(dir, 'gh.log');
    writeFileSync(log, '');
    const env = { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, FAKE_GH_STATE: path.join(dir, 's.json'), FAKE_GH_LOG: log };
    delete env.HEROES_E2E_ACCOUNT;
    const missing = spawnSync(process.execPath, [path.join(productRoot, 'scripts/e2e-snake.mjs'), '--preflight-only'], { cwd: dir, encoding: 'utf8', env });
    assert.equal(missing.status, 64);
    assert.match(missing.stderr, /--account NAME angeben oder die Umgebungsvariable HEROES_E2E_ACCOUNT setzen/u);
    assert.equal(readFileSync(log, 'utf8'), '');
    const result = spawnSync(process.execPath, [path.join(productRoot, 'scripts/e2e-snake.mjs'), '--preflight-only'], {
      cwd: dir, encoding: 'utf8', env: { ...env, HEROES_E2E_ACCOUNT: 'example-account' },
    });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stdout, /Voraussetzungen:/u);
    assert.match(result.stdout, /fehlt: delete_repo, workflow/u);
    assert.match(result.stdout, /gh auth refresh -h github\.com -s delete_repo,workflow/u);
    assert.match(result.stdout, /nichts angelegt/u);
    assert.doesNotMatch(readFileSync(log, 'utf8'), /"create"|createProjectV2|"delete"/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const ISSUE_URL = 'https://github.com/o/r/issues/1';
const CONFLICT = fail('GraphQL: Your attempt to move this item created a temporary conflict. Please try again. (addProjectV2ItemById)');

// Fake gh for the Project add: `adds` are the answers to item-add in order; `members` the item-list contents per call.
function fakeProject({ adds = [ok()], members = [[]] } = {}) {
  const calls = [];
  let lists = 0;
  let addCount = 0;
  const run = (command, args) => {
    calls.push(args.slice(0, 2).join(' '));
    if (args[1] === 'item-list') return ok(JSON.stringify({ items: members[Math.min(lists++, members.length - 1)] }));
    if (args[1] === 'item-add') return adds[Math.min(addCount++, adds.length - 1)];
    throw new Error(`unexpected gh call: ${args.join(' ')}`);
  };
  return { run, calls, adds: () => addCount };
}
const present = [{ id: 'I1', content: { number: 1, repository: 'O/R', url: ISSUE_URL } }];
const add = (project, extra = {}) => {
  const delays = [];
  const result = addIssueToProject({ run: project.run, project: 12, owner: 'o', repo: 'r', issue: 1, url: ISSUE_URL, retry: { sleep: (ms) => delays.push(ms), log: () => {}, ...extra } });
  return { result, delays };
};

test('addIssueToProject retries a transient conflict and then succeeds', () => {
  const project = fakeProject({ adds: [CONFLICT, CONFLICT, ok()] });
  const { result, delays } = add(project);
  assert.deepEqual([result.status, result.present, project.adds(), delays], [0, false, 3, [1000, 2000]]);
});

test('addIssueToProject treats an add that went through despite the conflict as done and does not add twice', () => {
  const project = fakeProject({ adds: [CONFLICT], members: [[], present] });
  const { result } = add(project);
  assert.deepEqual([result.status, result.present, project.adds()], [0, true, 1]);
});

test('addIssueToProject does not re-add an issue that is already an item', () => {
  const project = fakeProject({ members: [present] });
  const { result, delays } = add(project);
  assert.deepEqual([result.status, result.present, project.adds(), delays], [0, true, 0, []]);
});

test('addIssueToProject fails with the original error after the last attempt', () => {
  const project = fakeProject({ adds: [CONFLICT] });
  const { result, delays } = add(project, { attempts: 4 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /temporary conflict/u);
  assert.deepEqual([project.adds(), delays], [4, [1000, 2000, 4000]]);
});

test('addIssueToProject does not retry permanent errors', () => {
  const project = fakeProject({ adds: [fail('GraphQL: Could not resolve to a ProjectV2 with the number 12.')] });
  const { result, delays } = add(project);
  assert.deepEqual([result.status, project.adds(), delays], [1, 1, []]);
});

test('addIssueToProject still adds when the item list is unreadable', () => {
  const project = fakeProject();
  const run = (command, args) => (args[1] === 'item-list' ? fail('boom') : project.run(command, args));
  const result = addIssueToProject({ run, project: 12, owner: 'o', repo: 'r', issue: 1, url: ISSUE_URL, retry: { sleep: () => {}, log: () => {} } });
  assert.deepEqual([result.status, project.adds()], [0, 1]);
});

test('packageProblem demands the installer-created name and a strict X.Y.Z version', () => {
  assert.equal(packageProblem({ name: 'demo', version: '0.1.0', scripts: {} }), null);
  assert.match(packageProblem({ version: '0.1.0' }), /name/u);
  assert.match(packageProblem({ name: 'demo' }), /Version/u);
  assert.match(packageProblem({ name: 'demo', version: '1.0' }), /1\.0/u);
  assert.match(packageProblem(null), /name/u);
});

const labelEvents = [
  { event: 'labeled', label: { name: 'squad' }, created_at: '2026-12-01T10:05:00Z' },
  { event: 'labeled', label: { name: 'release:no' }, created_at: '2026-12-01T10:01:00Z' },
  { event: 'unlabeled', label: { name: 'release:no' }, created_at: '2026-12-01T10:02:00Z' },
  { event: 'labeled', label: { name: 'release:yes' }, created_at: '2026-12-01T10:03:00Z' },
];

test('latestReleaseLabelTime ignores other labels and unlabel events', () => {
  assert.equal(latestReleaseLabelTime(labelEvents), '2026-12-01T10:03:00Z');
  assert.equal(latestReleaseLabelTime([{ event: 'labeled', label: { name: 'squad' }, created_at: 'x' }]), null);
  assert.equal(latestReleaseLabelTime(null), null);
});

function releaseRuns({ events = labelEvents, batches }) {
  let poll = 0;
  const calls = [];
  const run = (command, args) => {
    calls.push(args.join(' '));
    if (args[0] === 'api') return ok(JSON.stringify(events));
    return ok(JSON.stringify(batches[Math.min(poll++, batches.length - 1)]));
  };
  return { run, calls };
}

test('waitForFreshReleaseRun skips the stale failed run and returns the one started by the label', async () => {
  const stale = { databaseId: 1, createdAt: '2026-12-01T10:00:30Z', conclusion: 'failure' };
  const fresh = { databaseId: 2, createdAt: '2026-12-01T10:03:02Z', conclusion: null };
  const { run, calls } = releaseRuns({ batches: [[stale], [fresh, stale]] });
  let clock = 0;
  const result = await waitForFreshReleaseRun({ run, repo: 'me/demo', pr: 2, branch: 'squad/1-snake', sleep: async () => { clock += 5000; }, now: () => clock });
  assert.equal(result.run.databaseId, 2);
  assert.equal(result.since, '2026-12-01T10:03:00Z');
  assert.ok(calls.some((call) => /--workflow heroes-release-label\.yml/u.test(call) && /--branch squad\/1-snake/u.test(call)));
});

test('waitForFreshReleaseRun gives up after the timeout and does nothing without a release label event', async () => {
  let clock = 0;
  const stale = { databaseId: 1, createdAt: '2026-12-01T10:00:30Z' };
  const { run } = releaseRuns({ batches: [[stale]] });
  const timedOut = await waitForFreshReleaseRun({ run, repo: 'me/demo', pr: 2, sleep: async () => { clock += 5000; }, now: () => clock, timeoutMs: 20_000 });
  assert.equal(timedOut.run, null);
  assert.equal(timedOut.since, '2026-12-01T10:03:00Z');
  const none = releaseRuns({ events: [], batches: [[stale]] });
  assert.deepEqual(await waitForFreshReleaseRun({ run: none.run, repo: 'me/demo', pr: 2, sleep: async () => {} }), { run: null, since: null });
  assert.equal(none.calls.length, 1);
});

test('missingLabels and configureRunProblem judge what gh label list / gh run list return', () => {
  assert.deepEqual(missingLabels([{ name: 'squad' }, { name: 'go:no' }], ['squad', 'go:no', 'release:no']), ['release:no']);
  assert.deepEqual(missingLabels(null, ['squad']), ['squad']);
  assert.equal(configureRunProblem([]), null);
  assert.equal(configureRunProblem([{ status: 'in_progress', conclusion: null, databaseId: 1 }]), null);
  assert.equal(configureRunProblem([{ status: 'completed', conclusion: 'success', databaseId: 1 }]), null);
  assert.match(configureRunProblem([{ status: 'completed', conclusion: 'failure', databaseId: 42 }]), /gh run view 42 --log-failed/u);
});

test('the stub ReqEng refines the rough ticket as a comment with acceptance criteria and open questions in both languages', () => {
  assert.match(STUB_REQENG_COMMENT.de, /Akzeptanzkriterien/u);
  assert.match(STUB_REQENG_COMMENT.de, /Offene Fragen/u);
  assert.match(STUB_REQENG_COMMENT.en, /acceptance criteria/iu);
  assert.match(STUB_REQENG_COMMENT.en, /open questions/iu);
});

// Real git: the merged game lives only on origin/main; the user's main checkout stays on the "Install" commit.
function mainCheckoutScenario() {
  const base = mkdtempSync(path.join(path.resolve(import.meta.dirname, '..'), '.main-checkout-test-'));
  const git = (cwd, ...args) => {
    const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result;
  };
  const origin = path.join(base, 'origin.git');
  const checkout = path.join(base, 'checkout');
  const other = path.join(base, 'other');
  git(base, 'init', '--bare', '-b', 'main', origin);
  git(base, 'clone', origin, checkout);
  writeFileSync(path.join(checkout, 'package.json'), JSON.stringify({ name: 'demo', scripts: { 'heroes:install': 'node install.mjs' } }));
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-m', 'Install squad-heroes');
  git(checkout, 'push', 'origin', 'main');
  git(base, 'clone', origin, other);
  writeFileSync(path.join(other, 'package.json'), JSON.stringify({ name: 'demo', scripts: { 'heroes:install': 'node install.mjs', dev: 'node dev-server.mjs', test: 'node --test' } }));
  git(other, 'commit', '-am', 'Merge PR: snake game');
  git(other, 'push', 'origin', 'main');
  const devScript = () => JSON.parse(readFileSync(path.join(checkout, 'package.json'), 'utf8')).scripts.dev ?? null;
  const run = (command, args, { cwd }) => spawnSync(command, args, { cwd, encoding: 'utf8' });
  git(checkout, 'fetch', 'origin');
  return { base, checkout, git, run, devScript };
}

test('updateMainCheckout reproduces and fixes "npm run dev: Missing script" in the main checkout after the merge', () => {
  const scenario = mainCheckoutScenario();
  try {
    assert.equal(scenario.devScript(), null);
    const result = updateMainCheckout({ run: scenario.run, dir: scenario.checkout, language: 'en' });
    assert.equal(result.pulled, true, result.instructions ?? '');
    assert.equal(scenario.devScript(), 'node dev-server.mjs');
  } finally {
    rmSync(scenario.base, { recursive: true, force: true });
  }
});

test('updateMainCheckout touches nothing on another branch or with tracked changes and names the exact commands', () => {
  const scenario = mainCheckoutScenario();
  try {
    writeFileSync(path.join(scenario.checkout, 'package.json'), '{"name":"edited"}');
    const dirty = updateMainCheckout({ run: scenario.run, dir: scenario.checkout, language: 'en' });
    assert.deepEqual([dirty.pulled, dirty.reason], [false, 'dirty']);
    assert.match(dirty.instructions, /git stash.*git pull --ff-only origin main/u);
    scenario.git(scenario.checkout, 'checkout', '--', 'package.json');
    assert.equal(scenario.devScript(), null);

    scenario.git(scenario.checkout, 'switch', '-c', 'feature');
    const branch = updateMainCheckout({ run: scenario.run, dir: scenario.checkout, language: 'de' });
    assert.deepEqual([branch.pulled, branch.reason, branch.detail], [false, 'branch', 'feature']);
    assert.match(branch.instructions, /git switch main && git pull --ff-only origin main/u);
  } finally {
    rmSync(scenario.base, { recursive: true, force: true });
  }
});

test('updateMainCheckout explains an untracked package-lock.json from a manual npm install that blocks the pull', () => {
  const scenario = mainCheckoutScenario();
  try {
    scenario.git(scenario.checkout, 'switch', '-c', 'tmp');
    scenario.git(scenario.checkout, 'switch', 'main');
    // The merged commit also adds package-lock.json on origin/main; the local untracked copy makes the pull abort.
    const other = path.join(scenario.base, 'other');
    writeFileSync(path.join(other, 'package-lock.json'), '{}');
    scenario.git(other, 'add', 'package-lock.json');
    scenario.git(other, 'commit', '-m', 'lockfile');
    scenario.git(other, 'push', 'origin', 'main');
    writeFileSync(path.join(scenario.checkout, 'package-lock.json'), '{"local":true}');
    const result = updateMainCheckout({ run: scenario.run, dir: scenario.checkout, language: 'en' });
    assert.deepEqual([result.pulled, result.reason], [false, 'pull-failed']);
    assert.match(result.instructions, /package-lock\.json/u);
    assert.ok(existsSync(path.join(scenario.checkout, 'package-lock.json')));
    assert.equal(scenario.devScript(), null);
  } finally {
    rmSync(scenario.base, { recursive: true, force: true });
  }
});

// Fake gh: a comment (touch) starts an `issue_comment` run when `touchStartsRun`, `workflow run` a `workflow_dispatch` run; a started run completes on the
// next `run list` with `conclusion` and (when `effect`) swaps the label.
function fakeGoSync({ labels = ['go:no'], effect = 'go:needs-research', touchOk = true, touchStartsRun = true, dispatchOk = true, conclusion = 'success', staleRun = 50, hang = false } = {}) {
  const state = { labels: [...labels], runs: [{ databaseId: staleRun, status: 'completed', conclusion: 'failure', event: 'issue_comment' }], touched: 0, dispatched: 0, calls: [] };
  const start = (event) => state.runs.unshift({ databaseId: staleRun + 10 + state.runs.length, status: 'in_progress', conclusion: '', event });
  const run = (command, args) => {
    const text = [command, ...args].join(' ');
    state.calls.push(text);
    if (text.startsWith('gh issue view')) {
      if (effect && state.runs[0].databaseId > staleRun && state.runs[0].status === 'completed') state.labels = [effect];
      return ok(JSON.stringify({ labels: state.labels.map((name) => ({ name })) }));
    }
    if (text.startsWith('gh issue comment')) {
      if (!touchOk) return fail('HTTP 403: Resource not accessible');
      state.touched += 1;
      if (touchStartsRun) start('issue_comment');
      return ok();
    }
    if (text.startsWith('gh workflow run')) {
      if (!dispatchOk) return fail('could not find any workflows named heroes-go-label-sync.yml');
      state.dispatched += 1;
      start('workflow_dispatch');
      return ok();
    }
    if (text.startsWith('gh run list')) {
      if (!hang && state.runs[0].status === 'in_progress') state.runs[0] = { ...state.runs[0], status: 'completed', conclusion };
      return ok(JSON.stringify(state.runs));
    }
    return fail('unexpected');
  };
  return { run, state };
}
const clockOf = () => { let clock = 0; return { now: () => clock, sleep: async () => { clock += 5000; } }; };

test('reqengGoLabelProblem accepts exactly go:needs-research or exactly go:yes after a reqeng session', () => {
  assert.equal(reqengGoLabelProblem(['squad', 'go:needs-research']), null);
  assert.equal(reqengGoLabelProblem(['squad', 'go:yes']), null);
  for (const labels of [['go:no'], ['go:needs-research', 'go:yes'], ['squad'], [], undefined]) {
    assert.match(reqengGoLabelProblem(labels), /genau go:needs-research .* oder genau go:yes/u, JSON.stringify(labels));
  }
});

test('goLabelProblem demands exactly the expected go label', () => {
  assert.equal(goLabelProblem(['bug', 'go:needs-research'], 'go:needs-research'), null);
  assert.match(goLabelProblem(['go:no', 'go:needs-research'], 'go:needs-research'), /go:no, go:needs-research/u);
  assert.match(goLabelProblem([], 'go:no'), /keins/u);
});

test('waitForGoLabel touches the issue with a comment, sees the issue_comment run and needs no dispatch', async () => {
  const { run, state } = fakeGoSync();
  const lines = [];
  assert.equal(await waitForGoLabel({ run, repo: 'me/demo', issue: 7, expected: 'go:needs-research', log: (line) => lines.push(line), ...clockOf() }), null);
  assert.deepEqual([state.touched, state.dispatched], [1, 0]);
  assert.ok(state.calls.includes(`gh issue comment 7 --repo me/demo --body ${GO_LABEL_TOUCH_COMMENT}`));
  assert.match(lines.join('\n'), /Pfad: Kommentar-Touch/u);
  // The touch comment must never be mistaken for the stub's refinement the E2E looks for.
  assert.doesNotMatch(GO_LABEL_TOUCH_COMMENT, /akzeptanzkriterien|acceptance criteria/iu);
});

test('waitForGoLabel falls back to workflow_dispatch when the touch starts no run or cannot be posted, and logs the path', async () => {
  for (const options of [{ touchStartsRun: false }, { touchOk: false }]) {
    const { run, state } = fakeGoSync(options);
    const lines = [];
    assert.equal(await waitForGoLabel({ run, repo: 'me/demo', issue: 7, expected: 'go:needs-research', log: (line) => lines.push(line), ...clockOf() }), null);
    assert.equal(state.dispatched, 1);
    assert.ok(state.calls.includes(`gh workflow run ${GO_LABEL_WORKFLOW} --repo me/demo -f issue=7`));
    assert.match(lines.join('\n'), /Fallback auf workflow_dispatch[\s\S]*Pfad: workflow_dispatch/u);
  }
});

test('waitForGoLabel needs neither touch nor dispatch when the label is already right', async () => {
  const { run, state } = fakeGoSync({ labels: ['go:needs-research'] });
  assert.equal(await waitForGoLabel({ run, repo: 'me/demo', issue: 7, expected: 'go:needs-research', ...clockOf() }), null);
  assert.deepEqual([state.touched, state.dispatched], [0, 0]);
});

test('waitForGoLabel reports a failed sync run (ignoring the stale failed one), no run at all and an untouched go:yes issue', async () => {
  const failed = fakeGoSync({ effect: null, conclusion: 'failure' });
  assert.match(await waitForGoLabel({ run: failed.run, repo: 'me/demo', issue: 7, expected: 'go:needs-research', ...clockOf() }), /Lauf 61, issue_comment\) endete mit "failure".*HEROES_PROJECT_TOKEN/u);
  const missing = fakeGoSync({ touchStartsRun: false, dispatchOk: false });
  assert.match(await waitForGoLabel({ run: missing.run, repo: 'me/demo', issue: 7, expected: 'go:needs-research', timeoutMs: 90_000, ...clockOf() }), /Weder der Kommentar-Touch noch workflow_dispatch.*could not find any workflows/u);
  const yes = fakeGoSync({ labels: ['go:yes'], effect: null });
  assert.match(await waitForGoLabel({ run: yes.run, repo: 'me/demo', issue: 7, expected: 'go:needs-research', ...clockOf() }), /lief ohne Fehler.*go:yes/u);
  assert.deepEqual(yes.state.labels, ['go:yes']);
  // A skipped run (early exit of the job-level `if`) is not a failure of the workflow.
  const skipped = fakeGoSync({ effect: null, conclusion: 'skipped' });
  assert.match(await waitForGoLabel({ run: skipped.run, repo: 'me/demo', issue: 7, expected: 'go:needs-research', ...clockOf() }), /lief ohne Fehler \(Ergebnis: skipped\)/u);
});

test('verifyGoLabelAfterMove skips (no touch, no dispatch, no failure) while the board status is not the one the label mirrors', async () => {
  for (const [expected, status] of [['go:no', 'Needs Research'], ['go:needs-research', 'Backlog'], ['go:no', null]]) {
    const { run, state } = fakeGoSync({ effect: null });
    const result = await verifyGoLabelAfterMove({ readStatus: () => status, run, repo: 'me/demo', issue: 7, expected, ...clockOf() });
    assert.equal(result.outcome, 'skipped');
    assert.match(result.message, new RegExp(`Board-Status ist „${status ?? 'leer'}“, nicht „${GO_LABEL_BOARD_STATUS[expected]}“ → Label-Prüfung auf ${expected} übersprungen \\(nicht aussagekräftig`, 'u'));
    assert.deepEqual([state.touched, state.dispatched, state.calls.length], [0, 0, 0]);
  }
});

test('verifyGoLabelAfterMove still checks the label strictly when the board status matches', async () => {
  const good = fakeGoSync({ labels: ['go:needs-research'], effect: 'go:no' });
  assert.deepEqual(await verifyGoLabelAfterMove({ readStatus: () => 'Backlog', run: good.run, repo: 'me/demo', issue: 7, expected: 'go:no', ...clockOf() }), { outcome: 'ok' });
  const stuck = fakeGoSync({ labels: ['go:needs-research'], effect: null });
  const result = await verifyGoLabelAfterMove({ readStatus: () => 'Backlog', run: stuck.run, repo: 'me/demo', issue: 7, expected: 'go:no', ...clockOf() });
  assert.equal(result.outcome, 'failed');
  assert.match(result.problem, /erwartet genau go:no/u);
});

test('waitForGoLabel gives up after the timeout when the run never finishes', async () => {
  const { run } = fakeGoSync({ effect: null, hang: true });
  assert.match(await waitForGoLabel({ run, repo: 'me/demo', issue: 7, expected: 'go:needs-research', timeoutMs: 20_000, ...clockOf() }), /nicht rechtzeitig fertig/u);
});
