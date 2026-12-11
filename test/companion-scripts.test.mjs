import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { applyPlan, buildInstallPlan } from '../src/installer.mjs';
import { cleanup, commandResult, fixture, write } from './helpers.mjs';

const product = path.resolve(import.meta.dirname, '..');
const injected = {
  cwd: '.',
  spawn: (command, args) => {
    if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
    if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
    if (args[0] === 'api' && args[1].startsWith('repos/')) {
      return commandResult('{"pull":true,"push":true,"admin":false,"triage":false}\n');
    }
    if (args[0] === 'project' && args[1] === 'list') return commandResult('{"projects":[]}\n');
    return commandResult();
  },
};
const options = {
  repository: 'owner/repository',
  profile: '001',
  language: 'en',
  branches: ['main'],
  models: { reqeng: 'mai-code-2', work: 'claude-sonnet-5.5', review: 'gpt-6.1-terra' },
  boardSync: false,
};

function installed() {
  const root = fixture();
  applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
  return root;
}

test('materialized launcher preserves --model runtime override', () => {
  const root = installed();
  try {
    const bin = path.join(root, 'bin');
    write(root, 'bin/gh', '#!/bin/sh\nif [ "$1" = "api" ]; then printf "true\\n"; fi\nexit 0\n');
    write(root, 'bin/copilot', `#!/bin/sh
if [ "$1" = "config" ] && [ "$2" = "model" ] && [ "$3" = "gpt-6.1-terra" ]; then exit 0; fi
exit 11
`);
    chmodSync(path.join(bin, 'gh'), 0o755);
    chmodSync(path.join(bin, 'copilot'), 0o755);
    const result = spawnSync(process.execPath, [
      '--input-type=module',
      '--eval',
      "import { resolveModel } from './scripts/heroes-flow-shared.mjs'; console.log(await resolveModel('work', { model: 'gpt-6.1-terra' }));",
    ], {
      cwd: root,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'gpt-6.1-terra');
  } finally {
    cleanup(root);
  }
});

for (const version of ['2.0.0', '2.0.1', '3.0.0']) {
  test(`materialized companion accepts Squad ${version}`, () => {
    const root = fixture(version);
    try {
      const helper = path.resolve(product, '.squad/heroes/companion/scripts/flow-shared.mjs');
      const result = spawnSync(process.execPath, [
        '--input-type=module',
        '--eval',
        `import { requireSquad2 } from ${JSON.stringify(new URL(`file://${helper}`).href)}; requireSquad2();`,
      ], { cwd: root, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
    } finally {
      cleanup(root);
    }
  });
}

for (const [label, marker, cli, expected, forbidden] of [
  ['CLI ok, repo marker old', '0.13.1', '2.0.3',
    [/Squad CLI: 2\.0\.3; repository marker: 0\.13\.1 \(too old\)/u, /run `squad upgrade` inside the target repository/u],
    [/--self/u, /sudo/u]],
  ['CLI old, repo marker missing', 'missing', '1.9.0',
    [/Squad CLI: 1\.9\.0 \(too old\); repository marker: missing/u, /1\. Update the Squad CLI[^]*2\. Update the Squad files/u],
    []],
  ['CLI missing, repo marker missing', 'missing', null,
    [/Squad CLI: not found; repository marker: missing/u, /`squad upgrade --self`/u, /inside the target repository/u],
    []],
]) {
  test(`materialized companion explains Squad version problem: ${label}`, () => {
    const root = fixture(marker === 'missing' ? '2.0.0' : marker);
    try {
      if (marker === 'missing') write(root, '.github/agents/squad.agent.md', '# Squad\n');
      const bin = path.join(root, 'fakebin');
      if (cli) {
        write(root, 'fakebin/squad', `#!/bin/sh\necho ${cli}\n`);
        chmodSync(path.join(bin, 'squad'), 0o755);
      }
      const helper = path.resolve(product, '.squad/heroes/companion/scripts/flow-shared.mjs');
      const result = spawnSync(process.execPath, [
        '--input-type=module',
        '--eval',
        `import { requireSquad2 } from ${JSON.stringify(new URL(`file://${helper}`).href)}; requireSquad2();`,
      ], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: cli ? bin : path.join(root, 'nonexistent') } });
      assert.equal(result.status, 2);
      for (const pattern of expected) assert.match(result.stderr, pattern);
      for (const pattern of forbidden) assert.doesNotMatch(result.stderr, pattern);
      assert.doesNotMatch(result.stderr, /ghp_|github_pat_|Authorization\s*:\s*Bearer/iu);
    } finally {
      cleanup(root);
    }
  });
}


// Serves the paginated GraphQL Project read: converts legacy item fixtures to nodes and pages them (`pageSize`), padding each node.
const projectPage = `
const serveProjectItems = (items, pageSize, pad) => {
  const after = args.includes('-f') ? args[args.lastIndexOf('-f') + 1] : '';
  const start = after.startsWith('after=') ? Number(after.slice(6)) : 0;
  const slice = items.slice(start, start + pageSize);
  const nodes = slice.map((item) => ({
    id: item.id,
    padding: 'x'.repeat(pad),
    fieldValueByName: item.status ? { name: item.status } : null,
    content: item.content ? { __typename: item.content.type ?? 'Issue', number: item.content.number, repository: { nameWithOwner: item.content.repository },
      labels: { pageInfo: { hasNextPage: false }, nodes: (item.labels ?? []).map((name) => ({ name })) } } : null,
  }));
  const end = start + pageSize;
  console.log(JSON.stringify({ data: { repositoryOwner: { projectV2: { items: {
    pageInfo: { hasNextPage: end < items.length, endCursor: String(end) }, nodes } } } } }));
};
`;

function runSync({ items, event, dryRun = false, viewerCanUpdate = true, branch = 'dev' }) {
  const root = installed();
  try {
    write(root, 'event.json', JSON.stringify(event));
    write(root, 'items.json', JSON.stringify({ items }));
    write(root, 'bin/gh', `#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
${projectPage}
fs.appendFileSync(process.env.GH_LOG, args.join(' ') + '|' + process.env.GH_TOKEN + '\\n');
const text = args.join(' ');
if (text.includes('closingIssuesReferences')) {
  const event = JSON.parse(fs.readFileSync('event.json', 'utf8'));
  const nodes = (event.pull_request.closing ?? []).map(([number, repo]) => ({ number, repository: { nameWithOwner: repo ?? 'owner/repository' } }));
  console.log(JSON.stringify({ data: { repository: { pullRequest: { closingIssuesReferences: { nodes } } } } }));
} else if (text.includes('items(first')) {
  serveProjectItems(JSON.parse(fs.readFileSync('items.json', 'utf8')).items, 2, 0);
} else if (text.includes('ProjectV2Owner')) {
  console.log(JSON.stringify({ data: { repositoryOwner: { projectV2: { id: 'P7', viewerCanUpdate: ${viewerCanUpdate} } } } }));
} else if (text.startsWith('project field-list')) {
  console.log(JSON.stringify({ fields: [{ id: 'F1', name: 'Status', options: [{ id: 'O3', name: 'In Progress' }, { id: 'O4', name: 'In Review' }] }] }));
}
`);
    const gh = path.join(root, 'bin/gh');
    chmodSync(gh, 0o755);
    const log = path.join(root, 'gh.log');
    const script = path.resolve(product, '.squad/heroes/companion/scripts/sync-project-board.mjs');
    const result = spawnSync(process.execPath, [script, ...(dryRun ? ['--dry-run'] : [])], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${path.dirname(gh)}:${process.env.PATH}`,
        GH_LOG: log,
        GH_REPOSITORY_TOKEN: 'repository-token',
        GH_PROJECT_TOKEN: 'project-only-token',
        GITHUB_REPOSITORY: 'owner/repository',
        GITHUB_EVENT_NAME: 'pull_request_target',
        GITHUB_EVENT_PATH: path.join(root, 'event.json'),
        HEROES_PROJECT_OWNER: 'owner',
        HEROES_PROJECT_NUMBER: '7',
        HEROES_SYNC_BASE_BRANCH: branch,
      },
    });
    let calls = '';
    try { calls = readFileSync(log, 'utf8'); } catch { /* no gh call */ }
    return { result, calls };
  } finally {
    cleanup(root);
  }
}

const merged = (closing, base = 'dev') => ({
  action: 'closed',
  pull_request: { number: 5, merged: true, merged_at: '2026-01-01T00:00:00Z', base: { ref: base }, body: 'text-only closes #99', closing },
});
const item = (number, status, id = `I${number}`) => ({
  id, status, content: { number, repository: 'owner/repository' },
});

test('board sync moves only In Progress closing-reference issues (GraphQL, not PR text) to In Review', () => {
  const { result, calls } = runSync({
    event: merged([[1], [2], [3], [9, 'other/repo']]),
    items: [item(1, 'In Progress'), item(2, 'Ready to Implement'), item(3, 'Blocked'), item(4, 'In Progress'), item(9, 'In Progress')],
  });
  assert.equal(result.status, 0, result.stderr);
  const edits = calls.split('\n').filter((line) => line.startsWith('project item-edit'));
  assert.equal(edits.length, 1);
  assert.match(edits[0], /--id I1 --project-id P7 --field-id F1 --single-select-option-id O4\|project-only-token/u);
  assert.match(result.stdout, /#2 stays at Ready to Implement/u);
  assert.match(result.stdout, /#3 stays at Blocked/u);
  assert.doesNotMatch(calls, /api repos\/[^\n]*project-only-token/u);
});

test('board sync dry-run, unmerged, other-base and reference-less pull requests write nothing', () => {
  const items = [item(1, 'In Progress')];
  const dry = runSync({ event: merged([[1]]), items, dryRun: true });
  assert.equal(dry.result.status, 0, dry.result.stderr);
  assert.match(dry.result.stdout, /would move #1/u);
  assert.doesNotMatch(dry.calls, /item-edit/u);
  for (const event of [
    { action: 'closed', pull_request: { number: 5, merged: false, base: { ref: 'dev' }, closing: [[1]] } },
    merged([[1]], 'feature'),
    merged([]),
  ]) {
    const { result, calls } = runSync({ event, items });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(calls, /item-edit|items\(first|ProjectV2/u);
  }
});

test('board sync acts only on merges into the first deployment branch', () => {
  const items = [item(1, 'In Progress')];
  const staged = runSync({ event: merged([[1]], 'main'), items, branch: 'dev' });
  assert.equal(staged.result.status, 0, staged.result.stderr);
  assert.doesNotMatch(staged.calls, /item-edit/u);
  assert.match(staged.result.stdout, /not the integration branch "dev"/u);
  const integrated = runSync({ event: merged([[1]], 'main'), items, branch: 'main' });
  assert.match(integrated.calls, /item-edit/u);
});

test('board sync verifies writable Project access before any item write', () => {
  const { result, calls } = runSync({
    event: merged([[1]]), items: [item(1, 'In Progress')], viewerCanUpdate: false,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not writable/u);
  assert.doesNotMatch(calls, /item-edit|items\(first/u);
});

test('configure command accepts partial User and Organization GraphQL owner errors only', () => {
  const root = installed();
  try {
    const gh = path.join(root, 'bin/gh');
    write(root, 'bin/gh', `#!/usr/bin/env node
const args = process.argv.slice(2);
const text = args.join(' ');
const kind = process.env.FIXTURE_KIND;
if (args[0] === 'auth') {
  console.log("- Token scopes: 'project'");
} else if (text.includes('repositoryOwner')) {
  console.log(JSON.stringify({ data: { repositoryOwner: {
    id: kind === 'organization' ? 'O_OWNER' : 'U_OWNER',
    login: 'example-test',
    __typename: kind === 'organization' ? 'Organization' : 'User',
  } } }));
} else if (text.includes('projectV2(number:')) {
  const valid = kind === 'user' || kind === 'organization';
  const branch = kind === 'organization' ? 'organization' : 'user';
  const opposite = branch === 'user' ? 'organization' : 'user';
  const oppositeName = branch === 'user' ? 'Organization' : 'User';
  const payload = {
    data: {
      [opposite]: null,
      [branch]: { projectV2: valid ? {
        id: 'PVT_fixture', number: 3, viewerCanUpdate: true,
      } : null },
    },
    errors: [{
      type: kind === 'auth-error' ? 'UNAUTHORIZED' : 'NOT_FOUND',
      path: kind === 'auth-error' ? [branch] : [opposite],
      message: kind === 'auth-error'
        ? 'Bad credentials'
        : \`Could not resolve to a \${oppositeName} with the login of example-test.\`,
    }],
  };
  console.log(JSON.stringify(payload));
  console.error(payload.errors[0].message);
  process.exitCode = 1;
} else if (args[0] === 'label' && args[1] === 'list') {
  console.log('[]');
} else if (args[0] === 'project' && args[1] === 'view') {
  console.log('{"id":"PVT_fixture","number":3}');
} else if (args[0] === 'project' && args[1] === 'field-list') {
  console.log('{"fields":[{"id":"F1","name":"Status","options":[{"name":"Backlog"},{"name":"Needs Research"},{"name":"Ready to Implement"},{"name":"In Progress"},{"name":"In Review"},{"name":"Blocked"},{"name":"Done"},{"name":"Cancelled"}]}]}');
}
`);
    chmodSync(gh, 0o755);
    for (const kind of ['user', 'organization', 'missing', 'auth-error']) {
      const result = spawnSync(process.execPath, ['scripts/heroes-configure.mjs'], {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${path.dirname(gh)}:${process.env.PATH}`,
          FIXTURE_KIND: kind,
          GH_REPOSITORY_TOKEN: 'repository-token',
          GH_PROJECT_TOKEN: 'project-only-token',
          HEROES_CHECK_ONLY: 'true',
          HEROES_CONFIGURE_PROJECT: 'true',
          HEROES_PROJECT_OWNER: 'example-test',
          HEROES_PROJECT_NUMBER: '3',
        },
      });
      if (kind === 'missing' || kind === 'auth-error') {
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /not writable or visible/u);
      } else {
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /Project configuration validated/u);
      }
    }
  } finally {
    cleanup(root);
  }
});

test('badge generator changes only the single managed marker and check is read-only', () => {
  const root = installed();
  try {
    const file = path.join(root, 'README.md');
    const first = readFileSync(file, 'utf8');
    appendFileSync(file, '\nlocal footer\n');
    const changed = spawnSync(process.execPath, ['scripts/update-badges.mjs'], { cwd: root });
    assert.equal(changed.status, 0);
    const after = readFileSync(file, 'utf8');
    assert.match(after, /local footer/u);
    assert.match(after, /BEGIN GENERATED BADGES/u);

    const checked = spawnSync(process.execPath, ['scripts/update-badges.mjs', '--check'], { cwd: root });
    assert.equal(checked.status, 0);
    const beforeCheck = readFileSync(file, 'utf8');
    const repeated = spawnSync(process.execPath, ['scripts/update-badges.mjs'], { cwd: root });
    assert.equal(repeated.status, 0);
    assert.equal(readFileSync(file, 'utf8'), beforeCheck);
    assert.ok(first.length > 0);
  } finally {
    cleanup(root);
  }
});

const badgeEnv = (extra = {}) => {
  const env = { ...process.env, ...extra };
  for (const key of ['GITHUB_REPOSITORY', 'GITHUB_SERVER_URL', 'GH_HOST']) if (!(key in extra)) delete env[key];
  return env;
};
const git = (root, ...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });

test('badge remotes: https and ssh formats, invalid URLs, and GITHUB_REPOSITORY before the remote', async () => {
  const { parseRemoteUrl, resolveRepository } = await import(path.resolve(product, '.squad/heroes/companion/scripts/update-badges.mjs'));
  const expected = { host: 'github.com', owner: 'octo', repo: 'app' };
  for (const url of ['https://github.com/octo/app.git', 'https://github.com/octo/app', 'https://token@github.com/octo/app/',
    'git@github.com:octo/app.git', 'ssh://git@github.com/octo/app.git', 'ssh://git@github.com:22/octo/app']) {
    assert.deepEqual(parseRemoteUrl(`${url}\n`), expected, url);
  }
  assert.deepEqual(parseRemoteUrl('git@ghe.example.com:team/svc.git'), { host: 'ghe.example.com', owner: 'team', repo: 'svc' });
  for (const url of ['', 'not a url', 'https://github.com/only-owner', 'git@github.com:/abs/path', 'file:///tmp/repo']) {
    assert.equal(parseRemoteUrl(url), null, url);
  }
  assert.deepEqual(resolveRepository({ env: { GITHUB_REPOSITORY: 'ci/repo', GITHUB_SERVER_URL: 'https://acme.ghe.com' }, remoteUrl: 'git@github.com:octo/app.git' }),
    { host: 'acme.ghe.com', owner: 'ci', repo: 'repo' });
  assert.deepEqual(resolveRepository({ env: {}, remoteUrl: 'git@github.com:octo/app.git', config: { repository: 'cfg/x' } }), expected);
  assert.deepEqual(resolveRepository({ env: {}, remoteUrl: '', config: { repository: 'cfg/x' } }), { host: 'github.com', owner: 'cfg', repo: 'x' });
  assert.equal(resolveRepository({ env: {}, remoteUrl: '' }), null);
});

test('badge block keeps the Heroes installer markers, adds remote and configured badges, and survives a reinstall', () => {
  const root = installed();
  try {
    git(root, 'init', '-q');
    git(root, 'remote', 'add', 'origin', 'git@github.com:owner/repository.git');
    const state = JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    state.badges = { pullRequests: false, custom: [{ label: 'License', image: 'https://img.shields.io/badge/license-MIT-green', link: 'LICENSE' }] };
    write(root, '.squad/heroes.json', `${JSON.stringify(state, null, 2)}\n`);
    const result = spawnSync(process.execPath, ['scripts/update-badges.mjs'], { cwd: root, env: badgeEnv(), encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
    const block = readme.slice(readme.indexOf('<!-- BEGIN GENERATED BADGES -->'), readme.indexOf('<!-- END GENERATED BADGES -->'));
    assert.match(block, /<!-- squad-heroes:readme-badges:begin -->\n[^\n]*\n<!-- squad-heroes:readme-badges:end -->\n\[!\[Version\]/u);
    assert.match(block, /\[!\[heroes-ci\]\(https:\/\/github\.com\/owner\/repository\/actions\/workflows\/heroes-ci\.yml\/badge\.svg\)\]/u);
    assert.match(block, /img\.shields\.io\/github\/issues\/owner\/repository/u);
    assert.match(block, /img\.shields\.io\/github\/v\/release\/owner\/repository/u);
    assert.doesNotMatch(block, /issues-pr/u);
    assert.match(block, /\[!\[License\]\(https:\/\/img\.shields\.io\/badge\/license-MIT-green\)\]\(LICENSE\)/u);
    // The installer still finds its section and leaves the generated badges alone.
    const rerun = buildInstallPlan(root, options, injected);
    assert.equal(rerun.conflicts.length, 0);
    applyPlan(root, rerun, {}, injected);
    assert.equal(readFileSync(path.join(root, 'README.md'), 'utf8'), readme);
    // Enterprise host: only the native workflow badge, no shields.io badges.
    const ghe = spawnSync(process.execPath, ['scripts/update-badges.mjs'], {
      cwd: root, env: badgeEnv({ GITHUB_REPOSITORY: 'team/svc', GITHUB_SERVER_URL: 'https://acme.ghe.com' }), encoding: 'utf8',
    });
    assert.equal(ghe.status, 0, ghe.stderr);
    const enterprise = readFileSync(path.join(root, 'README.md'), 'utf8');
    assert.match(enterprise, /https:\/\/acme\.ghe\.com\/team\/svc\/actions\/workflows\/heroes-ci\.yml\/badge\.svg/u);
    assert.doesNotMatch(enterprise, /img\.shields\.io\/github/u);
  } finally {
    cleanup(root);
  }
});

test('badge --precommit writes and stages README.md only on drift; --check keeps the exit code', () => {
  const root = installed();
  try {
    git(root, 'init', '-q');
    const run = (...args) => spawnSync(process.execPath, ['scripts/update-badges.mjs', ...args], { cwd: root, env: badgeEnv(), encoding: 'utf8' });
    const drift = run('--check');
    assert.equal(drift.status, 1);
    assert.equal(git(root, 'diff', '--cached', '--name-only').stdout, '');
    const first = run('--precommit');
    assert.equal(first.status, 0, first.stderr);
    assert.equal(git(root, 'diff', '--cached', '--name-only').stdout.trim(), 'README.md');
    git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'badges', '--', 'README.md');
    const before = readFileSync(path.join(root, 'README.md'), 'utf8');
    const second = run('--precommit');
    assert.equal(second.status, 0, second.stderr);
    assert.equal(git(root, 'diff', '--cached', '--name-only').stdout, '');
    assert.equal(readFileSync(path.join(root, 'README.md'), 'utf8'), before);
    assert.equal(run('--check').status, 0);
    assert.equal(run('--check', '--precommit').status, 1);
    write(root, 'README.md', '# No block\n');
    const missing = run('--precommit');
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /exactly one managed badge block/u);
  } finally {
    cleanup(root);
  }
});

test('release gate enforces exactly one label and validates a greater positive version', () => {
  const root = installed();
  try {
    const bin = path.join(root, 'bin');
    const gh = path.join(bin, 'gh');
    const packageFile = path.join(root, 'package.json');
    const packageJson = JSON.parse(readFileSync(packageFile, 'utf8'));
    packageJson.version = '1.1.0';
    process.getBuiltinModule('node:fs').writeFileSync(
      packageFile,
      `${JSON.stringify(packageJson, null, 2)}\n`
    );
    write(root, 'bin/gh', '#!/bin/sh\nprintf \'[[{\"tag_name\":\"v1.0.0\"}]]\\n\'\n');
    chmodSync(gh, 0o755);
    const env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      PR_LABELS: 'release:yes',
      GITHUB_REPOSITORY: 'owner/repository',
      RELEASE_TAG_PREFIX: 'v',
    };
    const script = ['scripts/check-release-label.mjs'];
    const passed = spawnSync(process.execPath, script, { cwd: root, env, encoding: 'utf8' });
    assert.equal(passed.status, 0, passed.stderr);
    const failed = spawnSync(process.execPath, script, {
      cwd: root,
      env: { ...env, PR_LABELS: 'release:yes,release:no' },
      encoding: 'utf8',
    });

    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /exactly one/u);
  } finally {
    cleanup(root);
  }
});

test('configure script validates opt-in Project schema and creates only missing fields', () => {
  const root = installed();
  try {
    const gh = path.join(root, 'bin/gh');
    const log = path.join(root, 'gh.log');
    write(root, 'bin/gh', `#!/bin/sh
case "$*" in
      *"auth status"*) printf '%s\n' "- Token scopes: 'project'" ;;
      *"repositoryOwner"*) printf '%s\n' '{"data":{"repositoryOwner":{"id":"O1","login":"owner","__typename":"Organization"}}}' ;;
      *"api graphql"*) printf '%s\n' '{"data":{"organization":{"projectV2":{"id":"P1","number":7,"viewerCanUpdate":true}}}}' ;;
  *"label list"*) printf '[]\\n' ;;
  *"project field-list"*) printf '{"fields":[]}\\n' ;;
  *"project view"*) printf '{"id":"P1"}\\n' ;;
  *) printf '%s|%s\\n' "$*" "$GH_TOKEN" >> "$GH_LOG" ;;
esac
`);
    chmodSync(gh, 0o755);
    const env = {
      ...process.env,
      PATH: `${path.dirname(gh)}:${process.env.PATH}`,
      GH_LOG: log,
      GH_REPOSITORY_TOKEN: 'repository-token',
      GH_PROJECT_TOKEN: 'project-only-token',
      HEROES_CONFIGURE_PROJECT: 'true',
      HEROES_PROJECT_OWNER: 'owner',
      HEROES_PROJECT_NUMBER: '7',
    };
    const result = spawnSync(process.execPath, ['scripts/heroes-configure.mjs'], {
      cwd: root,
      env,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const writes = readFileSync(log, 'utf8');
    assert.match(writes, /project field-create 7/u);
    assert.match(writes, /--single-select-options Backlog,Needs Research,Ready to Implement,In Progress,In Review,Blocked,Done,Cancelled/u);
    assert.match(writes, /project field-create[^|]*\|project-only-token/u);
  } finally {
    cleanup(root);
  }
});

function writeJson(root, file, value) {
  write(root, file, `${JSON.stringify(value, null, 2)}\n`);
}

function setWorkspaces(root, workspaces, version = '1.1.0') {
  const file = path.join(root, 'package.json');
  writeJson(root, 'package.json', { ...JSON.parse(readFileSync(file, 'utf8')), version, workspaces });
}

function releaseGate(root, releases, extra = {}) {
  const bin = path.join(root, 'bin');
  write(root, 'bin/gh', `#!/bin/sh\nprintf '%s\\n' '${JSON.stringify([releases.map((tag_name) => ({ tag_name }))])}'\n`);
  chmodSync(path.join(bin, 'gh'), 0o755);
  return spawnSync(process.execPath, ['scripts/check-release-label.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      PR_LABELS: 'release:yes',
      GITHUB_REPOSITORY: 'owner/repository',
      RELEASE_TAG_PREFIX: 'v',
      ...extra,
    },
    encoding: 'utf8',
  });
}

function workspaceTree(root, version = '1.1.0') {
  for (const dir of ['apps/web', 'apps/api', 'packages/ui', 'tools/cli']) {
    writeJson(root, `${dir}/package.json`, { name: dir.replace('/', '-'), version });
  }
  write(root, 'apps/notes/README.md', 'no package here\n');
  writeJson(root, 'apps/.cache/package.json', { name: 'hidden', version: '0.0.1' });
}

const noStackTrace = /^\s+at /mu;

test('release gate resolves workspace globs and explicit paths and reports every deviating package', () => {
  const root = installed();
  try {
    setWorkspaces(root, ['apps/*', 'packages/*', 'tools/cli']);
    workspaceTree(root);
    const passed = releaseGate(root, ['v1.0.0']);
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /5 package file\(s\)/u);

    writeJson(root, 'apps/api/package.json', { name: 'apps-api', version: '0.9.0' });
    writeJson(root, 'tools/cli/package.json', { name: 'tools-cli', version: '0.8.0' });
    const failed = releaseGate(root, ['v1.0.0']);
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /apps\/api\/package\.json version 0\.9\.0 differs from root 1\.1\.0/u);
    assert.match(failed.stderr, /tools\/cli\/package\.json version 0\.8\.0 differs from root 1\.1\.0/u);
    assert.doesNotMatch(failed.stderr, /apps\/web|packages\/ui|apps\/\.cache/u);
    assert.doesNotMatch(failed.stderr, noStackTrace);
  } finally {
    cleanup(root);
  }
});

