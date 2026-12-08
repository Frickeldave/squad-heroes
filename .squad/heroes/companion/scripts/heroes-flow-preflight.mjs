import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { isWindows, spawnCommandSync } from './heroes-spawn.mjs';
import { ghOptions, resolveGhHost } from './heroes-gh-host.mjs';

// Optional flow preflight (read-only report) and opt-in terminal setup for the Heroes start flows.
// The report never writes. Terminal setup writes only to the documented user files: the VS Code user
// keybindings.json (Shift+Enter binding) and, through `copilot config mouse false`, the Copilot CLI user settings.

export const TOKEN_VARIABLES = Object.freeze(['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']);
export const MULTILINE_BINDING = Object.freeze({
  key: 'shift+enter',
  command: 'workbench.action.terminal.sendSequence',
  args: Object.freeze({ text: '\u001b\r' }),
  when: 'terminalFocus',
});
export const VSCODE_APPS = Object.freeze(['Code', 'Code - Insiders']);
const SIBLING_NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/u;

const TEXT = {
  en: {
    heading: 'Preflight (read-only; nothing is changed):',
    copilotCli: 'Copilot CLI installed',
    copilotLogin: 'Copilot CLI signed in',
    ghLogin: 'gh signed in',
    tmux: 'tmux installed',
    repo: 'Repository',
    file: 'File',
    loginNote: 'Sign-in is checked offline (token variable or local account); token validity and subscription are not checked.',
    terminal: 'Terminal setup:',
    multiline: 'VS Code Shift+Enter',
    mouse: 'Copilot mouse capture',
    copyHint: 'Copy from tmux/VS Code: select with the mouse and copy with Ctrl+Shift+C (macOS: Cmd+C). If the Copilot TUI captures the mouse, hold Shift while dragging (macOS in VS Code: Option with terminal.integrated.macOptionClickForcesSelection).',
  },
  de: {
    heading: 'Preflight (nur lesend; es wird nichts geändert):',
    copilotCli: 'Copilot CLI installiert',
    copilotLogin: 'Copilot CLI angemeldet',
    ghLogin: 'gh angemeldet',
    tmux: 'tmux installiert',
    repo: 'Repository',
    file: 'Datei',
    loginNote: 'Die Anmeldung wird offline geprüft (Token-Variable oder lokales Konto); Gültigkeit des Tokens und Abonnement werden nicht geprüft.',
    terminal: 'Terminal-Einrichtung:',
    multiline: 'VS Code Umschalt+Enter',
    mouse: 'Maus-Erfassung der Copilot-TUI',
    copyHint: 'Kopieren aus tmux/VS Code: mit der Maus markieren und mit Strg+Umschalt+C kopieren (macOS: Cmd+C). Fängt die Copilot-TUI die Maus ab, beim Ziehen Umschalt halten (macOS in VS Code: Option mit terminal.integrated.macOptionClickForcesSelection).',
  },
};

export function preflightText(language) {
  return TEXT[language] ?? TEXT.en;
}

function defaultDeps(overrides = {}) {
  const deps = {
    env: process.env,
    platform: process.platform,
    homedir: homedir(),
    cwd: process.cwd(),
    readFile: (file) => readFileSync(file, 'utf8'),
    writeFile: (file, text) => writeFileSync(file, text),
    stat: (file) => statSync(file),
    exists: existsSync,
    resolveHost: resolveGhHost,
    ...overrides,
  };
  deps.spawn ??= (command, args, options = {}) => spawnCommandSync(command, args,
    { encoding: 'utf8', timeout: 10000, windowsHide: true, ...options, env: options.env ?? deps.env },
    { platform: deps.platform, env: options.env ?? deps.env, exists: deps.exists, ...(deps.spawnSync ? { spawnSync: deps.spawnSync } : {}) });
  return deps;
}

// No background CLI update may start from a read-only probe.
const copilot = (deps, args) => deps.spawn('copilot', args, { env: { ...deps.env, COPILOT_AUTO_UPDATE: 'false' } });
const missing = (result) => result?.error?.code === 'ENOENT';
const firstLine = (text) => String(text ?? '').trim().split(/\r?\n/u)[0] ?? '';

