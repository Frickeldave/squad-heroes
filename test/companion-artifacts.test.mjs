import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { applyPlan, buildInstallPlan } from '../src/installer.mjs';
import { RUNNER_WORKFLOWS } from '../src/config.mjs';
import { cleanup, commandResult, fixture, write } from './helpers.mjs';

const injected = {
  cwd: '.',
  spawn: (command, args) => {
    if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
    if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
    if (args[0] === 'api' && args[1] === 'graphql') {
      if (args.join(' ').includes('repository(owner:')) {
        return commandResult(JSON.stringify({ data: { repository: { id: 'R1' } } }));
      }
      if (args.join(' ').includes('repositories(first:100)')) {
        return commandResult(JSON.stringify({ data: { node: { repositories: { nodes: [{ id: 'R1' }] } } } }));
      }
      return commandResult(JSON.stringify({
        data: { organization: { projectV2: {
          id: 'P1', number: Number(args.find((arg) => arg.startsWith('number='))?.slice(7) ?? 7),
          viewerCanUpdate: true,
        } } },
      }));
    }
    if (args[0] === 'api' && args[1].startsWith('repos/')) {
      return commandResult('{"pull":true,"push":true,"admin":false,"triage":false}\n');
    }
    if (args[0] === 'project' && args[1] === 'view') {
      return commandResult(JSON.stringify({
        number: Number(args[2]),
        owner: { type: 'Organization' },
      }));
    }
    if (args[0] === 'project' && args[1] === 'list') {
      return commandResult(JSON.stringify({ projects: [] }));
    }
    if (args[0] === 'project' && args[1] === 'field-list') {
      return commandResult(JSON.stringify({
        fields: [{ id: 'F1', name: 'Status', options: [{ id: 'O1', name: 'Ready' }, { id: 'O2', name: 'Done' }] }],
      }));
    }
    return commandResult();
  },
};

function options(extra = {}) {
  return {
    repository: 'owner/repository',
    profile: '001',
    language: 'en',
    branches: ['main', 'int'],
    models: { reqeng: 'mai-code-2', work: 'claude-sonnet-5.5', review: 'gpt-6.1-terra' },
    boardSync: false,
    locale: 'en_US',
    ...extra,
  };
}

test('installed launchers provide help without auth, config or Copilot mutation', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    for (const script of ['start-reqeng.mjs', 'start-work.mjs', 'start-review.mjs']) {
      const result = spawnSync(process.execPath, [`scripts/${script}`, '--help'], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, PATH: '/definitely-missing' },
      });
      assert.equal(result.status, 0, `${script}: ${result.stderr}`);
      assert.match(result.stdout, /Usage:/u);
    }
  } finally {
    cleanup(root);
  }
});

test('Companion installation does not create the removed passive skill', () => {
  const root = fixture();
  try {
    const removedSkill = ['squad-heroes', 'flow', 'safety'].join('-');
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    assert.equal(existsSync(path.join(root, '.github/skills', removedSkill, 'SKILL.md')), false);
  } finally {
    cleanup(root);
  }
});

test('issue template installs as Heroes Ticket, stays idempotent and respects local edits', () => {
  const root = fixture();
  try {
    const target = '.github/ISSUE_TEMPLATE/standard.yaml';
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    const installed = readFileSync(path.join(root, target), 'utf8');
    assert.match(installed, /^name: Heroes Ticket$/mu);
    assert.match(installed, /^description: Standard ticket for heroes development tasks$/mu);
    assert.match(installed, /^labels: \['go:no', 'squad'\]$/mu);
    assert.doesNotMatch(installed, /CRAFT/iu);
    for (const id of ['goal', 'technical', 'acceptance_criteria', 'scope_out_of_scope', 'affected_components', 'open_questions', 'risk']) {
      assert.match(installed, new RegExp(`id: ${id}$`, 'mu'));
    }

    assert.equal(applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected).changed, 0);

    const local = `${installed}# local edit\n`;
    writeFileSync(path.join(root, target), local);
    const drift = buildInstallPlan(root, options(), injected);
    assert.deepEqual(drift.conflicts.find((entry) => entry.target === target)?.options, ['use', 'keep', 'abort']);
    assert.throws(() => applyPlan(root, drift, {}, injected), /unresolved conflicts/u);
    const kept = buildInstallPlan(root, options({ decisions: { [target]: 'keep' } }), injected);
    assert.equal(kept.conflicts.length, 0);
    applyPlan(root, kept, {}, injected);
    assert.equal(readFileSync(path.join(root, target), 'utf8'), local);
  } finally {
    cleanup(root);
  }
});

