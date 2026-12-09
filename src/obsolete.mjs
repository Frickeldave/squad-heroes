import { existsSync, lstatSync, readdirSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { fail } from './errors.mjs';
import { assertSafeTarget, parseJsonFile, readUtf8, safeRelativePath } from './io.mjs';
import { sha256 } from './plan.mjs';

export const OBSOLETE_MODE = 'remove-obsolete';
export const OBSOLETE_CATALOG = '.squad/heroes/obsolete-workflows.json';
export const RETIRED_CATALOG = '.squad/heroes/retired-files.json';
export const LEGACY_LAYER_DIR = '.github/prompts/addon-layers';
const RETIRED_HINTS = ['layer-config'];
// Paths Heroes wrote in earlier layouts: the .squad/001 profile copy, the side-by-side de/en
// charters and start prompts, removed prompts, the former prompt layer config and layers, and
// the former Copilot instructions layer, and the former issue-defaults workflow (now a job of
// heroes-label-enforce.yml). Nothing else may ever be retired.
const RETIRED_PATTERNS = [
  /^\.squad\/001\//u,
  /^\.squad\/agents\/[a-z0-9-]+\/charter\.(?:de|en)\.md$/u,
  /^\.github\/prompts\/start(?:reqeng|work|review)\.(?:de|en)\.md$/u,
  /^\.github\/prompts\/(?:BLUEPRINT\.md|fixreviewcomments\.prompt\.md)$/u,
  /^\.github\/prompts\/addon\.config\.json$/u,
  /^\.github\/prompts\/addon-layers\/(?:common|startreqeng|startwork|startreview)\.md$/u,
  /^\.github\/instructions\/customizing\.instructions\.md$/u,
  /^\.github\/workflows\/heroes-issue-defaults\.yml$/u,
];

const FILE_NAME = /^[a-z0-9][a-z0-9-]*\.yml$/u;

export function loadObsoleteCatalog(productRoot) {
  const catalog = parseJsonFile(path.join(productRoot, OBSOLETE_CATALOG));
  if (catalog.schemaVersion !== 1 || catalog.directory !== '.github/workflows' ||
      !Array.isArray(catalog.workflows)) {
    fail('obsolete_catalog', 'Invalid obsolete workflow catalog');
  }
  for (const entry of catalog.workflows) {
    if (!FILE_NAME.test(entry.file) || !Array.isArray(entry.stock) ||
        !entry.stock.every((hash) => /^[0-9a-f]{64}$/u.test(hash))) {
      fail('obsolete_catalog', `Invalid obsolete workflow entry: ${entry.file}`);
    }
  }
  return catalog;
}

export function loadRetiredCatalog(productRoot) {
  const catalog = parseJsonFile(path.join(productRoot, RETIRED_CATALOG));
  if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.files)) {
    fail('obsolete_catalog', 'Invalid retired file catalog');
  }
  for (const entry of catalog.files) {
    if (typeof entry.target !== 'string' || !safeRelativePath(entry.target) ||
        !RETIRED_PATTERNS.some((pattern) => pattern.test(entry.target)) ||
        (entry.moveTo !== undefined && (typeof entry.moveTo !== 'string' || !safeRelativePath(entry.moveTo))) ||
        (entry.hint !== undefined && !RETIRED_HINTS.includes(entry.hint)) ||
        !Array.isArray(entry.stock) || entry.stock.length === 0 ||
        !entry.stock.every((hash) => /^[0-9a-f]{64}$/u.test(hash))) {
      fail('obsolete_catalog', `Invalid retired file entry: ${entry.target}`);
    }
  }
  return catalog;
}

// Only the exact stock file names in .github/workflows and the exact retired
// companion files may ever be removed.
export function assertObsoleteTarget(productRoot, target) {
  const catalog = loadObsoleteCatalog(productRoot);
  if (catalog.workflows.some(({ file }) => `${catalog.directory}/${file}` === target)) return;
  if (loadRetiredCatalog(productRoot).files.some((entry) => entry.target === target)) return;
  fail('obsolete_target', `Not a known obsolete Squad workflow or retired Heroes file: ${target}`);
}

function matchesStock(content, stock) {
  return stock.includes(sha256(content)) || stock.includes(sha256(content.replaceAll('\r\n', '\n')));
}