/** JSON with comments and trailing commas (VS Code keybindings.json, Copilot config.json). Returns value and comment-free text with identical offsets. */
export function parseJsonc(text) {
  let clean = '';
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      clean += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
      clean += char;
    } else if (char === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') {
        clean += ' ';
        index += 1;
      }
      if (index < text.length) clean += '\n';
    } else if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2);
      if (end === -1) throw new Error('unterminated comment');
      clean += text.slice(index, end + 2).replace(/[^\n]/gu, ' ');
      index = end + 1;
    } else {
      clean += char === '\uFEFF' ? ' ' : char;
    }
  }
  const chars = [...clean];
  quoted = false;
  escaped = false;
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',' && /^\s*[\]}]/u.test(clean.slice(index + 1))) chars[index] = ' ';
  }
  return { value: JSON.parse(chars.join('')), clean };
}

function check(id, label, state, detail = '') {
  return { id, label, state, detail };
}

export function checkCopilotCli(deps) {
  const result = copilot(deps, ['--version']);
  if (missing(result)) return 'no';
  if (result?.error || result?.status !== 0) return 'error';
  return 'yes';
}

/** Offline: a token variable or the active account in $COPILOT_HOME/config.json. Never validates or prints a token. */
export function checkCopilotLogin(deps) {
  const variable = TOKEN_VARIABLES.find((key) => Boolean(deps.env[key]));
  if (variable) return { state: 'yes', detail: variable };
  const file = copilotConfigFile(deps);
  let config;
  try {
    config = parseJsonc(deps.readFile(file)).value;
  } catch (error) {
    return { state: error?.code === 'ENOENT' ? 'no' : 'error', detail: file };
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) return { state: 'error', detail: file };
  const account = (user) => typeof user?.host === 'string' && user.host.trim() && typeof user?.login === 'string' && user.login.trim();
  const active = config.lastLoggedInUser;
  const users = config.loggedInUsers;
  if (users != null && (!Array.isArray(users) || !users.every(account))) return { state: 'error', detail: file };
  if (active == null) return { state: 'no', detail: file };
  if (!account(active)) return { state: 'error', detail: file };
  if (users && !users.some((user) => user.host === active.host && user.login === active.login)) return { state: 'no', detail: file };
  return { state: 'yes', detail: `${active.login} @ ${active.host}` };
}

/** Offline: `gh auth token` exits 0 when gh has a credential for the host; its output is discarded unread. */
export function checkGhLogin(deps) {
  let host;
  try {
    host = deps.resolveHost({ env: deps.env, cwd: deps.cwd }).host;
  } catch (error) {
    return { state: 'error', detail: error.message };
  }
  const result = deps.spawn('gh', ['auth', 'token', '--hostname', host], ghOptions(host, { stdio: 'ignore', env: deps.env }));
  if (missing(result)) return { state: 'no', detail: `${host}; gh not found` };
  if (result?.error) return { state: 'error', detail: host };
  return { state: result?.status === 0 ? 'yes' : 'no', detail: host };
}

export function checkTmux(deps, { notmux = false } = {}) {
  if (isWindows(deps.platform)) return { state: 'no', detail: 'Windows: foreground launch' };
  const result = deps.spawn('tmux', ['-V']);
  const note = notmux ? '--notmux' : '';
  if (missing(result)) return { state: 'no', detail: note };
  if (result?.error || result?.status !== 0) return { state: 'error', detail: note };
  return { state: 'yes', detail: [firstLine(result.stdout), note].filter(Boolean).join('; ') };
}

