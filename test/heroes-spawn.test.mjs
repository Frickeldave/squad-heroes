import test from 'node:test';
import assert from 'node:assert/strict';

const spawnHelper = await import(new URL('../.squad/heroes/companion/scripts/heroes-spawn.mjs', import.meta.url).href);
const shared = await import(new URL('../.squad/heroes/companion/scripts/flow-shared.mjs', import.meta.url).href);
const workspaceModule = await import(new URL('../.squad/heroes/companion/scripts/flow-workspace.mjs', import.meta.url).href);

const { prepareSpawn, resolveWindowsCommand, spawnCommand, spawnCommandSync } = spawnHelper;

const WIN_ENV = { Path: 'C:\\Windows\\System32;C:\\Program Files\\nodejs', PATHEXT: '.COM;.EXE;.BAT;.CMD', ComSpec: 'C:\\Windows\\System32\\cmd.exe', PATH_SECRET: 'leaked' };
const FILES = new Set(['C:\\Program Files\\nodejs\\npm.cmd', 'C:\\Program Files\\nodejs\\node.exe', 'C:\\Windows\\System32\\gh.exe']);
const winDeps = { platform: 'win32', env: WIN_ENV, exists: (file) => FILES.has(file) };

// cmd.exe phase 1 on a command line: %VAR% expansion (undefined names stay literal), then carets and quotes.
// Any unescaped & | < > outside quotes would start a second command and is reported as injection.
function cmdPass(text, env) {
  let expanded = text;
  if (env) {
    expanded = '';
    for (let index = 0; index < text.length; index += 1) {
      const end = text[index] === '%' ? text.indexOf('%', index + 1) : -1;
      const name = end > index ? text.slice(index + 1, end).toUpperCase() : '';
      const key = name ? Object.keys(env).find((candidate) => candidate.toUpperCase() === name) : undefined;
      if (key !== undefined) { expanded += env[key]; index = end; } else expanded += text[index];
    }
  }
  let out = '';
  let quoted = false;
  for (let index = 0; index < expanded.length; index += 1) {
    const char = expanded[index];
    if (!quoted && char === '^') { out += expanded[index + 1] ?? ''; index += 1; continue; }
    if (char === '"') quoted = !quoted;
    else if (!quoted && /[&|<>]/u.test(char)) throw new Error(`cmd operator ${char} would run a second command`);
    out += char;
  }
  return out;
}

// CommandLineToArgvW / MSVCRT argument splitting.
function argvParse(line) {
  const args = [];
  let index = 0;
  while (index < line.length) {
    while (line[index] === ' ' || line[index] === '\t') index += 1;
    if (index >= line.length) break;
    let arg = '';
    let quoted = false;
    for (; index < line.length; index += 1) {
      const char = line[index];
      if (char === '\\') {
        let count = 0;
        while (line[index] === '\\') { count += 1; index += 1; }
        if (line[index] === '"') {
          arg += '\\'.repeat(Math.floor(count / 2));
          if (count % 2) arg += '"'; else quoted = !quoted;
        } else { arg += '\\'.repeat(count); index -= 1; }
      } else if (char === '"') quoted = !quoted;
      else if (!quoted && (char === ' ' || char === '\t')) break;
      else arg += char;
    }
    args.push(arg);
  }
  return args;
}

// What a .cmd shim (`node cli.js %*`) finally hands to node: cmd /s /c strips the outer quotes, phase 1 runs on
// the whole line, the shim re-parses %* (carets only), and the C runtime splits the result.
function simulateShim(prepared, env) {
  const outer = prepared.args[3];
  assert.ok(outer.startsWith('"') && outer.endsWith('"'));
  const line = outer.slice(1, -1);
  // The program token ends at the first space that is not caret-escaped.
  const space = line.search(/(?<!\^) /u);
  const program = cmdPass(space === -1 ? line : line.slice(0, space), env);
  const rest = cmdPass(space === -1 ? '' : line.slice(space + 1), env);
  return { program, argv: argvParse(cmdPass(rest)) };
}

test('spawn helper: POSIX passes command, args and options through unchanged', () => {
  const args = ['a & b', '%PATH%'];
  const options = { cwd: '/w' };
  const prepared = prepareSpawn('npm', args, options, { platform: 'linux' });
  assert.equal(prepared.kind, 'posix');
  assert.equal(prepared.command, 'npm');
  assert.equal(prepared.args, args);
  assert.equal(prepared.options, options);
});

