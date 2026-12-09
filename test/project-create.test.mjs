import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { applyPlan, buildInstallPlan, parseInstallArguments, printPlan } from '../src/installer.mjs';
import { completeInteractiveOptions } from '../scripts/install.mjs';
import { detectBoardProjects, resolveProjectOwnerForCreate, validateProjectTitle } from '../src/preflight.mjs';
import { STATUS_OPTION_NAMES } from '../src/config.mjs';
import { cleanup, commandResult, fixture } from './helpers.mjs';

const base = {
  repository: 'example-test/squad-heroes-snake',
  profile: '001',
  language: 'en',
  branches: ['main'],
  models: { reqeng: 'mai-code-2', work: 'claude-sonnet-5.5', review: 'gpt-6.1-terra' },
  explicitModels: { reqeng: true, work: true, review: true },
  boardSync: true,
  boardSyncExplicit: true,
  createProject: true,
  createProjectApproved: true,
  projectTitle: 'squad-heroes-snake',
  board: {
  },
};

function githubFixture({
  projects = [],
  denyCreate = false,
  failCreate = false,
  failAfterCreate = false,
  failBoardView = false,
  hideLabels = false,
  missingAfterCreate = false,
  fields = {},
} = {}) {
  const calls = [];
  let created = false;
  let configured = false;
  const spawn = (command, args, options = {}) => {
    calls.push({ command, args, options });
    if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
    if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
    if (args[0] === 'api' && String(args[1]).startsWith('repos/')) return commandResult('{"id":123,"pull":true,"push":true}\n');
    if (args[0] === 'project' && args[1] === 'list') {
      return commandResult(JSON.stringify({
        projects: created
          ? [{ number: 42, title: 'squad-heroes-snake', owner: { type: 'User' } }]
          : projects.map((project) => ({ ...project, owner: project.owner ?? { type: 'User' } })),
      }));
    }

    if (args[0] === 'project' && args[1] === 'view') return commandResult(`{"number":${args[2] ?? 42},"id":"P${args[2] ?? 42}"}\n`);
    if (args[0] === 'api' && args[1] === 'graphql') {
      const text = `${args.join(' ')} ${options?.input ?? ''}`;
      if (text.includes('isViewer')) {
        return commandResult(JSON.stringify({ data: { organization: null, user: {
          id: 'U_OWNER', login: 'example-test', __typename: 'User', isViewer: !denyCreate,
        } } }));
      }
      if (text.includes('createProjectV2')) {
        if (failCreate) return { status: 1, stdout: '', stderr: 'creation failed' };
        created = true;
        return commandResult(JSON.stringify({ data: { createProjectV2: { projectV2: {
          id: 'P42', number: 42, title: 'squad-heroes-snake', viewerCanUpdate: true,
        } } } }));
      }
      if (text.includes('updateProjectV2View')) {
        if (failBoardView) return { status: 1, stdout: '', stderr: 'view update failed' };
        return commandResult(JSON.stringify({ data: { updateProjectV2View: { projectV2View: {
          id: 'V42-1', number: 1, name: 'Board', layout: 'BOARD_LAYOUT', groupByFields: { nodes: [] },
          configuration: { visibleFields: { nodes: [{ id: 'F-title', name: 'Title' }, ...(hideLabels ? [] : [{ id: 'F-labels', name: 'Labels' }])] } },
        } } } }));
      }
      if (text.includes('views(first:100)')) {
        return commandResult(JSON.stringify({ data: { node: { fields: { nodes: [{ id: 'F-title', name: 'Title', dataType: 'TITLE' }, { id: 'F-labels', name: 'Labels', dataType: 'LABELS' }] }, views: { nodes: [{
          id: 'V42-1', number: 1, name: 'View 1', layout: 'TABLE_LAYOUT', groupByFields: { nodes: [] },
          configuration: { visibleFields: { nodes: [{ id: 'F-title', name: 'Title' }] } },
        }] } } } }));
      }
      if (text.includes('projectV2(number:')) {
        const requested = Number(args.find((arg) => arg.startsWith('number='))?.slice(7) ?? 42);
        return commandResult(JSON.stringify({
        data: { user: { projectV2: missingAfterCreate ? null : {
          id: `P${requested}`, number: requested, viewerCanUpdate: true,
        } } },
        }));
      }
      if (text.includes('repository(owner:')) return commandResult('{"data":{"repository":{"id":"R123"}}}\n');
      if (text.includes('repositories(first:100)')) return commandResult('{"data":{"node":{"repositories":{"nodes":[]}}}}\n');
      if (text.includes('linkProjectV2ToRepository')) return commandResult('{"data":{"linkProjectV2ToRepository":{"clientMutationId":"1"}}}\n');
      if (text.includes('updateProjectV2Field')) return commandResult('{"data":{"updateProjectV2Field":{"projectV2Field":{"id":"F1"}}}}\n');
    }
    if (args[0] === 'project' && args[1] === 'field-list') {
      return commandResult(JSON.stringify({
        fields: configured ? statusField(STATUS_OPTION_NAMES) : fields[args[2]] ?? [],
      }));
    }
    if (args[0] === 'project' && args[1] === 'field-create') {
      if (failAfterCreate) return { status: 1, stdout: '', stderr: 'schema unavailable' };
      configured = true;
      return commandResult('{"id":"F1"}\n');
    }
    return commandResult();
  };
  return { spawn, calls };
}

