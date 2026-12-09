import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import {
  applyPlan,
  buildInstallPlan,
  machinePlan,
  parseInstallArguments,
  printPlan,
  removedWorkflowLines,
} from '../src/installer.mjs';
import { obsoleteWorkflowOperations } from '../src/obsolete.mjs';
import { sha256 } from '../src/plan.mjs';
import {
  assertGithubWriteAccess,
  resolveBoardProject,
  VERIFIED_MODEL_FALLBACK,
} from '../src/preflight.mjs';
import { translate } from '../src/messages.mjs';
import { STATUS_OPTION_NAMES } from '../src/config.mjs';

const exactStatusFields = JSON.stringify({
  fields: [{
    id: 'F1',
    name: 'Status',
    options: STATUS_OPTION_NAMES.map((name, index) => ({ id: `O${index}`, name })),
  }],
});
import { parseJsonFile } from '../src/io.mjs';
import {
  completeInteractiveOptions,
  resolveConflictDecisions,
  selectWithArrowKeys,
} from '../scripts/install.mjs';
import { cleanup, commandResult, fixture, write } from './helpers.mjs';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import {
  InterruptedError,
  WELCOME_ART_ROWS,
  createTerminalSession,
  question,
  renderWelcomeArt,
  showInstallerWelcome,
  showInstallerSection,
} from '../src/terminal.mjs';

const productRoot = path.resolve(import.meta.dirname, '..');
const options = {
  repository: 'owner/repository',
  profile: '001',
  language: 'en',
  branches: ['main'],
  models: { reqeng: 'mai-code-2', work: 'sonnet-code-2', review: 'opus-code-2' },
  boardSync: false,
  locale: 'en_US',
};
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

test('project type parser preserves only explicit non-TTY input', () => {
  assert.equal(parseInstallArguments(['--project-type', '001']).profile, '001');
  assert.equal(parseInstallArguments([]).profile, null);
  assert.equal(parseInstallArguments(['--project-type', 'unknown']).profile, 'unknown');
  assert.equal(parseInstallArguments(['--json-plan']).jsonPlan, true);
  assert.equal(parseInstallArguments(['--plan-json', 'plan.json']).planJsonPath, 'plan.json');
});

test('localized help honors explicit language before stored config and locale', () => {
  const script = path.join(productRoot, 'scripts/install.mjs');
  const locale = {
    encoding: 'utf8',
    env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', LANGUAGE: 'en_US:en' },
  };
  const de = spawnSync(process.execPath, [script, '--help', '--language', 'de'], locale);
  assert.equal(de.status, 0);
  assert.match(de.stdout, /Verwendung:/u);
  assert.match(de.stdout, /--language de oder --language en/u);
  assert.doesNotMatch(de.stdout, /^Usage:/u);
  const en = spawnSync(process.execPath, [script, '--language', 'en', '--help'], locale);
  assert.equal(en.status, 0);
  assert.match(en.stdout, /^Usage:/u);
  assert.doesNotMatch(en.stdout, /Verwendung:/u);
  const unsupported = spawnSync(process.execPath, [script, '--help'], {
    encoding: 'utf8',
    env: { LANG: 'fr_FR.UTF-8', LC_ALL: 'fr_FR.UTF-8', LANGUAGE: 'fr_FR:fr' },
  });
  assert.notEqual(unsupported.status, 0);
  assert.match(unsupported.stderr, /--language de or --language en/u);
});

test('interactive Companion wizard collects required and opt-in configuration', async () => {
  const answers = new Map([
    ['GitHub repository (owner/name)', 'owner/repository'],
    ['Language (de|en)', 'en'],
    [/^How many branches do you merge finished work into .*\(1-3\)$/u, '2'],
    [/^Name of branch 1 that finished work is merged into/u, 'main'],
    [/^Name of branch 2 that finished work is merged into/u, 'int'],
    ['Enable optional Project board sync (y/N)', 'y'],
    ['Project status field', 'Status'],
  ]);
  const asked = [];
  const selected = [];
  const ghCalls = [];
  const events = [];
  const completed = await completeInteractiveOptions({
    profile: null,
    repository: null,
    language: null,
    branches: null,
    models: { reqeng: 'mai-code-2', work: 'claude-sonnet-5.5', review: 'gpt-6.1-terra' },
    explicitModels: {},
    boardSync: false,
    board: {},
  }, null, async (label, fallback) => {
    events.push(`ask:${label}`);
    asked.push(label);
    const key = [...answers.keys()].find((candidate) => (candidate instanceof RegExp ? candidate.test(label) : candidate === label));
    return answers.get(key) || fallback;
  }, async (label, choices, current) => {
    events.push(`choose:${label}`);
    selected.push({ label, choices, current });
    assert.ok(choices.includes(current));
    return current;
  }, {
    spawn(command, args) {
        if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
      ghCalls.push([command, ...args]);
      events.push(`run:${command} ${args.join(' ')}`);
      if (command === 'copilot') {
        return commandResult('  `model`: AI model\n    - "mai-code-2"\n    - "claude-sonnet-5.5"\n    - "gpt-6.1-terra"\n\n  `next`: x\n');
      }
      if (args[0] === 'project' && args[1] === 'list') {
        return commandResult(JSON.stringify({
          projects: [{ number: 7, title: 'Snake' }, { number: 8, title: 'Roadmap' }],
        }));
      }
      if (args[0] === 'project' && args[1] === 'field-list') return commandResult(exactStatusFields);
      if (args[0] === 'project' && args[1] === 'view') {
        return commandResult(JSON.stringify({ number: 7, title: 'Snake' }));
      }
      if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
      if (args[0] === 'api' && args[1].startsWith('repos/')) {
        return commandResult('{"pull":true,"push":true}\n');
      }
      if (args[0] === 'api' && args[1] === 'graphql') {
        return commandResult('{"data":{"user":{"projectV2":{"id":"P7","number":7,"viewerCanUpdate":true}}}}\n');
      }
      return commandResult();
    },
  });
  assert.equal(completed.profile, '001');
  assert.equal(completed.repository, 'owner/repository');
  assert.deepEqual(completed.branches, ['main', 'int']);
  assert.equal(completed.reviewBaseline, undefined);
  assert.deepEqual(completed.board, {
    owner: 'owner',
    number: 7,
  });
  assert.deepEqual(selected.slice(0, 3).map(({ label }) => label), [
    'Project type',
    'Default model for reqeng',
    'Default model for work',
  ]);
  assert.deepEqual(selected.slice(1, 4).map(({ label }) => label), [
    'Default model for reqeng',
    'Default model for work',
    'Default model for review',
  ]);
  assert.deepEqual(selected.slice(1, 4).map(({ current }) => current), [
    'mai-code-2',
    'claude-sonnet-5.5',
    'gpt-6.1-terra',
  ]);
  assert.ok(selected.slice(1, 4).every(({ choices }) => choices.every((choice) => VERIFIED_MODEL_FALLBACK.includes(choice))));
  assert.deepEqual(selected[4], {
    label: 'Select a Project',
    choices: ['7 — Snake', '8 — Roadmap'],
    current: '7 — Snake',
  });
  assert.ok(!asked.some((label) => label.startsWith('Default model')));
  assert.equal(events[0], 'choose:Project type');
  assert.deepEqual(selected[0].choices, ['001 Typescript developer project']);
  assert.equal(completed.board.owner, 'owner');
  assert.ok(!asked.includes('Project owner'));
  assert.ok(!asked.includes('Project number'));
  assert.ok(ghCalls.some((call) => call.slice(1, 3).join(' ') === 'project list'));
  const firstPrompt = events.findIndex((event) => event.startsWith('ask:') || event.startsWith('choose:'));
  const promptAfterRepository = events.findIndex(
    (event, index) => index > firstPrompt && (event.startsWith('ask:') || event.startsWith('choose:'))
  );
  assert.equal(events[firstPrompt], 'choose:Project type');
  assert.ok(events.findIndex((event) => event === 'run:gh api user --jq .login') > firstPrompt);
  const repositoryPrompt = events.findIndex((event) => event === 'ask:GitHub repository (owner/name)');
  assert.ok(repositoryPrompt > 0);
  const nextPromptAfterRepository = events.findIndex(
    (event, index) => index > repositoryPrompt && (event.startsWith('ask:') || event.startsWith('choose:'))
  );
  assert.ok(events.findIndex((event) => event === 'run:gh api repos/owner/repository --jq .permissions')
    < nextPromptAfterRepository);
  assert.ok(events.findIndex((event) => event.startsWith('run:gh project list --owner owner'))
    < nextPromptAfterRepository);
  assert.equal(ghCalls.filter((call) => call.slice(1, 3).join(' ') === 'project list').length, 1);
});

test('missing Project scope stops before any wizard prompt or menu', async () => {
  let promptCalls = 0;
  let menuCalls = 0;
  const calls = [];
  await assert.rejects(() => completeInteractiveOptions({
    profile: '001',
    repository: 'owner/repository',
    language: 'en',
    branches: ['main'],
    models: { reqeng: 'mai-code-2', work: 'claude-sonnet-5.5', review: 'gpt-6.1-terra' },
    explicitModels: { reqeng: true, work: true, review: true },
    boardSync: false,
    board: {},
  }, null, async () => {
    promptCalls += 1;
    return '';
  }, async (_label, choices) => {
    menuCalls += 1;
    return choices[0];
  }, {
    spawn(command, args) {
      calls.push([command, ...args]);
      if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'read:project'\n");
      if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
      if (args[0] === 'api' && args[1].startsWith('repos/')) {
        return commandResult('{"pull":true,"push":true}\n');
      }
      if (args[0] === 'project' && args[1] === 'list') {
        return { status: 1, stdout: '', stderr: 'requires read:project scope' };
      }
      return commandResult();
    },
  }), (error) => error.details.category === 'project_scope');
  assert.equal(promptCalls, 0);
  assert.equal(menuCalls, 0);
  assert.deepEqual(calls.map((call) => call.slice(1, 3).join(' ')), [
    'auth status',
    'api user',
    'api repos/owner/repository',
  ]);
});

test('runner switches set the mapping without a prompt and reject invalid values', () => {
  const parsed = parseInstallArguments([
    '--runner', 'self-hosted, linux',
    '--runner-workflow', 'heroes-ci=self-hosted,large',
    '--runner-workflow', 'heroes-configure=small',
  ]);
  assert.deepEqual(parsed.runners, {
    default: ['self-hosted', 'linux'],
    workflows: { 'heroes-ci': ['self-hosted', 'large'], 'heroes-configure': ['small'] },
  });
  assert.equal(parseInstallArguments([]).runners, null);
  assert.throws(() => parseInstallArguments(['--runner']), /--runner requires comma-separated runner labels/u);
  assert.throws(() => parseInstallArguments(['--runner-workflow', 'heroes-ci']), /WORKFLOW=LABEL/u);
  assert.throws(() => parseInstallArguments(['--runner-workflow', 'heroes-nope=x']), /Unknown workflow in runners\.workflows: heroes-nope/u);
  assert.throws(() => parseInstallArguments(['--runner', 'bad label']), /invalid runner label/u);
});

