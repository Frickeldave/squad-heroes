import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

// Platform-correct process start for the Heroes scripts.
// POSIX: unchanged pass-through to node:child_process.
// Windows: a resolved .exe/.com starts directly; .cmd/.bat shims (npm, copilot, squad) run through cmd.exe with
// every argument quoted and caret-escaped, because Node refuses to start them without a shell (CVE-2024-27980).

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';
// Characters cmd.exe interprets outside quotes; each is prefixed with ^.
const CMD_META = /([()\][%!^"`<>&|;, *?])/gu;
const LINE_BREAK = /\r\n|\r|\n/gu;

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
 * Translates a command into the platform-correct spawn call: { command, args, options, kind } with kind
 * 'posix' (unchanged), 'direct' (Windows executable) or 'shell' (Windows .cmd/.bat via cmd.exe).
 */
export function prepareSpawn(command, args = [], options = {}, { platform = process.platform, env, exists } = {}) {
  if (!isWindows(platform)) return { command, args, options, kind: 'posix' };
  const environment = env ?? options.env ?? process.env;
  const resolved = resolveWindowsCommand(command, { env: environment, exists });
  if (!resolved || windowsLaunchKind(resolved) === 'direct') {
    return { command: resolved ?? command, args, options, kind: 'direct' };
  }
  const line = [escapeCmdCommand(resolved), ...args.map(quoteCmdArg)].join(' ');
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