test('Project creation owner resolution accepts user and organization partial GraphQL output', () => {
  for (const item of [
    ['User', 'user', 'organization', 'Organization', true, undefined],
    ['Organization', 'organization', 'user', 'User', undefined, true],
  ]) {
    const [type, branch, opposite, oppositeName, isViewer, viewerCanAdminister] = item;
    const identity = {
      id: `${type}_OWNER`,
      login: 'example-test',
      __typename: type,
      ...(isViewer !== undefined ? { isViewer } : {}),
      ...(viewerCanAdminister !== undefined ? { viewerCanAdminister } : {}),
    };
    const result = resolveProjectOwnerForCreate('example-test/repository', 'fixture', {
      authentication: {
        account: 'example-test',
        projectScope: true,
        scopes: ['project'],
      },
      spawn: () => ({
        status: 1,
        stdout: JSON.stringify({
          data: { [opposite]: null, [branch]: identity },
          errors: [{
            type: 'NOT_FOUND',
            path: [opposite],
            message: `Could not resolve to a ${oppositeName} with the login of 'example-test'.`,
          }],
        }),
        stderr: `gh: Could not resolve to a ${oppositeName} with the login of 'example-test'.`,
      }),
    });
    assert.equal(result.ownerType, type);
    assert.equal(result.ownerId, `${type}_OWNER`);
  }
});

test('Project creation owner resolution rejects auth errors despite valid partial data', () => {
  assert.throws(() => resolveProjectOwnerForCreate('example-test/repository', 'fixture', {
    authentication: {
      account: 'example-test',
      projectScope: true,
      scopes: ['project'],
    },
    spawn: () => ({
      status: 1,
      stdout: JSON.stringify({
        data: { user: {
          id: 'U_OWNER',
          login: 'example-test',
          __typename: 'User',
          isViewer: true,
        } },
        errors: [{ type: 'FORBIDDEN', path: ['user'], message: 'Bad credentials' }],
      }),
      stderr: 'Bad credentials',
    }),
  }), /GitHub Project access failed/u);
});

test('zero Project dry-run plans explicit create and all follow-up operations without mutation', () => {
  const root = fixture();
  const gh = githubFixture();
  try {
    const plan = buildInstallPlan(root, structuredClone(base), gh);
    const result = applyPlan(root, plan, { dryRun: true }, gh);
    assert.equal(result.changed, 0);
    assert.ok(plan.projectCreate);
    assert.equal(plan.projectCreate.owner, 'example-test');
    assert.equal(plan.projectCreate.title, 'squad-heroes-snake');
    assert.equal(plan.projectCreate.ownerType, 'User');
    assert.deepEqual(plan.operations.filter((op) => op.mode === 'external').map((op) => op.externalAction), [
      'create-project', 'configure-project-schema', 'configure-board-view', 'link-repository', 'set-repository-variable',
      'set-project-variables',
    ]);
    assert.match(JSON.stringify(result.plan), /\{\{PROJECT_NUMBER\}\}/u);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
    assert.equal(gh.calls.filter(({ args }) => args.join(' ').includes('createProjectV2')).length, 0);
    assert.equal(plan.projectState, 'PLANNED_CREATE');
    const external = plan.operations.filter((op) => op.mode === 'external');
    assert.ok(external.every((op) => op.actionDetails.state === 'PLANNED_CREATE'));
    assert.ok(external.filter((op) => op.externalAction !== 'create-project')
      .every((op) => op.actionDetails.deferred === true));
    assert.equal(gh.calls.filter(({ args }) => args[0] === 'project' && args[1] === 'view').length, 0);
  } finally { cleanup(root); }
});

