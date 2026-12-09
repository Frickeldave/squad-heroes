import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import {
  assertGithubAuthentication,
  assertProjectWriteAccess,
  assertGithubWriteAccess,
  assertSquadCompatibility,
  assertStartupChecks,
  detectSquadVersion,
  ensureRepositoryLabels,
  listBoardProjects,
  preflightGithubAccess,
} from '../src/preflight.mjs';
import { cleanup, fixture, write } from './helpers.mjs';

for (const version of ['2.0.0', '2.0.1', '3.0.0', '3.0.0+build.7']) {
  test(`accepts supported stable Squad ${version} marker`, () => {
    const root = fixture(version);
    try {
      assert.equal(assertSquadCompatibility(root), version);
    } finally {
      cleanup(root);
    }
  });
}

test('0.13.1 plugin preflight exits 2 with safe update guidance', () => {
  const root = fixture('0.13.1');
  try {
    const result = spawnSync(process.execPath, [
      path.resolve(import.meta.dirname, '../scripts/plugin-preflight.mjs'),
      '--target',
      root,
    ], { encoding: 'utf8' });
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 2);
    assert.match(output, /needs Squad 2\.0\.0 or newer\. Detected:.*repository marker: 0\.13\.1 \(too old\)/u);
    assert.match(output, /squad upgrade/u);
    assert.doesNotMatch(output, /ghp_|github_pat_|Authorization\s*:\s*Bearer/iu);
  } finally {
    cleanup(root);
  }
});

function ghFixture(repositoryResult, overrides = {}) {
  const calls = [];
  const spawn = (command, args) => {
    calls.push({ command, args });
    if (args[0] === 'auth') return overrides.auth ?? {
      status: 0,
      stdout: '',
      stderr: "- Token scopes: 'repo', 'project'\n",
    };
    if (args[0] === 'api' && args[1] === 'user') {
      return overrides.account ?? { status: 0, stdout: 'octocat\n', stderr: '' };
    }
    if (args[0] === 'api' && args[1] === `repos/${overrides.repository ?? 'owner/repository'}`) {
      return typeof repositoryResult === 'function' ? repositoryResult(args) : repositoryResult;
    }
    return overrides.fallback ?? { status: 0, stdout: '', stderr: '' };
  };
  return { spawn, calls };
}

