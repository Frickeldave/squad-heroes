import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export class WorkspaceError extends Error {}

export function workspacePatterns(manifest) {
  const declared = manifest?.workspaces;
  if (declared === undefined) return [];
  const patterns = Array.isArray(declared) ? declared : declared?.packages;
  if (patterns === undefined) return [];
  if (!Array.isArray(patterns) || patterns.some((pattern) => typeof pattern !== 'string')) {
    throw new WorkspaceError('package.json "workspaces" must be an array of strings or { "packages": [...] }');
  }
  return patterns;
}

function patternSegments(pattern) {
  if (pattern.startsWith('!')) {
    throw new WorkspaceError(`workspace pattern "${pattern}" is negated; negated patterns are not supported, remove it or list the packages explicitly`);
  }
  if (pattern.includes('**')) {
    throw new WorkspaceError(`workspace pattern "${pattern}" uses "**"; only single-level patterns such as "packages/*" are supported`);
  }
  if (/[?[\]{}]/u.test(pattern)) {
    throw new WorkspaceError(`workspace pattern "${pattern}" uses unsupported glob syntax; only "*" within a path segment is supported`);
  }
  const segments = pattern.replaceAll('\\', '/').split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.length === 0 || path.isAbsolute(pattern) || segments.includes('..')) {
    throw new WorkspaceError(`workspace pattern "${pattern}" must be a relative path inside the repository`);
  }
  return segments;
}

function wildcard(segment) {
  const escaped = segment.split('*').map((part) => part.replace(/[.+^$()|\\]/gu, '\\$&'));
  return new RegExp(`^${escaped.join('[^/]*')}$`, 'u');
}

function expand(root, segments) {
  let candidates = [''];
  for (const segment of segments) {
    const next = [];
    for (const base of candidates) {
      if (!segment.includes('*')) {
        next.push(base ? `${base}/${segment}` : segment);
        continue;
      }
      const directory = path.join(root, base);
      if (!existsSync(directory)) continue;
      const matcher = wildcard(segment);
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        if (matcher.test(entry.name)) next.push(base ? `${base}/${entry.name}` : entry.name);
      }
    }
    candidates = next;
  }
  return candidates.sort();
}

// Resolves declared npm workspaces to package.json files. Patterns without a
// match and directories without package.json become warnings, not failures.
export function resolveWorkspaces(root = '.') {
  const rootFile = path.join(root, 'package.json');
  if (!existsSync(rootFile)) throw new WorkspaceError('package.json is missing in the repository root');
  const manifest = JSON.parse(readFileSync(rootFile, 'utf8'));
  const files = [];
  const warnings = [];
  const seen = new Set();
  for (const pattern of workspacePatterns(manifest)) {
    const segments = patternSegments(pattern);
    const globbed = pattern.includes('*');
    const directories = expand(root, segments);
    let matched = 0;
    for (const directory of directories) {
      const file = `${directory}/package.json`;
      if (!existsSync(path.join(root, file))) {
        if (!globbed) warnings.push(`workspace "${pattern}" has no package.json; skipped`);
        continue;
      }
      matched += 1;
      if (seen.has(file)) continue;
      seen.add(file);
      files.push(file);
    }
    if (globbed && matched === 0) warnings.push(`workspace pattern "${pattern}" matches no package; skipped`);
  }
  return { manifest, files, warnings };
}

export function readWorkspacePackages(root = '.') {
  const { manifest, files, warnings } = resolveWorkspaces(root);
  return {
    warnings,
    packages: [
      { file: 'package.json', manifest },
      ...files.map((file) => ({ file, manifest: JSON.parse(readFileSync(path.join(root, file), 'utf8')) })),
    ],
  };
}