test('explicit zero Project flags use safe schema defaults during dry-run', () => {
  const root = fixture();
  const gh = githubFixture();
  try {
    const options = parseInstallArguments([
      '--repository', base.repository,
      '--profile', base.profile,
      '--language', 'en',
      '--deployment-branches', '1',
      '--deployment-branch-1', 'main',
      '--enable-board-sync',
      '--model-reqeng', base.models.reqeng,
      '--model-work', base.models.work,
      '--model-review', base.models.review,
      '--create-project',
      '--project-title', base.projectTitle,
      '--dry-run',
    ]);
    const plan = buildInstallPlan(root, options, gh);
    const result = applyPlan(root, plan, { dryRun: true }, gh);
    assert.equal(result.changed, 0);
    assert.equal(Object.hasOwn(plan.config.extensions['board-sync'], 'statusField'), false);
    assert.equal(Object.hasOwn(plan.config.extensions['board-sync'], 'statusOptions'), false);
  } finally { cleanup(root); }
});

test('zero Project interactive flow collects planned config without a token prompt', async () => {
  const root = fixture();
  const gh = githubFixture();
  const asked = [];
  const answers = new Map([
    ['Project status field', 'Status'],
  ]);
  try {
    const options = await completeInteractiveOptions({
      ...structuredClone(base),
      projectTitle: null,
      createProject: false,
      createProjectApproved: false,
      board: {},
    }, null, async (label, fallback) => {
      asked.push(label);
      if (label.includes('owner') && label.includes('example-test')) return 'y';
      return answers.get(label) ?? fallback;
    }, async (_label, choices) => choices[0], gh);
    assert.ok(gh.calls.some(({ args }) => args[0] === 'project' && args[1] === 'list'));
    assert.ok(asked.every((label) => !/(token|secret)/iu.test(label)));
    const plan = buildInstallPlan(root, options, gh);
    const result = applyPlan(root, plan, { dryRun: true }, gh);
    assert.equal(result.changed, 0);
    assert.equal(plan.projectState, 'PLANNED_CREATE');
    assert.equal(gh.calls.some(({ args }) => args[0] === 'project' && args[1] === 'view'), false);
    assert.ok(plan.operations.some(({ externalAction, actionDetails }) =>
      externalAction === 'configure-project-schema' && actionDetails.deferred));
  } finally { cleanup(root); }
});

test('zero Project menu offers concrete manual and cancel recovery without mutation', async () => {
  const root = fixture();
  const gh = githubFixture();
  try {
    for (const language of ['de', 'en']) {
      for (const selectedIndex of [1, 2]) {
        await assert.rejects(() => completeInteractiveOptions({
          ...structuredClone(base),
          language,
          projectTitle: null,
          createProject: false,
          createProjectApproved: false,
        }, null, async (_label, fallback) => fallback, async (label, choices) => {
          if (label === 'Project type' || label === 'Projekttyp') return choices[0];
          assert.equal(choices.length, 3);
          assert.match(choices[1], /manuell|manually/iu);
          return choices[selectedIndex];
        }, gh), (error) => {
          const message = String(error.message);
          assert.match(message, /example-test/u);
          assert.match(message, /squad-heroes-snake/u);
          assert.match(message, /gh project create --owner example-test --title squad-heroes-snake/u);
          assert.match(message, /gh project list --owner example-test --limit 100 --format json/u);
          assert.match(message, /--project-number <number>/u);
          assert.match(message, /HEROES_PROJECT_TOKEN/u);
          assert.match(message, /--dry-run/u);
          return true;
        });
      }
    }
    assert.equal(gh.calls.filter(({ args }) => args.join(' ').includes('createProjectV2')).length, 0);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
  } finally { cleanup(root); }
});