test('default issue label switches parse a list, clear it explicitly and reject invalid names', () => {
  assert.deepEqual(parseInstallArguments(['--default-issue-labels', 'priority:p1, type:feature']).defaultIssueLabels, ['priority:p1', 'type:feature']);
  assert.deepEqual(parseInstallArguments(['--no-default-issue-labels']).defaultIssueLabels, []);
  assert.equal(parseInstallArguments([]).defaultIssueLabels, null);
  assert.throws(() => parseInstallArguments(['--default-issue-labels', ' ']), /--no-default-issue-labels/u);
  assert.throws(() => parseInstallArguments(['--default-issue-labels', 'go:yes']), /managed by Heroes/u);
});

test('wizard asks for runners once and skips the question when a mapping is stored', async () => {
  const run = async (existing, answers) => {
    const asked = [];
    const completed = await completeInteractiveOptions(parseInstallArguments([
      '--repository', 'owner/repository', '--profile', '001', '--language', 'en',
      '--deployment-branches', '1', '--deployment-branch-1', 'main',
      '--model-reqeng', 'mai-code-2', '--model-work', 'claude-sonnet-5.5', '--model-review', 'gpt-6.1-terra',
      '--disable-board-sync',
    ]), existing, async (label, fallback) => {
      asked.push(label);
      return answers[label] ?? fallback;
    }, async (label, choices) => choices[0], {
      spawn(command, args) {
        if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
        if (command === 'copilot') return { status: 1, stdout: '', stderr: '' };
        if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
        if (args[0] === 'api' && args[1].startsWith('repos/')) return commandResult('{"pull":true,"push":true}\n');
        if (args[0] === 'project' && args[1] === 'list') return commandResult('{"projects":[]}\n');
        return commandResult();
      },
    });
    return { asked, runners: completed.runners };
  };
  const first = await run(null, {
    'Runner labels for all Heroes workflows (comma-separated, e.g. self-hosted,linux)': 'self-hosted,linux',
    'Set different runners for individual workflows (y/N)': 'y',
    'Runner labels for heroes-ci (comma-separated)': 'self-hosted,large',
  });
  assert.deepEqual(first.runners, { default: ['self-hosted', 'linux'], workflows: { 'heroes-ci': ['self-hosted', 'large'] } });
  assert.equal(first.asked.filter((label) => label.startsWith('Runner labels for heroes-')).length, 8);
  const defaults = await run(null, {});
  assert.deepEqual(defaults.runners, { default: ['ubuntu-latest'] });
  const later = await run({ runners: first.runners, language: 'en' }, {});
  assert.equal(later.runners, null);
  assert.ok(!later.asked.some((label) => /runner/iu.test(label)));
  await assert.rejects(() => run(null, {
    'Runner labels for all Heroes workflows (comma-separated, e.g. self-hosted,linux)': 'bad label',
  }), /Invalid runner setting/u);
});

test('explicit full flags with board off preflight and ask no further question', async () => {
  const parsed = parseInstallArguments([
    '--repository', 'owner/repository',
    '--profile', '001',
    '--language', 'en',
    '--deployment-branches', '1',
    '--deployment-branch-1', 'main',
    '--model-reqeng', 'mai-code-2',
    '--model-work', 'claude-sonnet-5.5',
    '--model-review', 'gpt-6.1-terra',
    '--disable-board-sync',
    '--runner', 'ubuntu-latest',
  ]);
  const events = [];
  const completed = await completeInteractiveOptions(parsed, null, async (label, fallback) => {
    events.push(`ask:${label}`);
    return fallback;
  }, async (label, choices) => {
    events.push(`choose:${label}`);
    return choices[0];
  }, {
    spawn(command, args) {
        if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
      events.push(`run:${command} ${args.join(' ')}`);
      if (command === 'copilot') return { status: 1, stdout: '', stderr: '' };
      if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
      if (args[0] === 'api' && args[1].startsWith('repos/')) {
        return commandResult('{"pull":true,"push":true}\n');
      }
      if (args[0] === 'project' && args[1] === 'list') return commandResult('{"projects":[]}\n');
      return commandResult();
    },
  });
  assert.equal(completed.boardSync, false);
  assert.equal(events.some((event) => event === 'ask:Enable optional Project board sync (y/N)'), false);
  assert.deepEqual(events.filter((event) => event.startsWith('choose:')), []);
  const projectProbe = events.findIndex((event) => event.startsWith('run:gh project list --owner owner'));
  assert.ok(projectProbe >= 0);
  assert.deepEqual(events.filter((event) => event.startsWith('ask:')), []);
});

test('interactive German model labels and discovery fallback are explicit', async () => {
  const labels = [];
  const output = [];
  const original = process.stdout.write;
  process.stdout.write = (chunk) => {
    output.push(String(chunk));
    return true;
  };
  try {
    await completeInteractiveOptions({
      profile: null,
      repository: 'owner/repository',
      language: 'de',
      branches: ['main'],
      models: { reqeng: 'mai-code-2', work: 'claude-sonnet-5.5', review: 'gpt-6.1-terra' },
      explicitModels: {},
      boardSync: false,
      board: {},
    }, null, async (label, fallback) => label.startsWith('Enable') ? 'N' : fallback, async (label, choices, current) => {
      labels.push(label);
      return current;
    }, {
      spawn(command, args) {
        if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
        if (command === 'copilot') return { status: 1, stdout: '', stderr: '' };
        if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
        if (args[0] === 'api' && args[1].startsWith('repos/')) {
          return commandResult('{"pull":true,"push":true}\n');
        }
        if (args[0] === 'project' && args[1] === 'list') return commandResult('{"projects":[]}\n');
        return commandResult();
      },
    });
  } finally {
    process.stdout.write = original;
  }
  assert.deepEqual(labels, [
    'Projekttyp',
    'Standardmodell für reqeng',
    'Standardmodell für work',
    'Standardmodell für review',
  ]);
  assert.match(output.join(''), /verifizierte Ersatz-Menü/u);
});

function pickerTerminal({ tty = true } = {}) {
  const input = new EventEmitter();
  const rawModes = [];
  input.isTTY = tty;
  input.isRaw = false;
  input.setRawMode = (enabled) => {
    rawModes.push(enabled);
    input.isRaw = enabled;
  };
  input.resume = () => {};
  input.pause = () => {};
  const writes = [];
  const output = {
    isTTY: tty,
    write(chunk) {
      writes.push(String(chunk));
      return true;
    },
  };
  return { input, output, rawModes, writes };
}

