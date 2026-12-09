import test from 'node:test';
import assert from 'node:assert/strict';

const preflight = await import(new URL('../.squad/heroes/companion/scripts/heroes-flow-preflight.mjs', import.meta.url).href);
const shared = await import(new URL('../.squad/heroes/companion/scripts/flow-shared.mjs', import.meta.url).href);

const {
  MULTILINE_BINDING, collectPreflight, configureCopilotMouse, configureMultiline, copilotConfigFile, parseJsonc,
  runFlowPreflight, vscodeKeybindingsPath,
} = preflight;

const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
const fails = (status = 1) => ({ status, stdout: '', stderr: 'failed' });
const spawnError = (code) => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error(code), { code }) });
const fsError = (code) => Object.assign(new Error(code), { code });

const HOME = '/home/u';
const MAIN = '/work/app';
const COPILOT_CONFIG = `${HOME}/.copilot/config.json`;
const SIGNED_IN = `// managed by the CLI\n{ "lastLoggedInUser": { "host": "https://github.com", "login": "me" }, "loggedInUsers": [{ "host": "https://github.com", "login": "me" }], }`;
const VSCODE_USER = `${HOME}/.config/Code/User`;
const KEYBINDINGS = `${VSCODE_USER}/keybindings.json`;
const MOUSE_HELP = 'Configuration Settings:\n\n  `beep`: whether to beep\n\n  `mouse`: whether to enable mouse support in alt screen mode; defaults to `true`.\n';

// Mocked process and file system: every spawn and every write is recorded; unknown commands are "not installed".
function fakeSystem({ files = {}, dirs = [], commands = {}, env = {}, platform = 'linux', host = 'github.com', statErrors = {} } = {}) {
  const store = new Map(Object.entries(files));
  const calls = [];
  const writes = [];
  const deps = {
    env,
    platform,
    homedir: HOME,
    cwd: MAIN,
    readFile: (file) => {
      if (!store.has(file)) throw fsError('ENOENT');
      return store.get(file);
    },
    writeFile: (file, text) => {
      writes.push(file);
      store.set(file, text);
    },
    stat: (file) => {
      if (statErrors[file]) throw fsError(statErrors[file]);
      if (store.has(file)) return { isFile: () => true };
      if (dirs.includes(file)) return { isFile: () => false };
      throw fsError('ENOENT');
    },
    exists: (file) => store.has(file) || dirs.includes(file),
    resolveHost: typeof host === 'function' ? host : () => ({ host, source: 'test' }),
    spawn: (command, args, options = {}) => {
      calls.push({ line: [command, ...args].join(' '), env: options.env, stdio: options.stdio });
      const result = commands[[command, ...args].join(' ')] ?? commands[command];
      return typeof result === 'function' ? result() : result ?? spawnError('ENOENT');
    },
  };
  return { deps, calls, writes, store };
}

const allPresent = {
  'copilot --version': ok('GitHub Copilot CLI 1.0.122.\n'),
  'gh auth token --hostname github.com': ok(),
  'tmux -V': ok('tmux 3.4\n'),
  'git rev-parse --path-format=absolute --git-common-dir': ok(`${MAIN}/.git\n`),
  'git -C /work/shared rev-parse --is-inside-work-tree': ok('true\n'),
};
const settings = { siblingRepositories: ['shared'], expectedFiles: ['.env.local'] };
const states = (checks) => Object.fromEntries(checks.map((entry) => [entry.id, entry.state]));

test('preflight reports yes per prerequisite and only runs read-only probes', () => {
  const system = fakeSystem({
    files: { [COPILOT_CONFIG]: SIGNED_IN, [`${MAIN}/.env.local`]: 'SECRET=1' },
    dirs: ['/work/shared'],
    commands: allPresent,
  });
  const checks = collectPreflight(settings, system.deps);
  assert.deepEqual(states(checks), {
    'copilot-cli': 'yes', 'copilot-login': 'yes', 'gh-login': 'yes', tmux: 'yes', 'repo:shared': 'yes', 'file:.env.local': 'yes',
  });
  assert.deepEqual(system.writes, []);
  assert.deepEqual(system.calls.map((call) => call.line), [
    'copilot --version',
    'gh auth token --hostname github.com',
    'tmux -V',
    'git rev-parse --path-format=absolute --git-common-dir',
    'git -C /work/shared rev-parse --is-inside-work-tree',
  ]);
  assert.equal(system.calls[0].env.COPILOT_AUTO_UPDATE, 'false');
  assert.equal(system.calls[1].stdio, 'ignore', 'gh auth token output must never reach the preflight');
});