test('apply creates once, resolves number, configures and persists recovery state', () => {
  const root = fixture();
  const gh = githubFixture();
  try {
    const plan = buildInstallPlan(root, structuredClone(base), gh);
    applyPlan(root, plan, {}, gh);
    const config = JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    assert.equal(config.extensions['board-sync'].number, 42);
    assert.equal('secret' in config.extensions['board-sync'], false);
    assert.equal(config.recovery.planVersion, 1);
    assert.equal(plan.projectState, 'APPLY_CREATE');
    assert.equal(gh.calls.filter(({ args }) => args.join(' ').includes('createProjectV2')).length, 1);
    const mutationIndex = gh.calls.findIndex(({ args }) => args.join(' ').includes('createProjectV2'));
    assert.ok(gh.calls.findIndex(({ args }) => args[1] === 'field-create') > mutationIndex);
    const boardView = gh.calls.findIndex(({ options }) => String(options?.input).includes('updateProjectV2View'));
    assert.ok(boardView > mutationIndex);
    assert.ok(gh.calls[boardView].options.input.includes('BOARD_LAYOUT'));
    const boardInput = JSON.parse(gh.calls[boardView].options.input).variables.input;
    assert.deepEqual(boardInput.configuration.visibleFieldIds, ['F-title', 'F-labels']);
    assert.deepEqual(gh.calls.filter(({ args }) => args[0] === 'variable').map(({ args }) => args.slice(2, 5)), [
      ['HEROES_BOARD_SYNC', '--body', 'enabled'],
      ['HEROES_PROJECT_OWNER', '--body', 'example-test'],
      ['HEROES_PROJECT_NUMBER', '--body', '42'],
    ]);
    const rerunOptions = { ...structuredClone(base), createProject: false, createProjectApproved: false, projectTitle: null };
    const rerunPlan = buildInstallPlan(root, rerunOptions, gh); const rerun = applyPlan(root, rerunPlan, {}, gh);
    assert.equal(gh.calls.filter(({ args }) => args.join(' ').includes('createProjectV2')).length, 1);
    assert.equal(rerun.changed, 0); 
  } finally { cleanup(root); }
});

test('cancel and missing approval cause no Project or local mutation', async () => {
  const root = fixture();
  const gh = githubFixture();
  try {
    await assert.rejects(() => completeInteractiveOptions({ ...structuredClone(base), createProject: false, projectTitle: null }, null,
      async (label, fallback) => label.includes('owner') ? 'N' : fallback,
      async (label, choices) => label.includes('No GitHub') ? choices[1] : choices[0], gh), /cancelled/iu);
    const plan = buildInstallPlan(root, { ...structuredClone(base), createProjectApproved: false }, gh);
    assert.throws(() => applyPlan(root, plan, {}, gh), /explicitly approve/u);
    assert.equal(gh.calls.filter(({ args }) => args.join(' ').includes('createProjectV2')).length, 0);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
  } finally { cleanup(root); }
});