test('Ctrl+C interrupts model, project and conflict pickers with full terminal cleanup', async () => {
  for (const label of ['Default model for work', 'GitHub Project', 'Resolve conflict for .squad/team.md']) {
    const terminal = pickerTerminal();
    terminal.input.isRaw = true;
    const selected = selectWithArrowKeys(label, ['one', 'two'], 'one', {
      ...terminal,
      emitKeypressEventsFn() {
        const listener = () => {};
        terminal.input.on('data', listener);
      },
    });
    terminal.input.emit('keypress', '\x03', { name: 'c', ctrl: true });
    await assert.rejects(selected, (error) => {
      assert.ok(error instanceof InterruptedError);
      return true;
    });
    assert.deepEqual(terminal.rawModes, [true, true]);
    assert.equal(terminal.input.isRaw, true);
    assert.equal(terminal.input.listenerCount('keypress'), 0);
    assert.equal(terminal.input.listenerCount('data'), 0);
    assert.match(terminal.writes.join(''), /\x1B\[\?25h/u);
    assert.ok(terminal.writes.join('').endsWith('\n'));
  }
});

test('SIGINT during a readline question closes it and cleanup is idempotent', async () => {
  const signalSource = new EventEmitter();
  const output = new PassThrough();
  output.isTTY = true;
  output.writes = [];
  const originalWrite = output.write;
  output.write = function (chunk, ...args) {
    this.writes.push(String(chunk));
    return originalWrite.call(this, chunk, ...args);
  };
  const terminal = createTerminalSession({
    input: new PassThrough(),
    output,
    signalSource,
    activate: false,
  });
  const answer = question(terminal, 'Review baseline');
  signalSource.emit('SIGINT');
  await assert.rejects(answer, InterruptedError);
  terminal.cleanup();
  terminal.cleanup();
  terminal.close();
  assert.equal(signalSource.listenerCount('SIGINT'), 0);
  assert.equal(terminal.resources.size, 0);
  assert.ok(output.writes.join('').endsWith('\n'));
});

test('a second SIGINT forces exit 130 after terminal cleanup', async () => {
  const signalSource = new EventEmitter();
  const terminal = pickerTerminal();
  const exits = [];
  const session = createTerminalSession({
    ...terminal,
    signalSource,
    forceExit: (code) => exits.push(code),
    activate: false,
  });

  session.interrupt();
  session.interrupt();
  session.close();
  assert.deepEqual(exits, [130]);
});

test('English welcome explains the plugin and installer steps', () => {
  const output = { isTTY: true, columns: 120, writes: [], write(c) { this.writes.push(String(c)); return true; } };
  const session = createTerminalSession({ input: pickerTerminal().input, output, registerSignals: false, activate: false });
  showInstallerWelcome(session, 'en', { unicode: true, color: true });
  const text = output.writes.join('');
  assert.match(text, /Marketplace plugin/u);
  assert.match(text, /Squad 2\.0\.0 or newer/u);
  assert.match(text, /--dry-run changes nothing/u);
  assert.match(text, /\.squad\/heroes\.json/u);
});

test('the conflict section promises no apply approval in --verify and --dry-run', () => {
  for (const language of ['de', 'en']) {
    for (const readOnly of [false, true]) {
      const output = { isTTY: true, columns: 200, writes: [], write(chunk) { this.writes.push(String(chunk)); return true; } };
      const session = createTerminalSession({ input: pickerTerminal().input, output, registerSignals: false, activate: false });
      showInstallerSection(session, language, 'conflict', { readOnly });
      const text = output.writes.join('');
      assert.equal(text.includes(translate(language, 'banner_conflict_next').text), !readOnly, `${language} ${readOnly}`);
      assert.equal(text.includes(translate(language, 'banner_conflict_next_readonly').text), readOnly, `${language} ${readOnly}`);
      session.close();
    }
  }
});

test('affirmative default token is localized', () => {
  assert.equal(translate('de', 'affirmative_default_token').text, 'j');
  assert.equal(translate('en', 'affirmative_default_token').text, 'y');
});

test('welcome art renders once per TTY run and later sections stay text-only', () => {
  const make = ({ isTTY = true, columns = 80, unicode, color, env, language = 'de' } = {}) => {
    const output = {
      isTTY,
      columns,
      writes: [],
      write(chunk) { this.writes.push(String(chunk)); return true; },
    };
    const session = createTerminalSession({
      input: pickerTerminal().input,
      output,
      registerSignals: false,
      activate: false,
    });
    showInstallerWelcome(session, language, { unicode, color, env });
    showInstallerWelcome(session, language, { unicode, color, env });
    showInstallerSection(session, language, 'models');
    return { text: output.writes.join(''), writes: output.writes, session };
  };
  const result = make({ columns: 120, unicode: true, color: true });
  assert.equal(result.session.welcomeRendered, true);
  assert.equal((result.text.match(/Squad Heroes Plugin/u) ?? []).length, 1);
  assert.match(result.text, /\x1B\[38;5;(?:245|252|255)m/u);
  assert.match(result.text, /\x1B\[38;5;(?:45|51)m/u);
  assert.match(result.text, /TypeScript, Squad und GitHub/u);
  assert.match(result.text, /Marketplace-Plugin/u);
  assert.match(result.text, /Squad 2\.0\.0/u);
  assert.match(result.text, /--dry-run ändert nichts/u);
  assert.match(result.text, /\.squad\/heroes\.json/u);
  assert.match(result.text, /Plan und Konflikte/u);
  const section = result.writes.at(-1);
  assert.doesNotMatch(section, /[▀▄█▓]|\x1B\[/u);
  assert.match(section, /Modelle/u);
  assert.equal(make({ isTTY: false }).text, '');
  const narrow = make({ columns: 28, unicode: true, color: true }).text;
  assert.match(narrow, /^Squad Heroes Plugin/u);
  assert.doesNotMatch(narrow, /[▀▄█▓]|\x1B\[/u);
  assert.match(narrow, /•/u);
  assert.ok(narrow.split('\n').every((line) => [...line].length <= 28));
  const tiny = make({ columns: 16, unicode: true, color: true }).text;
  assert.doesNotMatch(tiny, /[▀▄█▓]|\x1B\[/u);
  assert.ok(tiny.split('\n').every((line) => line.length <= 16));
  const noColor = make({
    columns: 80,
    env: { TERM: 'xterm-256color', LANG: 'en_US.UTF-8', NO_COLOR: '' },
  }).text;
  assert.match(noColor, /^Squad Heroes Plugin/u);
  assert.match(noColor, /•/u);
  assert.doesNotMatch(noColor, /[▀▄█▓]|\x1B\[/u);
  const dumb = make({
    columns: 80,
    env: { TERM: 'dumb', LANG: 'en_US.UTF-8' },
  }).text;
  assert.match(dumb, /^Squad Heroes Plugin/u);
  assert.match(dumb, /^- /mu);
  assert.doesNotMatch(dumb, /[▀▄█▓]|\x1B\[/u);
  const localized = make({ language: 'de', unicode: false, color: false }).text;
  assert.match(localized, /Marketplace-Plugin/u);
  assert.match(localized, /Squad 2\.0\.0\+/u);
  assert.match(localized, /GitHub-Rechte/u);
  assert.match(localized, /Plan\/Konflikte/u);
  assert.match(localized, /--dry-run ändert nichts/u);
  const english = make({ columns: 120, language: 'en', unicode: true, color: true }).text;
  assert.match(english, /Squad add-on/u);
  assert.match(english, /default models/u);
  assert.match(english, /Project board sync/u);
  assert.doesNotMatch(localized, /Welcome|Versioned|selected type|default models|Review flows|target repository|Dry run|Next:/u);
  const combined = `${result.text}${narrow}${tiny}${noColor}${dumb}${localized}`.toLowerCase();
  assert.doesNotMatch(combined, /cpu|memory|disk|hostname|platform|release|arch/u);
});

test('welcome art is a compact smooth emblem snapshot derived from the supplied source', () => {
  assert.ok(WELCOME_ART_ROWS.some((row) => row.includes('WWWW') && row.includes('CCCC')));
  assert.ok(WELCOME_ART_ROWS.some((row) => row.startsWith('...') && row.endsWith('...')));
  assert.equal(WELCOME_ART_ROWS.length, 28);
  assert.ok(WELCOME_ART_ROWS.every((row) => row.length === 30));
  const rendered = renderWelcomeArt().join('\n');
  const plain = rendered.replace(/\x1B\[[0-9;]*m/gu, '');
  assert.equal(plain.split('\n').length, 14);
  assert.ok(plain.split('\n').every((row) => [...row].length === 30));
  assert.match(rendered, /\x1B\[38;5;255m/u);
  assert.match(rendered, /\x1B\[38;5;245m/u);
  assert.match(rendered, /\x1B\[38;5;51m/u);
  assert.match(rendered, /[▀▄█]/u);
});

test('Ctrl+C after the welcome suppresses later rendering and cleans up the terminal session', () => {
  const signalSource = new EventEmitter();
  const output = {
    isTTY: true,
    columns: 80,
    writes: [],
    write(chunk) { this.writes.push(String(chunk)); return true; },
  };
  const session = createTerminalSession({
    input: pickerTerminal().input,
    output,
    signalSource,
    activate: false,
  });
  showInstallerWelcome(session, 'en', { unicode: true, color: true });
  const beforeInterrupt = output.writes.join('');
  signalSource.emit('SIGINT');
  assert.equal(session.interrupted, true);
  showInstallerSection(session, 'en', 'profile');
  assert.equal(output.writes.join(''), beforeInterrupt);
  session.close();
  assert.equal(signalSource.listenerCount('SIGINT'), 0);
});

test('an interrupted session blocks apply before any plan or mutation call', () => {
  const root = fixture();
  try {
    const plan = buildInstallPlan(root, options, injected);
    const session = createTerminalSession({ registerSignals: false, activate: false });
    session.interrupt();
    let externalCalls = 0;
    assert.throws(() => applyPlan(root, plan, {}, {
      terminalSession: session,
      spawn() {
        externalCalls += 1;
        return commandResult();
      },
    }), InterruptedError);
    assert.equal(externalCalls, 0);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
  } finally {
    cleanup(root);
  }
});

test('arrow-key picker navigates, ignores numeric entry, confirms, and restores terminal state', async () => {
  const terminal = pickerTerminal();
  const selection = selectWithArrowKeys(
    'Default model for work',
    ['model-a', 'model-b', 'model-c'],
    'model-b',
    { ...terminal, emitKeypressEventsFn() {} }
  );

  terminal.input.emit('keypress', '3', { name: '3' });
  terminal.input.emit('keypress', '', { name: 'down' });
  terminal.input.emit('keypress', '', { name: 'return' });

  assert.equal(await selection, 'model-c');
  assert.deepEqual(terminal.rawModes, [true, false]);
  assert.equal(terminal.input.listenerCount('keypress'), 0);
  assert.equal(terminal.input.isRaw, false);
  assert.match(terminal.writes.join(''), /\x1B\[\?25l/u);
  assert.match(terminal.writes.join(''), /\x1B\[\?25h/u);
  assert.ok(terminal.writes.join('').includes('model-c'));
});

test('arrow-key picker supports j/k and cancellation aborts predictably', async () => {
  const terminal = pickerTerminal();
  const selected = selectWithArrowKeys('GitHub Project', ['one', 'two'], 'two', {
    ...terminal,
    language: 'en',
    emitKeypressEventsFn() {},
  });
  terminal.input.emit('keypress', 'k', { name: 'k' });
  terminal.input.emit('keypress', 'j', { name: 'j' });
  terminal.input.emit('keypress', '\r', { name: 'enter' });
  assert.equal(await selected, 'two');

  const cancelledTerminal = pickerTerminal();
  const cancelled = selectWithArrowKeys('GitHub Project', ['one', 'two'], 'one', {
    ...cancelledTerminal,
    emitKeypressEventsFn() {},
  });
  cancelledTerminal.input.emit('keypress', '', { name: 'escape' });
  await assert.rejects(cancelled, /Selection cancelled/u);
  assert.deepEqual(cancelledTerminal.rawModes, [true, false]);
  assert.equal(cancelledTerminal.input.listenerCount('keypress'), 0);
});

test('arrow-key picker fails closed when no TTY is available', () => {
  const terminal = pickerTerminal({ tty: false });
  assert.throws(
    () => selectWithArrowKeys('Default model for reqeng', ['model-a'], 'model-a', terminal),
    /--model-reqeng.*--model-work.*--model-review/u
  );
  assert.deepEqual(terminal.rawModes, []);
  assert.equal(terminal.writes.length, 0);
});

test('non-TTY startup performs repository preflight before model flag validation', () => {
  const root = fixture();
  mkdirSync(path.join(root, 'bin'), { recursive: true });
  const gh = path.join(root, 'bin/gh');
  writeFileSync(gh, `#!/bin/sh\nexec "${process.execPath}" "${path.join(productRoot, 'test/fake-gh.mjs')}" "$@"\n`);
  chmodSync(gh, 0o755);
  const state = path.join(root, 'gh-state.json');
  writeFileSync(state, JSON.stringify({ options: [], repositoryMissing: true }));
  const result = spawnSync(process.execPath, [
    path.join(productRoot, 'scripts/install.mjs'),
    '--target', root,
    '--repository', 'owner/repository',
    '--profile', '001',
    '--language', 'en',
    '--deployment-branches', '1',
    '--deployment-branch-1', 'main',
    '--dry-run',
  ], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${path.join(root, 'bin')}:${process.env.PATH}`,
      FAKE_GH_STATE: state,
      FAKE_GH_LOG: path.join(root, 'gh.log'),
    },
  });
  cleanup(root);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Repository check failed/u);
  assert.doesNotMatch(result.stderr, /--model-reqeng.*--model-work.*--model-review/u);
  assert.doesNotMatch(result.stdout, /Select 1-/u);
});

test('GitHub preflight diagnoses host, auth and repository permission failures before writes', () => {
  const root = fixture();
  try {
    const failures = [
      [{ error: { code: 'ENOENT' }, status: null }, /`gh` is missing/u],
      [{ status: 1, stdout: '', stderr: '' }, /gh auth login/u],
    ];
    for (const [result, message] of failures) {
      assert.throws(() => buildInstallPlan(root, options, {
        spawn: () => result,
      }), message);
      assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
    }
    let call = 0;
    assert.throws(() => assertGithubWriteAccess('owner/repository', {
      spawn: () => {
        call += 1;
        if (call === 2) return commandResult('octocat\n');
        if (call === 3) return commandResult('{"pull":false,"push":true}\n');
        return commandResult();
      },
    }), /Repository read access/u);
    call = 0;
    assert.throws(() => assertGithubWriteAccess('owner/repository', {
      spawn: () => {
        call += 1;
        if (call === 2) return commandResult('octocat\n');
        if (call === 3) return commandResult('{"pull":true,"push":false}\n');
        return commandResult();
      },
    }), /push access is false/u);
  } finally {
    cleanup(root);
  }
});

test('board project resolution derives owner and handles one, many, zero and inaccessible projects', async () => {
  const list = (projects, viewStatus = 0) => (command, args) => {
    if (args[0] === 'project' && args[1] === 'list') {
      return commandResult(JSON.stringify({ projects }));
    }
    if (args[0] === 'project' && args[1] === 'field-list') return commandResult(exactStatusFields);
    if (args[0] === 'project' && args[1] === 'view') {
      return viewStatus === 0
        ? commandResult(JSON.stringify({ number: Number(args[2]) }))
        : { status: viewStatus, stdout: '', stderr: '' };
    }
    return commandResult();
  };
  const board = {};
  resolveBoardProject('dakoenig/squad-heroes-snake', board, {
    spawn: list([{ number: 4, title: 'Delivery' }]),
  });
  assert.deepEqual(board, { owner: 'dakoenig', number: 4 });

  assert.throws(() => resolveBoardProject('owner/repository', {}, {
    spawn: list([{ number: 1 }, { number: 2 }]),
  }), /Multiple GitHub Projects/u);
  assert.throws(() => resolveBoardProject('owner/repository', {}, {
    spawn: list([]),
  }), /No GitHub Project/u);
  assert.throws(() => resolveBoardProject('owner/repository', { number: 4 }, {
    spawn: list([], 1),
  }), /Project access failed/u);
  assert.throws(() => resolveBoardProject('owner/repository', { owner: 'other', number: 4 }), /derived/u);
});

test('multiple discovered Projects are selected only through the interactive picker', async () => {
  const selections = [];
  const completed = await completeInteractiveOptions({
    profile: '001',
    repository: 'owner/repository',
    language: 'en',
    branches: ['main'],
    models: { reqeng: 'mai-code-2', work: 'claude-sonnet-5.5', review: 'gpt-6.1-terra' },
    explicitModels: {},
    boardSync: true,
    board: {
    },
  }, null, async (label, fallback) => fallback, async (label, choices, current) => {
    selections.push({ label, choices, current });
    return label === 'Select a Project' ? choices[1] : current;
  }, {
    spawn(command, args) {
        if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
      if (command === 'copilot') return { status: 1, stdout: '', stderr: '' };
      if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
      if (args[0] === 'api' && args[1].startsWith('repos/')) {
        return commandResult('{"pull":true,"push":true}\n');
      }
      if (args[0] === 'project' && args[1] === 'list') {
        return commandResult(JSON.stringify({
          projects: [{ number: 1, title: 'Roadmap' }, { number: 2, title: 'Delivery' }],
        }));
      }
      if (args[0] === 'project' && args[1] === 'field-list') return commandResult(exactStatusFields);
      if (args[0] === 'project' && args[1] === 'view') {
        return commandResult(JSON.stringify({ number: 2, title: 'Delivery' }));
      }
      return commandResult('true\n');
    },
  });
  assert.equal(completed.board.number, 2);
  assert.equal(completed.board.owner, 'owner');
  assert.deepEqual(selections.at(-1).choices, ['1 — Roadmap', '2 — Delivery']);
});

test('--review-baseline sets the baseline and a stored value survives updates without a prompt', () => {
  const root = fixture();
  const sha = 'a'.repeat(40);
  const withGit = {
    ...injected,
    spawn(command, args, spawnOptions) {
      if (command === 'git' && args.includes('rev-parse')) return commandResult(`${sha}\n`);
      return injected.spawn(command, args, spawnOptions);
    },
  };
  try {
    assert.equal(parseInstallArguments(['--review-baseline', sha]).reviewBaseline, sha);
    const first = buildInstallPlan(root, { ...options, dryRun: true, reviewBaseline: sha }, withGit);
    assert.equal(first.config.reviewBaseline, sha);
    write(root, '.squad/heroes.json', `${JSON.stringify(first.config, null, 2)}\n`);
    const update = buildInstallPlan(root, { ...options, dryRun: true }, withGit);
    assert.equal(update.config.reviewBaseline, sha);
  } finally {
    cleanup(root);
  }
});

test('dry-run board opt-in uses only read checks and writes no active targets', () => {
  const root = fixture();
  try {
    const calls = [];
    const boardOptions = {
      ...options,
      dryRun: true,
      boardSync: true,
      board: {
        owner: 'owner',
        number: 7,
      },
    };
    const injected = {
      spawn(command, args) {
        if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
        calls.push([command, ...args]);
        if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
        if (args[0] === 'project' && args[1] === 'view') {
          return commandResult(JSON.stringify({ number: 7 }));
        }
        if (args[0] === 'project' && args[1] === 'list') {
          return commandResult(JSON.stringify({
            projects: [{ number: 7, title: 'Snake', owner: { type: 'User' } }],
          }));
        }
        if (args[0] === 'project' && args[1] === 'field-list') {
          return commandResult('{"fields":[{"id":"F7","name":"Status","options":[{"name":"Ready"},{"name":"Done"}]}]}\n');
        }
        if (args[0] === 'api' && args[1].startsWith('repos/')) {
          return commandResult('{"pull":true,"push":true}\n');
        }
        if (args[0] === 'api' && args[1] === 'graphql') {
          return commandResult('{"data":{"user":{"projectV2":{"id":"P7","number":7,"viewerCanUpdate":true}}}}\n');
        }
        return commandResult();
      },
    };
    const plan = buildInstallPlan(root, boardOptions, injected);
    const result = applyPlan(root, plan, { dryRun: true }, injected);
    assert.equal(result.changed, 0);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
    assert.equal(existsSync(path.join(root, 'scripts/start-work.mjs')), false);
    assert.ok(calls.filter(([command]) => command === 'gh').every((call) => {
      const joined = call.join(' ');
      return !/\b(item-add|item-edit|field-create|label create)\b/u.test(joined);
    }));
  } finally {
    cleanup(root);
  }
});

test('Project access failure blocks board installation before its first write', () => {
  const root = fixture();
  try {
    assert.throws(() => buildInstallPlan(root, {
      ...options,
      boardSync: true,
      board: { number: 9 },
    }, {
      spawn(command, args) {
        if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
        if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
        if (args[0] === 'project' && args[1] === 'list') return commandResult('{"projects":[]}\n');
        if (args[0] === 'project' && args[1] === 'field-list') {
          return commandResult('{"fields":[{"id":"F9","name":"Status","options":[{"name":"Ready"}]}]}\n');
        }
        if (args[0] === 'project' && args[1] === 'view') {
          return { status: 1, stdout: '', stderr: 'forbidden' };
        }
        if (args[0] === 'api' && args[1].startsWith('repos/')) {
          return commandResult('{"pull":true,"push":true}\n');
        }
        return commandResult();
      },
    }), /Project access failed/u);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
  } finally {
    cleanup(root);
  }
});

test('mutating board installation rechecks Project access immediately before writes', () => {
  const root = fixture();
  let views = 0;
  let denyProject = false;
  let permissionChecks = 0;
  const gate = {
    spawn(command, args) {
        if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
      if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
      if (args[0] === 'api' && args[1].startsWith('repos/')) {
        return commandResult('{"pull":true,"push":true}\n');
      }
      if (args[0] === 'project' && args[1] === 'list') return commandResult('{"projects":[]}\n');
      if (args[0] === 'project' && args[1] === 'field-list') {
        return commandResult('{"fields":[{"id":"F9","name":"Status","options":[{"name":"Ready"}]}]}\n');
      }
      if (args[0] === 'project' && args[1] === 'view') {
        views += 1;
        return denyProject
          ? { status: 1, stdout: '', stderr: 'forbidden' }
          : commandResult(JSON.stringify({ number: 9, owner: { type: 'User' } }));
      }
      if (args[0] === 'api' && args[1] === 'graphql') {
        permissionChecks += 1;
        return denyProject
          ? { status: 0, stdout: '{"data":{"user":{"projectV2":null}}}\n', stderr: '' }
          : commandResult('{"data":{"user":{"projectV2":{"id":"P9","number":9,"viewerCanUpdate":true}}}}\n');
      }
      return commandResult();
    },
  };
  try {
    const plan = buildInstallPlan(root, {
      ...options,
      adaptProject: true,
      boardSync: true,
      board: {
        number: 9,
      },
    }, gate);
    denyProject = true;
    assert.throws(() => applyPlan(root, plan, {}, gate), /Project access failed|write access could not be verified|not found/u);
    assert.equal(views, 3);
    assert.equal(permissionChecks, 1);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
  } finally {
    cleanup(root);
  }
});

test('Project board activation verifies write rights before any file mutation', () => {
  const root = fixture();
  let writes = 0;
  const gate = {
    spawn(command, args) {
      if (args[0] === 'auth') return commandResult("- Token scopes: 'project'\n");
      if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
      if (args[0] === 'api' && args[1].startsWith('repos/')) {
        return commandResult('{"pull":true,"push":true}\n');
      }
      if (args[0] === 'project' && args[1] === 'list') return commandResult('{"projects":[]}\n');
      if (args[0] === 'project' && args[1] === 'field-list') return commandResult(exactStatusFields);
      if (args[0] === 'project' && args[1] === 'view') {
        return commandResult('{"number":9,"owner":{"type":"Organization"}}\n');
      }
      if (args[0] === 'api' && args[1] === 'graphql') {
        writes += 1;
        return commandResult(JSON.stringify({
          data: { organization: { projectV2: { id: 'P1', number: 9, viewerCanUpdate: false } } },
        }));
      }
      return commandResult();
    },
  };
  try {
    assert.throws(() => buildInstallPlan(root, {
      ...options,
      boardSync: true,
      board: {
        number: 9,
      },
    }, gate), (error) => {
      assert.match(error.message, /403/iu);
      assert.match(error.message, /Project owner\/admin/u);
      return true;
    });
    assert.equal(writes, 1);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
  } finally {
    cleanup(root);
  }
});

test('fresh dry-run plans plugin and companion separately without mutation', () => {
  const root = fixture();
  try {
    const plan = buildInstallPlan(root, options, injected);
    const defaultScripts = parseJsonFile(path.join(productRoot, '.squad/heroes/companion-targets.json'))
      .targets
      .filter(({ target, extension }) => !extension && /^scripts\/.+\.mjs$/u.test(target));
    for (const { target } of defaultScripts) {
      assert.ok(plan.operations.some((entry) => entry.target === target), `missing planned script: ${target}`);
    }
    assert.ok(plan.operations.some((entry) => entry.target === '.github/workflows/heroes-ci.yml'));
    assert.ok(plan.operations.some((entry) => entry.target === 'scripts/start-work.mjs'));
    assert.ok(plan.operations.some((entry) => entry.target === 'scripts/check-release-label.mjs'));
    assert.ok(plan.operations.some((entry) => entry.target === '.squad/agents/clint/charter.md'));
    assert.ok(plan.operations.some((entry) => entry.target === '.github/skills/humanizer/en-US.md'));
    assert.equal(plan.operations.filter((entry) => entry.target.startsWith('.squad/001/')).length, 0);
    assert.equal(plan.operations.filter((entry) => entry.target === 'scripts/start-work.mjs').length, 1);
    assert.ok(!plan.operations.some((entry) => entry.target.endsWith('heroes-sync-project-board.yml')));
    const result = applyPlan(root, plan, { dryRun: true }, injected);
    assert.equal(result.changed, 0);
    assert.ok(result.plan.some((entry) => entry.target === 'scripts/start-work.mjs'));
    assert.ok(result.plan.some((entry) => entry.target === '.github/workflows/heroes-ci.yml'));
    assert.ok(result.plan.every((entry) => entry.owner === 'companion'));
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);

    const writes = [];
    const originalWrite = process.stdout.write;
    process.stdout.write = (chunk) => {
      writes.push(String(chunk));
      return true;
    };
    try {
      printPlan(plan, 'en', { dryRun: true });
    } finally {
      process.stdout.write = originalWrite;
    }
    const output = writes.join('');
    assert.match(output, /scripts\/start-work\.mjs/u);
    assert.match(output, /\.github\/workflows\/heroes-ci\.yml/u);
    assert.match(output, /Plan: 73 add/u);
    assert.match(output, /Dry run: .+; no changes/u);
    assert.equal((output.match(/^  - /gmu) ?? []).length, 0);
    assert.doesNotMatch(output, /\[\s*\n\s*\{/u);
    assert.doesNotMatch(output, /\\n/u);
    assert.doesNotMatch(output, /actionDetails|owner/u);
    assert.ok(machinePlan(plan).length > 0);
  } finally {
    cleanup(root);
  }
});

test('installation materializes only the configured language and an identical second run is a no-op', () => {
  const root = fixture();
  try {
    const first = buildInstallPlan(root, options, injected);
    const installed = applyPlan(root, first, {}, injected);
    assert.ok(installed.changed > 20);
    assert.equal(readFileSync(path.join(root, '.squad/agents/tony/charter.md'), 'utf8'),
      readFileSync(path.join(productRoot, `.squad/heroes/001/agents/tony.${options.language}.md`), 'utf8'));
    assert.equal(existsSync(path.join(root, '.squad/001')), false);
    const pinned = first.operations.filter(({ target }) => /\.(?:de|en)\.md$/u.test(target));
    assert.deepEqual(pinned.map(({ target }) => target), []);
    assert.ok(existsSync(path.join(root, '.github/skills/humanizer/en-US.md')));
    const installedScriptTargets = parseJsonFile(
      path.join(productRoot, '.squad/heroes/companion-targets.json')
    ).targets
      .filter(({ target, extension }) => !extension && /^scripts\/.+\.mjs$/u.test(target))
      .map(({ target }) => target);
    for (const target of installedScriptTargets) {
      assert.ok(existsSync(path.join(root, target)), `missing installed script: ${target}`);
    }
    const state = JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    assert.equal(state.profile, '001');
    const rerun = applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
    assert.equal(rerun.changed, 0);
  } finally {
    cleanup(root);
  }
});

test('upgrade from the side-by-side layout removes stock language copies and keeps edited ones', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
    const source = (relative) => readFileSync(path.join(productRoot, '.squad/heroes', relative), 'utf8');
    // The side-by-side prompts predate the custom layer bullet in the inputs section.
    const formerPrompt = (relative) => source(relative).replace(/^- (?:Projekt-Layer|Project layers): .*\n(?: {2}.*\n){2}/mu, '');
    const stock = {
      '.squad/001/profile.json': source('001/profile.json'),
      '.squad/001/agents/tony.de.md': source('001/agents/tony.de.md'),
      '.squad/agents/tony/charter.de.md': source('001/agents/tony.de.md'),
      '.squad/agents/tony/charter.en.md': source('001/agents/tony.en.md'),
      '.github/prompts/startwork.de.md': formerPrompt('prompts/startwork.de.md'),
      '.github/prompts/startreview.en.md': formerPrompt('prompts/startreview.en.md'),
    };
    for (const [target, content] of Object.entries(stock)) write(root, target, content);
    write(root, '.squad/agents/pepper/charter.de.md', `${source('001/agents/pepper.de.md')}local note\n`);
    write(root, '.github/prompts/BLUEPRINT.md', '# Local blueprint\n');

    const upgrade = buildInstallPlan(root, options, injected);
    assert.equal(upgrade.conflicts.length, 0);
    const retired = Object.fromEntries(upgrade.operations
      .filter(({ obsolete }) => obsolete?.kind === 'retired')
      .map(({ target, action }) => [target, action]));
    assert.deepEqual(retired, {
      ...Object.fromEntries(Object.keys(stock).map((target) => [target, 'remove'])),
      '.squad/agents/pepper/charter.de.md': 'noop',
      '.github/prompts/BLUEPRINT.md': 'noop',
    });
    const applied = applyPlan(root, upgrade, {}, injected);
    assert.equal(applied.removed.length, Object.keys(stock).length);
    for (const target of Object.keys(stock)) assert.equal(existsSync(path.join(root, target)), false, target);
    assert.equal(existsSync(path.join(root, '.squad/001')), false);
    assert.equal(existsSync(path.join(root, '.squad/agents/pepper/charter.de.md')), true);
    assert.equal(readFileSync(path.join(root, '.github/prompts/BLUEPRINT.md'), 'utf8'), '# Local blueprint\n');
    assert.ok(!upgrade.operations.some(({ target, mode }) => mode !== 'remove-obsolete' &&
      /BLUEPRINT|fixreviewcomments/u.test(target)));
    assert.equal(applyPlan(root, buildInstallPlan(root, options, injected), {}, injected).changed, 0);
  } finally {
    cleanup(root);
  }
});

const OBSOLETE_FILES = [
  'sync-squad-labels', 'squad-ci', 'squad-docs', 'squad-preview', 'squad-release',
  'squad-insider-release', 'squad-promote', 'squad-label-enforce', 'squad-triage',
  'squad-heartbeat', 'squad-issue-assign',
].map((name) => `.github/workflows/${name}.yml`);

function seedObsolete(root) {
  for (const file of OBSOLETE_FILES) write(root, file, `name: local ${file}\n`);
  write(root, '.github/workflows/squad-custom.yml', 'name: custom\n');
  write(root, '.github/workflows/nested/squad-ci.yml', 'name: nested\n');
  write(root, 'docs/squad-ci.yml', 'name: docs\n');
}

function capture(run) {
  const writes = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = (chunk) => {
    writes.push(String(chunk));
    return true;
  };
  try {
    run();
  } finally {
    process.stdout.write = originalWrite;
  }
  return writes.join('');
}

test('obsolete stock workflows are listed in the dry run, removed without a prompt and not touched again', () => {
  const root = fixture();
  try {
    seedObsolete(root);
    const plan = buildInstallPlan(root, options, injected);
    const removals = plan.operations.filter(({ mode }) => mode === 'remove-obsolete');
    assert.deepEqual(removals.map(({ target }) => target).sort(), [...OBSOLETE_FILES].sort());
    assert.ok(removals.every(({ action, obsolete }) => action === 'remove' && obsolete.state === 'modified'));
    assert.equal(plan.conflicts.length, 0);
    assert.ok(machinePlan(plan).some((entry) => entry.target === '.github/workflows/squad-triage.yml' &&
      entry.action === 'remove' && entry.obsolete.state === 'modified'));

    const dry = applyPlan(root, plan, { dryRun: true }, injected);
    assert.equal(dry.changed, 0);
    assert.ok(OBSOLETE_FILES.every((file) => existsSync(path.join(root, file))));
    const preview = capture(() => printPlan(plan, 'en', { dryRun: true }));
    assert.match(preview, /Dry run: would remove 11 obsolete Squad workflows and keep 0/u);
    for (const file of OBSOLETE_FILES) {
      assert.match(preview, new RegExp(`remove ${file.replaceAll('.', '\\.')} \\(modified, removed\\)`, 'u'));
    }

    const applied = applyPlan(root, plan, {}, injected);
    assert.equal(applied.removed.length, 11);
    assert.match(removedWorkflowLines(applied.removed, 'de')[0], /^Veralteten Squad-Workflow .+ entfernt \(geändert, entfernt\)\.$/u);
    assert.ok(OBSOLETE_FILES.every((file) => !existsSync(path.join(root, file))));
    for (const untouched of ['.github/workflows/squad-custom.yml', '.github/workflows/nested/squad-ci.yml', 'docs/squad-ci.yml']) {
      assert.ok(existsSync(path.join(root, untouched)), `${untouched} must stay`);
    }
    assert.ok(existsSync(path.join(root, '.github/workflows/heroes-ci.yml')));

    const rerun = buildInstallPlan(root, options, injected);
    assert.equal(rerun.operations.filter(({ mode }) => mode === 'remove-obsolete').length, 0);
    assert.equal(applyPlan(root, rerun, {}, injected).changed, 0);
  } finally {
    cleanup(root);
  }
});

test('obsolete workflow removal honours keep, cancel, per-file keep and the Copilot roster', () => {
  const root = fixture();
  try {
    seedObsolete(root);
    const keep = buildInstallPlan(root, { ...options, conflictPolicy: 'keep' }, injected);
    const kept = keep.operations.filter(({ mode }) => mode === 'remove-obsolete');
    assert.equal(kept.length, 11);
    assert.ok(kept.every(({ action, obsolete }) => action === 'noop' && obsolete.retained === 'policy'));
    const preview = capture(() => printPlan(keep, 'en', { dryRun: true }));
    assert.match(preview, /keep \.github\/workflows\/squad-ci\.yml \(kept by --conflict-policy keep\)/u);
    assert.equal(applyPlan(root, keep, {}, injected).removed.length, 0);
    assert.ok(OBSOLETE_FILES.every((file) => existsSync(path.join(root, file))));

    assert.throws(
      () => buildInstallPlan(root, { ...options, conflictPolicy: 'cancel' }, injected),
      /obsolete Squad workflow/u
    );
    assert.throws(
      () => buildInstallPlan(root, { ...options, conflictChoice: 'abort' }, injected),
      /obsolete Squad workflow/u
    );

    const perFile = buildInstallPlan(root, {
      ...options,
      decisions: { '.github/workflows/squad-ci.yml': 'keep' },
    }, injected);
    assert.deepEqual(
      perFile.operations.filter(({ obsolete }) => obsolete?.retained).map(({ target, obsolete }) => [target, obsolete.retained]),
      [['.github/workflows/squad-ci.yml', 'decision']]
    );

    write(root, '.squad/team.md', '| Name | Role |\n| --- | --- |\n| @copilot | Coding Agent |\n');
    const copilot = buildInstallPlan(root, options, injected);
    const retained = copilot.operations.filter(({ obsolete }) => obsolete?.retained);
    assert.deepEqual(retained.map(({ target, obsolete }) => [target, obsolete.retained]),
      [['.github/workflows/squad-issue-assign.yml', 'copilot']]);
    assert.ok(copilot.operations.filter(({ action }) => action === 'remove').length === 10);
  } finally {
    cleanup(root);
  }
});

test('obsolete workflow state compares against known stock content and fails closed on symlinks', () => {
  const root = fixture();
  const product = fixture();
  try {
    const stock = 'name: stock\n';
    write(product, '.squad/heroes/obsolete-workflows.json', JSON.stringify({
      schemaVersion: 1,
      directory: '.github/workflows',
      workflows: [
        { file: 'squad-ci.yml', stock: [sha256(stock)] },
        { file: 'squad-docs.yml', stock: [sha256(stock)] },
      ],
    }));
    write(root, '.github/workflows/squad-ci.yml', stock);
    write(root, '.github/workflows/squad-docs.yml', 'name: edited\n');
    const states = obsoleteWorkflowOperations(root, product).map(({ target, obsolete }) => [target, obsolete.state]);
    assert.deepEqual(states, [
      ['.github/workflows/squad-ci.yml', 'stock'],
      ['.github/workflows/squad-docs.yml', 'modified'],
    ]);
    rmSync(path.join(root, '.github/workflows/squad-ci.yml'));
    write(root, 'elsewhere.yml', stock);
    symlinkSync(path.join(root, 'elsewhere.yml'), path.join(root, '.github/workflows/squad-ci.yml'));
    assert.throws(() => obsoleteWorkflowOperations(root, product), /symlink/iu);
  } finally {
    cleanup(root);
    cleanup(product);
  }
});

test('conflicting local team blocks installation before its first write', () => {
  const root = fixture();
  try {
    write(root, '.squad/team.md', 'local roster\n');
    const plan = buildInstallPlan(root, options, injected);
    assert.ok(plan.conflicts.some((entry) => entry.target === '.squad/team.md'));
    assert.throws(() => applyPlan(root, plan, {}, injected), /unresolved conflicts.*--decisions/u);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
  } finally {
    cleanup(root);
  }
});

test('interactive picker resolves fresh markerless team and routing, then safely replans Project #3', async () => {
  const root = fixture();
  try {
    const originalTeam = '# Local Squad team\r\nAlice owns this roster.\r\n';
    const originalRouting = '# Local routing\nKeep this exact routing preface.\n';
    write(root, '.squad/team.md', originalTeam);
    write(root, '.squad/routing.md', originalRouting);
    const projectCalls = [];
    const boardInjected = {
      spawn(command, args) {
        if (args[0] === 'auth') return commandResult("- Token scopes: 'repo', 'project'\n");
        if (args[0] === 'api' && args[1] === 'user') return commandResult('octocat\n');
        if (args[0] === 'api' && args[1].startsWith('repos/')) {
          return commandResult('{"pull":true,"push":true,"admin":false}\n');
        }
        if (args[0] === 'project' && args[1] === 'list') {
          return commandResult('{"projects":[{"number":3,"title":"Heroes","owner":{"type":"User"}}]}\n');
        }
        if (args[0] === 'project' && args[1] === 'field-list') return commandResult(exactStatusFields);
        if (args[0] === 'project' && args[1] === 'view') {
          return commandResult('{"number":3,"title":"Heroes"}\n');
        }
        if (args[0] === 'project' && args[1] === 'field-list') {
          return commandResult('{"fields":[{"id":"F3","name":"Status","options":[{"id":"O1","name":"Ready"},{"id":"O2","name":"Done"}]}]}\n');
        }
        if (args[0] === 'api' && args[1] === 'graphql') {
          projectCalls.push([command, ...args]);
          const query = args.find((arg) => arg.startsWith('query=')) ?? args[2] ?? '';
          if (query.includes('repositoryOwner(login:')) {
            return commandResult('{"data":{"repositoryOwner":{"id":"O1","login":"owner","__typename":"User","isViewer":true}}}\n');
          }
          if (query.includes('repository(owner:')) {
            return commandResult('{"data":{"repository":{"id":"R1"}}}\n');
          }
          if (query.includes('repositories(first:100)')) {
            return commandResult('{"data":{"node":{"repositories":{"nodes":[{"id":"R1"}]}}}}\n');
          }
          return commandResult('{"data":{"user":{"projectV2":{"id":"P3","number":3,"viewerCanUpdate":true}}}}\n');
        }
        return commandResult();
      },
    };
    const boardOptions = {
      ...options,
      boardSync: true,
      board: {
        owner: 'owner',
        number: 3,
      },
    };
    const first = buildInstallPlan(root, boardOptions, boardInjected);
    assert.deepEqual(first.conflicts.map(({ target }) => target), [
      '.squad/team.md',
      '.squad/routing.md',
    ]);
    assert.ok(first.conflicts.every(({ recommendation }) => recommendation === 'merge'));
    assert.ok(first.operations.some(({ target, externalAction, actionDetails }) =>
      target === 'github-project:owner/#3' &&
      externalAction === 'configure-project-schema' &&
      actionDetails.number === 3
    ));

    const selected = [];
    const output = { write: (chunk) => {
      selected.push(String(chunk));
      return true;
    } };
    let questions = 0;
    const decisions = await resolveConflictDecisions(first, async (label, choices, current) => {
      questions += 1;
      selected.push(`${label}:${choices.join(',')}:${current}`);
      return current;
    }, { language: 'en', output });
    assert.deepEqual(decisions, {
      '.squad/team.md': 'merge',
      '.squad/routing.md': 'merge',
    });
    assert.equal(questions, 1);
    const shown = selected.join('\n');
    assert.match(shown, /2 existing files differ/u);
    assert.match(shown, /\.squad\/team\.md — Heroes section not in the file yet/u);
    assert.match(shown, /\.squad\/routing\.md — /u);
    assert.match(shown, /How should all 2 conflicting files be handled\?/u);
    assert.match(shown, /Decided for all 2 conflicting files: merge/u);
    assert.ok(shown.includes('history.md'));

    const resolved = buildInstallPlan(
      root,
      { ...boardOptions, decisions },
      boardInjected
    );
    assert.equal(resolved.conflicts.length, 0);
    assert.deepEqual(resolved.config.recovery.decisions, decisions);
    assert.equal(applyPlan(root, resolved, { dryRun: true }, boardInjected).changed, 0);
    assert.equal(readFileSync(path.join(root, '.squad/team.md'), 'utf8'), originalTeam);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
    assert.equal(projectCalls.some((call) => call.join(' ').match(/\b(link|mutation)\b/u) && !call.join(' ').includes('repositories(first:100)')), false);

    applyPlan(root, resolved, {}, boardInjected);
    const installedTeam = readFileSync(path.join(root, '.squad/team.md'), 'utf8');
    const installedRouting = readFileSync(path.join(root, '.squad/routing.md'), 'utf8');
    assert.ok(installedTeam.startsWith(originalTeam));
    assert.ok(installedRouting.startsWith(originalRouting));
    assert.match(installedTeam, /<!-- squad-heroes:team:begin/u);
    assert.match(installedRouting, /<!-- squad-heroes:routing:begin/u);
    const state = JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    assert.equal(state.extensions['board-sync'].number, 3);
    assert.deepEqual(state.recovery.decisions, decisions);
  } finally {
    cleanup(root);
  }
});

test('one global conflict decision applies to all files with whole-file replacement under merge', async () => {
  const conflict = (target, mode, options) => ({
    target, mode, section: mode === 'managed-section' ? 'team' : undefined, action: 'conflict',
    before: 'lokaler Inhalt\n', base: '', incoming: 'x\n', options, recommendation: 'merge',
  });
  const plan = () => ({
    config: { recovery: {} },
    conflicts: [
      conflict('.squad/team.md', 'managed-section', ['use', 'keep', 'merge', 'abort']),
      conflict('.github/workflows/a.yml', 'whole-file', ['use', 'keep', 'abort']),
    ],
  });
  const run = async (language, pick) => {
    const output = [];
    let questions = 0;
    const decisions = await resolveConflictDecisions(plan(), async (_label, choices, current) => {
      questions += 1;
      const target = pick(choices, current);
      if (target === 'details') return choices.at(-1);
      return target;
    }, { language, output: { write: (chunk) => output.push(String(chunk)) } });
    return { decisions, output: output.join(''), questions };
  };
  const merge = await run('de', (_c, current) => current);
  assert.deepEqual(merge.decisions, { '.squad/team.md': 'merge', '.github/workflows/a.yml': 'use' });
  assert.equal(merge.questions, 1);
  assert.match(merge.output, /2 vorhandene Dateien weichen/u);
  assert.match(merge.output, /\.github\/workflows\/a\.yml — Heroes-eigene Datei weicht ab/u);
  assert.match(merge.output, /history\.md der Agenten wird nur ergänzt/u);
  assert.match(merge.output, /Für alle 2 Konfliktdateien entschieden/u);
  const use = await run('en', (choices) => choices[1]);
  assert.deepEqual(use.decisions, { '.squad/team.md': 'use', '.github/workflows/a.yml': 'use' });
  const abort = await run('en', (choices) => choices[3]);
  assert.deepEqual(abort.decisions, { '.squad/team.md': 'abort', '.github/workflows/a.yml': 'abort' });
  const details = await run('en', (() => { let n = 0; return (choices, current) => (n++ === 0 ? 'details' : current); })());
  assert.equal(details.questions, 2);
  assert.match(details.output, /Details \/ diff summary|diff/iu);
});

test('the global conflict choice is recorded for decisions outside the conflict list', async () => {
  const plan = {
    config: { recovery: {} },
    conflicts: [{ target: 'a.md', mode: 'whole-file', action: 'conflict', options: ['use', 'keep', 'abort'], before: '', base: '', incoming: '' }],
  };
  const sink = { write: () => true };
  const flagged = {};
  await resolveConflictDecisions(plan, async () => 'unused', { policy: 'cancel', output: sink, record: flagged });
  assert.equal(flagged.choice, 'abort');
  const picked = {};
  await resolveConflictDecisions(plan, async (_label, choices) => choices[2], { output: sink, record: picked });
  assert.equal(picked.choice, 'keep');
});

test('full dry-run conflict output stays in exactly one installer language', async () => {
  const forbidden = {
    de: [
      'Files to add', 'Existing files to merge', 'Recommended', 'No files changed',
      'In .squad/team.md, no managed', 'I want', 'Selected ', 'Resolved ', 'Apply:',
      'Enable optional Project board sync', 'Review baseline commit',
    ],
    en: [
      'Dateien zum Hinzufügen', 'Vorhandene Dateien zum Zusammenführen',
      'Empfohlen', 'keine Änderungen', 'Entschieden', 'Zusammenführen',
      'Review-Baseline', 'aktivieren',
    ],
  };
  for (const language of ['de', 'en']) {
    const root = fixture();
    try {
      write(root, '.squad/team.md', 'local roster\n');
      write(root, '.squad/routing.md', 'local routing\n');
      const localizedPlan = buildInstallPlan(root, { ...options, language }, injected);
      const chunks = [];
      const originalWrite = process.stdout.write;
      process.stdout.write = (chunk) => {
        chunks.push(String(chunk));
        return true;
      };
      try {
        printPlan(localizedPlan, language, { dryRun: true });
      } finally {
        process.stdout.write = originalWrite;
      }
      const decisions = await resolveConflictDecisions(localizedPlan, async (_label, choices, current) => current, {
        language,
        output: { write: (chunk) => chunks.push(String(chunk)) },
      });
      const output = chunks.join('');
      for (const fragment of forbidden[language]) assert.ok(!output.includes(fragment), fragment);
      assert.ok(output.length < 5000);
      assert.ok((output.match(/\.squad\/agents\/.*charter/gmu) ?? []).length <= 3);
      const resolvedPlan = buildInstallPlan(root, { ...options, language, decisions }, injected);
      assert.equal(applyPlan(root, resolvedPlan, { dryRun: true }, injected).changed, 0);
      assert.doesNotThrow(() => machinePlan(localizedPlan));
    } finally {
      cleanup(root);
    }
  }
});

test('unsupported version changed between plan and write aborts before mutation', () => {
  const root = fixture();
  try {
    const plan = buildInstallPlan(root, options, injected);
    write(root, '.github/agents/squad.agent.md', '<!-- version: 0.13.1 -->\n');
    assert.throws(() => applyPlan(root, plan, {}, injected), /Nothing was changed/);
    assert.equal(existsSync(path.join(root, '.squad/heroes.json')), false);
  } finally {
    cleanup(root);
  }
});

test('profile identity is immutable on update', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
    assert.throws(() => buildInstallPlan(root, { ...options, profile: 'other' }, injected), /immutable/);
  } finally {
    cleanup(root);
  }
});

test('confirmed deployment branch update changes workflow and state as one visible plan', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
    const changed = { ...options, branches: ['main', 'int'] };
    const unapproved = buildInstallPlan(root, changed, injected);
    assert.ok(unapproved.conflicts.some(({ target }) => target === '.squad/heroes.json'));
    assert.throws(() => applyPlan(root, unapproved, {}, injected), /unresolved conflicts/);

    const decisionFile = path.join(root, 'decisions.json');
    write(root, 'decisions.json', JSON.stringify({
      '.squad/heroes.json': 'use',
      '.github/workflows/heroes-ci.yml': 'use',
      '.github/workflows/heroes-update-badges.yml': 'use',
    }));
    const approved = buildInstallPlan(root, { ...changed, decisionFile }, injected);
    applyPlan(root, approved, {}, injected);
    const state = JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    assert.deepEqual(state.deploymentBranches, ['main', 'int']);
    assert.match(readFileSync(path.join(root, '.github/workflows/heroes-ci.yml'), 'utf8'), /"main","int"/);
    assert.equal(applyPlan(root, buildInstallPlan(root, { ...changed, decisionFile }, injected), {}, injected).changed, 0);
  } finally {
    cleanup(root);
  }
});

test('unchanged managed baselines update without conflict while local drift fails closed', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
    const oldConfig = JSON.parse(readFileSync(path.join(root, '.squad/heroes.json'), 'utf8'));
    assert.ok(Object.keys(oldConfig.recovery.targets).length > 30);
    const same = buildInstallPlan(root, options, injected);
    assert.equal(same.conflicts.length, 0);

    const team = path.join(root, '.squad/team.md');
    write(root, '.squad/team.md', readFileSync(team, 'utf8').replace(
      '<!-- squad-heroes:team:end -->',
      'local managed drift\n<!-- squad-heroes:team:end -->'
    ));
    const drift = buildInstallPlan(root, options, injected);
    const conflict = drift.conflicts.find(({ target }) => target === '.squad/team.md');
    assert.ok(conflict);
    assert.deepEqual(conflict.options, ['use', 'keep', 'merge', 'abort']);
    assert.throws(() => applyPlan(root, drift, {}, injected), /unresolved conflicts/);
  } finally {
    cleanup(root);
  }
});

test('prompt custom layers are seeded once in the configured language and survive reinstall under every conflict policy', () => {
  const flows = ['common', 'startreqeng', 'startwork', 'startreview'];
  for (const language of ['de', 'en']) {
    const root = fixture();
    const languageOptions = { ...options, language };
    try {
      applyPlan(root, buildInstallPlan(root, languageOptions, injected), {}, injected);
      for (const flow of flows) {
        const target = `.github/prompts/${flow}.custom.md`;
        assert.equal(readFileSync(path.join(root, target), 'utf8'),
          readFileSync(path.join(productRoot, `.squad/heroes/companion/custom-prompts/${flow}.${language}.md`), 'utf8'), target);
      }
      for (const legacy of ['.github/prompts/addon.config.json', '.github/prompts/addon-layers']) {
        assert.equal(existsSync(path.join(root, legacy)), false, legacy);
      }
      const layerTarget = '.github/prompts/startwork.custom.md';
      const missingTarget = '.github/prompts/startreview.custom.md';
      const localLayer = '# Consumer rules\nAlways run the project linter.\n';
      write(root, layerTarget, localLayer);
      rmSync(path.join(root, missingTarget));
      for (const policy of ['heroes', 'merge']) {
        const decisions = { [layerTarget]: policy === 'heroes' ? 'use' : 'merge' };
        const plan = buildInstallPlan(root, { ...languageOptions, conflictPolicy: policy, decisions }, injected);
        assert.equal(plan.conflicts.length, 0);
        applyPlan(root, plan, {}, injected);
        assert.equal(readFileSync(path.join(root, layerTarget), 'utf8'), localLayer);
        assert.ok(existsSync(path.join(root, missingTarget)), 'missing custom layer is recreated');
      }
      assert.equal(applyPlan(root, buildInstallPlan(root, languageOptions, injected), {}, injected).changed, 0);
    } finally {
      cleanup(root);
    }
  }
});

test('upgrade from addon layers removes stock copies, keeps edited ones with a move note and seeds the custom layers', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
    for (const flow of ['common', 'startreqeng', 'startwork', 'startreview']) rmSync(path.join(root, `.github/prompts/${flow}.custom.md`));
    // Byte-identical copies of what the former layout seeded.
    write(root, '.github/prompts/addon.config.json', [
      '{',
      '  "schemaVersion": 1,',
      '  "flows": {',
      '    "reqeng": [".github/prompts/addon-layers/common.md", ".github/prompts/addon-layers/startreqeng.md"],',
      '    "work": [".github/prompts/addon-layers/common.md", ".github/prompts/addon-layers/startwork.md"],',
      '    "review": [".github/prompts/addon-layers/common.md", ".github/prompts/addon-layers/startreview.md"]',
      '  }',
      '}', '',
    ].join('\n'));
    write(root, '.github/prompts/addon-layers/common.md', [
      '# Projekt-Overlay', '',
      'Projektspezifische Hinweise gehören hierher. Die harten Gates der Basis bleiben',
      'unverändert, hier nie Zugangsdaten ablegen und jede geladene Datei explizit in',
      '`addon.config.json` eintragen.', '',
    ].join('\n'));
    write(root, '.github/prompts/addon-layers/startreqeng.md', '# ReqEng overlay\n\nProject-specific terminology and owners belong here as additive guidance.\n');
    write(root, '.github/prompts/addon-layers/startwork.md', '# Work overlay\nRun the project linter.\n');

    const upgrade = buildInstallPlan(root, options, injected);
    assert.equal(upgrade.conflicts.length, 0);
    const retired = Object.fromEntries(upgrade.operations
      .filter(({ obsolete }) => obsolete?.kind === 'retired')
      .map(({ target, action }) => [target, action]));
    assert.deepEqual(retired, {
      '.github/prompts/addon.config.json': 'remove',
      '.github/prompts/addon-layers/common.md': 'remove',
      '.github/prompts/addon-layers/startreqeng.md': 'remove',
      '.github/prompts/addon-layers/startwork.md': 'noop',
    });
    for (const language of ['de', 'en']) {
      const printed = capture(() => printPlan(upgrade, language, { dryRun: true }));
      assert.ok(printed.includes(translate(language, 'plan_retired_move', {
        target: '.github/prompts/addon-layers/startwork.md',
        moveTo: '.github/prompts/startwork.custom.md',
      }).text), language);
    }
    applyPlan(root, upgrade, {}, injected);
    for (const flow of ['common', 'startreqeng', 'startwork', 'startreview']) {
      assert.ok(existsSync(path.join(root, `.github/prompts/${flow}.custom.md`)), flow);
    }
    assert.equal(existsSync(path.join(root, '.github/prompts/addon.config.json')), false);
    assert.deepEqual(readdirSync(path.join(root, '.github/prompts/addon-layers')), ['startwork.md']);
    assert.equal(applyPlan(root, buildInstallPlan(root, options, injected), {}, injected).changed, 0);
  } finally {
    cleanup(root);
  }
});

test('an edited addon.config.json and project-own files in addon-layers/ get layer-specific notes', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
    const config = '.github/prompts/addon.config.json';
    write(root, config, '{ "schemaVersion": 1, "flows": { "work": [".github/prompts/addon-layers/glossary.md"] } }\n');
    write(root, '.github/prompts/addon-layers/glossary.md', '# Glossary\nUse the project terms.\n');
    write(root, '.github/prompts/addon-layers/common.md', [
      '# Projekt-Overlay', '',
      'Projektspezifische Hinweise gehören hierher. Die harten Gates der Basis bleiben',
      'unverändert, hier nie Zugangsdaten ablegen und jede geladene Datei explizit in',
      '`addon.config.json` eintragen.', '',
    ].join('\n'));

    const upgrade = buildInstallPlan(root, options, injected);
    assert.equal(upgrade.operations.find(({ target }) => target === config).action, 'noop');
    assert.deepEqual(upgrade.legacyLayerFiles, ['.github/prompts/addon-layers/glossary.md']);
    for (const language of ['de', 'en']) {
      const printed = capture(() => printPlan(upgrade, language, { dryRun: true }));
      assert.ok(printed.includes(translate(language, 'plan_retired_layer_config', { target: config }).text), language);
      assert.ok(!printed.includes(translate(language, 'plan_retired_move', { target: config, moveTo: '.github/prompts/common.custom.md' }).text), language);
      assert.ok(printed.includes(translate(language, 'plan_legacy_layer_dir', {
        directory: '.github/prompts/addon-layers/',
        paths: '.github/prompts/addon-layers/glossary.md',
      }).text), language);
    }
    applyPlan(root, upgrade, {}, injected);
    assert.deepEqual(readdirSync(path.join(root, '.github/prompts/addon-layers')), ['glossary.md']);
    rmSync(path.join(root, '.github/prompts/addon-layers/glossary.md'));
    assert.deepEqual(buildInstallPlan(root, options, injected).legacyLayerFiles, []);
  } finally {
    cleanup(root);
  }
});

test('agent customizing layers are seeded once and survive charter upgrades', () => {
  const root = fixture();
  try {
    const agents = ['tony', 'pepper', 'bruce', 'clint', 'maria', 'natasha', 'nick'];
    applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
    for (const agent of agents) {
      const layer = readFileSync(path.join(root, `.squad/agents/${agent}/customizing.md`), 'utf8');
      assert.ok(readFileSync(path.join(root, `.squad/agents/${agent}/charter.md`), 'utf8').includes(`.squad/agents/${agent}/customizing.md`));
      assert.match(layer, /^# /u, agent);
    }
    const localLayer = '# Bruce project layer\nDatabase: none.\n';
    write(root, '.squad/agents/bruce/customizing.md', localLayer);
    rmSync(path.join(root, '.squad/agents/nick/customizing.md'));

    for (const policy of ['heroes', 'merge']) {
      const plan = buildInstallPlan(root, { ...options, conflictPolicy: policy }, injected);
      assert.equal(plan.conflicts.length, 0);
      applyPlan(root, plan, {}, injected);
      assert.equal(readFileSync(path.join(root, '.squad/agents/bruce/customizing.md'), 'utf8'), localLayer);
      assert.ok(existsSync(path.join(root, '.squad/agents/nick/customizing.md')), 'missing agent layer is recreated');
    }
    assert.equal(applyPlan(root, buildInstallPlan(root, options, injected), {}, injected).changed, 0);
  } finally {
    cleanup(root);
  }
});

test('copilot-instructions.custom.md is seeded once and the managed section tells Copilot to read it', () => {
  const layerTarget = '.github/copilot-instructions.custom.md';
  for (const language of ['de', 'en']) {
    const root = fixture();
    const languageOptions = { ...options, language };
    try {
      applyPlan(root, buildInstallPlan(root, languageOptions, injected), {}, injected);
      const seeded = readFileSync(path.join(root, layerTarget), 'utf8');
      assert.equal(seeded, readFileSync(path.join(productRoot, `.squad/heroes/companion/copilot-instructions.custom.${language}.md`), 'utf8'));
      assert.match(seeded, /^# /u, language);
      assert.equal(existsSync(path.join(root, '.github/instructions')), false, language);
      const instructions = readFileSync(path.join(root, '.github/copilot-instructions.md'), 'utf8');
      const firstRule = instructions.split('\n').find((line) => line.startsWith('- '));
      assert.ok(firstRule.includes(`\`${layerTarget}\``), language);

      const localLayer = '# Project rules\nRun the project linter.\n';
      write(root, layerTarget, localLayer);
      for (const policy of ['heroes', 'merge']) {
        const plan = buildInstallPlan(root, { ...languageOptions, conflictPolicy: policy }, injected);
        assert.equal(plan.conflicts.length, 0);
        applyPlan(root, plan, {}, injected);
        assert.equal(readFileSync(path.join(root, layerTarget), 'utf8'), localLayer, policy);
      }
      rmSync(path.join(root, layerTarget));
      applyPlan(root, buildInstallPlan(root, languageOptions, injected), {}, injected);
      assert.equal(readFileSync(path.join(root, layerTarget), 'utf8'), seeded, 'deleted layer is recreated');
      assert.equal(applyPlan(root, buildInstallPlan(root, languageOptions, injected), {}, injected).changed, 0);
    } finally {
      cleanup(root);
    }
  }
});

test('upgrade removes the stock .github/instructions layer and its empty folder, and keeps an edited one with a move note', () => {
  const legacy = '.github/instructions/customizing.instructions.md';
  // Byte-identical copy of what the former layout seeded for English.
  const stock = [
    '---', 'applyTo: "**"', '---',
    '# Copilot instructions — project customizing layer', '',
    'Owned by the project. The installer creates this file only when it is missing',
    'and never overwrites it. Copilot loads it automatically in addition to',
    '`.github/copilot-instructions.md`. It supplements the Heroes section there,',
    'but never weakens its rules or gates. Never store credentials.', '',
    '## Project context', '', '<!-- Example: Purpose of the project, domain, main components -->', '',
    '## Build, test and lint', '', '<!-- Example: Commands for build, unit tests, linters; local environment prerequisites -->', '',
    '## Code conventions', '', '<!-- Example: Directory layout, naming conventions, preferred libraries -->', '',
    '## Documentation and language', '', '<!-- Example: Language of docs and comments, authoritative documents -->', '',
    '## Additional rules', '', '<!-- Example: Security or operational rules that apply to every task -->', '',
  ].join('\n');
  for (const edited of [false, true]) {
    const root = fixture();
    try {
      applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
      write(root, legacy, edited ? `${stock}Use pnpm.\n` : stock);
      const upgrade = buildInstallPlan(root, options, injected);
      assert.equal(upgrade.conflicts.length, 0);
      const operation = upgrade.operations.find(({ target }) => target === legacy);
      assert.equal(operation.action, edited ? 'noop' : 'remove');
      const printed = capture(() => printPlan(upgrade, 'de', { dryRun: true }));
      const note = translate('de', 'plan_retired_move', { target: legacy, moveTo: '.github/copilot-instructions.custom.md' }).text;
      assert.equal(printed.includes(note), edited);
      applyPlan(root, upgrade, {}, injected);
      assert.equal(existsSync(path.join(root, legacy)), edited);
      assert.equal(existsSync(path.join(root, '.github/instructions')), edited);
      assert.ok(existsSync(path.join(root, '.github/copilot-instructions.custom.md')));
      assert.equal(applyPlan(root, buildInstallPlan(root, options, injected), {}, injected).changed, 0);
    } finally {
      cleanup(root);
    }
  }
});

test('every language-selected text target installs in the configured language only', () => {
  const catalog = parseJsonFile(path.join(productRoot, '.squad/heroes/companion-targets.json'));
  const selected = catalog.targets.filter(({ source, extension }) => source.includes('{{language}}') && !extension);
  const sourceLines = (source, language) => new Set(readFileSync(path.join(productRoot, source.replaceAll('{{language}}', language)), 'utf8')
    .split('\n').filter((line) => line.trim() && !line.includes('{{')));
  const installed = {};
  for (const language of ['de', 'en']) {
    const root = fixture();
    try {
      applyPlan(root, buildInstallPlan(root, { ...options, language }, injected), {}, injected);
      const read = (target) => readFileSync(path.join(root, target), 'utf8');
      installed[language] = Object.fromEntries(selected.map(({ target }) => [target, new Set(read(target).split('\n'))]));
      assert.ok(read('.squad/agents/tony/history.md').includes(translate(language, 'history_installed').text), language);
      assert.match(read('.github/workflows/heroes-pr-target-guard.yml'), new RegExp(`HEROES_LANGUAGE: '${language}'`, 'u'));
    } finally {
      cleanup(root);
    }
  }
  for (const { id, source, target } of selected) {
    const lines = { de: sourceLines(source, 'de'), en: sourceLines(source, 'en') };
    for (const [language, other] of [['de', 'en'], ['en', 'de']]) {
      const own = [...lines[language]].filter((line) => !lines[other].has(line));
      const foreign = [...lines[other]].filter((line) => !lines[language].has(line));
      assert.ok(own.length > 0, `${id}: ${language} source has no language-specific line`);
      assert.ok(own.every((line) => installed[language][target].has(line)), `${id} (${language}) misses ${language} content`);
      assert.ok(!foreign.some((line) => installed[language][target].has(line)), `${id} (${language}) contains ${other} content`);
    }
  }
});

test('switching the language updates Heroes-owned text but never a seeded consumer layer', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, { ...options, language: 'en' }, injected), {}, injected);
    const layer = '.github/prompts/common.custom.md';
    const seeded = readFileSync(path.join(root, layer), 'utf8');
    const german = { ...options, language: 'de' };
    assert.deepEqual(buildInstallPlan(root, german, injected).conflicts.map(({ target }) => target), ['.squad/heroes.json']);
    const plan = buildInstallPlan(root, { ...german, decisions: { '.squad/heroes.json': 'use' } }, injected);
    assert.equal(plan.conflicts.length, 0);
    assert.equal(plan.operations.find(({ target }) => target === layer).seedUpdate, true);
    applyPlan(root, plan, {}, injected);
    const read = (target) => readFileSync(path.join(root, target), 'utf8');
    assert.equal(read(layer), seeded);
    assert.match(read('.squad/routing.md'), /^\| Architektur und Reviews \| Tony \|$/mu);
    assert.match(read('.github/ISSUE_TEMPLATE/standard.yaml'), /^ {6}label: Akzeptanzkriterien$/mu);
    assert.match(read('.github/PR_REQUIREMENTS.md'), /^# Anforderungen an Pull Requests$/mu);
    const source = (relative) => readFileSync(path.join(productRoot, '.squad/heroes', relative), 'utf8');
    assert.equal(read('.squad/agents/tony/charter.md'), source('001/agents/tony.de.md'));
    assert.equal(read('.github/prompts/startwork.prompt.md'), source('prompts/startwork.de.md'));
    assert.equal(existsSync(path.join(root, '.squad/agents/tony/charter.en.md')), false);
  } finally {
    cleanup(root);
  }
});

test('a changed Heroes seed and a former whole-file baseline produce a notice, never an overwrite', () => {
  const root = fixture();
  try {
    const layerTarget = '.github/prompts/common.custom.md';
    applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
    const localLayer = '# Consumer overlay\n';
    write(root, layerTarget, localLayer);
    const statePath = path.join(root, '.squad/heroes.json');
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    state.recovery.targets[layerTarget] = sha256('# Former whole-file seed\n');
    state.recovery.decisions = { [layerTarget]: 'use' };
    write(root, '.squad/heroes.json', `${JSON.stringify(state, null, 2)}\n`);

    const plan = buildInstallPlan(root, options, injected);
    const operation = plan.operations.find(({ target }) => target === layerTarget);
    assert.equal(operation.action, 'noop');
    assert.equal(operation.seedUpdate, true);
    assert.ok(machinePlan(plan).some(({ target, seedUpdate }) => target === layerTarget && seedUpdate));
    const printed = capture(() => printPlan(plan, 'en', { dryRun: true }));
    assert.match(printed, new RegExp(`Kept local consumer files.*${layerTarget.replaceAll('.', '\\.')}`, 'u'));

    applyPlan(root, plan, {}, injected);
    assert.equal(readFileSync(path.join(root, layerTarget), 'utf8'), localLayer);
    const rerun = buildInstallPlan(root, options, injected);
    assert.equal(rerun.operations.find(({ target }) => target === layerTarget).seedUpdate, undefined);
  } finally {
    cleanup(root);
  }
});

test('marker files keep all consumer content outside the Heroes block under every policy', async () => {
  for (const policy of ['heroes', 'merge']) {
    const root = fixture();
    try {
      const readme = '# Consumer project\n\nProject description.\n\n## Status\n\nStable.\n';
      const local = {
        '.squad/team.md': '# Squad Team\n\nProject context that must survive.\n',
        '.squad/routing.md': '# Routing\n\n| Work | Agent |\n| --- | --- |\n| docs | maria |\n',
        '.github/copilot-instructions.md': '# Project instructions\n\nUse the project linter.\n',
        '.squad/agents/pepper/charter.md': '# Pepper\n\nLong project-specific story template.\n',
      };
      write(root, 'README.md', readme);
      for (const [target, content] of Object.entries(local)) write(root, target, content);

      const first = buildInstallPlan(root, options, injected);
      for (const target of ['README.md', ...Object.keys(local)]) {
        assert.ok(first.conflicts.some((entry) => entry.target === target), `expected conflict: ${target}`);
      }
      const decisions = await resolveConflictDecisions(first, null, { policy, output: new PassThrough() });
      applyPlan(root, buildInstallPlan(root, { ...options, decisions }, injected), {}, injected);

      const installedReadme = readFileSync(path.join(root, 'README.md'), 'utf8');
      const badges = readFileSync(path.join(productRoot, '.squad/heroes/companion/readme-badges.en.md'), 'utf8');
      assert.equal(installedReadme, `# Consumer project\n\n${badges}\nProject description.\n\n## Status\n\nStable.\n`);
      for (const [target, content] of Object.entries(local)) {
        const installed = readFileSync(path.join(root, target), 'utf8');
        assert.ok(installed.startsWith(content), `local content lost in ${target} (${policy})`);
        assert.match(installed.slice(content.length), /^<!-- squad-heroes:[^ ]+:begin/u);
      }

      const rerun = buildInstallPlan(root, options, injected);
      assert.equal(rerun.conflicts.length, 0);
      assert.equal(applyPlan(root, rerun, {}, injected).changed, 0);
    } finally {
      cleanup(root);
    }
  }
});

test('updating a README with markers replaces only the Heroes block and keeps surrounding edits', () => {
  const root = fixture();
  try {
    applyPlan(root, buildInstallPlan(root, options, injected), {}, injected);
    const readme = path.join(root, 'README.md');
    const edited = `# Consumer header\n\n${readFileSync(readme, 'utf8')}\n## Consumer appendix\n`;
    write(root, 'README.md', edited.replace('The badge region', 'Locally edited badge region'));
    const plan = buildInstallPlan(root, { ...options, decisions: { 'README.md': 'use' } }, injected);
    assert.ok(plan.conflicts.length === 0);
    applyPlan(root, plan, {}, injected);
    assert.equal(readFileSync(readme, 'utf8'), edited);
  } finally {
    cleanup(root);
  }
});
