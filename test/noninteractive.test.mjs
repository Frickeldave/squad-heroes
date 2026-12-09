import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { STATUS_OPTION_NAMES } from '../src/config.mjs';
import { cleanup, fixture } from './helpers.mjs';
import { resolveConflictDecisions } from '../scripts/install.mjs';

const productRoot = path.resolve(import.meta.dirname, '..');
const LOCAL_START_WORK = '// local edit\n';

function workspace({ env = {} } = {}) {
  const root = fixture();
  mkdirSync(path.join(root, 'bin'), { recursive: true });
  const gh = path.join(root, 'bin/gh');
  writeFileSync(gh, `#!/bin/sh\nexec "${process.execPath}" "${path.join(productRoot, 'test/fake-gh.mjs')}" "$@"\n`);
  chmodSync(gh, 0o755);
  mkdirSync(path.join(root, 'scripts'), { recursive: true });
  writeFileSync(path.join(root, 'scripts/start-work.mjs'), LOCAL_START_WORK);
  const state = path.join(root, 'gh-state.json');
  const log = path.join(root, 'gh.log');
  writeFileSync(log, '');
  const run = (...flags) => spawnSync(process.execPath, [
    path.join(productRoot, 'scripts/install.mjs'),
    '--target', root, '--repository', 'example-test/snake', '--project-type', '001', '--language', 'en',
    '--deployment-branches', '1', '--deployment-branch-1', 'main',
    '--model-reqeng', 'mai-code-2', '--model-work', 'claude-sonnet-5.5', '--model-review', 'gpt-6.1-terra',
    ...flags,
  ], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${path.join(root, 'bin')}:${process.env.PATH}`, FAKE_GH_STATE: state, FAKE_GH_LOG: log, NO_COLOR: '1', ...env },
  });
  const statusWrites = () => readFileSync(log, 'utf8').split('\n').filter((line) => line.includes('updateProjectV2Field')).length;
  return { root, run, state, statusWrites };
}

const board = ['--board-sync', '--project-number', '3'];

test('non-TTY run without required switches names them and writes nothing', () => {
  const { root } = workspace();
  try {
    const result = spawnSync(process.execPath, [path.join(productRoot, 'scripts/install.mjs'),
      '--target', root, '--repository', 'example-test/snake', '--language', 'en'], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${path.join(root, 'bin')}:${process.env.PATH}`, FAKE_GH_STATE: path.join(root, 's.json'), FAKE_GH_LOG: path.join(root, 'gh.log') },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--project-type 001.*--model-reqeng.*--model-work.*--model-review.*--deployment-branches/u);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
  } finally { cleanup(root); }
});

test('non-TTY conflicts and Project adaptation each need their own switch', () => {
  const { root, run, state, statusWrites } = workspace();
  try {
    const noConflictSwitch = run(...board, '--adapt-project');
    assert.notEqual(noConflictSwitch.status, 0);
    assert.match(noConflictSwitch.stderr, /--conflict-policy/u);
    const noAdaptSwitch = run(...board, '--conflict-policy', 'merge');
    assert.notEqual(noAdaptSwitch.status, 0);
    assert.match(noAdaptSwitch.stderr, /--adapt-project/u);
    const declined = run(...board, '--no-adapt-project', '--conflict-policy', 'merge');
    assert.notEqual(declined.status, 0);
    assert.equal(statusWrites(), 0);
    assert.equal(existsSync(state), false);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
    assert.equal(readFileSync(path.join(root, 'scripts/start-work.mjs'), 'utf8'), LOCAL_START_WORK);
  } finally { cleanup(root); }
});