// Heroes has no replacement for the Copilot coding-agent handoff, so the workflow stays
// when the roster lists @copilot.
function copilotOnRoster(repoRoot) {
  const team = path.join(repoRoot, '.squad/team.md');
  if (!existsSync(team)) return false;
  const content = readUtf8(team);
  return /^\|\s*@copilot\s*\|/imu.test(content) || content.includes('🤖 Coding Agent');
}

// choice is the global conflict decision (merge|use|keep|abort) or undefined when none was made.
export function obsoleteWorkflowOperations(repoRoot, productRoot, { choice, decisions = {} } = {}) {
  const catalog = loadObsoleteCatalog(productRoot);
  const operations = [];
  let roster;
  for (const entry of catalog.workflows) {
    const target = `${catalog.directory}/${entry.file}`;
    const absolute = path.join(repoRoot, target);
    if (!existsSync(absolute) && !isDanglingLink(absolute)) continue;
    assertSafeTarget(repoRoot, target);
    if (lstatSync(absolute).isSymbolicLink()) fail('unsafe_symlink', `Target is a symlink: ${target}`);
    const before = readUtf8(absolute);
    const state = matchesStock(before, entry.stock) ? 'stock' : 'modified';
    let retained = null;
    if (entry.retainWhen === 'copilot-coding-agent') {
      roster ??= copilotOnRoster(repoRoot);
      if (roster) retained = 'copilot';
    }
    if (!retained && decisions[target] === 'keep') retained = 'decision';
    if (!retained && choice === 'keep') retained = 'policy';
    if (!retained && (choice === 'abort' || decisions[target] === 'abort')) {
      fail('conflict_aborted', `Conflict aborted: obsolete Squad workflow ${target} would be removed`);
    }
    operations.push({
      id: `obsolete-${entry.file}`,
      target,
      owner: 'companion',
      mode: OBSOLETE_MODE,
      action: retained ? 'noop' : 'remove',
      content: '',
      before,
      obsolete: { state, ...(retained ? { retained } : {}) },
    });
  }
  return operations;
}

// Files Heroes itself installed in an earlier layout. Unchanged copies are removed;
// locally modified copies stay, because nothing replaces them at the same path. moveTo names
// the project-owned file that now takes over a retired layer's content.
export function retiredFileOperations(repoRoot, productRoot) {
  const operations = [];
  for (const entry of loadRetiredCatalog(productRoot).files) {
    const absolute = path.join(repoRoot, entry.target);
    if (!existsSync(absolute) && !isDanglingLink(absolute)) continue;
    assertSafeTarget(repoRoot, entry.target);
    if (lstatSync(absolute).isSymbolicLink()) fail('unsafe_symlink', `Target is a symlink: ${entry.target}`);
    const before = readUtf8(absolute);
    const stock = matchesStock(before, entry.stock);
    operations.push({
      id: `retired-${entry.target}`,
      target: entry.target,
      owner: 'companion',
      mode: OBSOLETE_MODE,
      action: stock ? 'remove' : 'noop',
      content: '',
      before,
      obsolete: {
        kind: 'retired',
        state: stock ? 'stock' : 'modified',
        ...(stock ? {} : { retained: 'modified' }),
        ...(entry.moveTo ? { moveTo: entry.moveTo } : {}),
        ...(entry.hint ? { hint: entry.hint } : {}),
      },
    });
  }
  return operations;
}

// Entries the former layer folder still holds after the planned removals, including
// project-own files with names Heroes never shipped; the start prompts no longer read any of them.
export function legacyLayerLeftovers(repoRoot, operations) {
  const stat = lstatSync(path.join(repoRoot, LEGACY_LAYER_DIR), { throwIfNoEntry: false });
  if (!stat?.isDirectory()) return [];
  const removed = new Set(operations
    .filter(({ mode, action }) => mode === OBSOLETE_MODE && action === 'remove')
    .map(({ target }) => target));
  return readdirSync(path.join(repoRoot, LEGACY_LAYER_DIR))
    .map((name) => `${LEGACY_LAYER_DIR}/${name}`)
    .filter((target) => !removed.has(target))
    .sort();
}

// Removes directories emptied by a retired file removal, never the top-level folder.
export function pruneEmptyParents(repoRoot, target) {
  const segments = target.split('/').slice(0, -1);
  while (segments.length > 1) {
    const directory = assertSafeTarget(repoRoot, segments.join('/'));
    const stat = lstatSync(directory, { throwIfNoEntry: false });
    if (!stat?.isDirectory() || readdirSync(directory).length > 0) return;
    rmdirSync(directory);
    segments.pop();
  }
}

function isDanglingLink(file) {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}