test('GitHub preflight safely reports every failure category', () => {
  const secret = 'ghp_SUPER_SECRET_VALUE';
  const cases = [
    {
      category: 'cli_missing',
      fixture: ghFixture(null, { auth: { error: { code: 'ENOENT' }, status: null } }),
      pattern: /GitHub CLI is unavailable|`gh` is missing/u,
      command: 'gh auth login --hostname github.com --web',
    },
    {
      category: 'auth_failed',
      fixture: ghFixture(null, { auth: { status: 1, stderr: `Authorization: Bearer ${secret}` } }),
      pattern: /GitHub authentication failed/u,
      command: 'gh auth status --hostname github.com',
    },
    {
      category: 'repository_not_found',
      fixture: ghFixture({ status: 1, stdout: secret, stderr: 'HTTP 404: Not Found token=hidden' }),
      pattern: /gh repo view owner\/repository/u,
      command: 'gh api repos/owner/repository --jq .permissions',
    },
    {
      category: 'repository_read_denied',
      fixture: ghFixture({ status: 0, stdout: '{"pull":false,"push":false,"admin":false,"triage":false}' }),
      pattern: /read access/u,
      command: 'gh repo view owner/repository',
    },
    {
      category: 'repository_push_denied',
      fixture: ghFixture({ status: 0, stdout: '{"pull":true,"push":false,"admin":false,"triage":false}' }),
      pattern: /write or collaborator access/u,
      command: 'gh api user --jq .login',
    },
  ];
  for (const item of cases) {
    assert.throws(
      () => assertGithubWriteAccess('owner/repository', { spawn: item.fixture.spawn }),
      (error) => {
        assert.equal(error.details.category, item.category);
        assert.match(error.message, item.pattern);
        assert.match(error.message, new RegExp(item.command.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
        assert.doesNotMatch(error.message, /SUPER_SECRET|ghp_|github_pat_|Authorization|token=/iu);
        assert.match(error.message, /github\.com/u);
        assert.match(error.message, /No mutation started/u);
        return true;
      }
    );
  }
});

test('GitHub preflight diagnoses account mismatch and API errors without leaking output', () => {
  const mismatch = ghFixture({ status: 0, stdout: '{"pull":true,"push":true}' });
  assert.throws(() => assertGithubWriteAccess('owner/repository', {
    spawn: mismatch.spawn,
    expectedAccount: 'hubot',
  }), (error) => {
    assert.equal(error.details.category, 'account_mismatch');
    assert.match(error.message, /Active gh account: octocat/u);
    assert.match(error.message, /gh auth switch --hostname github.com --user hubot/u);
    assert.match(error.message, /owner equality is not required/u);
    return true;
  });
  assert.throws(() => assertGithubWriteAccess('owner/repository', {
    spawn: mismatch.spawn,
    expectedAccount: 'ghp_EXPECTED_SECRET',
  }), (error) => {
    assert.equal(error.details.category, 'account_mismatch');
    assert.match(error.message, /safe public login/u);
    assert.doesNotMatch(error.message, /ghp_EXPECTED_SECRET/u);
    return true;
  });

  const api = ghFixture({ status: 1, stdout: 'github_pat_private', stderr: 'dial tcp: lookup github.com: no such host ghp_private' });
  assert.throws(() => assertGithubWriteAccess('owner/repository', { spawn: api.spawn }), (error) => {
    assert.equal(error.details.category, 'api_error');
    assert.match(error.message, /exit status 1/u);
    assert.match(error.message, /VPN, DNS/u);
    assert.match(error.message, /Active gh account: octocat/u);
    assert.doesNotMatch(error.message, /private|ghp_/iu);
    return true;
  });
});

test('GitHub preflight uses one permissions check and returns booleans only', () => {
  const fixture = ghFixture({ status: 0, stdout: JSON.stringify({
    admin: false,
    maintain: true,
    push: true,
    triage: true,
    pull: true,
  }) });
  const result = assertGithubWriteAccess('owner/repository', { spawn: fixture.spawn });
  assert.deepEqual(result, {
    repository: 'owner/repository',
    owner: 'owner',
    account: 'octocat',
    host: 'github.com',
    read: true,
    push: true,
    admin: false,
    triage: true,
  });
  const permissionCalls = fixture.calls.filter(({ args }) => args[0] === 'api' && args[1].startsWith('repos/'));
  assert.deepEqual(permissionCalls, [{
    command: 'gh',
    args: ['api', 'repos/owner/repository', '--jq', '.permissions'],
  }]);
});

test('GitHub preflight accepts enterprise-managed logins with underscores', () => {
  const fixture = ghFixture({ status: 0, stdout: '{"pull":true,"push":true}' }, {
    account: { status: 0, stdout: 'example-user\n', stderr: '' },
    auth: {
      status: 0,
      stdout: "Logged in to github.com account example-user\n- Token scopes: 'repo', 'project'\n",
      stderr: '',
    },
  });

  const authentication = assertGithubAuthentication({ spawn: fixture.spawn });
  assert.equal(authentication.account, 'example-user');
  assert.deepEqual(authentication.scopes, ['repo', 'project']);
});

test('GitHub Project preflight requires the exact project scope after repository access', () => {
  const readOnly = ghFixture(
    { status: 0, stdout: '{"pull":true,"push":true}' },
    { auth: {
      status: 0,
      stdout: "- Token scopes: 'repo', 'read:project'\n",
      stderr: "Token: ghp_SUPER_SECRET\n",
    } }
  );
  assert.throws(() => preflightGithubAccess('owner/repository', {
    spawn: readOnly.spawn,
  }), (error) => {
    assert.equal(error.details.category, 'project_scope');
    assert.equal(error.details.activeAccount, 'octocat');
    assert.match(error.message, /read:project granted/u);
    assert.match(error.message, /gh auth refresh -h github.com -s project/u);
    assert.match(error.message, /gh auth status --hostname github.com/u);
    assert.doesNotMatch(error.message, /ghp_|Token:/u);
    return true;
  });
  assert.equal(readOnly.calls.some(({ args }) =>
    args[0] === 'project' && args[1] === 'list'
  ), false);

  const granted = ghFixture(
    { status: 0, stdout: '{"pull":true,"push":true}' },
    { auth: {
      status: 0,
      stdout: "Logged in to github.com account octocat\n- Token scopes: 'repo', 'project'\n",
      stderr: "Token: ghp_NEVER_PRINT\n",
    }, fallback: { status: 0, stdout: '{"projects":[]}\n', stderr: '' } }
  );
  const access = preflightGithubAccess('owner/repository', { spawn: granted.spawn });
  assert.equal(access.account, 'octocat');
  assert.equal(access.projectScope, true);
  assert.equal(access.scopeStatus, 'project granted');
  const authentication = assertGithubAuthentication({ spawn: granted.spawn });
  assert.deepEqual(authentication.scopes, ['repo', 'project']);
  assert.doesNotMatch(JSON.stringify(authentication), /ghp_|NEVER_PRINT|Token/u);
});

test('GitHub Project scope and access failures are actionable and localized', () => {
  const scope = { status: 1, stdout: '', stderr: 'requires scope project; token=secret' };
  assert.throws(() => listBoardProjects('owner/repository', {
    account: 'octocat',
    spawn: () => scope,
  }), (error) => {
    assert.equal(error.details.category, 'project_scope');
    assert.match(error.message, /gh auth refresh -h github.com -s project/u);
    assert.match(error.message, /gh auth status --hostname github.com/u);
    assert.match(error.message, /Active gh account: octocat/u);
    assert.doesNotMatch(error.message, /token=secret/u);
    return true;
  });

  assert.throws(() => listBoardProjects('owner/repository', {
    account: 'octocat',
    language: 'de',
    spawn: () => ({ status: 1, stdout: '', stderr: 'HTTP 500 internal ghp_secret' }),
  }), (error) => {
    assert.equal(error.details.category, 'project_access');
    assert.match(error.message, /Keine Mutation gestartet/u);
    assert.match(error.message, /VPN\/DNS/u);
    assert.doesNotMatch(error.message, /ghp_secret/u);
    return true;
  });
});

const projectAuthentication = {
  account: 'example-test',
  projectScope: true,
  scopes: ['project'],
  scopeStatus: 'project granted',
};

test('Project write verification accepts only matching partial GraphQL NOT_FOUND data', () => {
  const cases = [
    {
      ownerType: 'User',
      branch: 'user',
      opposite: 'organization',
      oppositeName: 'Organization',
    },
    {
      ownerType: 'Organization',
      branch: 'organization',
      opposite: 'user',
      oppositeName: 'User',
    },
  ];
  for (const item of cases) {
    const payload = {
      data: {
        [item.opposite]: null,
        [item.branch]: { projectV2: {
          id: 'PVT_fixture',
          number: 3,
          viewerCanUpdate: true,
        } },
      },
      errors: [{
        type: 'NOT_FOUND',
        path: [item.opposite],
        message: `Could not resolve to a ${item.oppositeName} with the login of 'example-test'.`,
      }],
    };
    const result = assertProjectWriteAccess('example-test/repository', {
      number: 3,
      ownerType: item.ownerType,
    }, {
      authentication: projectAuthentication,
      projectCatalog: [{ number: 3, owner: { type: item.ownerType } }],
      spawn: () => ({
        status: 1,
        stdout: JSON.stringify(payload),
        stderr: `gh: ${payload.errors[0].message}\n`,
      }),
    });
    assert.equal(result.id, 'PVT_fixture');
    assert.equal(result.number, 3);
    assert.equal(result.ownerType, item.ownerType);
    assert.equal(result.viewerCanUpdate, true);
  }
});

test('Project write verification rejects partial status without a valid writable node', () => {
  const deniedPayloads = [
    {
      status: 1,
      stdout: JSON.stringify({
        data: { user: { projectV2: null } },
        errors: [{
          type: 'NOT_FOUND',
          path: ['organization'],
          message: "Could not resolve to an Organization with the login of 'example-test'.",
        }],
      }),
      stderr: "gh: Could not resolve to an Organization with the login of 'example-test'.",
    },
    {
      status: 1,
      stdout: JSON.stringify({
        data: { user: { projectV2: {
          id: 'PVT_fixture', number: 3, viewerCanUpdate: true,
        } } },
        errors: [{ type: 'UNAUTHORIZED', path: ['user'], message: 'Bad credentials' }],
      }),
      stderr: 'Bad credentials',
    },
    {
      status: 1,
      stdout: JSON.stringify({
        data: { user: { projectV2: {
          id: 'PVT_fixture', number: 3, viewerCanUpdate: true,
        } } },
        errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }],
      }),
      stderr: 'API rate limit exceeded',
    },
  ];
  for (const denied of deniedPayloads) {
    assert.throws(() => assertProjectWriteAccess('example-test/repository', {
      number: 3,
      ownerType: 'User',
    }, {
      authentication: projectAuthentication,
      projectCatalog: [{ number: 3, owner: { type: 'User' } }],
      spawn: () => denied,
    }), /Project access failed|Project write access|non-owner error/iu);
  }
});