test('--dry-run with all switches writes nothing, a full flag run installs, adapts and resolves conflicts', () => {
  const { root, run, state, statusWrites } = workspace();
  try {
    const flags = [...board, '--adapt-project', '--conflict-policy', 'merge'];
    const dry = run(...flags, '--dry-run');
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /TODO – what you will have to do after a real run/u);
    assert.equal(statusWrites(), 0);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
    assert.equal(readFileSync(path.join(root, 'scripts/start-work.mjs'), 'utf8'), LOCAL_START_WORK);

    const real = run(...flags, '--yes');
    assert.equal(real.status, 0, real.stderr);
    assert.match(real.stdout, /Installation complete/u);
    assert.notEqual(readFileSync(path.join(root, 'scripts/start-work.mjs'), 'utf8'), LOCAL_START_WORK);
    const config = JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    assert.equal(config.extensions['board-sync'].number, 3);
    assert.equal(statusWrites(), 1);
    assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')).options, [...STATUS_OPTION_NAMES]);
  } finally { cleanup(root); }
});

test('the label step previews creations and drift in --dry-run and aligns only Heroes labels on apply', () => {
  const { root, run, state } = workspace();
  try {
    const foreign = { name: 'type:bug', color: 'ff0422', description: 'Something broken' };
    writeFileSync(state, JSON.stringify({
      options: [...STATUS_OPTION_NAMES],
      labels: [{ name: 'go:yes', color: 'FBCA04', description: 'Ready to implement' }, foreign],
    }));
    const dry = run('--no-board-sync', '--conflict-policy', 'merge', '--dry-run');
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Labels in example-test\/snake \(dry run, nothing changed\): create: [^;]*go:no[^;]*; align colour\/description: go:yes\./u);
    const labelsAfterDry = JSON.parse(readFileSync(state, 'utf8')).labels;
    assert.equal(labelsAfterDry.find(({ name }) => name === 'go:yes').color, 'FBCA04');
    assert.equal(labelsAfterDry.length, 2);

    const real = run('--no-board-sync', '--conflict-policy', 'merge', '--yes');
    assert.equal(real.status, 0, real.stderr);
    assert.match(real.stdout, /Labels in example-test\/snake: \d+ created, 1 aligned \(colour\/description\), 0 already up to date\./u);
    const labels = JSON.parse(readFileSync(state, 'utf8')).labels;
    assert.equal(labels.find(({ name }) => name === 'go:yes').color, '0e8a16');
    assert.deepEqual(labels.find(({ name }) => name === 'type:bug'), foreign);
  } finally { cleanup(root); }
});

test('--conflict-policy keep preserves the local file and unknown policies are rejected', () => {
  const { root, run } = workspace();
  try {
    const kept = run('--conflict-policy', 'keep');
    assert.equal(kept.status, 0, kept.stderr);
    assert.equal(readFileSync(path.join(root, 'scripts/start-work.mjs'), 'utf8'), LOCAL_START_WORK);
    const bad = run('--conflict-policy', 'overwrite');
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /--conflict-policy must be one of: merge, heroes, keep, cancel/u);
  } finally { cleanup(root); }
});

test('--conflict-policy answers the wizard question and keeps per-file decisions', async () => {
  const plan = {
    config: { recovery: { decisions: { 'a.md': 'keep' } } },
    conflicts: [
      { target: 'a.md', mode: 'section', options: ['merge', 'use', 'keep', 'abort'] },
      { target: 'b.md', mode: 'whole-file', options: ['use', 'keep', 'abort'] },
    ],
  };
  const sink = { write() {} };
  const decisions = await resolveConflictDecisions(plan, () => { throw new Error('must not ask'); },
    { language: 'en', output: sink, policy: 'merge' });
  assert.deepEqual(decisions, { 'a.md': 'keep', 'b.md': 'use' });
  const cancelled = await resolveConflictDecisions(plan, () => { throw new Error('must not ask'); },
    { language: 'en', output: sink, policy: 'cancel' });
  assert.equal(cancelled['b.md'], 'abort');
});