test('release gate reads workspaces.packages and warns about patterns or paths without a package', () => {
  const root = installed();
  try {
    setWorkspaces(root, { packages: ['apps/*', 'empty/*', 'missing/pkg'] });
    workspaceTree(root);
    const result = releaseGate(root, []);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /3 package file\(s\)/u);
    assert.match(result.stderr, /workspace pattern "empty\/\*" matches no package/u);
    assert.match(result.stderr, /workspace "missing\/pkg" has no package\.json/u);
  } finally {
    cleanup(root);
  }
});

for (const [pattern, reason] of [['apps/**', /"\*\*"/u], ['!apps/legacy', /negated/u]]) {
  test(`release gate and versionbump reject workspace pattern ${pattern} with a clear message`, () => {
    const root = installed();
    try {
      setWorkspaces(root, ['apps/*', pattern]);
      workspaceTree(root);
      for (const result of [
        releaseGate(root, []),
        spawnSync(process.execPath, ['scripts/versionbump.mjs', '2.0.0'], {
          cwd: root, env: { ...process.env, SKIP_LOCKFILE: 'true' }, encoding: 'utf8',
        }),
      ]) {
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, new RegExp(`error: workspace pattern "${pattern.replaceAll('*', '\\*')}"`, 'u'));
        assert.match(result.stderr, reason);
        assert.doesNotMatch(result.stderr, noStackTrace);
      }
      assert.equal(JSON.parse(readFileSync(path.join(root, 'apps/web/package.json'), 'utf8')).version, '1.1.0');
    } finally {
      cleanup(root);
    }
  });
}