export function mainCheckoutRoot(deps) {
  const result = deps.spawn('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: deps.cwd });
  const common = String(result?.stdout ?? '').trim();
  return result?.status === 0 && common ? path.dirname(common) : path.resolve(deps.cwd);
}

export function checkSiblingRepository(name, mainRoot, deps) {
  if (typeof name !== 'string' || !SIBLING_NAME.test(name)) return { state: 'error', detail: 'invalid name' };
  const repo = path.join(path.dirname(mainRoot), name);
  if (!deps.exists(repo)) return { state: 'no', detail: repo };
  const result = deps.spawn('git', ['-C', repo, 'rev-parse', '--is-inside-work-tree']);
  if (result?.error) return { state: 'error', detail: repo };
  return { state: result?.status === 0 && String(result.stdout).trim() === 'true' ? 'yes' : 'no', detail: repo };
}

/** Existence only; the file is never read. */
export function checkExpectedFile(relative, mainRoot, deps) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || relative.split(/[\\/]/u).includes('..')) {
    return { state: 'error', detail: 'invalid path' };
  }
  const file = path.join(mainRoot, relative);
  try {
    return { state: deps.stat(file).isFile() ? 'yes' : 'no', detail: file };
  } catch (error) {
    return { state: ['ENOENT', 'ENOTDIR'].includes(error?.code) ? 'no' : 'error', detail: file };
  }
}

/** Read-only readiness report; one yes/no/error entry per prerequisite. */
export function collectPreflight(settings = {}, { notmux = false, language = 'en', ...overrides } = {}) {
  const deps = defaultDeps(overrides);
  const text = preflightText(language);
  const cli = checkCopilotCli(deps);
  const login = checkCopilotLogin(deps);
  const gh = checkGhLogin(deps);
  const tmux = checkTmux(deps, { notmux });
  const checks = [
    check('copilot-cli', text.copilotCli, cli),
    check('copilot-login', text.copilotLogin, login.state, login.detail),
    check('gh-login', text.ghLogin, gh.state, gh.detail),
    check('tmux', text.tmux, tmux.state, tmux.detail),
  ];
  const repos = Array.isArray(settings.siblingRepositories) ? settings.siblingRepositories : [];
  const files = Array.isArray(settings.expectedFiles) ? settings.expectedFiles : [];
  if (repos.length || files.length) {
    const mainRoot = mainCheckoutRoot(deps);
    for (const name of repos) {
      const result = checkSiblingRepository(name, mainRoot, deps);
      checks.push(check(`repo:${name}`, `${text.repo} ${name}`, result.state, result.detail));
    }
    for (const file of files) {
      const result = checkExpectedFile(file, mainRoot, deps);
      checks.push(check(`file:${file}`, `${text.file} ${file}`, result.state, result.detail));
    }
  }
  return checks;
}

/** Path of the Copilot CLI state file that holds the signed-in accounts ($COPILOT_HOME/config.json). */
export function copilotConfigFile(deps) {
  return path.join(deps.env.COPILOT_HOME || path.join(deps.homedir, '.copilot'), 'config.json');
}

const pathFor = (platform) => (isWindows(platform) ? path.win32 : path.posix);

/** VS Code user keybindings.json per platform and edition (stable "Code", "Code - Insiders"). */
export function vscodeKeybindingsPath({ platform, env = {}, homedir: home, app = 'Code' }) {
  const { join } = pathFor(platform);
  const base = platform === 'darwin' ? join(home, 'Library', 'Application Support')
    : isWindows(platform) ? env.APPDATA
      : join(home, '.config');
  return base ? join(base, app, 'User', 'keybindings.json') : null;
}

function sameBinding(entry) {
  return entry.command === MULTILINE_BINDING.command && entry.args?.text === MULTILINE_BINDING.args.text &&
    entry.when === MULTILINE_BINDING.when;
}

function bindsTerminalShiftEnter(entry) {
  return entry && typeof entry === 'object' && String(entry.key ?? '').trim().toLowerCase() === MULTILINE_BINDING.key &&
    (entry.when === undefined || /terminal/u.test(String(entry.when)));
}

/**
 * Adds the Shift+Enter multiline binding to one keybindings.json. Idempotent; an existing terminal Shift+Enter
 * binding with another meaning is reported as conflict and nothing is written. Only an existing VS Code user
 * directory is touched; no directory is created.
 */