test('defaultIssueLabels extend the issue form, survive a re-apply without the switch and can be removed', () => {
  const root = fixture();
  try {
    const target = path.join(root, '.github/ISSUE_TEMPLATE/standard.yaml');
    const heroes = () => JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    applyPlan(root, buildInstallPlan(root, options({ defaultIssueLabels: ['priority:p1', 'type:feature'] }), injected), {}, injected);
    assert.match(readFileSync(target, 'utf8'), /^labels: \['go:no', 'squad', 'priority:p1', 'type:feature'\]$/mu);
    assert.deepEqual(heroes().defaultIssueLabels, ['priority:p1', 'type:feature']);

    assert.equal(applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected).changed, 0);
    assert.deepEqual(heroes().defaultIssueLabels, ['priority:p1', 'type:feature']);

    applyPlan(root, buildInstallPlan(root, options({ defaultIssueLabels: [], decisions: { '.squad/heroes.json': 'use' } }), injected), {}, injected);
    assert.match(readFileSync(target, 'utf8'), /^labels: \['go:no', 'squad'\]$/mu);
    assert.equal('defaultIssueLabels' in heroes(), false);
  } finally {
    cleanup(root);
  }
});

test('PULL_REQUEST_TEMPLATE.custom.md is seeded once and rendered into the end of the Heroes PR section', () => {
  const root = fixture();
  try {
    const layer = '.github/PULL_REQUEST_TEMPLATE.custom.md';
    const template = path.join(root, '.github/PULL_REQUEST_TEMPLATE.md');
    const end = '<!-- squad-heroes:pr-template:end -->';
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    const seed = readFileSync(path.join(root, layer), 'utf8');
    assert.match(seed, /^<!--[\s\S]*-->\n$/u, 'the seed is only the guidance comment');
    const plain = readFileSync(template, 'utf8');
    assert.ok(plain.endsWith(`## Screenshots\n\n<!-- Only for visible changes; otherwise write "not applicable". -->\n${end}\n`));

    writeFileSync(path.join(root, layer), `${seed}\n## Release\n\n- [ ] Release notes updated\n\n`);
    writeFileSync(template, `${plain}\nLocal footer\n`);
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    const rendered = readFileSync(template, 'utf8');
    assert.ok(rendered.includes(`"not applicable". -->\n\n## Release\n\n- [ ] Release notes updated\n${end}\n\nLocal footer\n`), rendered);
    assert.doesNotMatch(rendered, /Project-specific sections/u);
    assert.equal(readFileSync(path.join(root, layer), 'utf8'), `${seed}\n## Release\n\n- [ ] Release notes updated\n\n`);
    assert.equal(applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected).changed, 0);

    writeFileSync(path.join(root, layer), '## Release v2\n');
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    assert.ok(readFileSync(template, 'utf8').includes(`\n## Release v2\n${end}\n\nLocal footer\n`));

    writeFileSync(path.join(root, layer), '');
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    assert.equal(readFileSync(template, 'utf8'), `${plain}\nLocal footer\n`);

    writeFileSync(path.join(root, layer), `## Release\n${end}\n`);
    assert.throws(() => buildInstallPlan(root, options(), injected), /must not contain squad-heroes markers/u);
    rmSync(path.join(root, layer));
    symlinkSync('PULL_REQUEST_TEMPLATE.md', path.join(root, layer));
    assert.throws(() => buildInstallPlan(root, options(), injected), /symlink/iu);
  } finally {
    cleanup(root);
  }
});

