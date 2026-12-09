#!/usr/bin/env node
// Regenerates the single managed badge block of README.md.
//   (no flag)    write README.md when the block differs
//   --check      read-only; exit code 1 when the block differs
//   --precommit  write and `git add README.md` when the block differs; no-op otherwise
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const START = '<!-- BEGIN GENERATED BADGES -->';
export const END = '<!-- END GENERATED BADGES -->';
export const DEFAULT_WORKFLOWS = Object.freeze(['heroes-ci.yml']);
const HEROES_SECTION = /<!--\s*squad-heroes:readme-badges:begin(?:\s+[^>]*)?\s*-->[\s\S]*?<!-- squad-heroes:readme-badges:end -->/gu;
const WORKFLOW_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/u;
const MAX_ENTRIES = 20;
const BADGE_KEYS = new Set(['workflows', 'issues', 'pullRequests', 'release', 'custom']);
const OWNER_REPO = /^([-A-Za-z0-9_.]+)\/([-A-Za-z0-9_.]+?)(?:\.git)?\/?$/u;

const isHttpsUrl = (value) => typeof value === 'string' && /^https:\/\/[^\s()<>[\]"]+$/u.test(value);
const isRelativeLink = (value) => typeof value === 'string' && /^[A-Za-z0-9._#-][^\s()<>[\]"]*$/u.test(value) &&
  !value.split('/').includes('..');

/** Validates the optional `badges` key of .squad/heroes.json; throws with a clear message. */
export function validateBadges(badges) {
  if (!badges || typeof badges !== 'object' || Array.isArray(badges)) throw new Error('badges must be an object');
  for (const key of Object.keys(badges)) {
    if (!BADGE_KEYS.has(key)) throw new Error(`Unknown badges key: ${key} (allowed: ${[...BADGE_KEYS].join(', ')})`);
  }
  for (const key of ['issues', 'pullRequests', 'release']) {
    if (badges[key] !== undefined && typeof badges[key] !== 'boolean') throw new Error(`badges.${key} must be true or false`);
  }
  if (badges.workflows !== undefined) {
    if (!Array.isArray(badges.workflows) || badges.workflows.length > MAX_ENTRIES ||
        badges.workflows.some((file) => typeof file !== 'string' || !WORKFLOW_FILE.test(file)) ||
        new Set(badges.workflows).size !== badges.workflows.length) {
      throw new Error(`badges.workflows must list up to ${MAX_ENTRIES} distinct workflow file names (for example "heroes-ci.yml")`);
    }
  }
  if (badges.custom !== undefined) {
    if (!Array.isArray(badges.custom) || badges.custom.length > MAX_ENTRIES) {
      throw new Error(`badges.custom must be an array of up to ${MAX_ENTRIES} badges`);
    }
    badges.custom.forEach((badge, index) => {
      const where = `badges.custom[${index}]`;
      if (!badge || typeof badge !== 'object' || Array.isArray(badge) ||
          Object.keys(badge).some((key) => !['label', 'image', 'link'].includes(key))) {
        throw new Error(`${where} must be an object with label, image and optional link`);
      }
      if (typeof badge.label !== 'string' || !/^[^\r\n[\]]{1,60}$/u.test(badge.label) || !badge.label.trim()) {
        throw new Error(`${where}.label must be 1 to 60 characters without line breaks or brackets`);
      }
      if (!isHttpsUrl(badge.image)) throw new Error(`${where}.image must be an https URL`);
      if (badge.link !== undefined && !isHttpsUrl(badge.link) && !isRelativeLink(badge.link)) {
        throw new Error(`${where}.link must be an https URL or a relative repository path`);
      }
    });
  }
  return badges;
}

/** Parses https, scp-like ssh and ssh:// remote URLs; returns { host, owner, repo } or null. */
export function parseRemoteUrl(url) {
  const value = String(url ?? '').trim();
  let host;
  let rest;
  let match = value.match(/^(?:https?|ssh|git):\/\/(?:[^@/\s]+@)?([^/:\s]+)(?::\d+)?\/(.+)$/u);
  if (match) [, host, rest] = match;
  else if ((match = value.match(/^(?:[^@/\s]+@)?([^/:\s]+):(?!\/)(.+)$/u))) [, host, rest] = match;
  else return null;
  const repo = rest.match(OWNER_REPO);
  if (!repo || !/^[A-Za-z0-9.-]+$/u.test(host)) return null;
  return { host: host.toLowerCase(), owner: repo[1], repo: repo[2] };
}

function hostFromServerUrl(value) {
  const match = String(value ?? '').match(/^https?:\/\/([A-Za-z0-9.-]+)(?::\d+)?\/?$/u);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Repository: GITHUB_REPOSITORY, then `git remote get-url origin`, then `repository` of .squad/heroes.json.
 * Host: GITHUB_SERVER_URL, then GH_HOST, then the remote host, else github.com.
 */
export function resolveRepository({ env = process.env, remoteUrl, config } = {}) {
  const remote = parseRemoteUrl(remoteUrl);
  const slug = String(env.GITHUB_REPOSITORY ?? '').match(OWNER_REPO) ?? (remote ? [null, remote.owner, remote.repo] : null) ??
    String(config?.repository ?? '').match(OWNER_REPO);
  if (!slug) return null;
  const host = hostFromServerUrl(env.GITHUB_SERVER_URL) ?? (env.GH_HOST ? String(env.GH_HOST).toLowerCase() : null) ??
    remote?.host ?? 'github.com';
  return { host, owner: slug[1], repo: slug[2] };
}

const shieldsText = (value) => encodeURIComponent(String(value).replaceAll('-', '--').replaceAll('_', '__'));

/** Badge lines in a stable order: version, workflow status, issues, pull requests, release, custom. */
export function buildBadges({ version, repository, badges = {}, workflowFiles = [] }) {
  const lines = [`[![Version](https://img.shields.io/badge/version-${shieldsText(version)}-blue)](package.json)`];
  if (repository) {
    const web = `https://${repository.host}/${repository.owner}/${repository.repo}`;
    const wanted = badges.workflows ?? DEFAULT_WORKFLOWS;
    for (const file of wanted.filter((name) => workflowFiles.includes(name))) {
      lines.push(`[![${file.replace(/\.ya?ml$/u, '')}](${web}/actions/workflows/${file}/badge.svg)](${web}/actions/workflows/${file})`);
    }
    // shields.io reads only github.com; Enterprise hosts get the native workflow badges only.
    if (repository.host === 'github.com') {
      const slug = `${repository.owner}/${repository.repo}`;
      if (badges.issues !== false) lines.push(`[![Issues](https://img.shields.io/github/issues/${slug})](${web}/issues)`);
      if (badges.pullRequests !== false) lines.push(`[![Pull requests](https://img.shields.io/github/issues-pr/${slug})](${web}/pulls)`);
      if (badges.release !== false) lines.push(`[![Release](https://img.shields.io/github/v/release/${slug})](${web}/releases)`);
    }
  }
  for (const badge of badges.custom ?? []) {
    const image = `![${badge.label}](${badge.image})`;
    lines.push(badge.link ? `[${image}](${badge.link})` : image);
  }
  return lines;
}

/** Replaces exactly one managed block; the Heroes installer section inside it is kept verbatim. */
export function renderReadme(source, lines) {
  const firstStart = source.indexOf(START);
  const firstEnd = source.indexOf(END);
  if (firstStart < 0 || firstEnd <= firstStart || source.indexOf(START, firstStart + 1) >= 0 || source.indexOf(END, firstEnd + 1) >= 0) {
    throw new Error('README must contain exactly one managed badge block');
  }
  const inner = source.slice(firstStart + START.length, firstEnd);
  const sections = inner.match(HEROES_SECTION) ?? [];
  if (sections.length > 1) throw new Error('README badge block contains more than one squad-heroes:readme-badges section');
  const block = [START, ...sections, ...lines, END].join('\n');
  return source.slice(0, firstStart) + block + source.slice(firstEnd + END.length);
}

function readConfig() {
  if (!existsSync('.squad/heroes.json')) return {};
  return JSON.parse(readFileSync('.squad/heroes.json', 'utf8'));
}

function workflowDirectoryFiles() {
  const directory = path.join('.github', 'workflows');
  return existsSync(directory) ? readdirSync(directory).filter((file) => WORKFLOW_FILE.test(file)) : [];
}

function main(argv = process.argv.slice(2)) {
  const unknown = argv.filter((arg) => !['--check', '--precommit'].includes(arg));
  if (unknown.length || argv.length > 1) throw new Error(`usage: update-badges.mjs [--check | --precommit] (got: ${argv.join(' ')})`);
  const mode = argv[0] ?? 'write';
  const config = readConfig();
  const badges = config.badges === undefined ? {} : validateBadges(config.badges);
  const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' });
  const repository = resolveRepository({ remoteUrl: remote.status === 0 ? remote.stdout : '', config });
  const workflowFiles = workflowDirectoryFiles();
  for (const file of badges.workflows ?? []) {
    if (!workflowFiles.includes(file)) console.error(`update-badges: .github/workflows/${file} not found; badge skipped`);
  }
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const source = readFileSync('README.md', 'utf8');
  const output = renderReadme(source, buildBadges({ version, repository, badges, workflowFiles }));
  if (output === source) return 0;
  if (mode === '--check') return 1;
  writeFileSync('README.md', output);
  if (mode === '--precommit') {
    const staged = spawnSync('git', ['add', '--', 'README.md'], { stdio: 'inherit' });
    if (staged.status !== 0) throw new Error('git add README.md failed');
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exitCode = 1;
  }
}