for (const [label, source, detected] of [
  ['missing', '# Squad\n', 'missing'],
  ['multiple', '<!-- version: 2.0.0 --><!-- version: 2.0.0 -->', 'multiple'],
  ['invalid', '<!-- version: nope -->', 'invalid'],
  ['older', '<!-- version: 1.9.0 -->', '1.9.0'],
  ['prerelease', '<!-- version: 2.0.0-rc.1 -->', 'invalid'],
  ['range', '<!-- version: ^2.0.0 -->', 'invalid'],
  ['latest', '<!-- version: latest -->', 'invalid'],
  ['legacy', '<!-- version: 0.13.1 -->', '0.13.1'],
]) {
  test(`rejects ${label} version without mutation`, () => {
    const root = fixture('invalid-placeholder');
    write(root, '.github/agents/squad.agent.md', source);
    const before = readdirSync(root).sort();
    try {
      assert.equal(detectSquadVersion(root), detected);
      assert.throws(() => assertSquadCompatibility(root, { spawn: cliSpawn('2.0.3') }), (error) =>
        error.message.includes('repository marker:') &&
        true &&
        error.message.includes('run `squad upgrade` inside the target repository') &&
        !error.message.includes('--self') &&
        !error.message.includes('sudo') &&
        error.details.repo === detected &&
        error.details.exitCode === 2
      );
      assert.deepEqual(readdirSync(root).sort(), before);
      assert.equal(readFileSync(path.join(root, '.github/agents/squad.agent.md'), 'utf8'), source);
    } finally {
      cleanup(root);
    }
  });
}