test('all five rendered workflow contracts keep separation and least privilege', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    const ci = readFileSync(path.join(root, '.github/workflows/heroes-ci.yml'), 'utf8');
    const configure = readFileSync(path.join(root, '.github/workflows/heroes-configure.yml'), 'utf8');
    const release = readFileSync(path.join(root, '.github/workflows/heroes-release-label.yml'), 'utf8');
    const badges = readFileSync(path.join(root, '.github/workflows/heroes-update-badges.yml'), 'utf8');
    assert.match(ci, /branches: \["main","int"\]/u);
    assert.match(ci, /contents: read/u);
    assert.match(configure, /issues: write/u);
    assert.doesNotMatch(configure, /project-sync|pull-requests: write/u);
    assert.match(release, /types: \[opened, synchronize, reopened, labeled, unlabeled\]/u);
    assert.match(release, /pull-requests: read/u);
    assert.match(badges, /contents: write/u);
    assert.match(badges, /\[skip ci\]/u);
    assert.match(badges, /START_SHA/u);
  } finally {
    cleanup(root);
  }
});

function renderedWorkflows(root, extra = {}) {
  const plan = buildInstallPlan(root, options({
    adaptProject: true,
    boardSync: true,
    board: { owner: 'owner', number: '7' },
    ...extra,
  }), injected);
  return Object.fromEntries(plan.operations
    .filter(({ target }) => /^\.github\/workflows\/heroes-[a-z-]+\.yml$/u.test(target))
    .map(({ target, rendered }) => [path.basename(target, '.yml'), rendered]));
}

const runsOnLines = (text) => text.split('\n').filter((line) => /^\s*runs-on:/u.test(line)).map((line) => line.trim());

test('workflow sources contain no fixed runs-on, only their own runner placeholder', () => {
  const directory = path.resolve('.squad/heroes/companion/workflows');
  const files = readdirSync(directory).filter((file) => file.endsWith('.yml'));
  assert.deepEqual(files.map((file) => path.basename(file, '.yml')).sort(), [...RUNNER_WORKFLOWS].sort());
  let jobs = 0;
  for (const file of files) {
    const lines = runsOnLines(readFileSync(path.join(directory, file), 'utf8'));
    assert.ok(lines.length > 0, file);
    for (const line of lines) assert.equal(line, `runs-on: {{runner:${path.basename(file, '.yml')}}}`, file);
    jobs += lines.length;
  }
  assert.equal(jobs, 10);
});