test('startup preflight reports Squad and gh problems together before anything else, also with --dry-run', () => {
  const { root } = workspace();
  try {
    writeFileSync(path.join(root, '.github/agents/squad.agent.md'), '# emptied\n');
    for (const extra of [[], ['--dry-run']]) {
      const result = spawnSync(process.execPath, [path.join(productRoot, 'scripts/install.mjs'),
        '--target', root, '--repository', 'example-test/snake', '--language', 'en', ...extra], {
        encoding: 'utf8',
        env: { ...process.env, PATH: path.join(root, 'no-tools'), NO_COLOR: '1' },
      });
      assert.equal(result.status, 2);
      assert.match(result.stderr, /Preflight failed\. Nothing was changed and no question was asked/u);
      assert.match(result.stderr, /1\) [^]*gh[^]*2\) Squad 2\.0\.0 or newer is required\. Detected: Squad CLI: not found; repository marker: missing/u);
      assert.doesNotMatch(result.stdout + result.stderr, /Installation plan|--project-type/u);
      assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
    }
  } finally { cleanup(root); }
});

test('planned Project creation survives conflict re-planning and stores the real number', () => {
  const { root, run, state } = workspace();
  try {
    writeFileSync(state, JSON.stringify({ empty: true, options: ['Backlog', 'Ready', 'In progress', 'Done'] }));
    const flags = ['--board-sync', '--create-project', '--project-title', 'Snake board', '--conflict-policy', 'merge'];
    const dry = run(...flags, '--dry-run');
    assert.equal(dry.status, 0, dry.stderr);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
    assert.equal(JSON.parse(readFileSync(state, 'utf8')).created, undefined);

    const real = run(...flags, '--yes');
    assert.equal(real.status, 0, real.stderr);
    assert.doesNotMatch(real.stderr, /project_number/u);
    const config = JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    assert.equal(config.extensions['board-sync'].number, 7);
    assert.doesNotMatch(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'), /PROJECT_NUMBER/u);
    assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')).options, [...STATUS_OPTION_NAMES]);
  } finally { cleanup(root); }
});

test('board sync sets the repository variables HEROES_BOARD_SYNC and HEROES_PROJECT_OWNER/NUMBER; dry-run, opt-out and flag do not', () => {
  const { root, run, state } = workspace();
  const variableCalls = () => readFileSync(path.join(root, 'gh.log'), 'utf8').split('\n')
    .filter((line) => line.includes('"variable"'));
  try {
    writeFileSync(state, JSON.stringify({ options: [...STATUS_OPTION_NAMES] }));
    const dry = run(...board, '--conflict-policy', 'merge', '--dry-run');
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /HEROES_BOARD_SYNC=enabled/u);
    assert.match(dry.stdout, /HEROES_PROJECT_OWNER=example-test and HEROES_PROJECT_NUMBER=3 in example-test\/snake/u);
    assert.equal(variableCalls().length, 0);

    const real = run(...board, '--conflict-policy', 'merge', '--yes');
    assert.equal(real.status, 0, real.stderr);
    assert.deepEqual(variableCalls().map((line) => JSON.parse(line).args), [
      ['variable', 'set', 'HEROES_BOARD_SYNC', '--body', 'enabled', '--repo', 'example-test/snake'],
      ['variable', 'set', 'HEROES_PROJECT_OWNER', '--body', 'example-test', '--repo', 'example-test/snake'],
      ['variable', 'set', 'HEROES_PROJECT_NUMBER', '--body', '3', '--repo', 'example-test/snake'],
    ]);
    assert.doesNotMatch(real.stdout, /HEROES_PROJECT_OWNER\/HEROES_PROJECT_NUMBER/u);

    const optOutFlag = run(...board, '--no-board-sync-variable', '--conflict-policy', 'merge', '--yes');
    assert.equal(optOutFlag.status, 0, optOutFlag.stderr);
    assert.equal(variableCalls().length, 3);
    assert.doesNotMatch(optOutFlag.stdout, /HEROES_(BOARD_SYNC|PROJECT_)/u);
  } finally { cleanup(root); }
});