test('release:yes must exceed the highest release with the tag prefix, not just any release', () => {
  const root = installed();
  try {
    const releases = ['dev-v1.0.0', 'dev-v2.0.0', 'v9.0.0', 'dev-vnext'];
    const prefix = { RELEASE_TAG_PREFIX: 'dev-v' };
    for (const [version, ok] of [['1.5.0', false], ['2.0.0', false], ['0.9.0', false], ['2.0.1', true], ['3.0.0', true]]) {
      setWorkspaces(root, [], version);
      const result = releaseGate(root, releases, prefix);
      assert.equal(result.status === 0, ok, `${version}: ${result.stderr}`);
      if (!ok) assert.match(result.stderr, /must exceed the highest release dev-v2\.0\.0/u);
    }
  } finally {
    cleanup(root);
  }
});

test('release:no requires merge-base version equality for root and every resolved workspace', () => {
  const root = installed();
  try {
    const git = (...args) => {
      const result = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd: root, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    setWorkspaces(root, ['apps/*', 'packages/*']);
    workspaceTree(root);
    writeJson(root, 'packages/ui/package.json', { name: 'packages-ui', version: '1.0.0' });
    git('init', '--quiet');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'base');
    const base = git('rev-parse', 'HEAD');
    const env = { PR_LABELS: 'release:no', GITHUB_BASE_SHA: base };

    writeJson(root, 'packages/ui/package.json', { name: 'packages-ui', version: '1.1.0' });
    writeJson(root, 'packages/new/package.json', { name: 'packages-new', version: '1.1.0' });
    git('add', '-A');
    git('commit', '--quiet', '-m', 'bump only a workspace');
    const failed = releaseGate(root, [], env);
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /release:no requires exact version equality with the merge base/u);
    assert.match(failed.stderr, /packages\/ui\/package\.json version 1\.1\.0 differs from merge base 1\.0\.0/u);
    assert.doesNotMatch(failed.stderr, /packages\/new|apps\/web/u);

    git('reset', '--quiet', '--hard', base);
    writeJson(root, 'packages/new/package.json', { name: 'packages-new', version: '1.1.0' });
    setWorkspaces(root, ['apps/*', 'packages/new']);
    git('add', '-A');
    git('commit', '--quiet', '-m', 'add a workspace without version change');
    const passed = releaseGate(root, [], env);
    assert.equal(passed.status, 0, passed.stderr);
  } finally {
    cleanup(root);
  }
});

