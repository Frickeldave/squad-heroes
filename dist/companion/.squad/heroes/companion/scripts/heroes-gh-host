import { spawnSync } from 'node:child_process';

// GitHub host resolution for every `gh` call of the Heroes scripts (github.com, GHES, GHEC with data residency).
// Order: GITHUB_SERVER_URL -> GH_HOST -> host of the `origin` remote -> github.com.
// A set but invalid GITHUB_SERVER_URL or GH_HOST is an error, so a token is never silently sent to github.com.

export const DEFAULT_GH_HOST = 'github.com';

const HOST = /^(?=.{1,253}(?::\d{1,5})?$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/u;
const NAME = /^[A-Za-z0-9_.-]+$/u;

/** Lower-cased host[:port] or null. */
export function normalizeHost(value) {
  const host = String(value ?? '').trim().toLowerCase();
  return HOST.test(host) ? host : null;
}

/** Host of an http(s) server URL such as GITHUB_SERVER_URL; null when invalid. */
export function hostFromServerUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? '').trim());
  } catch {
    return null;
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || (url.pathname !== '/' && url.pathname !== '')) return null;
  return normalizeHost(url.host);
}

function ownerRepo(pathname) {
  const parts = pathname.replace(/^\/+|\/+$/gu, '').replace(/\.git$/u, '').split('/');
  if (parts.length !== 2 || !parts.every((part) => NAME.test(part) && part !== '.' && part !== '..')) return null;
  return { owner: parts[0], repo: parts[1] };
}

/** Parses https, scp-like ssh (git@host:owner/repo) and ssh:// remote URLs into { host, owner, repo }; null otherwise. */
export function parseRemoteUrl(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const scp = text.match(/^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(.+)$/u);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//iu.test(text)) {
    const host = normalizeHost(scp[1]);
    const slug = ownerRepo(scp[2]);
    return host && slug ? { host, ...slug } : null;
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!['https:', 'http:', 'ssh:', 'git+ssh:'].includes(url.protocol)) return null;
  // SSH ports are transport details; the gh host is the bare name.
  const host = normalizeHost(url.protocol.includes('ssh') ? url.hostname : url.host);
  const slug = ownerRepo(url.pathname);
  return host && slug ? { host, ...slug } : null;
}

function readOriginUrl(cwd) {
  const result = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout : '';
}

/**
 * Resolves the gh host: { host, source } with source GITHUB_SERVER_URL, GH_HOST, remote or default.
 * An SSH remote whose host has no dot is treated as an SSH alias (~/.ssh/config) and ignored; set GH_HOST then.
 */
export function resolveGhHost({ env = process.env, cwd, remoteUrl, readRemote = readOriginUrl } = {}) {
  if (env.GITHUB_SERVER_URL) {
    const host = hostFromServerUrl(env.GITHUB_SERVER_URL);
    if (!host) throw new Error(`GITHUB_SERVER_URL is not a valid https server URL: ${env.GITHUB_SERVER_URL}`);
    return { host, source: 'GITHUB_SERVER_URL' };
  }
  if (env.GH_HOST) {
    const host = normalizeHost(env.GH_HOST);
    if (!host) throw new Error(`GH_HOST is not a valid host name: ${env.GH_HOST}`);
    return { host, source: 'GH_HOST' };
  }
  const raw = remoteUrl ?? readRemote(cwd);
  const remote = parseRemoteUrl(raw);
  const sshAlias = remote && !/^[a-z][a-z0-9+.-]*:\/\//iu.test(String(raw).trim()) && !remote.host.includes('.');
  if (remote && !sshAlias) return { host: remote.host, source: 'remote' };
  return { host: DEFAULT_GH_HOST, source: 'default' };
}

/** Environment for a gh child process: GH_HOST pinned; on non-github.com hosts GH_TOKEN is mirrored to GH_ENTERPRISE_TOKEN. */
export function ghEnv(host, env = process.env) {
  const result = { ...env, GH_HOST: host };
  if (host !== DEFAULT_GH_HOST && result.GH_TOKEN && !result.GH_ENTERPRISE_TOKEN) result.GH_ENTERPRISE_TOKEN = result.GH_TOKEN;
  return result;
}

/** `--repo` value: owner/repo on github.com, host/owner/repo elsewhere. */
export function ghRepo(host, slug) {
  return host === DEFAULT_GH_HOST ? String(slug) : `${host}/${slug}`;
}

/** Spawn options for gh with the resolved host; `options.env` (default process.env) is the base environment. */
export function ghOptions(host, options = {}) {
  return { ...options, env: ghEnv(host, options.env ?? process.env) };
}

const resolved = new Map();

/** resolveGhHost(...).host, memoized per process for the same GITHUB_SERVER_URL, GH_HOST and working directory. */
export function currentGhHost({ env = process.env, cwd = process.cwd() } = {}) {
  const key = [env.GITHUB_SERVER_URL ?? '', env.GH_HOST ?? '', cwd].join('\0');
  if (!resolved.has(key)) resolved.set(key, resolveGhHost({ env, cwd }).host);
  return resolved.get(key);
}