test('missing admin rights for HEROES_PROJECT_OWNER/NUMBER skip them with a manual hint instead of failing', () => {
  const { root, run, state } = workspace();
  try {
    writeFileSync(state, JSON.stringify({ options: [...STATUS_OPTION_NAMES], variableDenied: ['HEROES_PROJECT_OWNER', 'HEROES_PROJECT_NUMBER'] }));
    const real = run(...board, '--conflict-policy', 'merge', '--yes');
    assert.equal(real.status, 0, real.stderr);
    assert.match(real.stdout, /Could not set the repository variables HEROES_PROJECT_OWNER\/HEROES_PROJECT_NUMBER in example-test\/snake \(.*403.*\); skipped\./u);
    assert.match(real.stdout, /gh variable set HEROES_PROJECT_OWNER --body example-test --repo example-test\/snake && gh variable set HEROES_PROJECT_NUMBER --body 3 --repo example-test\/snake/u);
    assert.match(real.stdout, /TODO/u);
  } finally { cleanup(root); }
});

test('without board sync no repository variable is touched', () => {
  const { root, run } = workspace();
  try {
    const result = run('--no-board-sync', '--conflict-policy', 'merge', '--yes');
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(readFileSync(path.join(root, 'gh.log'), 'utf8'), /"variable"/u);
  } finally { cleanup(root); }
});