test('versionbump updates root and every resolved workspace including workspaces.packages and explicit paths', () => {
  const root = installed();
  try {
    setWorkspaces(root, { packages: ['apps/*', 'packages/*', 'tools/cli', 'empty/*', 'missing/pkg'] });
    workspaceTree(root);
    const result = spawnSync(process.execPath, ['scripts/versionbump.mjs', '2.3.4'], {
      cwd: root, env: { ...process.env, SKIP_LOCKFILE: 'true' }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Updated 5 package file\(s\) to 2\.3\.4/u);
    assert.match(result.stderr, /"empty\/\*" matches no package/u);
    assert.match(result.stderr, /"missing\/pkg" has no package\.json/u);
    for (const file of ['package.json', 'apps/web/package.json', 'apps/api/package.json', 'packages/ui/package.json', 'tools/cli/package.json']) {
      assert.equal(JSON.parse(readFileSync(path.join(root, file), 'utf8')).version, '2.3.4', file);
    }
    assert.equal(JSON.parse(readFileSync(path.join(root, 'apps/.cache/package.json'), 'utf8')).version, '0.0.1');
    assert.equal(readFileSync(path.join(root, 'apps/notes/README.md'), 'utf8'), 'no package here\n');
  } finally {
    cleanup(root);
  }
});

const flowShared = await import(new URL('../.squad/heroes/companion/scripts/flow-shared.mjs', import.meta.url).href);

test('flows accept IS329, IS_329, PR329 and bare numbers as positional work reference', () => {
  for (const ref of ['IS329', 'IS_329', 'is-329', '329']) {
    assert.deepEqual(flowShared.parseWorkRef([ref, '--model', 'm']), { issue: '329', pr: null }, ref);
    assert.deepEqual(flowShared.parseWorkRef(['--model', 'm', ref]), { issue: '329', pr: null }, ref);
  }
  assert.deepEqual(flowShared.parseWorkRef(['PR_12']), { issue: null, pr: '12' });
  assert.deepEqual(flowShared.parseWorkRef(['--issue', '7']), { issue: '7', pr: null });
  assert.deepEqual(flowShared.parseWorkRef(['--prompt', 'IS5', 'IS7', '--plan']), { issue: '7', pr: null });
});

test('flows reject unknown, malformed, repeated or conflicting references', () => {
  for (const argv of [['ISX'], ['IS0'], ['IS329', 'IS330'], ['IS329', '--issue', '5'], ['--issue', 'abc'], ['PR1', '--pr', '2'], ['329abc']]) {
    assert.throws(() => flowShared.parseWorkRef(argv), /unknown argument|positive number|one work reference|conflicting/u, argv.join(' '));
  }
  assert.deepEqual(flowShared.parseWorkRef(['IS5', '--issue', '5']), { issue: '5', pr: null });
});

test('review resolves the PR from PR<n>, and from IS<n> only with exactly one closing PR', () => {
  const root = fixture('2.0.0');
  try {
    const bin = path.join(root, 'fakebin');
    write(root, 'fakebin/gh', `#!/bin/sh
case "$*" in
  *"pr list"*) echo '[{"number":9,"closingIssuesReferences":[{"number":329}]},{"number":10,"closingIssuesReferences":[{"number":330}]},{"number":11,"closingIssuesReferences":[{"number":330}]}]' ;;
  *) exit 1 ;;
esac
`);
    chmodSync(path.join(bin, 'gh'), 0o755);
    const previous = process.env.PATH;
    process.env.PATH = `${bin}:${previous}`;
    try {
      const config = { repository: 'o/r' };
      assert.equal(flowShared.resolveReviewPr(config, { pr: '9', issue: null }), '9');
      assert.equal(flowShared.resolveReviewPr(config, { pr: null, issue: '329' }), '9');
      assert.throws(() => flowShared.resolveReviewPr(config, { pr: null, issue: '330' }), /exactly one open PR/u);
      assert.throws(() => flowShared.resolveReviewPr(config, { pr: null, issue: null }), /review requires a PR/u);
    } finally {
      process.env.PATH = previous;
    }
  } finally {
    cleanup(root);
  }
});

// Stateful fake gh for the go-label sync: `issues` = { number: { state, labels } }, `missing` = labels that do not exist yet,
// `later` = labels added right after the Project listing, before the re-read (a race with Tony).
function runGoSync({ items, issues, missing = [], later = {}, args = [], env = {}, event = null, pageSize = 100, pad = 0, listError = '' }) {
  const root = fixture();
  try {
    write(root, 'state.json', JSON.stringify({ items, issues, missing, later, pageSize, pad, listError }));
    if (event) write(root, 'event.json', JSON.stringify(event));
    write(root, 'bin/gh', `#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_LOG, args.join(' ') + '|' + process.env.GH_TOKEN + '\\n');
const state = JSON.parse(fs.readFileSync('state.json', 'utf8'));
const save = () => fs.writeFileSync('state.json', JSON.stringify(state));
const flag = (name) => args.flatMap((arg, index) => (arg === name ? [args[index + 1]] : []));
const fail = (message) => { console.error(message); process.exit(1); };
${projectPage}
const isItems = args[0] === 'api' && args[1] === 'graphql' && args.join(' ').includes('items(first');
if (isItems) {
  if (state.listError) { console.error(state.listError); process.exit(1); }
  if (!args.includes('after=0') && !args.some((arg) => arg.startsWith('after='))) for (const [number, names] of Object.entries(state.later)) state.issues[number].labels.push(...names);
  save();
  serveProjectItems(state.items, state.pageSize ?? 100, state.pad ?? 0);
} else if (args[0] === 'issue' && args[1] === 'view') {
  const issue = state.issues[args[2]];
  if (!issue) fail('issue not found');
  const out = { state: issue.state, labels: issue.labels.map((name) => ({ name })) };
  console.log(JSON.stringify(out));
} else if (args[0] === 'issue' && args[1] === 'edit') {
  const issue = state.issues[args[2]];
  const add = flag('--add-label');
  if (add.some((name) => state.missing.includes(name))) fail("'" + add[0] + "' not found");
  issue.labels = issue.labels.filter((name) => !flag('--remove-label').includes(name)).concat(add);
  save();
} else if (args[0] === 'label' && args[1] === 'create') {
  state.missing = state.missing.filter((name) => name !== args[2]);
  save();
} else if (args[0] === 'api' && args[1] === 'graphql') {
  console.log(JSON.stringify({ data: { node: { number: 3, repository: { nameWithOwner: 'owner/repository' } } } }));
}
`);
    chmodSync(path.join(root, 'bin/gh'), 0o755);
    const script = path.resolve(product, '.squad/heroes/companion/scripts/sync-go-labels.mjs');
    const log = path.join(root, 'gh.log');
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${path.join(root, 'bin')}:${process.env.PATH}`,
        GH_LOG: log,
        GH_REPOSITORY_TOKEN: 'repository-token',
        GH_PROJECT_TOKEN: 'project-only-token',
        GITHUB_REPOSITORY: 'owner/repository',
        GITHUB_EVENT_NAME: event ? 'repository_dispatch' : 'schedule',
        GITHUB_EVENT_PATH: event ? path.join(root, 'event.json') : '',
        HEROES_PROJECT_OWNER: 'owner',
        HEROES_PROJECT_NUMBER: '7',
        ...env,
      },
    });
    let calls = '';
    try { calls = readFileSync(log, 'utf8'); } catch { /* no gh call */ }
    return { result, calls, state: JSON.parse(readFileSync(path.join(root, 'state.json'), 'utf8')) };
  } finally {
    cleanup(root);
  }
}

const goItem = (number, status, labels, extra = {}) => ({
  id: `I${number}`, status, labels, content: { type: 'Issue', number, repository: 'owner/repository' }, ...extra,
});
const open = (...labels) => ({ state: 'OPEN', labels });

test('go-label sync mirrors Backlog -> go:no and Needs Research -> go:needs-research, replacing the other cosmetic label', () => {
  const { result, state, calls } = runGoSync({
    items: [goItem(1, 'Needs Research', ['squad', 'go:no']), goItem(2, 'Backlog', ['squad', 'go:needs-research']), goItem(3, 'Backlog', ['squad'])],
    issues: { 1: open('squad', 'go:no'), 2: open('squad', 'go:needs-research'), 3: open('squad') },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(state.issues[1].labels, ['squad', 'go:needs-research']);
  assert.deepEqual(state.issues[2].labels, ['squad', 'go:no']);
  assert.deepEqual(state.issues[3].labels, ['squad', 'go:no']);
  assert.match(result.stdout, /3 issue\(s\) in Backlog\/Needs Research checked, 3 changed/u);
  // The Project token is only used for the Project read, labels use the repository token.
  assert.match(calls, /api graphql[^\n]*login=owner[^\n]*number=7[^\n]*\|project-only-token/u);
  assert.match(calls, /issue edit 1[^\n]*\|repository-token/u);
});

test('go-label sync never touches go:yes, other statuses, closed issues or unknown go:* labels', () => {
  const { result, state, calls } = runGoSync({
    items: [
      goItem(1, 'Needs Research', ['go:yes']), goItem(2, 'Backlog', ['go:yes']),
      goItem(3, 'Ready to Implement', ['go:needs-research']), goItem(4, 'In Progress', ['go:no']), goItem(5, 'Done', []),
      goItem(6, 'Backlog', ['go:no']), goItem(7, 'Backlog', ['go:maybe']), goItem(8, 'Needs Research', ['squad'], { content: { type: 'PullRequest', number: 8, repository: 'owner/repository' } }),
      goItem(9, 'Needs Research', ['squad'], { content: { type: 'Issue', number: 9, repository: 'other/repo' } }),
    ],
    issues: { 1: open('go:yes'), 2: open('go:yes'), 3: open('go:needs-research'), 4: open('go:no'), 5: open(), 6: { state: 'CLOSED', labels: [{ name: 'go:needs-research' }] }, 7: open('go:maybe') },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(calls, /issue edit|label create/u);
  assert.match(result.stdout, /#1 \(Needs Research\): has go:yes/u);
  assert.match(result.stdout, /#2 \(Backlog\): has go:yes/u);
  assert.match(result.stdout, /#7 \(Backlog\): has go:maybe/u);
  assert.deepEqual(state.issues[1].labels, ['go:yes']);
});

test('go-label sync re-reads labels before writing and does not touch an issue that got go:yes in between', () => {
  const { result, state } = runGoSync({
    items: [goItem(1, 'Needs Research', ['squad'])],
    issues: { 1: open('squad') },
    later: { 1: ['go:yes'] },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(state.issues[1].labels, ['squad', 'go:yes']);
  const stale = runGoSync({ items: [goItem(1, 'Needs Research', ['squad', 'go:no'])], issues: { 1: open('squad', 'go:yes') } });
  assert.doesNotMatch(stale.calls, /issue edit/u);
});

test('go-label sync is idempotent: a second run on the result writes nothing', () => {
  const first = runGoSync({ items: [goItem(1, 'Needs Research', ['go:no'])], issues: { 1: open('go:no') } });
  assert.equal(first.state.issues[1].labels.join(), 'go:needs-research');
  const second = runGoSync({ items: [goItem(1, 'Needs Research', ['go:needs-research'])], issues: { 1: open('go:needs-research') } });
  assert.equal(second.result.status, 0, second.result.stderr);
  assert.doesNotMatch(second.calls, /issue edit|issue view/u);
  assert.match(second.result.stdout, /0 changed/u);
});

test('go-label sync creates a missing go:* label on demand and retries the edit', () => {
  const { result, state, calls } = runGoSync({
    items: [goItem(1, 'Needs Research', ['go:no'])], issues: { 1: open('go:no') }, missing: ['go:needs-research'],
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(calls, /label create go:needs-research --repo owner\/repository --color fbca04 --description [^\n]*\|repository-token/u);
  assert.deepEqual(state.issues[1].labels, ['go:needs-research']);
});

test('go-label sync dry-run, --issue filter and a failing issue behave as documented', () => {
  const items = [goItem(1, 'Backlog', ['go:needs-research']), goItem(2, 'Backlog', ['go:needs-research'])];
  const issues = { 1: open('go:needs-research'), 2: open('go:needs-research') };
  const dry = runGoSync({ items, issues, args: ['--dry-run'] });
  assert.match(dry.result.stdout, /would set #1 \(Backlog\): \+go:no -go:needs-research/u);
  assert.doesNotMatch(dry.calls, /issue edit/u);
  const only = runGoSync({ items, issues, env: { HEROES_ISSUE_NUMBER: '2' } });
  assert.deepEqual([only.state.issues[1].labels.join(), only.state.issues[2].labels.join()], ['go:needs-research', 'go:no']);
  // One unreadable issue is reported at the end; the others are still processed.
  const failing = runGoSync({ items: [goItem(5, 'Backlog', ['go:needs-research']), goItem(2, 'Backlog', ['go:needs-research'])], issues: { 2: open('go:needs-research') } });
  assert.notEqual(failing.result.status, 0);
  assert.match(failing.result.stderr, /#5: issue not found/u);
  assert.deepEqual(failing.state.issues[2].labels, ['go:no']);
});

// An `issues` / `issue_comment` run passes only the touched issue (HEROES_ISSUE_NUMBER); the board status stays leading.
test('go-label sync event run handles only the touched issue and mirrors the board over a contradicting human label', () => {
  const items = [goItem(1, 'Backlog', ['go:needs-research', 'go:no']), goItem(2, 'Backlog', ['go:needs-research'])];
  const issues = { 1: open('go:needs-research', 'go:no'), 2: open('go:needs-research') };
  const first = runGoSync({ items, issues, env: { HEROES_ISSUE_NUMBER: '1', GITHUB_EVENT_NAME: 'issues' } });
  assert.equal(first.result.status, 0, first.result.stderr);
  assert.deepEqual(first.state.issues[1].labels, ['go:no']);
  assert.deepEqual(first.state.issues[2].labels, ['go:needs-research']);
  // A repeated touch writes nothing (idempotent, no flapping).
  const again = runGoSync({ items, issues: first.state.issues, env: { HEROES_ISSUE_NUMBER: '1', GITHUB_EVENT_NAME: 'issue_comment' } });
  assert.doesNotMatch(again.calls, /issue edit|label create/u);
});

test('go-label sync event run leaves a closed issue, go:yes and an issue without board status untouched without failing', () => {
  const items = [goItem(1, 'Backlog', ['go:needs-research']), goItem(2, 'Needs Research', ['go:yes']), goItem(3, 'Backlog', [], { status: null }), goItem(4, 'Backlog', ['go:no'], { status: undefined })];
  const issues = { 1: { state: 'CLOSED', labels: [{ name: 'go:needs-research' }] }, 2: open('go:yes'), 3: open(), 4: open('go:no') };
  for (const [number, expected] of [[1, /closed issues are not touched/u], [2, /has go:yes/u], [3, /not mirrored/u], [4, /not mirrored/u], [5, /not on the board \(yet\); nothing to do/u]]) {
    const { result, calls } = runGoSync({ items, issues, env: { HEROES_ISSUE_NUMBER: String(number), GITHUB_EVENT_NAME: 'issues' } });
    assert.equal(result.status, 0, `${number}: ${result.stderr}`);
    assert.doesNotMatch(calls, /issue edit|label create/u, `#${number}`);
    assert.match(result.stdout, expected, `#${number}`);
  }
});

