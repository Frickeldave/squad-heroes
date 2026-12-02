import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, readFileSync } from 'node:fs';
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

function runSync({ items, event, dryRun = false, viewerCanUpdate = true, branch = 'dev' }) {
  const root = installed();
  try {
    write(root, 'event.json', JSON.stringify(event));
    write(root, 'items.json', JSON.stringify({ items }));
    write(root, 'bin/gh', `#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_LOG, args.join(' ') + '|' + process.env.GH_TOKEN + '\\n');
const text = args.join(' ');
if (text.includes('closingIssuesReferences')) {
  const event = JSON.parse(fs.readFileSync('event.json', 'utf8'));
  const nodes = (event.pull_request.closing ?? []).map(([number, repo]) => ({ number, repository: { nameWithOwner: repo ?? 'owner/repository' } }));
  console.log(JSON.stringify({ data: { repository: { pullRequest: { closingIssuesReferences: { nodes } } } } }));
} else if (text.includes('ProjectV2Owner')) {
  console.log(JSON.stringify({ data: { repositoryOwner: { projectV2: { id: 'P7', viewerCanUpdate: ${viewerCanUpdate} } } } }));
} else if (text.startsWith('project field-list')) {
  console.log(JSON.stringify({ fields: [{ id: 'F1', name: 'Status', options: [{ id: 'O3', name: 'In Progress' }, { id: 'O4', name: 'In Review' }] }] }));
} else if (text.startsWith('project item-list')) {
  console.log(fs.readFileSync('items.json', 'utf8'));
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
    assert.doesNotMatch(calls, /item-edit|item-list|ProjectV2/u);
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
  assert.doesNotMatch(calls, /item-edit|item-list/u);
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
    login: 'frickeldave-test',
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
        : \`Could not resolve to a \${oppositeName} with the login of frickeldave-test.\`,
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
          HEROES_PROJECT_OWNER: 'frickeldave-test',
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
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /exactly one/u);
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