export function configureMultilineFile(file, deps, { plan = false } = {}) {
  const directory = pathFor(deps.platform).dirname(file);
  if (!deps.exists(directory)) return { state: 'skipped', detail: `${directory} not found` };
  let text = '[]\n';
  try {
    if (deps.exists(file)) text = deps.readFile(file);
    if (!text.trim()) text = '[]\n';
    const { value, clean } = parseJsonc(text);
    if (!Array.isArray(value)) return { state: 'error', detail: `${file}: not an array; unchanged` };
    const existing = value.filter(bindsTerminalShiftEnter);
    if (existing.some((entry) => !sameBinding(entry))) return { state: 'conflict', detail: `${file}: existing Shift+Enter binding kept` };
    if (existing.length) return { state: 'yes', detail: `${file}: already present` };
    if (plan) return { state: 'planned', detail: file };
    const start = clean.indexOf('[') + 1;
    const hasEntries = value.length > 0;
    deps.writeFile(file, `${text.slice(0, start)}\n  ${JSON.stringify(MULTILINE_BINDING)}${hasEntries ? ',' : ''}${text.slice(start)}`);
    return { state: 'yes', detail: `${file}: added` };
  } catch {
    return { state: 'error', detail: `${file}: unreadable or invalid; unchanged` };
  }
}

export function configureMultiline(overrides = {}, { plan = false } = {}) {
  const deps = defaultDeps(overrides);
  const results = VSCODE_APPS.map((app) => vscodeKeybindingsPath({ ...deps, app }))
    .filter(Boolean)
    .map((file) => configureMultilineFile(file, deps, { plan }));
  const remote = Boolean(deps.env.SSH_CONNECTION || deps.env.SSH_TTY || String(deps.env.VSCODE_IPC_HOOK_CLI ?? '').includes('.vscode-server'));
  if (remote) results.push({ state: 'skipped', detail: 'remote session: add the binding in the local VS Code client' });
  return results.length ? results : [{ state: 'error', detail: 'APPDATA missing' }];
}

/** Turns off Copilot TUI mouse capture only when `copilot help config` documents a `mouse` setting. */
export function configureCopilotMouse(overrides = {}, { plan = false } = {}) {
  const deps = defaultDeps(overrides);
  const help = copilot(deps, ['help', 'config']);
  if (help?.error || help?.status !== 0) return { state: 'error', detail: 'copilot help config unavailable; unchanged' };
  if (!/^\s*`mouse`:/mu.test(String(help.stdout ?? ''))) return { state: 'skipped', detail: 'not documented by this Copilot CLI; unchanged' };
  const current = copilot(deps, ['config', 'mouse']);
  if (current?.status === 0 && firstLine(current.stdout).toLowerCase() === 'false') return { state: 'yes', detail: 'already off' };
  if (plan) return { state: 'planned', detail: 'copilot config mouse false' };
  const result = copilot(deps, ['config', 'mouse', 'false']);
  if (result?.error || result?.status !== 0) return { state: 'error', detail: 'copilot config mouse false failed' };
  return { state: 'yes', detail: 'copilot config mouse false' };
}

export function preflightEnabled(settings, options = {}) {
  if (options.nopreflight) return false;
  return Boolean(options.preflight || settings?.enabled === true);
}

function line(label, state, detail) {
  return `  ${label}: ${state}${detail ? ` (${detail})` : ''}`;
}

/** Runs the optional preflight for a flow: report, opt-in terminal setup (not with --plan) and the copy hint. */
export function runFlowPreflight(config, options = {}, { log = console.error, ...overrides } = {}) {
  const settings = config?.flowPreflight ?? {};
  if (!preflightEnabled(settings, options)) return null;
  const language = config?.language;
  const text = preflightText(language);
  const checks = collectPreflight(settings, { notmux: options.notmux, language, ...overrides });
  log(text.heading);
  for (const entry of checks) log(line(entry.label, entry.state, entry.detail));
  log(`  ${text.loginNote}`);
  const terminal = [];
  if (settings.vscodeMultiline === true) {
    for (const result of configureMultiline(overrides, { plan: options.plan })) terminal.push({ label: text.multiline, ...result });
  }
  if (settings.copilotMouse === true) terminal.push({ label: text.mouse, ...configureCopilotMouse(overrides, { plan: options.plan }) });
  if (terminal.length) {
    log(text.terminal);
    for (const entry of terminal) log(line(entry.label, entry.state, entry.detail));
  }
  log(text.copyHint);
  return { checks, terminal };
}