test('go-label sync never writes the Project status and never sets or removes go:yes', async () => {
  const script = readFileSync(path.resolve(product, '.squad/heroes/companion/scripts/sync-go-labels.mjs'), 'utf8');
  assert.doesNotMatch(script, /item-edit|item-add|updateProjectV2|addProjectV2|mutation/u);
  assert.doesNotMatch(script, /--add-label['",\s]+go:yes|'go:yes'\s*\]/u);
  const { STATUS_LABELS } = await import(new URL('../.squad/heroes/companion/scripts/sync-go-labels.mjs', import.meta.url).href);
  assert.deepEqual(STATUS_LABELS, { Backlog: 'go:no', 'Needs Research': 'go:needs-research' });
});

test('organization projects_v2_item payloads (direct or forwarded as client_payload) are parsed by from/to status', async () => {
  const { parseProjectItemEvent } = await import(new URL('../.squad/heroes/companion/scripts/sync-go-labels.mjs', import.meta.url).href);
  const payload = (change = {}, item = {}, extra = {}) => ({
    action: 'edited',
    projects_v2_item: { node_id: 'PVTI_1', content_node_id: 'I_1', content_type: 'Issue', ...item },
    changes: { field_value: { field_name: 'Status', project_number: 7, from: { name: 'Backlog' }, to: { name: 'Needs Research' }, ...change } },
    sender: { login: 'example-user', type: 'User' },
    ...extra,
  });
  assert.deepEqual(parseProjectItemEvent(payload(), { projectNumber: '7' }), { relevant: true, from: 'Backlog', to: 'Needs Research', contentNodeId: 'I_1' });
  assert.deepEqual(parseProjectItemEvent({ client_payload: payload({ from: 'Needs Research', to: 'Backlog' }) }, { projectNumber: '7' }),
    { relevant: true, from: 'Needs Research', to: 'Backlog', contentNodeId: 'I_1' });
  const irrelevant = [
    [payload({ to: { name: 'Ready to Implement' } }), /not mirrored/u],
    [payload({ field_name: 'Priority' }), /not Status/u],
    [payload({ project_number: 9 }), /not the configured Project #7/u],
    [payload({}, { content_type: 'PullRequest' }), /not an Issue/u],
    [payload({}, {}, { action: 'created' }), /not a field edit/u],
    [{ action: 'edited', projects_v2_item: { content_node_id: 'I_1' } }, /no field value change/u],
    [{ ref: 'refs/heads/main' }, /no projects_v2_item/u],
  ];
  for (const [event, reason] of irrelevant) {
    const parsed = parseProjectItemEvent(event, { projectNumber: '7' });
    assert.equal(parsed.relevant, false);
    assert.match(parsed.reason, reason);
  }
});

test('a repository_dispatch event updates only the issue named by the webhook payload', () => {
  const event = { client_payload: {
    action: 'edited',
    projects_v2_item: { content_node_id: 'I_3', content_type: 'Issue' },
    changes: { field_value: { field_name: 'Status', project_number: 7, from: { name: 'Backlog' }, to: { name: 'Needs Research' } } },
  } };
  const items = [goItem(3, 'Needs Research', ['go:no']), goItem(4, 'Needs Research', ['go:no'])];
  const issues = { 3: open('go:no'), 4: open('go:no') };
  const { result, state, calls } = runGoSync({ items, issues, event });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual([state.issues[3].labels.join(), state.issues[4].labels.join()], ['go:needs-research', 'go:no']);
  assert.match(calls, /api graphql[^\n]*\|repository-token/u);
  const other = runGoSync({ items, issues, event: { client_payload: { ...event.client_payload, changes: { field_value: { ...event.client_payload.changes.field_value, project_number: 9 } } } } });
  assert.match(other.result.stdout, /not the configured Project #7/u);
  assert.doesNotMatch(other.calls, /number=7|issue edit/u);
});

test('configure script creates squad:<member> labels for every roster row including @copilot, only once', () => {
  const root = installed();
  try {
    write(root, '.squad/team.md', [
      '| Name | Role |', '| --- | --- |', '| Tony | Lead |', '| Nick | DevOps |',
      '| @copilot | Coding Agent |', '| Mary Jane | Two words |', '',
    ].join('\n'));
    write(root, 'bin/gh', `#!/bin/sh
case "$*" in
  *"label list"*) printf '[{"name":"squad:tony"},{"name":"squad"}]\\n' ;;
  *"label create"*) printf '%s\\n' "$*" >> "$GH_LOG" ;;
esac
`);
    chmodSync(path.join(root, 'bin/gh'), 0o755);
    const log = path.join(root, 'gh.log');
    const result = spawnSync(process.execPath, ['scripts/heroes-configure.mjs'], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${path.join(root, 'bin')}:${process.env.PATH}`,
        GH_LOG: log,
        GH_REPOSITORY_TOKEN: 'repository-token',
      },
    });
    assert.equal(result.status, 0, result.stderr);
    const created = readFileSync(log, 'utf8').split('\n').filter(Boolean)
      .map((line) => line.match(/label create (\S+)/u)[1]).sort();
    assert.deepEqual(created, ['go:needs-research', 'go:no', 'go:yes', 'release:no', 'release:yes', 'squad:copilot', 'squad:nick']);
  } finally {
    cleanup(root);
  }
});

test('configure script aligns colour and description of drifted Heroes labels only, and only reports with check_only', () => {
  const root = installed();
  try {
    write(root, '.squad/team.md', ['| Name | Role |', '| --- | --- |', '| Nick | DevOps |', ''].join('\n'));
    write(root, 'bin/gh', `#!/bin/sh
case "$*" in
  *"label list"*) cat "$LABELS_JSON" ;;
  *"label create"*|*"label edit"*) printf '%s\\n' "$*" >> "$GH_LOG" ;;
esac
`);
    chmodSync(path.join(root, 'bin/gh'), 0o755);
    const definitions = JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e',
      "import { heroesLabels } from './scripts/heroes-labels.mjs'; console.log(JSON.stringify(heroesLabels(['nick'])));"],
    { cwd: root, encoding: 'utf8' }).stdout);
    const labels = definitions.map((label) => (label.name === 'go:needs-research'
      ? { ...label, color: 'd73a4a', description: 'Needs investigation' }
      : label));
    labels.push({ name: 'go:done', color: '8b949e', description: 'Done' });
    write(root, 'labels.json', JSON.stringify(labels));
    const log = path.join(root, 'gh.log');
    const env = {
      ...process.env,
      PATH: `${path.join(root, 'bin')}:${process.env.PATH}`,
      GH_LOG: log,
      LABELS_JSON: path.join(root, 'labels.json'),
      GH_REPOSITORY_TOKEN: 'repository-token',
    };
    const check = spawnSync(process.execPath, ['scripts/heroes-configure.mjs'], {
      cwd: root, encoding: 'utf8', env: { ...env, HEROES_CHECK_ONLY: 'true' },
    });
    assert.equal(check.status, 0, check.stderr);
    assert.match(check.stdout, /would update label go:needs-research \(color d73a4a -> fbca04, description\)/u);
    assert.equal(existsSync(log), false);

    const result = spawnSync(process.execPath, ['scripts/heroes-configure.mjs'], { cwd: root, encoding: 'utf8', env });
    assert.equal(result.status, 0, result.stderr);
    const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean);
    assert.deepEqual(calls.map((line) => line.split(' ').slice(0, 3).join(' ')), ['label edit go:needs-research']);
    assert.match(calls[0], /--color fbca04 --description ReqEng is clarifying/u);
  } finally {
    cleanup(root);
  }
});

test('configure script keeps creating labels when one fails and then exits non-zero naming it (release:* must not be skipped)', () => {
  const root = installed();
  try {
    write(root, '.squad/team.md', ['| Name | Role |', '| --- | --- |', '| Nick | DevOps |', ''].join('\n'));
    write(root, 'bin/gh', `#!/bin/sh
case "$*" in
  *"label list"*) printf '[]\\n' ;;
  *"label create go:yes"*) echo 'Validation Failed: description is too long' >&2; exit 1 ;;
  *"label create"*) printf '%s\\n' "$*" >> "$GH_LOG" ;;
esac
`);
    chmodSync(path.join(root, 'bin/gh'), 0o755);
    const log = path.join(root, 'gh.log');
    const result = spawnSync(process.execPath, ['scripts/heroes-configure.mjs'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${path.join(root, 'bin')}:${process.env.PATH}`, GH_LOG: log, GH_REPOSITORY_TOKEN: 'repository-token' },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /go:yes/u);
    assert.match(result.stderr, /description is too long/u);
    const created = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => line.match(/label create (\S+)/u)[1]);
    assert.ok(created.includes('release:yes') && created.includes('release:no'), created.join());
  } finally {
    cleanup(root);
  }
});