test('preflight reports no for missing prerequisites', () => {
  const system = fakeSystem({ commands: { 'gh auth token --hostname github.com': fails(), 'git rev-parse --path-format=absolute --git-common-dir': ok(`${MAIN}/.git\n`) } });
  const checks = collectPreflight(settings, system.deps);
  assert.deepEqual(states(checks), {
    'copilot-cli': 'no', 'copilot-login': 'no', 'gh-login': 'no', tmux: 'no', 'repo:shared': 'no', 'file:.env.local': 'no',
  });
  assert.deepEqual(system.writes, []);
});

test('preflight reports error for unreadable or failing prerequisites', () => {
  const system = fakeSystem({
    files: { [COPILOT_CONFIG]: '{ not json' },
    dirs: ['/work/shared'],
    statErrors: { [`${MAIN}/.env.local`]: 'EACCES' },
    commands: {
      'copilot --version': fails(2),
      gh: spawnError('EACCES'),
      'tmux -V': fails(1),
      'git rev-parse --path-format=absolute --git-common-dir': ok(`${MAIN}/.git\n`),
      'git -C /work/shared rev-parse --is-inside-work-tree': spawnError('EACCES'),
    },
  });
  const checks = collectPreflight({ ...settings, expectedFiles: ['.env.local', '../outside'] }, system.deps);
  assert.deepEqual(states(checks), {
    'copilot-cli': 'error', 'copilot-login': 'error', 'gh-login': 'error', tmux: 'error', 'repo:shared': 'error',
    'file:.env.local': 'error', 'file:../outside': 'error',
  });
  const badHost = fakeSystem({ host: () => { throw new Error('GH_HOST is not a valid host name: x y'); } });
  assert.equal(states(collectPreflight({}, badHost.deps))['gh-login'], 'error');
  assert.ok(!badHost.calls.some((call) => call.line.startsWith('gh ')));
});

test('copilot sign-in is checked offline and a token value is never printed', () => {
  const system = fakeSystem({ env: { GH_TOKEN: 'ghp_secretvalue' }, commands: allPresent });
  const lines = [];
  const result = runFlowPreflight({ language: 'en' }, { preflight: true }, { ...system.deps, log: (line) => lines.push(line) });
  const login = result.checks.find((entry) => entry.id === 'copilot-login');
  assert.deepEqual([login.state, login.detail], ['yes', 'GH_TOKEN']);
  assert.doesNotMatch(lines.join('\n'), /ghp_secretvalue/u);
  assert.ok(!system.calls.some((call) => /copilot (auth|login)|api/u.test(call.line)), 'no online validity check');
  const stale = fakeSystem({ files: { [COPILOT_CONFIG]: '{ "lastLoggedInUser": { "host": "https://github.com", "login": "old" }, "loggedInUsers": [] }' } });
  assert.equal(states(collectPreflight({}, stale.deps))['copilot-login'], 'no');
});

test('gh check uses the resolved GitHub host (G5) for the hostname and GH_HOST', () => {
  const system = fakeSystem({ host: 'ghe.example.com', commands: { 'gh auth token --hostname ghe.example.com': ok() } });
  const checks = collectPreflight({}, system.deps);
  assert.equal(states(checks)['gh-login'], 'yes');
  const call = system.calls.find((entry) => entry.line.startsWith('gh '));
  assert.equal(call.env.GH_HOST, 'ghe.example.com');
});

test('without configured lists the report makes no project assumptions', () => {
  const system = fakeSystem({ commands: allPresent });
  const lines = [];
  const result = runFlowPreflight({ language: 'en', flowPreflight: { enabled: true, siblingRepositories: [], expectedFiles: [] } }, {}, { ...system.deps, log: (line) => lines.push(line) });
  assert.deepEqual(result.checks.map((entry) => entry.id), ['copilot-cli', 'copilot-login', 'gh-login', 'tmux']);
  assert.ok(!system.calls.some((call) => call.line.startsWith('git ')));
  assert.doesNotMatch(lines.join('\n'), /Repository|File |\.env/u);
  assert.match(lines.at(-1), /Ctrl\+Shift\+C/u);
});