test('denied create and partial schema failure fail closed with recovery guidance', () => {
  const denied = fixture();
  const deniedGh = githubFixture({ denyCreate: true });
  try {
    assert.throws(() => buildInstallPlan(denied, structuredClone(base), deniedGh), (error) => {
      assert.match(error.message, /403|creation.*denied/iu);
      assert.match(error.message, /gh project create --owner example-test --title squad-heroes-snake/u);
      assert.doesNotMatch(error.message, /ghp_|token=/u);
      return true;
    });
    assert.equal(deniedGh.calls.filter(({ args }) => args.join(' ').includes('createProjectV2')).length, 0);
  } finally { cleanup(denied); }
  const partial = fixture();
  const partialGh = githubFixture({ failAfterCreate: true });
  try {
    const plan = buildInstallPlan(partial, structuredClone(base), partialGh);
    assert.throws(() => applyPlan(partial, plan, {}, partialGh), (error) => {
      assert.match(error.message, /partially|schema|field|recover/iu);
      assert.match(error.message, /gh project list --owner example-test --limit 100 --format json/u);
      assert.doesNotMatch(error.message, /gh project create --owner/u);
      assert.match(error.message, /No local Companion state was written/u);
      assert.doesNotMatch(error.message, /ghp_|token=/u);
      return true;
    });
    assert.equal(partialGh.calls.filter(({ args }) => args.join(' ').includes('createProjectV2')).length, 1);
    assert.equal(existsSync(path.join(partial, '.squad/heroes.json')), false);
    assert.equal(partialGh.calls.filter(({ args }) => args[0] === 'variable').length, 0);
  } finally { cleanup(partial); }
  const failedCreate = fixture();
  const failedCreateGh = githubFixture({ failCreate: true });
  try {
    const plan = buildInstallPlan(failedCreate, structuredClone(base), failedCreateGh);
    assert.throws(() => applyPlan(failedCreate, plan, {}, failedCreateGh), (error) => {
      assert.match(error.message, /Project may nevertheless already exist/u);
      assert.match(error.message, /gh project list --owner example-test --limit 100 --format json/u);
      assert.match(error.message, /gh project create --owner example-test --title squad-heroes-snake/u);
      assert.doesNotMatch(error.message, /creation failed|ghp_|token=/u);
      return true;
    });
    assert.equal(existsSync(path.join(failedCreate, '.squad/heroes.json')), false);
    assert.equal(failedCreateGh.calls.filter(({ args }) => args[0] === 'variable').length, 0);
  } finally { cleanup(failedCreate); }
  const failedView = fixture();
  const failedViewGh = githubFixture({ failBoardView: true });
  try {
    const plan = buildInstallPlan(failedView, structuredClone(base), failedViewGh);
    assert.throws(() => applyPlan(failedView, plan, {}, failedViewGh), (error) => {
      assert.match(error.message, /Board view|default Board|partially/u);
      assert.match(error.message, /No local Companion state was written/u);
      assert.doesNotMatch(error.message, /view update failed|token=/u);
      return true;
    });
    assert.equal(failedViewGh.calls.filter(({ options }) =>
      String(options?.input).includes('updateProjectV2View')).length, 1);
    assert.equal(existsSync(path.join(failedView, '.squad/heroes.json')), false);
    assert.equal(failedViewGh.calls.filter(({ args }) => args.join(' ').includes('linkProjectV2ToRepository')).length, 0);
  } finally { cleanup(failedView); }
  const noLabels = fixture();
  const noLabelsGh = githubFixture({ hideLabels: true });
  try {
    const plan = buildInstallPlan(noLabels, structuredClone(base), noLabelsGh);
    assert.throws(() => applyPlan(noLabels, plan, {}, noLabelsGh), /default Board view phase/u);
    assert.equal(existsSync(path.join(noLabels, '.squad/heroes.json')), false);
  } finally { cleanup(noLabels); }
  const lookup = fixture();
  const lookupGh = githubFixture({ missingAfterCreate: true });
  try {
    const plan = buildInstallPlan(lookup, structuredClone(base), lookupGh);
    assert.throws(() => applyPlan(lookup, plan, {}, lookupGh), /404|not visible|owner\/admin/iu);
    assert.equal(lookupGh.calls.filter(({ args }) => args.join(' ').includes('createProjectV2')).length, 1);
    assert.equal(existsSync(path.join(lookup, '.squad/heroes.json')), false);
  } finally { cleanup(lookup); }
});

test('noninteractive zero-Project mode requires unambiguous create flags', () => {
  const root = fixture();
  const gh = githubFixture();
  try {
    assert.throws(() => buildInstallPlan(root, { ...structuredClone(base), createProject: false }, gh), /--create-project.*--project-title/u);
    assert.throws(() => parseInstallArguments(['--create-project=true']), /Unknown argument/u);
    for (const title of ['', ' project ', 'Project', 'untitled', 'x'.repeat(121), 'a\nb']) {
      assert.throws(() => validateProjectTitle(title), /Project title/u);
    }
  } finally { cleanup(root); }
});