function cliSpawn(version) {
  return () => (version
    ? { status: 0, stdout: `${version}\n` }
    : { status: null, error: Object.assign(new Error('spawn squad ENOENT'), { code: 'ENOENT' }) });
}

test('CLI missing or too old with valid repo marker is not probed unless requested', () => {
  const root = fixture('2.0.1');
  try {
    assert.equal(assertSquadCompatibility(root, { spawn: cliSpawn(null) }), '2.0.1');
    assert.throws(() => assertSquadCompatibility(root, { probeCli: true, spawn: cliSpawn('1.9.0') }), (error) =>
      error.message.includes('Squad CLI: 1.9.0 (too old)') &&
      error.message.includes('squad upgrade --self') &&
      !error.message.includes('inside the target repository'));
  } finally {
    cleanup(root);
  }
});

test('repo marker missing with working CLI points to squad upgrade in the repo only', () => {
  const root = fixture('invalid-placeholder');
  write(root, '.github/agents/squad.agent.md', '# Squad\n');
  try {
    assert.throws(() => assertSquadCompatibility(root, { spawn: cliSpawn('2.0.3') }), (error) =>
      error.message.includes('repository marker: missing') &&
      error.message.includes('inside the target repository') &&
      !error.message.includes('--self') && !error.message.includes('sudo'));
  } finally {
    cleanup(root);
  }
});

test('CLI missing and repo marker missing give both steps, CLI first (de)', () => {
  const root = fixture('invalid-placeholder');
  write(root, '.github/agents/squad.agent.md', '# Squad\n');
  try {
    assert.throws(() => assertSquadCompatibility(root, { language: 'de', spawn: cliSpawn(null) }), (error) =>
      error.message.includes('Squad-CLI: nicht gefunden') &&
      error.message.includes('Repo-Marker: fehlt') &&
      error.message.indexOf('1. Die Squad-CLI') >= 0 &&
      error.message.indexOf('2. Die Squad-Dateien') > error.message.indexOf('1. Die Squad-CLI'));
  } finally {
    cleanup(root);
  }
});

test('startup checks collect Node, target and Squad problems in one error', () => {
  const missing = path.join(import.meta.dirname, '.workspaces', 'does-not-exist');
  assert.throws(() => assertStartupChecks(missing, {
    language: 'en',
    nodeVersion: '18.0.0',
    github: { spawn: (_c, args) => ({ status: 0, stdout: args[0] === 'api' ? 'octocat\n' : "- Token scopes: 'repo'\n" }) },
  }), (error) => error.code === 'preflight' &&
    error.details.problems.length === 2 &&
    /Node\.js 20 or newer is required \(found 18\.0\.0\)/u.test(error.message) &&
    /target directory does not exist/u.test(error.message));
});