test('runner labels render default and per-workflow override; no config stays ubuntu-latest', () => {
  const root = fixture();
  try {
    const plain = renderedWorkflows(root);
    assert.equal(Object.keys(plain).length, RUNNER_WORKFLOWS.length);
    for (const [workflow, text] of Object.entries(plain)) {
      assert.doesNotMatch(text, /\{\{runner:/u, workflow);
      for (const line of runsOnLines(text)) assert.equal(line, 'runs-on: ubuntu-latest', workflow);
    }
    assert.equal(Object.values(plain).flatMap(runsOnLines).length, 10);
    assert.match(plain['heroes-ci'], /\$\{\{ github\./u);

    const configured = renderedWorkflows(root, {
      runners: { default: ['self-hosted', 'linux'], workflows: { 'heroes-ci': ['self-hosted', 'large'] } },
    });
    for (const [workflow, text] of Object.entries(configured)) {
      const expected = workflow === 'heroes-ci' ? 'runs-on: [self-hosted, large]' : 'runs-on: [self-hosted, linux]';
      for (const line of runsOnLines(text)) assert.equal(line, expected, workflow);
      // Only the runs-on lines may differ from the unconfigured rendering.
      assert.equal(text.replaceAll(/runs-on: .*$/gmu, 'runs-on: ubuntu-latest'), plain[workflow], workflow);
    }
    assert.equal(runsOnLines(configured['heroes-ci']).length, 2);

    const single = renderedWorkflows(root, { runners: { default: ['ubuntu-latest'] } });
    assert.deepEqual(single, plain);
  } finally {
    cleanup(root);
  }
});

test('runner mapping persists in heroes.json and later runs reuse it without flags', () => {
  const root = fixture();
  try {
    const runners = { default: ['self-hosted', 'linux'] };
    applyPlan(root, buildInstallPlan(root, options({ runners }), injected), {}, injected);
    const stored = JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    assert.deepEqual(stored.runners, runners);
    const again = buildInstallPlan(root, options(), injected);
    assert.ok(again.operations.every(({ action }) => action === 'noop'));
    const ci = again.operations.find(({ target }) => target === '.github/workflows/heroes-ci.yml');
    assert.match(ci.rendered, /runs-on: \[self-hosted, linux\]/u);

    const override = buildInstallPlan(root, options({ runners: { workflows: { 'heroes-ci': ['large'] } } }), injected);
    assert.deepEqual(override.config.runners, { default: ['self-hosted', 'linux'], workflows: { 'heroes-ci': ['large'] } });
    assert.match(override.operations.find(({ target }) => target === '.github/workflows/heroes-ci.yml').rendered, /runs-on: large$/mu);
  } finally {
    cleanup(root);
  }
});

test('heroes-label-enforce runs issue defaults first, write-scoped and only on issues: opened', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    const workflow = readFileSync(path.join(root, '.github/workflows/heroes-label-enforce.yml'), 'utf8');
    const [head, jobs] = workflow.split('\njobs:\n');
    assert.match(head, /^ {2}pull_request_target:$/mu);
    assert.match(head, /\npermissions:\n {2}contents: read\n$/u);
    const [defaults, exclusive] = jobs.split(/\n(?= {2}exclusive:\n)/u);
    assert.match(defaults, /if: \$\{\{ github\.event_name == 'issues' && github\.event\.action == 'opened' \}\}/u);
    assert.match(defaults, /permissions:\n {6}contents: read\n {6}issues: write\n/u);
    assert.match(defaults, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}\n {10}persist-credentials: false/u);
    assert.match(defaults, /run: node scripts\/heroes-issue-defaults\.mjs/u);
    assert.match(exclusive, /needs: defaults\n {4}if: \$\{\{ always\(\) \}\}/u);
    assert.doesNotMatch(exclusive, /checkout|permissions:|scripts\//u);
    assert.ok(existsSync(path.join(root, 'scripts/heroes-issue-defaults.mjs')));
  } finally {
    cleanup(root);
  }
});

test('upgrade removes the stock heroes-issue-defaults workflow, keeps an edited one and drops its runner entry', () => {
  const retired = '.github/workflows/heroes-issue-defaults.yml';
  // Byte-identical copy of what the separate workflow installed before it became a job of heroes-label-enforce.
  const stock = [
    '# <!-- squad-heroes:workflow:heroes-issue-defaults:begin -->', 'name: Heroes issue defaults', '',
    '# An issue without any go:* label gets go:no ("not approved yet"). The issue form\'s `labels:` list only applies to issues',
    '# created through the web form; issues from `gh issue create`, the API or other tools arrive without it. ReqEng later',
    '# replaces go:no with go:needs-research, Tony (Lead) sets go:yes. Issues opened with the repository GITHUB_TOKEN (for example by',
    '# another workflow) do not trigger this workflow; create such issues with `--label go:no` yourself.',
    '# The optional `defaultIssueLabels` from .squad/heroes.json are added as well when missing; a scoped default such as',
    '# priority:p1 is skipped when the issue already has a label of the same scope (for example priority:p2).',
    'on:', '  issues:', '    types: [opened]', '', 'permissions:', '  contents: read', '  issues: write', '',
    'jobs:', '  default-go-label:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4',
    '      - name: Add go:no and the configured default labels when missing', '        env:',
    '          GH_REPOSITORY_TOKEN: ${{ github.token }}', '          GH_REPO: ${{ github.repository }}',
    '          ISSUE_NUMBER: ${{ github.event.issue.number }}',
    '          ISSUE_LABELS: ${{ toJSON(github.event.issue.labels.*.name) }}',
    '        run: node scripts/heroes-issue-defaults.mjs', '# <!-- squad-heroes:workflow:heroes-issue-defaults:end -->', '',
  ].join('\n');
  for (const edited of [false, true]) {
    const root = fixture();
    try {
      applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
      write(root, retired, edited ? stock.replace('ubuntu-latest', 'self-hosted') : stock);
      const configPath = path.join(root, '.squad/heroes.json');
      const config = JSON.parse(readFileSync(configPath, 'utf8'));
      writeFileSync(configPath, `${JSON.stringify({ ...config, runners: { workflows: { 'heroes-issue-defaults': ['self-hosted'] } } }, null, 2)}\n`);
      const decisionFile = path.join(root, 'decisions.json');
      writeFileSync(decisionFile, JSON.stringify({ '.squad/heroes.json': 'use' }));
      const upgrade = buildInstallPlan(root, options({ decisionFile }), injected);
      assert.equal(upgrade.config.runners, undefined);
      assert.equal(upgrade.operations.find(({ target }) => target === retired).action, edited ? 'noop' : 'remove');
      applyPlan(root, upgrade, {}, injected);
      assert.equal(existsSync(path.join(root, retired)), edited);
      assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).runners, undefined);
    } finally {
      cleanup(root);
    }
  }
});

