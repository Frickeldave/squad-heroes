import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { fail } from './errors.mjs';
import { assertSafeTarget, parseJsonFile, readUtf8 } from './io.mjs';
import { sha256 } from './plan.mjs';

export const OBSOLETE_MODE = 'remove-obsolete';
export const OBSOLETE_CATALOG = '.squad/heroes/obsolete-workflows.json';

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

// Only the exact stock file names in .github/workflows may ever be removed.
export function assertObsoleteTarget(productRoot, target) {
  const catalog = loadObsoleteCatalog(productRoot);
  if (!catalog.workflows.some(({ file }) => `${catalog.directory}/${file}` === target)) {
    fail('obsolete_target', `Not a known obsolete Squad workflow: ${target}`);
  }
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

function isDanglingLink(file) {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}