test('preflight is opt-in and can be switched off per run', () => {
  const system = fakeSystem({ commands: allPresent });
  const log = () => {};
  assert.equal(runFlowPreflight({ language: 'en' }, {}, { ...system.deps, log }), null);
  assert.equal(runFlowPreflight({ language: 'en', flowPreflight: { enabled: true, vscodeMultiline: true } }, { nopreflight: true }, { ...system.deps, log }), null);
  assert.equal(system.calls.length, 0);
  assert.deepEqual(system.writes, []);
  const lines = [];
  runFlowPreflight({ language: 'de' }, { preflight: true }, { ...system.deps, log: (line) => lines.push(line) });
  assert.match(lines[0], /nur lesend/u);
});

test('flow options --preflight and --nopreflight are parsed and exclusive', () => {
  assert.equal(shared.parseFlowOptions(['--preflight', 'IS5']).preflight, true);
  assert.equal(shared.parseFlowOptions(['--nopreflight', 'IS5']).nopreflight, true);
  assert.equal(shared.parseFlowOptions(['IS5']).preflight, false);
  assert.throws(() => shared.parseFlowOptions(['--preflight', '--nopreflight', 'IS5']), (error) => error.exitCode === 64 && /mutually exclusive/u.test(error.message));
  assert.match(shared.FLOW_OPTIONS_HELP, /--nopreflight/u);
});