test('installer label step lists once, creates only the missing Heroes labels without --force and reports failures', async () => {
  const { heroesLabels } = await import('../.squad/heroes/companion/scripts/heroes-labels.mjs');
  const definitions = new Map(heroesLabels(['nick']).map((label) => [label.name, label]));
  const team = ['| Name | Role |', '| --- | --- |', '| Nick | DevOps |', ''].join('\n');
  const calls = [];
  const spawn = (_command, args) => {
    calls.push(args.join(' '));
    if (args[1] === 'list') {
      return { status: 0, stdout: JSON.stringify([definitions.get('squad'), definitions.get('go:no')]), stderr: '' };
    }
    if (args[2] === 'release:no') return { status: 1, stdout: '', stderr: 'denied' };
    return { status: 0, stdout: '', stderr: '' };
  };
  const result = ensureRepositoryLabels('o/r', team, { spawn });
  assert.deepEqual(result.existing, ['squad', 'go:no']);
  assert.deepEqual(result.updated, []);
  assert.deepEqual(result.failed, ['release:no']);
  assert.deepEqual(result.created.sort(), ['go:needs-research', 'go:yes', 'release:yes', 'squad:nick']);
  assert.equal(calls.filter((call) => call.startsWith('label list')).length, 1);
  assert.ok(calls[0].endsWith('--json name,color,description'), calls[0]);
  assert.ok(calls.every((call) => !call.includes('--force') && !call.startsWith('label edit')));
  assert.ok(calls.some((call) => /^label create release:yes --repo o\/r --color \w{6} --description /u.test(call)));

  const unreadable = ensureRepositoryLabels('o/r', team, { spawn: () => ({ status: 1, stdout: '', stderr: 'no access' }) });
  assert.ok(unreadable.error);
  assert.deepEqual(unreadable.created, []);
});

test('installer label step aligns drifted Heroes labels, never touches foreign labels and only reports in dry-run', async () => {
  const { heroesLabels } = await import('../.squad/heroes/companion/scripts/heroes-labels.mjs');
  const team = ['| Name | Role |', '| --- | --- |', '| Nick | DevOps |', ''].join('\n');
  const repository = [
    ...heroesLabels(['nick']).filter(({ name }) => !['go:yes', 'go:no', 'squad:nick'].includes(name)),
    { name: 'go:yes', color: 'FBCA04', description: 'Ready to implement' },
    { name: 'go:no', color: 'B60205', description: 'Not approved yet (default for new issues); ReqEng replaces it' },
    { name: 'squad:nick', color: '0366d6', description: 'Old text' },
    { name: 'go:done', color: '8b949e', description: 'Done' },
    { name: 'priority:p1', color: 'd93f0b', description: 'This sprint' },
  ];
  const calls = [];
  const spawn = (_command, args) => {
    calls.push(args);
    return args[1] === 'list'
      ? { status: 0, stdout: JSON.stringify(repository), stderr: '' }
      : { status: 0, stdout: '', stderr: '' };
  };

  const preview = ensureRepositoryLabels('o/r', team, { spawn, dryRun: true });
  assert.deepEqual(preview.updated.sort(), ['go:yes', 'squad:nick']);
  assert.deepEqual(preview.created, []);
  assert.ok(preview.existing.includes('go:no'), 'colour comparison is case-insensitive');
  assert.deepEqual(calls.map((args) => args[1]), ['list']);

  calls.length = 0;
  const applied = ensureRepositoryLabels('o/r', team, { spawn });
  assert.deepEqual(applied.updated.sort(), ['go:yes', 'squad:nick']);
  const edits = calls.filter((args) => args[1] === 'edit');
  assert.deepEqual(edits.map((args) => args[2]).sort(), ['go:yes', 'squad:nick']);
  const yes = edits.find((args) => args[2] === 'go:yes');
  assert.equal(yes[yes.indexOf('--color') + 1], '0e8a16');
  assert.match(yes[yes.indexOf('--description') + 1], /Set by Tony/u);
  assert.ok(calls.every((args) => !['go:done', 'priority:p1'].includes(args[2])));
  assert.ok(calls.every((args) => args[1] !== 'create' && args[1] !== 'delete'));
});