test('Project commands never emit token values and explicit existing numbers keep working', () => {
  const root = fixture();
  const gh = githubFixture({ projects: [{ number: 7, title: 'Existing' }], fields: { 7: statusField(STATUS_OPTION_NAMES) } });
  try {
    const options = { ...structuredClone(base), createProject: false, createProjectApproved: false, projectTitle: null, board: { ...base.board, number: 7 } };
    const plan = buildInstallPlan(root, options, gh);
    assert.equal(plan.projectCreate, null);
    assert.equal(plan.operations.some((op) => op.externalAction === 'create-project'), false);
    assert.equal(plan.operations.some((op) => op.externalAction === 'configure-board-view'), false);
    applyPlan(root, plan, {}, gh);
    assert.equal(gh.calls.some(({ options }) => String(options?.input).includes('updateProjectV2View')), false);
    const serialized = JSON.stringify(gh.calls);
    assert.doesNotMatch(serialized, /GH_TOKEN|ghp_|token=/u);
  } finally { cleanup(root); }
});

test('same-title recovery does not change an existing Project view', () => {
  const root = fixture();
  const gh = githubFixture({
    projects: [{ number: 42, title: base.projectTitle }],
    fields: { 42: statusField(STATUS_OPTION_NAMES) },
  });
  try {
    const plan = buildInstallPlan(root, structuredClone(base), gh);
    applyPlan(root, plan, {}, gh);
    assert.equal(gh.calls.some(({ args }) => args.join(' ').includes('createProjectV2')), false);
    assert.equal(gh.calls.some(({ options }) =>
      String(options?.input).includes('updateProjectV2View')), false);
  } finally { cleanup(root); }
});

const statusField = (names) => [{
  id: 'F1', name: 'Status', options: names.map((name, index) => ({ id: `O${index}`, name })),
}];
const targetNames = STATUS_OPTION_NAMES;
const detectionProjects = [
  { number: 7, title: 'Exact' },
  { number: 8, title: 'Partial' },
  { number: 9, title: 'Unrelated' },
];
const detectionFields = {
  7: statusField([...targetNames, 'Extra']),
  8: statusField(['Todo', 'In Progress', 'Done']),
  9: [{ id: 'F9', name: 'Priority', options: [{ id: 'P1', name: 'High' }] }],
};
const writes = (gh) => gh.calls.filter(({ args, options }) =>
  /createProjectV2|updateProjectV2Field|updateProjectV2View|linkProjectV2ToRepository/u.test(`${args.join(' ')} ${options?.input ?? ''}`) ||
  (args[0] === 'project' && ['field-create', 'item-edit', 'item-add', 'create'].includes(args[1])));
const wizardOptions = (extra = {}) => ({
  ...structuredClone(base),
  projectTitle: null,
  createProject: false,
  createProjectApproved: false,
  board: {},
  ...extra,
});

test('Project detection classifies exact, adaptable and Status-less Projects read-only', () => {
  const gh = githubFixture({ projects: detectionProjects, fields: detectionFields });
  const detected = detectBoardProjects('example-test/squad-heroes-snake', {
  }, { ...gh, projectCatalog: detectionProjects });
  assert.deepEqual(detected.map(({ number, kind }) => [number, kind]), [[7, 'exact'], [8, 'adaptable'], [9, 'adaptable']]);
  assert.deepEqual(detected[0].extraOptions, ['Extra']);
  assert.deepEqual(detected[1].missingOptions, ['Backlog', 'Needs Research', 'Ready to Implement', 'In Review', 'Blocked', 'Cancelled']);
  assert.equal(detected[2].missingOptions.length, targetNames.length);
  assert.equal(writes(gh).length, 0);
  assert.throws(() => detectBoardProjects('example-test/squad-heroes-snake', {
  }, { spawn: () => ({ error: { code: 'ENOENT' } }), projectCatalog: detectionProjects, language: 'en' }),
  (error) => error.code === 'gh_cli_missing');
});

test('interactive detection offers an exactly matching Project and dry-run writes nothing', async () => {
  const root = fixture();
  const gh = githubFixture({ projects: detectionProjects.slice(0, 1), fields: detectionFields });
  const asked = [];
  try {
    const options = await completeInteractiveOptions(wizardOptions({ dryRun: true }), null,
      async (label, fallback) => {
        asked.push(label);
        return /^Project #7 "Exact"/u.test(label) ? 'y' : fallback;
      }, async (_label, choices) => choices[0], gh);
    assert.ok(asked.some((label) => /already matches/u.test(label)));
    assert.equal(options.board.number, 7);
    assert.equal(options.createProject, false);
    assert.ok(!options.adaptProject);
    const plan = buildInstallPlan(root, options, gh);
    assert.equal(plan.projectState, 'EXISTING_PROJECT');
    assert.equal(plan.projectAdaptRequired, false);
    assert.equal(applyPlan(root, plan, { dryRun: true }, gh).changed, 0);
    assert.equal(writes(gh).length, 0);
  } finally { cleanup(root); }
});