test('board workflow and script are absent without opt-in and complete when enabled', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    assert.throws(
      () => readFileSync(path.join(root, '.github/workflows/heroes-sync-project-board.yml')),
      /ENOENT/u
    );
    const enabled = options({
      adaptProject: true,
      boardSync: true,
      board: {
        owner: 'owner',
        number: '7',
      },
    });

    const planned = buildInstallPlan(root, enabled, injected);
    assert.ok(planned.conflicts.some(({ target }) => target === '.squad/heroes.json'));
    const decisionFile = path.join(root, 'board-decisions.json');
    const fs = awaitImport();
    fs.writeFileSync(decisionFile, JSON.stringify({
      '.squad/heroes.json': 'use',
    }));
    applyPlan(root, buildInstallPlan(root, { ...enabled, decisionFile }, injected), {}, injected);
    const workflow = readFileSync(
      path.join(root, '.github/workflows/heroes-sync-project-board.yml'),
      'utf8'
    );
    assert.match(workflow, /vars\.HEROES_BOARD_SYNC == 'enabled'/u);
    assert.match(workflow, /GH_PROJECT_TOKEN: \$\{\{ secrets\.HEROES_PROJECT_TOKEN \}\}/u);
    assert.match(workflow, /GH_REPOSITORY_TOKEN: \$\{\{ github\.token \}\}/u);
    assert.doesNotMatch(workflow, /projectSecret|\{\{\s*\{\{/u);
    assert.doesNotMatch(workflow, /HEROES_PROJECT_STATUS_FIELD/u);
    assert.doesNotMatch(workflow, /HEROES_BOARD_SYNC == 'enabled'.*Project-Write/u);
    assert.ok(existsSync(path.join(root, 'scripts/sync-project-board.mjs')));

    const goSync = readFileSync(path.join(root, '.github/workflows/heroes-go-label-sync.yml'), 'utf8');
    assert.match(goSync, /^ {2}schedule:\n {4}- cron: "4,19,34,49 \* \* \* \*"$/mu);
    assert.match(goSync, /^ {2}workflow_dispatch:$/mu);
    assert.match(goSync, /^ {2}repository_dispatch:\n {4}types: \[heroes-project-status-changed\]$/mu);
    // GitHub Actions has no Project (v2) item trigger; listing one would make the whole workflow invalid.
    assert.doesNotMatch(goSync.replace(/^#.*$/gmu, ''), /projects_v2_item/u);
    assert.match(goSync, /issues: write/u);
    assert.doesNotMatch(goSync, /pull-requests|contents: write/u);
    // Touching an issue starts the sync for that issue; a card move alone still creates no event (documented limitation).
    assert.match(goSync, /^ {2}issues:\n {4}types: \[opened, edited, labeled, unlabeled, assigned, unassigned, reopened, milestoned, demilestoned\]$/mu);
    assert.match(goSync, /^ {2}issue_comment:\n {4}types: \[created\]$/mu);
    // One concurrency group per issue (a queued run for another issue must not replace this one), never cancelling a running sync.
    assert.match(goSync, /concurrency:\n {2}group: heroes-go-label-sync-\$\{\{ github\.event\.issue\.number \|\| inputs\.issue \|\| 'all' \}\}\n {2}cancel-in-progress: false/u);
    // Cheap job-level early exits: pull request comments, closed issues, go:yes, Dependabot, sync disabled.
    const guard = goSync.slice(goSync.indexOf('    if: >-'), goSync.indexOf('    steps:'));
    for (const part of ["vars.HEROES_BOARD_SYNC == 'enabled'", "github.actor != 'dependabot[bot]'", 'github.event.issue.pull_request == null', "github.event.issue.state == 'open'", "!contains(github.event.issue.labels.*.name, 'go:yes')"]) {
      assert.ok(guard.includes(part), part);
    }
    assert.match(goSync, /HEROES_ISSUE_NUMBER: \$\{\{ github\.event\.issue\.number \|\| inputs\.issue \}\}/u);
    // Label edits must keep using the repository token so they start no workflow (no loop).
    assert.doesNotMatch(goSync, /GH_REPOSITORY_TOKEN: \$\{\{ secrets/u);
    assert.match(goSync, /vars\.HEROES_BOARD_SYNC == 'enabled'/u);
    assert.match(goSync, /GH_PROJECT_TOKEN: \$\{\{ secrets\.HEROES_PROJECT_TOKEN \}\}/u);
    assert.match(goSync, /GH_REPOSITORY_TOKEN: \$\{\{ github\.token \}\}/u);
    assert.match(goSync, /HEROES_PROJECT_OWNER: "owner"/u);
    assert.match(goSync, /HEROES_PROJECT_NUMBER: "7"/u);
    assert.doesNotMatch(goSync, /\{\{\s*(projectOwner|projectNumber)/u);
    assert.match(goSync, /<!-- squad-heroes:workflow:heroes-go-label-sync:begin -->/u);
    assert.ok(existsSync(path.join(root, 'scripts/sync-go-labels.mjs')));
  } finally {
    cleanup(root);
  }
});

function awaitImport() {
  return process.getBuiltinModule('node:fs');
}

test('prompt resolver appends the custom layers by convention, skips missing ones and rejects unsafe ones', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    const invoke = (flow = 'work') => spawnSync(process.execPath, ['--input-type=module', '-e', [
      "import { resolvePrompt } from './scripts/resolve-heroes-prompt.mjs';",
      `process.stdout.write(resolvePrompt('${flow}', 'en'));`,
    ].join(' ')], { cwd: root, encoding: 'utf8' });
    const read = (target) => readFileSync(path.join(root, target), 'utf8');
    const separator = '\n\n---\n\n';
    const common = '.github/prompts/common.custom.md';
    const work = '.github/prompts/startwork.custom.md';

    const resolved = invoke();
    assert.equal(resolved.status, 0, resolved.stderr);
    assert.equal(resolved.stdout, [
      read('.github/prompts/startwork.prompt.md'),
      'LANGUAGE=en',
      `PROJECT_LAYER: ${common}\n\n${read(common).replace(/^<!--[^]*?-->\n/u, '')}`,
      `PROJECT_LAYER: ${work}\n\n${read(work)}`,
    ].join(separator));
    assert.ok(read('.github/prompts/startwork.prompt.md').includes(`\`${work}\``));
    const review = invoke('review');
    assert.ok(review.stdout.includes('PROJECT_LAYER: .github/prompts/startreview.custom.md'));
    assert.ok(!review.stdout.includes(work));
    // The installer guidance of the seed is a leading comment and never reaches the prompt.
    assert.match(read(common), /^<!--\n/u);
    assert.ok(!resolved.stdout.includes('Owned by the project'));

    writeFileSync(path.join(root, common), '<!--\nInstaller note.\n-->\n\n# Rules\nUse the glossary.\n<!-- keep this -->\nMore.\n');
    const stripped = invoke();
    assert.equal(stripped.status, 0, stripped.stderr);
    assert.ok(stripped.stdout.includes(`PROJECT_LAYER: ${common}\n\n# Rules\nUse the glossary.\n<!-- keep this -->\nMore.\n${separator}`));
    assert.ok(!stripped.stdout.includes('Installer note.'));
    writeFileSync(path.join(root, common), '# Rules\n<!-- Installer note. -->\n');
    assert.ok(invoke().stdout.includes(`PROJECT_LAYER: ${common}\n\n# Rules\n<!-- Installer note. -->\n`));
    for (const empty of ['', '\n  \n', '<!--\nOnly the installer note.\n-->\n']) {
      writeFileSync(path.join(root, common), empty);
      const off = invoke();
      assert.equal(off.status, 0, off.stderr);
      assert.ok(!off.stdout.includes(`PROJECT_LAYER: ${common}`), JSON.stringify(empty));
      assert.ok(off.stdout.includes(`PROJECT_LAYER: ${work}`));
    }
    writeFileSync(path.join(root, common), `<!-- ${['ghp', '_'].join('')}abcdefghijklmnopqrstuvwxyz1234567890 -->\n`);
    assert.match(invoke().stderr, /credential-shaped value/u);

    rmSync(path.join(root, common));
    rmSync(path.join(root, work));
    const bare = invoke();
    assert.equal(bare.status, 0, bare.stderr);
    assert.equal(bare.stdout, `${read('.github/prompts/startwork.prompt.md')}${separator}LANGUAGE=en`);

    symlinkSync(path.join(root, 'README.md'), path.join(root, work));
    assert.match(invoke().stderr, /invalid prompt file: \.github\/prompts\/startwork\.custom\.md/u);
    rmSync(path.join(root, work));
    writeFileSync(path.join(root, common), Buffer.from([0x23, 0x20, 0xff, 0x0a]));
    assert.notEqual(invoke().status, 0, 'invalid UTF-8');
    writeFileSync(path.join(root, common), 'x'.repeat(262_145));
    assert.match(invoke().stderr, /invalid prompt file/u);
    writeFileSync(path.join(root, common), `# Rules\n${['ghp', '_'].join('')}abcdefghijklmnopqrstuvwxyz1234567890\n`);
    assert.match(invoke().stderr, /credential-shaped value/u);
  } finally {
    cleanup(root);
  }
});

test('installer creates package.json for a fresh repository, plans it in dry-run and is idempotent', () => {
  const root = fixture();
  try {
    rmSync(path.join(root, 'package.json'));
    const plan = buildInstallPlan(root, options({ repository: 'Owner/My-Repo' }), injected);
    assert.equal(plan.operations.find(({ target }) => target === 'package.json').action, 'create');
    const dryRun = applyPlan(root, plan, { dryRun: true }, injected);
    assert.equal(existsSync(path.join(root, 'package.json')), false);
    assert.ok(dryRun.plan.some(({ target, action }) => target === 'package.json' && action === 'create'));

    applyPlan(root, plan, {}, injected);
    const created = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.deepEqual([created.name, created.version, created.private], ['my-repo', '0.1.0', true]);
    assert.equal(created.scripts['check-release-label'], 'node scripts/check-release-label.mjs');

    const again = buildInstallPlan(root, options({ repository: 'Owner/My-Repo' }), injected);
    assert.equal(again.operations.find(({ target }) => target === 'package.json').action, 'noop');
  } finally {
    cleanup(root);
  }
});

test('installer adds only a missing name and version and plans the merge', () => {
  const root = fixture();
  try {
    write(root, 'package.json', `${JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`);
    const plan = buildInstallPlan(root, options(), injected);
    assert.equal(plan.operations.find(({ target }) => target === 'package.json').action, 'merge');
    applyPlan(root, plan, {}, injected);
    const merged = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.deepEqual(Object.keys(merged).slice(0, 3), ['name', 'version', 'type']);
    assert.deepEqual([merged.name, merged.version, merged.private, merged.scripts.test], ['repository', '0.1.0', undefined, 'node --test']);

    const kept = fixture();
    try {
      const local = `${JSON.stringify({ type: 'module' }, null, 2)}\n`;
      write(kept, 'package.json', local);
      applyPlan(kept, buildInstallPlan(kept, options({ decisions: { 'package.json': 'keep' } }), injected), {}, injected);
      assert.equal(readFileSync(path.join(kept, 'package.json'), 'utf8'), local);
    } finally {
      cleanup(kept);
    }
  } finally {
    cleanup(root);
  }
});

test('installer keeps name and version of a complete package.json', () => {
  const root = fixture();
  try {
    write(root, 'package.json', `${JSON.stringify({ version: '4.5.6', name: 'Keep.Me' }, null, 2)}\n`);
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    const merged = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.deepEqual(Object.keys(merged), ['version', 'name', 'scripts']);
    assert.deepEqual([merged.name, merged.version], ['Keep.Me', '4.5.6']);
  } finally {
    cleanup(root);
  }
});

test('release gate accepts the installer-created version of a fresh repository as first release', () => {
  const root = fixture();
  try {
    rmSync(path.join(root, 'package.json'));
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    write(root, 'bin/gh', '#!/bin/sh\nprintf \'[[]]\\n\'\n');
    chmodSync(path.join(root, 'bin/gh'), 0o755);
    const result = spawnSync(process.execPath, ['scripts/check-release-label.mjs'], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${path.join(root, 'bin')}:${process.env.PATH}`,
        PR_LABELS: 'release:yes',
        GITHUB_REPOSITORY: 'owner/repository',
        RELEASE_TAG_PREFIX: 'v',
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /release gate read-only: 0\.1\.0, release:yes/u);
  } finally {
    cleanup(root);
  }
});

test('consumer CI caches npm only with a lockfile and falls back to npm install without one', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options(), injected), {}, injected);
    const ci = readFileSync(path.join(root, '.github/workflows/heroes-ci.yml'), 'utf8');
    assert.match(ci, /cache: \$\{\{ hashFiles\('package-lock\.json', 'npm-shrinkwrap\.json'\) != '' && 'npm' \|\| '' \}\}/u);
    assert.doesNotMatch(ci, /^\s*cache: npm\s*$/mu);
    assert.doesNotMatch(ci, /^\s*- run: npm ci\s*$/mu);
    const install = ci.slice(ci.indexOf('- name: Install dependencies'), ci.indexOf('npm run lint'));
    assert.match(install, /if \[ -f package-lock\.json \] \|\| \[ -f npm-shrinkwrap\.json \]; then\s+npm ci\s+else[\s\S]*\bnpm install\s+fi/u);
    // A fresh consumer repo has no test script yet: npm test only runs when package.json defines one (no "Missing script: test" failure).
    assert.doesNotMatch(ci, /^\s*- run: npm test\s*$/mu);
    assert.match(ci, /scripts\?\.test \? 0 : 1\)'; then\s+npm test\s+else\s+echo '::notice::[^\n]*no "test" script[^\n]*\s+fi/u);
    assert.match(ci, /^# <!-- squad-heroes:workflow:heroes-ci:begin -->/mu);
    assert.match(ci, /^# <!-- squad-heroes:workflow:heroes-ci:end -->/mu);
    // The rendered guard itself: only a package.json with a test script selects `npm test`.
    const condition = /if (node -e '[^\n]*'); then/u.exec(ci)[1];
    const probe = (packageJson) => {
      write(root, 'package.json', JSON.stringify(packageJson));
      return spawnSync('sh', ['-c', condition], { cwd: root }).status;
    };
    assert.equal(probe({ name: 'x', scripts: { dev: 'node .' } }), 1);
    assert.equal(probe({ name: 'x' }), 1);
    assert.equal(probe({ name: 'x', scripts: { test: 'node --test' } }), 0);
  } finally {
    cleanup(root);
  }
});