test('the label catalog stays within GitHub limits and covers every label Heroes flows and gates rely on', async () => {
  const { LABEL_DESCRIPTION_MAX, heroesLabels, rosterSlugs } = await import(new URL('../.squad/heroes/companion/scripts/heroes-labels.mjs', import.meta.url).href);
  const slugs = rosterSlugs(['| Name | Role |', '| --- | --- |', '| Tony | Lead |', '| @copilot | Coding Agent |', '| Mary Jane | x |'].join('\n'));
  assert.deepEqual(slugs, ['tony', 'copilot']);
  const labels = heroesLabels(slugs);
  for (const { name, color, description } of labels) {
    assert.ok(description.length <= LABEL_DESCRIPTION_MAX, `${name}: ${description.length} characters`);
    assert.match(color, /^[0-9a-f]{6}$/u);
  }
  assert.deepEqual(labels.map(({ name }) => name).sort(), [
    'go:needs-research', 'go:no', 'go:yes', 'release:no', 'release:yes', 'squad', 'squad:copilot', 'squad:tony',
  ]);
});

test('heroes-issue-defaults adds go:no only to an issue without any go:* label', async () => {
  const { DEFAULT_GO_LABEL, missingGoLabel } = await import(new URL('../.squad/heroes/companion/scripts/heroes-issue-defaults.mjs', import.meta.url).href);
  assert.equal(DEFAULT_GO_LABEL, 'go:no');
  assert.equal(missingGoLabel([]), true);
  assert.equal(missingGoLabel(['squad', 'bug']), true);
  for (const label of ['go:no', 'go:needs-research', 'go:yes']) assert.equal(missingGoLabel(['squad', label]), false);
});