test('every gh call of the installer uses the resolved host: GITHUB_SERVER_URL, the target remote, else github.com', () => {
  const calls = (root) => readFileSync(path.join(root, 'gh.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const authHost = (entries) => entries.find(({ args }) => args[0] === 'auth' && args[1] === 'status').args;
  const enterprise = workspace({ env: { GITHUB_SERVER_URL: 'https://acme.ghe.com', GH_HOST: '' } });
  try {
    const result = enterprise.run('--no-board-sync', '--conflict-policy', 'merge', '--yes');
    assert.equal(result.status, 0, result.stderr);
    const entries = calls(enterprise.root);
    assert.ok(entries.length > 3);
    assert.deepEqual([...new Set(entries.map(({ host }) => host))], ['acme.ghe.com']);
    assert.deepEqual(authHost(entries).slice(2), ['--hostname', 'acme.ghe.com']);
  } finally { cleanup(enterprise.root); }

  const remote = workspace({ env: { GITHUB_SERVER_URL: '', GH_HOST: '' } });
  try {
    spawnSync('git', ['init', '-q'], { cwd: remote.root });
    spawnSync('git', ['remote', 'add', 'origin', 'git@ghes.example.com:example-test/snake.git'], { cwd: remote.root });
    const result = remote.run('--no-board-sync', '--conflict-policy', 'merge', '--yes');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual([...new Set(calls(remote.root).map(({ host }) => host))], ['ghes.example.com']);
  } finally { cleanup(remote.root); }

  const plain = workspace({ env: { GITHUB_SERVER_URL: '', GH_HOST: '' } });
  try {
    const result = plain.run('--no-board-sync', '--conflict-policy', 'merge', '--yes');
    assert.equal(result.status, 0, result.stderr);
    const entries = calls(plain.root);
    assert.deepEqual([...new Set(entries.map(({ host }) => host))], ['github.com']);
    assert.deepEqual(authHost(entries).slice(2), ['--hostname', 'github.com']);
  } finally { cleanup(plain.root); }

  const invalid = workspace({ env: { GITHUB_SERVER_URL: 'not a url', GH_HOST: '' } });
  try {
    const result = invalid.run('--no-board-sync', '--conflict-policy', 'merge', '--yes');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /GITHUB_SERVER_URL is not a valid https server URL/u);
    assert.equal(readFileSync(path.join(invalid.root, 'gh.log'), 'utf8'), '');
  } finally { cleanup(invalid.root); }
});

test('CLI end to end: fresh install, consumer edits to README and custom layers survive re-runs, unchanged re-run is a no-op', () => {
  const { root, run } = workspace();
  const tracked = ['README.md', '.github/prompts/common.custom.md', '.github/prompts/startwork.custom.md', '.github/copilot-instructions.custom.md', '.squad/agents/bruce/customizing.md'];
  const snapshot = () => Object.fromEntries(tracked.map((file) => [file, readFileSync(path.join(root, file), 'utf8')]));
  try {
    writeFileSync(path.join(root, 'README.md'), '# Consumer project\n\nProject description.\n\n## Status\n\nStable.\n');
    const fresh = run('--no-board-sync', '--conflict-policy', 'merge', '--yes');
    assert.equal(fresh.status, 0, fresh.stderr);
    const installed = readFileSync(path.join(root, 'README.md'), 'utf8');
    assert.match(installed, /^# Consumer project\n\n[^]*BEGIN GENERATED BADGES[^]*\nProject description\.\n\n## Status\n\nStable\.\n$/u);

    const edits = {
      'README.md': `${installed}\n## Consumer appendix\n`,
      '.github/prompts/common.custom.md': '# Consumer rules\nAnswer in the project glossary terms.\n',
      '.github/prompts/startwork.custom.md': '# Consumer rules\nAlways run the project linter.\n',
      '.github/copilot-instructions.custom.md': '# Consumer instructions\nUse pnpm.\n',
      '.squad/agents/bruce/customizing.md': '# Bruce project layer\nDatabase: none.\n',
    };
    for (const [file, content] of Object.entries(edits)) writeFileSync(path.join(root, file), content);
    for (const policy of ['heroes', 'merge']) {
      const rerun = run('--no-board-sync', '--conflict-policy', policy, '--yes');
      assert.equal(rerun.status, 0, rerun.stderr);
      assert.deepEqual(snapshot(), edits, policy);
    }

    const before = readFileSync(path.join(root, '.squad/heroes.json'), 'utf8');
    const unchanged = run('--no-board-sync', '--conflict-policy', 'cancel', '--yes');
    assert.equal(unchanged.status, 0, unchanged.stderr);
    assert.deepEqual(snapshot(), edits);
    assert.equal(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'), before);
  } finally { cleanup(root); }
});

test('--verify without --dry-run after an install checks the plan and writes nothing', () => {
  const { root, run } = workspace();
  try {
    const fresh = run('--no-board-sync', '--conflict-policy', 'merge', '--yes');
    assert.equal(fresh.status, 0, fresh.stderr);
    const before = readFileSync(path.join(root, '.squad/heroes.json'), 'utf8');
    const verify = run('--no-board-sync', '--verify');
    assert.equal(verify.status, 0, verify.stderr);
    assert.match(verify.stdout, /Verification complete: the plan applies without conflicts; nothing was written\./u);
    assert.doesNotMatch(verify.stdout, /Installation complete/u);
    assert.equal(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'), before);
  } finally { cleanup(root); }
});

test('CLI install in either language leaves no language copies, profile copy or retired prompt files in the project tree', () => {
  const retired = /(?:^|\/)(?:[^/]+\.(?:de|en)\.md|BLUEPRINT\.md|fixreviewcomments\.prompt\.md|addon\.config\.json|customizing\.instructions\.md)$|^\.github\/prompts\/addon-layers\/|^\.squad\/001\//u;
  const files = (root, dir = '') => readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = dir ? `${dir}/${entry.name}` : entry.name;
    if (['.git', 'node_modules', 'bin'].includes(relative)) return [];
    return entry.isDirectory() ? files(root, relative) : [relative];
  });
  for (const language of ['de', 'en']) {
    const { root, run } = workspace();
    try {
      const fresh = run('--no-board-sync', '--conflict-policy', 'merge', '--yes', '--language', language);
      assert.equal(fresh.status, 0, fresh.stderr);
      const installed = files(root);
      assert.deepEqual(installed.filter((file) => retired.test(file)), [], language);
      for (const seed of ['.github/prompts/common.custom.md', '.github/prompts/startreqeng.custom.md', '.github/prompts/startwork.custom.md',
        '.github/prompts/startreview.custom.md', '.github/copilot-instructions.custom.md', '.github/PR_REQUIREMENTS.md', '.github/PULL_REQUEST_TEMPLATE.md']) {
        assert.ok(installed.includes(seed), `${language}: ${seed}`);
      }
      const rerun = run('--no-board-sync', '--conflict-policy', 'merge', '--yes', '--language', language);
      assert.equal(rerun.status, 0, rerun.stderr);
      assert.match(rerun.stdout, language === 'de' ? /Installation abgeschlossen: 0 Dateien geschrieben\./u : /Installation complete: 0 files written\./u);
    } finally { cleanup(root); }
  }
});

test('--verify never writes a conflicting file: exit 1 without a decision, exit 0 with --conflict-policy merge', () => {
  const { root, run } = workspace();
  try {
    const fresh = run('--no-board-sync', '--conflict-policy', 'merge', '--yes');
    assert.equal(fresh.status, 0, fresh.stderr);
    const target = path.join(root, '.github/prompts/startwork.prompt.md');
    const original = readFileSync(target, 'utf8');
    const edited = `${original}local edit\n`;
    writeFileSync(target, edited);

    const unresolved = run('--no-board-sync', '--verify');
    assert.equal(unresolved.status, 1);
    assert.match(unresolved.stderr + unresolved.stdout, /--conflict-policy/u);
    assert.match(unresolved.stderr + unresolved.stdout, /<json-file>\)\.\n {2}- \.github\/prompts\/startwork\.prompt\.md/u);
    assert.doesNotMatch(unresolved.stderr + unresolved.stdout, /\\n/u);
    assert.equal(readFileSync(target, 'utf8'), edited);

    for (const extra of [[], ['--dry-run']]) {
      const resolved = run('--no-board-sync', '--verify', '--conflict-policy', 'merge', ...extra);
      assert.equal(resolved.status, 0, resolved.stderr);
      assert.match(resolved.stdout, /Verification complete: the plan applies with the chosen handling for 1 conflicting files; nothing was written\./u, extra.join(' '));
      assert.doesNotMatch(resolved.stdout, /without conflicts/u);
      assert.equal(readFileSync(target, 'utf8'), edited);
    }
    writeFileSync(target, original);
    const clean = run('--no-board-sync', '--verify', '--dry-run');
    assert.equal(clean.status, 0, clean.stderr);
    assert.match(clean.stdout, /Verification complete: the plan applies without conflicts; nothing was written\./u);
  } finally { cleanup(root); }
});

test('a lowercase PR template next to the managed one is reported in plan and apply output, not deleted', () => {
  const { root, run } = workspace();
  try {
    const fresh = run('--no-board-sync', '--conflict-policy', 'merge', '--yes');
    assert.equal(fresh.status, 0, fresh.stderr);
    assert.doesNotMatch(fresh.stdout, /only one pull request template/u);
    const duplicate = path.join(root, '.github/pull_request_template.md');
    writeFileSync(duplicate, '# Old template\n');
    mkdirSync(path.join(root, 'docs/PULL_REQUEST_TEMPLATE'), { recursive: true });

    const dry = run('--no-board-sync', '--dry-run');
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Warning: GitHub uses only one pull request template\. Heroes manages \.github\/PULL_REQUEST_TEMPLATE\.md; also found: \.github\/pull_request_template\.md, docs\/PULL_REQUEST_TEMPLATE\//u);

    const rerun = run('--no-board-sync', '--conflict-policy', 'merge', '--yes', '--language', 'de');
    assert.equal(rerun.status, 0, rerun.stderr);
    assert.equal(rerun.stdout.match(/Warnung: GitHub verwendet nur eine Pull-Request-Vorlage\.[^\n]*\.github\/pull_request_template\.md/gu)?.length, 2);
    assert.equal(readFileSync(duplicate, 'utf8'), '# Old template\n');
    assert.ok(existsSync(path.join(root, '.github/PULL_REQUEST_TEMPLATE.md')));
  } finally { cleanup(root); }
});
