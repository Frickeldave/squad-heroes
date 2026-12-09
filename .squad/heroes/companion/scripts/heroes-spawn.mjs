import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Platform-correct process start for the Heroes scripts.
// POSIX: unchanged pass-through to node:child_process.
// Windows: a resolved .exe/.com starts directly. An npm .cmd shim whose Node entry point can be read from the shim
// starts as `node <entry> ...args` without cmd.exe, so arguments keep their line breaks and the 32,767-character
// CreateProcess limit applies. Any other .cmd/.bat runs through cmd.exe with every argument quoted and caret-escaped,
// because Node refuses to start it without a shell (CVE-2024-27980); that line must stay within cmd.exe's limit.

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';
// Characters cmd.exe interprets outside quotes; each is prefixed with ^.
const CMD_META = /([()\][%!^"`<>&|;, *?])/gu;
const LINE_BREAK = /\r\n|\r|\n/gu;
// Maximum command-line length cmd.exe accepts.
export const CMD_LINE_LIMIT = 8191;
// Final invocation line of an npm cmd-shim: `"%_prog%" "%dp0%\<entry>" %*` (current) or
// `"%~dp0\node.exe" "%~dp0\<entry>" %*` / `node "%~dp0\<entry>" %*` (older cmd-shim versions).
const SHIM_INVOCATION = /(?:"%_prog%"|"%~dp0\\?node\.exe"|(?<![\w.%\\-])node(?:\.exe)?)[ \t]+"%(?:dp0%|~dp0)\\?([^"%\r\n]+)"[ \t]+%\*/iu;
const SHIM_NODE_PROGRAM = /SET[ \t]+"_prog=(?:%dp0%\\?node\.exe|node)"/iu;

export function isWindows(platform = process.platform) {
  return platform === 'win32';
}