test('on Windows the probes go through the G6 spawn helper and tmux is not probed', () => {
  const spawned = [];
  const system = fakeSystem({
    platform: 'win32',
    env: { Path: 'C:\\bin', PATHEXT: '.EXE;.CMD', ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
    files: { 'C:\\bin\\copilot.cmd': '', 'C:\\bin\\gh.exe': '' },
  });
  delete system.deps.spawn;
  system.deps.spawnSync = (command, args) => {
    spawned.push([command, ...args].join(' '));
    return ok();
  };
  const checks = collectPreflight({}, system.deps);
  assert.equal(states(checks).tmux, 'no');
  assert.match(spawned[0], /^C:\\Windows\\System32\\cmd\.exe \/d \/s \/c .*copilot\.cmd.*--version/u);
  assert.match(spawned[1], /^C:\\bin\\gh\.exe auth token --hostname github\.com$/u);
  assert.equal(spawned.length, 2);
});

test('VS Code multiline binding is added once and is idempotent', () => {
  const system = fakeSystem({ dirs: [VSCODE_USER] });
  const first = configureMultiline(system.deps);
  assert.deepEqual(first.map((entry) => entry.state), ['yes', 'skipped']);
  assert.deepEqual(system.writes, [KEYBINDINGS]);
  assert.deepEqual(parseJsonc(system.store.get(KEYBINDINGS)).value, [MULTILINE_BINDING]);
  const second = configureMultiline(system.deps);
  assert.match(second[0].detail, /already present/u);
  assert.deepEqual(system.writes, [KEYBINDINGS], 'second run writes nothing');
});

test('VS Code multiline binding keeps existing entries and comments and reports conflicts without writing', () => {
  const original = '// my bindings\n[\n  { "key": "shift+enter", "command": "notebook.cell.execute", "when": "notebookEditorFocus" }, // keep\n]\n';
  const system = fakeSystem({ dirs: [VSCODE_USER], files: { [KEYBINDINGS]: original } });
  assert.equal(configureMultiline(system.deps)[0].state, 'yes');
  const updated = system.store.get(KEYBINDINGS);
  assert.ok(updated.startsWith('// my bindings\n[\n  {"key":"shift+enter","command":"workbench.action.terminal.sendSequence"'));
  assert.ok(updated.endsWith(original.slice(original.indexOf('[') + 1)), 'existing text unchanged');
  assert.equal(parseJsonc(updated).value.length, 2);

  const conflict = '[ { "key": "Shift+Enter", "command": "my.terminal.thing", "when": "terminalFocus" } ]';
  const other = fakeSystem({ dirs: [VSCODE_USER], files: { [KEYBINDINGS]: conflict } });
  const result = configureMultiline(other.deps)[0];
  assert.equal(result.state, 'conflict');
  assert.deepEqual(other.writes, []);

  const broken = fakeSystem({ dirs: [VSCODE_USER], files: { [KEYBINDINGS]: '{ "key": ' } });
  assert.equal(configureMultiline(broken.deps)[0].state, 'error');
  assert.deepEqual(broken.writes, []);

  const absent = fakeSystem();
  assert.deepEqual(configureMultiline(absent.deps).map((entry) => entry.state), ['skipped', 'skipped']);
  assert.deepEqual(absent.writes, [], 'no VS Code user directory is created');
});

test('Copilot mouse capture is only changed when copilot help config documents it', () => {
  const documented = fakeSystem({ commands: { 'copilot help config': ok(MOUSE_HELP), 'copilot config mouse': ok('true\n'), 'copilot config mouse false': ok() } });
  assert.equal(configureCopilotMouse(documented.deps).state, 'yes');
  assert.deepEqual(documented.calls.map((call) => call.line), ['copilot help config', 'copilot config mouse', 'copilot config mouse false']);

  const undocumented = fakeSystem({ commands: { 'copilot help config': ok('Configuration Settings:\n  `beep`: whether to beep\n  `--mouse` mentioned elsewhere\n') } });
  assert.equal(configureCopilotMouse(undocumented.deps).state, 'skipped');
  assert.deepEqual(undocumented.calls.map((call) => call.line), ['copilot help config']);

  const alreadyOff = fakeSystem({ commands: { 'copilot help config': ok(MOUSE_HELP), 'copilot config mouse': ok('false\n') } });
  assert.match(configureCopilotMouse(alreadyOff.deps).detail, /already off/u);
  assert.ok(!alreadyOff.calls.some((call) => call.line === 'copilot config mouse false'));

  const noHelp = fakeSystem({ commands: { 'copilot help config': fails(1) } });
  assert.equal(configureCopilotMouse(noHelp.deps).state, 'error');
  assert.equal(noHelp.calls.length, 1);
});

test('terminal setup is opt-in and writes nothing in --plan', () => {
  const commands = { ...allPresent, 'copilot help config': ok(MOUSE_HELP), 'copilot config mouse': ok('true\n'), 'copilot config mouse false': ok() };
  const config = { language: 'en', flowPreflight: { enabled: true, vscodeMultiline: true, copilotMouse: true } };
  const planned = fakeSystem({ dirs: [VSCODE_USER], commands });
  const result = runFlowPreflight(config, { plan: true }, { ...planned.deps, log: () => {} });
  assert.deepEqual(result.terminal.map((entry) => entry.state), ['planned', 'skipped', 'planned']);
  assert.deepEqual(planned.writes, []);
  assert.ok(!planned.calls.some((call) => call.line === 'copilot config mouse false'));

  const reportOnly = fakeSystem({ dirs: [VSCODE_USER], commands });
  runFlowPreflight({ language: 'en', flowPreflight: { enabled: true } }, {}, { ...reportOnly.deps, log: () => {} });
  assert.deepEqual(reportOnly.writes, []);
  assert.ok(!reportOnly.calls.some((call) => call.line.startsWith('copilot config')));

  const applied = fakeSystem({ dirs: [VSCODE_USER], commands });
  runFlowPreflight(config, {}, { ...applied.deps, log: () => {} });
  assert.deepEqual(applied.writes, [KEYBINDINGS]);
  assert.ok(applied.calls.some((call) => call.line === 'copilot config mouse false'));
});

test('documented user configuration paths per platform', () => {
  assert.equal(vscodeKeybindingsPath({ platform: 'linux', homedir: '/home/u' }), '/home/u/.config/Code/User/keybindings.json');
  assert.equal(vscodeKeybindingsPath({ platform: 'darwin', homedir: '/Users/u', app: 'Code - Insiders' }), '/Users/u/Library/Application Support/Code - Insiders/User/keybindings.json');
  assert.equal(vscodeKeybindingsPath({ platform: 'win32', env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, homedir: 'C:\\Users\\u' }), 'C:\\Users\\u\\AppData\\Roaming\\Code\\User\\keybindings.json');
  assert.equal(vscodeKeybindingsPath({ platform: 'win32', env: {}, homedir: 'C:\\Users\\u' }), null);
  assert.equal(copilotConfigFile({ env: {}, homedir: '/home/u' }), '/home/u/.copilot/config.json');
  assert.equal(copilotConfigFile({ env: { COPILOT_HOME: '/opt/copilot' }, homedir: '/home/u' }), '/opt/copilot/config.json');
});