test('heroes-issue-defaults adds only configured default labels whose scope the issue lacks', async () => {
  const { missingDefaultLabels } = await import(new URL('../.squad/heroes/companion/scripts/heroes-issue-defaults.mjs', import.meta.url).href);
  const defaults = ['priority:p1', 'type:feature', 'triage'];
  assert.deepEqual(missingDefaultLabels(defaults, []), defaults);
  assert.deepEqual(missingDefaultLabels(defaults, ['Priority:P2', 'go:no']), ['type:feature', 'triage']);
  assert.deepEqual(missingDefaultLabels(defaults, ['type:bug', 'Triage', 'priority:p1']), []);
  assert.deepEqual(missingDefaultLabels(defaults, ['triage-later', 'typed']), defaults);
  assert.deepEqual(missingDefaultLabels(undefined, ['x']), []);
});

const modelsModule = () => import(path.resolve(product, '.squad/heroes/companion/scripts/heroes-models.mjs'));
const MODEL_LIST = [
  'claude-opus-5.5', 'claude-opus-6', 'claude-opus-4.10', 'claude-opus-6-fast', 'claude-sonnet-5.5',
  'gpt-5', 'gpt-5.4', 'gpt-55', 'gpt-5-mini', 'gpt-5.3-codex', 'gpt-6.1-terra', 'mai-code-2',
];

test('family:<prefix> matches only at a "-" boundary directly followed by a numeric version', async () => {
  const { familyMembers, resolveFamily } = await modelsModule();
  assert.equal(resolveFamily('claude-opus', MODEL_LIST), 'claude-opus-6');
  assert.deepEqual(familyMembers('claude-opus', MODEL_LIST), ['claude-opus-5.5', 'claude-opus-6', 'claude-opus-4.10']);
  // Suffix variants after the version are not part of the family.
  assert.deepEqual(familyMembers('gpt', MODEL_LIST), ['gpt-5', 'gpt-5.4', 'gpt-55']);
  assert.equal(resolveFamily('gpt', MODEL_LIST), 'gpt-55');
  // Segment boundary: family:gpt-5 never matches gpt-55.
  assert.deepEqual(familyMembers('gpt-5', MODEL_LIST), ['gpt-5', 'gpt-5.4']);
  assert.equal(resolveFamily('gpt-5', MODEL_LIST), 'gpt-5.4');
  // Numeric, not lexical comparison: 4.10 > 4.9.
  assert.equal(resolveFamily('claude-opus', ['claude-opus-4.9', 'claude-opus-4.10']), 'claude-opus-4.10');
  assert.equal(resolveFamily('claude', MODEL_LIST), null);
  assert.equal(resolveFamily('gpt-6.1', MODEL_LIST), null);
});

test('family resolution falls back from the model list to the cache, then the configured model, else fails', async () => {
  const { MODEL_CACHE_FILE, resolveModelSpec } = await modelsModule();
  const root = fixture();
  try {
    assert.deepEqual(resolveModelSpec('gpt-6.1-terra', { listModels: () => { throw new Error('must not be called'); } }),
      { model: 'gpt-6.1-terra', source: 'explicit' });
    assert.throws(() => resolveModelSpec('auto', { root }), /auto/u);
    assert.throws(() => resolveModelSpec('family:claude-opus', { root, listModels: () => null }), /cannot be resolved/u);
    assert.deepEqual(resolveModelSpec('family:claude-opus', { root, listModels: () => null, fallback: 'mai-code-2' }),
      { model: 'mai-code-2', source: 'configured' });
    assert.deepEqual(resolveModelSpec('family:claude-opus', { root, listModels: () => MODEL_LIST }),
      { model: 'claude-opus-6', source: 'catalog' });
    assert.deepEqual(JSON.parse(readFileSync(path.join(root, MODEL_CACHE_FILE), 'utf8')).models, MODEL_LIST);
    assert.equal(readFileSync(path.join(root, '.squad/.heroes-cache/.gitignore'), 'utf8'), '*\n');
    spawnSync('git', ['init', '-q'], { cwd: root });
    const ignored = spawnSync('git', ['check-ignore', '-q', MODEL_CACHE_FILE], { cwd: root });
    assert.equal(ignored.status, 0, 'the model cache must be gitignored');
    // Offline: the cache wins over the configured explicit model.
    assert.deepEqual(resolveModelSpec('family:claude-opus', { root, listModels: () => { throw new Error('offline'); }, fallback: 'mai-code-2' }),
      { model: 'claude-opus-6', source: 'cache' });
    assert.throws(() => resolveModelSpec('family:o9', { root, listModels: () => MODEL_LIST }), /no available model matches family:o9/u);
  } finally {
    cleanup(root);
  }
});

test('materialized flow resolves --model family:<prefix>, names the result and uses the cache offline', () => {
  const root = installed();
  try {
    const bin = path.join(root, 'bin');
    write(root, 'bin/gh', '#!/bin/sh\nif [ "$1" = "api" ]; then printf "true\\n"; fi\nexit 0\n');
    write(root, 'bin/copilot', `#!/bin/sh
if [ "$1" = "help" ] && [ "$2" = "config" ]; then
  [ -n "$OFFLINE" ] && exit 1
  printf '%s\\n' '  \`model\`: model to use' '    - "auto"' '    - "claude-opus-5.5"' '    - "claude-opus-6"' '    - "claude-opus-6-fast"' '  \`theme\`: x'
  exit 0
fi
if [ "$1" = "config" ] && [ "$2" = "model" ] && [ "$3" = "claude-opus-6" ]; then exit 0; fi
exit 11
`);
    chmodSync(path.join(bin, 'gh'), 0o755);
    chmodSync(path.join(bin, 'copilot'), 0o755);
    const run = (env = {}) => spawnSync(process.execPath, [
      '--input-type=module',
      '--eval',
      "import { resolveModel } from './scripts/heroes-flow-shared.mjs'; console.log(await resolveModel('work', { model: 'family:claude-opus' }));",
    ], { cwd: root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...env }, encoding: 'utf8' });
    const online = run();
    assert.equal(online.status, 0, online.stderr);
    assert.equal(online.stdout.trim(), 'claude-opus-6');
    assert.match(online.stderr, /Model for work: family:claude-opus -> claude-opus-6 \(Copilot model list\)/u);
    const offline = run({ OFFLINE: '1' });
    assert.equal(offline.status, 0, offline.stderr);
    assert.equal(offline.stdout.trim(), 'claude-opus-6');
    assert.match(offline.stderr, /-> claude-opus-6 \(cache \.squad\/\.heroes-cache\/models\.json\)/u);
  } finally {
    cleanup(root);
  }
});

test('installer reports configured model families without writing the cache', async () => {
  const { resolveModelFamilies } = await import('../src/preflight.mjs');
  const root = fixture();
  try {
    const spawn = (command, args) => (command === 'copilot' && args.join(' ') === 'help config'
      ? commandResult('  `model`: m\n    - "claude-opus-5.5"\n    - "claude-opus-6"\n  `theme`: x\n')
      : commandResult());
    const result = resolveModelFamilies({ reqeng: 'mai-code-2', work: 'family:claude-opus', review: 'family:o9' }, { spawn, cwd: root });
    assert.deepEqual(result[0], { flow: 'work', spec: 'family:claude-opus', model: 'claude-opus-6', source: 'catalog' });
    assert.equal(result[1].flow, 'review');
    assert.match(result[1].error, /no available model matches family:o9/u);
    assert.equal(existsSync(path.join(root, '.squad/.heroes-cache')), false);
    // The static fallback menu never resolves a family.
    const offline = resolveModelFamilies({ work: 'family:claude-sonnet' }, { spawn: () => ({ status: 1, stdout: '' }), cwd: root });
    assert.match(offline[0].error, /cannot be resolved/u);
  } finally {
    cleanup(root);
  }
});