test('interactive detection adapts a partial Project only after confirmation', async () => {
  const root = fixture();
  const gh = githubFixture({ projects: detectionProjects.slice(1, 2), fields: detectionFields });
  try {
    const declined = await completeInteractiveOptions(wizardOptions(), null,
      async (label, fallback) => (/^Project #8/u.test(label) ? 'n' : fallback),
      async (label, choices) => (/Create|create|Companion/u.test(choices[0]) ? choices[0] : choices[0]), gh)
      .catch((error) => error);
    assert.ok(declined.createProject === true || declined instanceof Error);
    assert.equal(writes(gh).length, 0);

    const options = await completeInteractiveOptions(wizardOptions({ dryRun: true }), null,
      async (label, fallback) => (/^Project #8 "Partial"/u.test(label) ? 'y' : fallback),
      async (_label, choices) => choices[0], gh);
    assert.equal(options.board.number, 8);
    assert.equal(options.adaptProject, true);
    const plan = buildInstallPlan(root, options, gh);
    assert.equal(plan.projectAdaptRequired, true);
    assert.deepEqual(plan.projectSchema.missingOptions.includes('In Review'), true);
    assert.equal(applyPlan(root, plan, { dryRun: true }, gh).changed, 0);
    assert.equal(writes(gh).length, 0);

    const real = { ...structuredClone(options), dryRun: false };
    applyPlan(root, buildInstallPlan(root, real, gh), {}, gh);
    assert.ok(writes(gh).some(({ options }) => String(options?.input).includes('updateProjectV2Field')));
  } finally { cleanup(root); }
});

test('wizard asks (en/de) before adapting a Project with a stored or explicit number', async () => {
  for (const [language, token] of [['en', 'y'], ['de', 'j']]) {
    const fields = { 8: statusField(['Backlog', 'Needs research', 'Ready', 'In progress', 'In review', 'Done']) };
    const base = githubFixture({ projects: detectionProjects.slice(1, 2), fields });
    const gh = {
      ...base,
      spawn: (command, args, opts) => (args[0] === 'project' && args[1] === 'item-list'
        ? commandResult('{"items":[],"totalCount":0}')
        : base.spawn(command, args, opts)),
    };
    const questions = [];
    const options = await completeInteractiveOptions(
      wizardOptions({ language, board: { number: 8 } }), null,
      async (label, fallback) => {
        questions.push(label);
        return /^(Project #8|Project #8) /u.test(label) ? token : fallback;
      },
      async (_label, choices) => choices[0], gh);
    const asked = questions.find((label) => /^Project #8/u.test(label));
    assert.ok(asked, 'adapt question asked');
    assert.match(asked, language === 'en'
      ? /\(y\/N\)$/u : /\(j\/N\)$/u);
    assert.match(asked, language === 'en'
      ? /rename "Needs research" -> "Needs Research".*add "Cancelled".*remove option: Ready/u
      : /„Needs research“ -> „Needs Research“ umbenennen.*Option entfernen: Ready/u);
    assert.equal(options.adaptProject, true);
    assert.equal(writes(base).length, 0);
  }
  const gh = githubFixture({ projects: detectionProjects.slice(1, 2), fields: { 8: statusField(['Backlog', 'Ready']) } });
  await assert.rejects(completeInteractiveOptions(wizardOptions({ board: { number: 8 } }), null,
    async (label, fallback) => (/^Project #8/u.test(label) ? 'n' : fallback),
    async (_label, choices) => choices[0], gh), /not adapted/u);
  assert.equal(writes(gh).length, 0);
});

test('wizard asks about adapting in dry-run too; declining there only keeps the preview', async () => {
  const fields = { 8: statusField(['Backlog', 'Ready']) };
  const base = githubFixture({ projects: detectionProjects.slice(1, 2), fields });
  const gh = { ...base, spawn: (command, args, opts) => (args[1] === 'item-list'
    ? commandResult('{"items":[],"totalCount":0}') : base.spawn(command, args, opts)) };
  const asked = [];
  const yes = await completeInteractiveOptions(wizardOptions({ dryRun: true, board: { number: 8 } }), null,
    async (label, fallback) => { asked.push(label); return /^Project #8/u.test(label) ? 'y' : fallback; },
    async (_label, choices) => choices[0], gh);
  assert.equal(asked.filter((label) => /^Project #8/u.test(label)).length, 1);
  assert.equal(yes.adaptProject, true);
  const no = await completeInteractiveOptions(wizardOptions({ dryRun: true, board: { number: 8 } }), null,
    async (label, fallback) => (/^Project #8/u.test(label) ? 'n' : fallback),
    async (_label, choices) => choices[0], gh);
  assert.notEqual(no.adaptProject, true);
  assert.equal(writes(base).length, 0);
});

test('no matching Project offers creation that is planned but never executed in dry-run', async () => {
  const root = fixture();
  const gh = githubFixture({ projects: detectionProjects.slice(2), fields: detectionFields });
  try {
    const options = await completeInteractiveOptions(wizardOptions({ dryRun: true }), null,
      async (label, fallback) => (/owner/u.test(label) && /squad-heroes-snake/u.test(label) ? 'y' : fallback),
      async (_label, choices) => choices[0], gh);
    assert.equal(options.createProject, true);
    assert.equal(options.createProjectApproved, false);
    const plan = buildInstallPlan(root, options, gh);
    assert.equal(plan.projectState, 'PLANNED_CREATE');
    assert.equal(applyPlan(root, plan, { dryRun: true }, gh).changed, 0);
    assert.equal(writes(gh).length, 0);
  } finally { cleanup(root); }
});

test('adapting an existing Project needs explicit approval outside dry-run', () => {
  const root = fixture();
  const gh = githubFixture({ projects: detectionProjects.slice(1, 2), fields: detectionFields });
  const withNumber = (extra) => ({
    ...structuredClone(base), createProject: false, createProjectApproved: false, projectTitle: null,
    board: { number: 8 }, ...extra,
  });
  try {
    assert.throws(() => buildInstallPlan(root, withNumber(), gh),
      (error) => error.code === 'project_adapt_required' && /--adapt-project/u.test(error.message));
    assert.equal(buildInstallPlan(root, withNumber({ dryRun: true }), gh).projectAdaptRequired, true);
    assert.equal(writes(gh).length, 0);
    const plan = buildInstallPlan(root, withNumber({ adaptProject: true }), gh);
    assert.equal(plan.projectAdapt, true);
  } finally { cleanup(root); }
});

test('removed-style CLI flags are plain unknown arguments', () => {
  for (const flag of ['--project-status-map', '--project-status-options', '--project-secret']) {
    assert.throws(() => parseInstallArguments([flag, 'x']), /Unknown argument/u);
  }
});
test('plan stays short and a dry-run previews the TODO list with the built-in Project workflows', () => {
  const root = fixture();
  const gh = githubFixture();
  try {
    for (const [language, short, heading, item] of [
      ['en', 'Manual steps follow at the end.', 'TODO – what you will have to do after a real run', '   - Item closed'],
      ['de', 'Manuelle Schritte folgen am Ende.', 'TODO – das musst du nach einem echten Lauf noch tun', '   - Auto-close issue'],
    ]) {
      const plan = buildInstallPlan(root, { ...structuredClone(base), language, dryRun: true }, gh);
      let output = '';
      const original = process.stdout.write;
      process.stdout.write = (chunk) => { output += chunk; return true; };
      try { printPlan(plan, language, { dryRun: true }); } finally { process.stdout.write = original; }
      const [planPart, todoPart] = output.split(`\n\n${heading}`);
      assert.ok(todoPart, 'TODO preview follows the plan');
      assert.ok(planPart.includes(short));
      assert.doesNotMatch(planPart, /Item closed|Manual step:|Manueller Schritt/u);
      assert.ok(todoPart.includes(item));
      assert.doesNotMatch(output, /\x1B/u);
    }
  } finally { cleanup(root); }
});