test('spawn helper: Windows resolves PATH/PATHEXT case-insensitively; .exe starts directly, unknown commands stay as given', () => {
  assert.equal(resolveWindowsCommand('npm', winDeps), 'C:\\Program Files\\nodejs\\npm.cmd');
  assert.equal(resolveWindowsCommand('missing', winDeps), null);
  const direct = prepareSpawn('gh', ['issue', 'view', '5'], { cwd: 'C:\\w' }, winDeps);
  assert.deepEqual(direct, { command: 'C:\\Windows\\System32\\gh.exe', args: ['issue', 'view', '5'], options: { cwd: 'C:\\w' }, kind: 'direct' });
  assert.equal(prepareSpawn('missing', ['x'], {}, winDeps).command, 'missing');
  const viaOptions = prepareSpawn('npm', [], { env: WIN_ENV }, { platform: 'win32', exists: winDeps.exists });
  assert.equal(viaOptions.kind, 'shell');
});

test('spawn helper: Windows .cmd shims run through COMSPEC with every argument surviving cmd and %* verbatim', () => {
  const nasty = ['plain', '', 'two words', 'a & calc', 'x | y', '<in> out', 'caret ^ here', '100% %PATH% %PATH_SECRET%', '!USERNAME!', 'say "hi"', 'q" & calc & "', 'C:\\dir\\', 'back\\"slash', '(paren), semi; comma', 'multi\nline\r\ntext', '*?`'];
  const prepared = prepareSpawn('npm', nasty, { cwd: 'C:\\w' }, winDeps);
  assert.equal(prepared.kind, 'shell');
  assert.equal(prepared.command, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(prepared.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.deepEqual(prepared.options, { cwd: 'C:\\w', windowsVerbatimArguments: true });
  const { program, argv } = simulateShim(prepared, WIN_ENV);
  assert.equal(program, 'C:\\Program Files\\nodejs\\npm.cmd');
  assert.deepEqual(argv, nasty.map((arg) => arg.replace(/\r\n|\r|\n/gu, ' ')));
  assert.equal(prepareSpawn('npm', [], {}, { ...winDeps, env: { ...WIN_ENV, ComSpec: undefined } }).command, 'cmd.exe');
});

test('spawn helper: spawnCommandSync and spawnCommand hand the prepared call to the injected spawner', () => {
  const calls = [];
  const record = (command, args, options) => { calls.push({ command, args, options }); return { status: 0 }; };
  spawnCommandSync('npm', ['install'], {}, { ...winDeps, spawnSync: record });
  spawnCommand('gh', ['auth', 'status'], {}, { ...winDeps, spawn: record });
  spawnCommandSync('npm', ['install'], {}, { platform: 'linux', spawnSync: record });
  assert.equal(calls[0].command, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(calls[0].options.windowsVerbatimArguments, true);
  assert.equal(calls[1].command, 'C:\\Windows\\System32\\gh.exe');
  assert.deepEqual([calls[2].command, calls[2].args], ['npm', ['install']]);
});

test('flows on Windows: no tmux probe, --notmux implied, launch stays in the foreground', () => {
  let probed = false;
  assert.equal(workspaceModule.tmuxAvailable(() => { probed = true; return { status: 0 }; }, 'win32'), false);
  assert.equal(probed, false);
  assert.equal(shared.parseFlowOptions(['IS5'], { platform: 'win32' }).notmux, true);
  assert.equal(shared.parseFlowOptions(['IS5'], { platform: 'linux' }).notmux, false);
  const foreground = [];
  const tmux = [];
  const workspace = { tmuxAvailable: () => true, shellQuote: String, launchInTmux: (...args) => { tmux.push(args); return 0; } };
  const inherited = process.env.TMUX;
  delete process.env.TMUX;
  try {
    shared.launchFlow({ model: 'm', prompt: 'p', options: {}, session: 'IS5', path: 'C:\\w', workspace, spawn: (...args) => { foreground.push(args); return { status: 0 }; }, log: () => {}, platform: 'win32' });
  } finally {
    if (inherited !== undefined) process.env.TMUX = inherited;
  }
  assert.deepEqual([foreground.length, tmux.length], [1, 0]);
});

test('companion scripts start external commands only through the spawn helper; direct child_process is git-only', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const scripts = new URL('../.squad/heroes/companion/scripts/', import.meta.url);
  const direct = [];
  for (const name of readdirSync(scripts).filter((file) => file.endsWith('.mjs') && file !== 'heroes-spawn.mjs')) {
    const source = readFileSync(new URL(name, scripts), 'utf8');
    if (!/from 'node:child_process'/u.test(source)) continue;
    direct.push(name);
    const commands = [...source.matchAll(/\bspawn(?:Sync)?\(\s*([^,]+),/gu)].map(([, command]) => command.trim());
    assert.ok(commands.length > 0, name);
    assert.deepEqual([...new Set(commands)], ["'git'"], `${name} must use heroes-spawn.mjs for non-git commands`);
  }
  assert.deepEqual(direct.sort(), ['heroes-gh-host.mjs', 'update-badges.mjs']);
});