test('gh host resolution: GITHUB_SERVER_URL, then GH_HOST, then the origin remote, else github.com; invalid values fail', async () => {
  const { ghEnv, ghRepo, parseRemoteUrl, resolveGhHost } = await import(path.resolve(product, '.squad/heroes/companion/scripts/heroes-gh-host.mjs'));
  const remoteUrl = 'git@ghes.example.com:team/app.git';
  const resolve = (env, url = remoteUrl) => resolveGhHost({ env, remoteUrl: url });
  assert.deepEqual(resolve({ GITHUB_SERVER_URL: 'https://Acme.GHE.com/', GH_HOST: 'other.example.com' }), { host: 'acme.ghe.com', source: 'GITHUB_SERVER_URL' });
  assert.deepEqual(resolve({ GH_HOST: 'other.example.com' }), { host: 'other.example.com', source: 'GH_HOST' });
  assert.deepEqual(resolve({}), { host: 'ghes.example.com', source: 'remote' });
  assert.deepEqual(resolve({}, 'https://ghes.example.com:8443/team/app.git'), { host: 'ghes.example.com:8443', source: 'remote' });
  assert.deepEqual(resolve({}, 'ssh://git@ghes.example.com:2222/team/app.git'), { host: 'ghes.example.com', source: 'remote' });
  assert.deepEqual(resolve({}, 'https://github.com/team/app'), { host: 'github.com', source: 'remote' });
  // No remote, an unparsable remote or an SSH alias (no dot) keep github.com.
  for (const url of ['', '/srv/git/app.git', 'git@github-work:team/app.git']) {
    assert.deepEqual(resolve({}, url), { host: 'github.com', source: 'default' }, url);
  }
  for (const value of ['not a url', 'ftp://acme.ghe.com', 'https://user:pw@acme.ghe.com', 'https://acme.ghe.com/api/v3', 'https://bad_host']) {
    assert.throws(() => resolve({ GITHUB_SERVER_URL: value }), /GITHUB_SERVER_URL is not a valid https server URL/u, value);
  }
  assert.throws(() => resolve({ GH_HOST: 'https://acme.ghe.com' }), /GH_HOST is not a valid host name/u);
  assert.equal(parseRemoteUrl('https://github.com/team'), null);
  assert.equal(ghRepo('github.com', 'team/app'), 'team/app');
  assert.equal(ghRepo('acme.ghe.com', 'team/app'), 'acme.ghe.com/team/app');
  assert.deepEqual(ghEnv('github.com', { GH_TOKEN: 't' }), { GH_TOKEN: 't', GH_HOST: 'github.com' });
  assert.deepEqual(ghEnv('acme.ghe.com', { GH_TOKEN: 't' }), { GH_TOKEN: 't', GH_HOST: 'acme.ghe.com', GH_ENTERPRISE_TOKEN: 't' });
  assert.equal(ghEnv('acme.ghe.com', { GH_TOKEN: 't', GH_ENTERPRISE_TOKEN: 'e' }).GH_ENTERPRISE_TOKEN, 'e');
});

test('installed scripts pass the resolved host to every gh call (fake gh)', () => {
  const root = installed();
  try {
    const log = path.join(root, 'gh.log');
    write(root, 'bin/gh', `#!/bin/sh\nexec "${process.execPath}" "${path.join(product, 'test/fake-gh.mjs')}" "$@"\n`);
    chmodSync(path.join(root, 'bin/gh'), 0o755);
    const run = (script, env) => {
      write(root, 'gh.log', '');
      const base = { ...process.env, PATH: `${path.join(root, 'bin')}:${process.env.PATH}`, FAKE_GH_LOG: log, FAKE_GH_STATE: path.join(root, 'gh-state.json') };
      delete base.GITHUB_SERVER_URL;
      delete base.GH_HOST;
      const result = spawnSync(process.execPath, [script], { cwd: root, env: { ...base, ...env }, encoding: 'utf8' });
      return { result, calls: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) };
    };
    const issue = { ISSUE_NUMBER: '7', ISSUE_LABELS: '[]', GH_TOKEN: 'token' };
    const release = { PR_NUMBER: '5', PR_LABELS: '', GITHUB_REPOSITORY: 'team/app' };

    const enterprise = run('scripts/heroes-issue-defaults.mjs', { ...issue, GITHUB_SERVER_URL: 'https://acme.ghe.com' });
    assert.equal(enterprise.result.status, 0, enterprise.result.stderr);
    assert.deepEqual(enterprise.calls.map(({ host }) => host), ['acme.ghe.com']);
    const gate = run('scripts/check-release-label.mjs', { ...release, GITHUB_SERVER_URL: 'https://acme.ghe.com' });
    assert.deepEqual(gate.calls.map(({ args, host }) => [args.slice(0, 5), host]),
      [[['pr', 'view', '5', '--repo', 'acme.ghe.com/team/app'], 'acme.ghe.com']]);

    const plain = run('scripts/check-release-label.mjs', release);
    assert.deepEqual(plain.calls.map(({ args, host }) => [args.slice(0, 5), host]),
      [[['pr', 'view', '5', '--repo', 'team/app'], 'github.com']]);
    const viaGhHost = run('scripts/heroes-issue-defaults.mjs', { ...issue, GH_HOST: 'ghes.example.com' });
    assert.deepEqual(viaGhHost.calls.map(({ host }) => host), ['ghes.example.com']);

    // go:no is added on its own first, then the configured defaults whose scope the issue does not carry yet.
    const config = JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    write(root, '.squad/heroes.json', JSON.stringify({ ...config, defaultIssueLabels: ['priority:p1', 'type:feature', 'triage'] }));
    const defaults = run('scripts/heroes-issue-defaults.mjs', { ...issue, ISSUE_LABELS: '["priority:p2"]' });
    assert.equal(defaults.result.status, 0, defaults.result.stderr);
    assert.deepEqual(defaults.calls.map(({ args }) => args.filter((arg) => arg !== '--add-label')), [
      ['issue', 'edit', '7', 'go:no'],
      ['issue', 'edit', '7', 'type:feature', 'triage'],
    ]);
    const complete = run('scripts/heroes-issue-defaults.mjs', { ...issue, ISSUE_LABELS: '["go:no","priority:p1","type:bug","triage"]' });
    assert.equal(complete.result.status, 0, complete.result.stderr);
    assert.deepEqual(complete.calls, []);
  } finally {
    cleanup(root);
  }
});

test('go-label sync reads a Project larger than 1 MiB over many pages and keeps its rules', () => {
  const items = [goItem(1, 'Backlog', ['squad']), goItem(2, 'Backlog', ['squad', 'go:yes']), goItem(3, 'Needs Research', ['squad', 'go:no']), goItem(4, 'In Progress', ['squad'])];
  const issues = { 1: open('squad'), 2: open('squad', 'go:yes'), 3: open('squad', 'go:no'), 4: open('squad') };
  for (let number = 10; number < 110; number += 1) items.push({ id: `I${number}`, status: 'Done', content: null });
  const { result, state, calls } = runGoSync({ items, issues, pageSize: 10, pad: 20000 });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(calls.split('\n').filter((line) => line.includes('items(first')).length >= 10);
  assert.deepEqual(state.issues[1].labels, ['squad', 'go:no']);
  assert.deepEqual(state.issues[2].labels, ['squad', 'go:yes']);
  assert.deepEqual(state.issues[3].labels, ['squad', 'go:needs-research']);
  assert.deepEqual(state.issues[4].labels, ['squad']);
});

test('go-label sync dry-run on a paged Project mutates nothing, and a failing page aborts before any label change', () => {
  const items = [goItem(1, 'Backlog', ['squad'])];
  const dry = runGoSync({ items, issues: { 1: open('squad') }, args: ['--dry-run'], pageSize: 1 });
  assert.equal(dry.result.status, 0, dry.result.stderr);
  assert.doesNotMatch(dry.calls, /issue edit/u);
  const failed = runGoSync({ items, issues: { 1: open('squad') }, listError: 'HTTP 403: Resource not accessible by personal access token' });
  assert.notEqual(failed.result.status, 0);
  assert.match(failed.result.stderr, /access denied/u);
  assert.doesNotMatch(failed.calls, /issue edit/u);
});

test('Project item reader classifies process, rate-limit, permission and GitHub failures without tokens', async () => {
  const { classifyGhFailure, readProjectItems } = await import(new URL('../.squad/heroes/companion/scripts/heroes-project-items.mjs', import.meta.url).href);
  const token = ['ghp', 'x'.repeat(20)].join('_');
  assert.match(classifyGhFailure({ status: null, error: { code: 'ENOBUFS' }, stderr: '' }), /process failed \(ENOBUFS\), not a GitHub or permission error/u);
  assert.match(classifyGhFailure({ status: null, signal: 'SIGTERM', stderr: '' }), /process failed \(SIGTERM\)/u);
  assert.match(classifyGhFailure({ status: 1, stderr: 'GraphQL: secondary rate limit' }), /rate limit/u);
  for (const stderr of ['INSUFFICIENT_SCOPES', 'Resource not accessible by integration', 'missing required scopes [read:project]', 'HTTP 401: Bad credentials', 'HTTP 403: Forbidden']) {
    assert.match(classifyGhFailure({ status: 1, stderr }), /access denied/u, stderr);
  }
  const other = classifyGhFailure({ status: 1, stderr: `HTTP 500: boom ${token}\nsecond line` });
  assert.match(other, /^GitHub error: HTTP 500: boom \*\*\*$/u);
  assert.doesNotMatch(other, /ghp_/u);
  const page = (hasNextPage, endCursor) => ({ status: 0, stdout: JSON.stringify({ data: { repositoryOwner: { projectV2: { items: { pageInfo: { hasNextPage, endCursor }, nodes: [] } } } } }), stderr: '' });
  assert.throws(() => readProjectItems({ gh: () => page(true, 'same'), owner: 'o', number: 1 }), /did not advance/u);
  assert.throws(() => readProjectItems({ gh: () => page(true, null), owner: 'o', number: 1 }), /did not advance/u);
  assert.deepEqual(readProjectItems({ gh: () => page(false, null), owner: 'o', number: 1 }), []);
});
