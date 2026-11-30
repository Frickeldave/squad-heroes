import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UsageError, parseArgs, parseScopes, preflightPassed, redact, refreshCommand, renderPreflight, renderResults,
  runPreflight, semverAtLeast, statusFromIssueQuery, teamMemberSlug, timestampName, guardCleanupTarget,
} from '../scripts/e2e-helpers.mjs';

const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
const fail = (stderr = '') => ({ status: 1, stdout: '', stderr });

function fakeRun({ login = 'Frickeldave', scopes = "'repo', 'project', 'delete_repo', 'workflow'", squad = '2.0.1', repoExists = false, calls = [] } = {}) {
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
const base = { options: { stage: 'stubs', account: 'Frickeldave', reviewerAccount: null }, repoName: 'x' };

test('parseArgs accepts the documented switches and rejects unknown or incomplete ones', () => {
  const options = parseArgs(['--stage', 'all', '--keep', '--yes-manual', '--reviewer-account', 'bob', '--timeout-minutes', '5']);
  assert.deepEqual([options.stage, options.keep, options.assumeManual, options.reviewerAccount, options.timeoutMinutes], ['all', true, true, 'bob', 5]);
  assert.equal(parseArgs(['--assume-manual-done']).assumeManual, true);
  assert.equal(parseArgs([]).language, 'de');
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
  assert.match(text, /gh auth switch -u Frickeldave/u);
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
    const result = spawnSync(process.execPath, [path.join(productRoot, 'scripts/e2e-snake.mjs'), '--preflight-only'], {
      cwd: dir, encoding: 'utf8',
      env: { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, FAKE_GH_STATE: path.join(dir, 's.json'), FAKE_GH_LOG: log },
    });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stdout, /Voraussetzungen:/u);
    assert.match(result.stdout, /fehlt: delete_repo, workflow/u);
    assert.match(result.stdout, /gh auth refresh -h github\.com -s delete_repo,workflow/u);
    assert.match(result.stdout, /nichts angelegt/u);
    assert.doesNotMatch(readFileSync(log, 'utf8'), /"create"|createProjectV2|"delete"/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