// Windows environment names are case-insensitive (Path vs PATH).
function envValue(env, name) {
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

/** Full path of `command` on Windows via PATH and PATHEXT, or null. Paths with a directory are checked as given. */
export function resolveWindowsCommand(command, { env = process.env, exists = existsSync } = {}) {
  const win = path.win32;
  const extensions = String(envValue(env, 'PATHEXT') || DEFAULT_PATHEXT).split(';').filter(Boolean).map((ext) => ext.toLowerCase());
  const hasExtension = extensions.includes(win.extname(command).toLowerCase());
  const candidates = (base) => (hasExtension ? [base] : extensions.map((ext) => `${base}${ext}`));
  if (/[\\/]/u.test(command) || win.isAbsolute(command)) {
    return candidates(command).find((file) => exists(file)) ?? null;
  }
  for (const directory of String(envValue(env, 'PATH') ?? '').split(';').filter(Boolean)) {
    const found = candidates(win.join(directory.replace(/^"|"$/gu, ''), command)).find((file) => exists(file));
    if (found) return found;
  }
  return null;
}

/** 'shell' for .cmd/.bat, otherwise 'direct'. */
export function windowsLaunchKind(file) {
  return /\.(?:cmd|bat)$/iu.test(String(file ?? '')) ? 'shell' : 'direct';
}

/**
 * One argument for a cmd.exe command line that starts a .cmd/.bat shim. The value is quoted for the C runtime
 * (CommandLineToArgvW rules), then every cmd metacharacter is caret-escaped twice: once for `cmd /c` and once for
 * the shim's own `%*` re-parse. Line breaks cannot cross cmd.exe and become a single space.
 */
export function quoteCmdArg(value) {
  let arg = String(value).replace(LINE_BREAK, ' ');
  arg = arg.replace(/(\\*)"/gu, '$1$1\\"').replace(/(\\*)$/u, '$1$1');
  arg = `"${arg}"`;
  return arg.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
}

function escapeCmdCommand(file) {
  return path.win32.normalize(file).replace(CMD_META, '^$1');
}

/**
 * Node entry point of an npm cmd-shim (`copilot.cmd`, `squad.cmd`, ...) as { node, entry }, or null when the file is
 * not a recognizable Node shim or the entry does not exist. Node is the shim's sibling node.exe if present (the shim
 * prefers it too), otherwise the running Node.
 */
export function resolveNpmShim(shim, { exists = existsSync, readFile = readShim, execPath = process.execPath } = {}) {
  let source;
  try {
    source = String(readFile(shim));
  } catch {
    return null;
  }
  const match = source.match(SHIM_INVOCATION);
  if (!match) return null;
  if (/"%_prog%"/iu.test(match[0]) && !SHIM_NODE_PROGRAM.test(source)) return null;
  const directory = path.win32.dirname(shim);
  const entry = path.win32.join(directory, match[1]);
  if (!exists(entry)) return null;
  const sibling = path.win32.join(directory, 'node.exe');
  return { node: exists(sibling) ? sibling : execPath, entry };
}

function readShim(file) {
  return readFileSync(file, 'utf8');
}

/** Thrown before spawning when a cmd.exe line would exceed CMD_LINE_LIMIT; see cmdLineTooLongMessage. */
export class CmdLineTooLongError extends Error {
  constructor(command, length) {
    super(cmdLineTooLongMessage({ command, length }, 'en'));
    this.name = 'CmdLineTooLongError';
    this.code = 'HEROES_CMDLINE_TOO_LONG';
    this.command = command;
    this.length = length;
    this.limit = CMD_LINE_LIMIT;
  }
}

/** Localized (de/en, default en) explanation of a CmdLineTooLongError. */
export function cmdLineTooLongMessage({ command, length }, language = 'en') {
  if (language === 'de') {
    return `${command} ist ein .cmd/.bat-Wrapper ohne erkennbaren Node-Einstiegspunkt und muss über cmd.exe starten; `
      + `die Befehlszeile hätte ${length} Zeichen, cmd.exe erlaubt höchstens ${CMD_LINE_LIMIT}. `
      + 'Installiere die CLI als npm-Paket (Standard-npm-Shim) oder als natives .exe, nutze WSL oder kürze den Prompt (z. B. den Issue-Text).';
  }
  return `${command} is a .cmd/.bat wrapper without a recognizable Node entry point and has to start through cmd.exe; `
    + `the command line would be ${length} characters, cmd.exe allows at most ${CMD_LINE_LIMIT}. `
    + 'Install the CLI as an npm package (standard npm shim) or as a native .exe, use WSL, or shorten the prompt (for example the issue body).';
}

/**
 * Translates a command into the platform-correct spawn call: { command, args, options, kind } with kind
 * 'posix' (unchanged), 'direct' (Windows executable), 'node' (npm shim started as node <entry>) or 'shell'
 * (other Windows .cmd/.bat via cmd.exe). Throws CmdLineTooLongError when the cmd.exe line would be too long.
 */
export function prepareSpawn(command, args = [], options = {}, { platform = process.platform, env, exists, readFile, execPath } = {}) {
  if (!isWindows(platform)) return { command, args, options, kind: 'posix' };
  const environment = env ?? options.env ?? process.env;
  const resolved = resolveWindowsCommand(command, { env: environment, exists });
  if (!resolved || windowsLaunchKind(resolved) === 'direct') {
    return { command: resolved ?? command, args, options, kind: 'direct' };
  }
  const shim = resolveNpmShim(resolved, { exists, readFile, execPath });
  if (shim) return { command: shim.node, args: [shim.entry, ...args], options, kind: 'node' };
  const line = [escapeCmdCommand(resolved), ...args.map(quoteCmdArg)].join(' ');
  if (line.length + 2 > CMD_LINE_LIMIT) throw new CmdLineTooLongError(path.win32.basename(resolved), line.length + 2);
  return {
    command: envValue(environment, 'COMSPEC') || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    options: { ...options, windowsVerbatimArguments: true },
    kind: 'shell',
  };
}

/** spawnSync replacement with the same result shape. */
export function spawnCommandSync(command, args = [], options = {}, deps = {}) {
  const prepared = prepareSpawn(command, args, options, deps);
  return (deps.spawnSync ?? nodeSpawnSync)(prepared.command, prepared.args, prepared.options);
}

/** spawn replacement returning the ChildProcess. */
export function spawnCommand(command, args = [], options = {}, deps = {}) {
  const prepared = prepareSpawn(command, args, options, deps);
  return (deps.spawn ?? nodeSpawn)(prepared.command, prepared.args, prepared.options);
}
