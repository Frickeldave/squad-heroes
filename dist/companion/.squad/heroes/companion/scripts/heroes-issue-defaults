#!/usr/bin/env node
// Default labels for new issues: an issue that arrives without any go:* label gets go:no ("not approved yet"), and
// the project's additional defaultIssueLabels from .squad/heroes.json are added when missing.
// Runs in the `defaults` job of heroes-label-enforce.yml on `issues: opened` (default-branch checkout); the issue form's `labels:` list only applies to the web form.
import { readFileSync } from 'node:fs';
import { spawnCommandSync } from './heroes-spawn.mjs';
import { fileURLToPath } from 'node:url';
import { currentGhHost, ghOptions } from './heroes-gh-host.mjs';

export const DEFAULT_GO_LABEL = 'go:no';

export function missingGoLabel(labelNames = []) {
  return !labelNames.some((name) => String(name).startsWith('go:'));
}

// A scoped default ("priority:p1") is skipped when the issue already carries a label of the same scope
// ("priority:p2"), so an explicit choice at creation wins; an unscoped default only when it is already present.
export function missingDefaultLabels(defaults = [], labelNames = []) {
  const present = labelNames.map((name) => String(name).toLowerCase());
  const scope = (name) => (name.includes(':') ? name.slice(0, name.indexOf(':') + 1) : null);
  return defaults.filter((label) => {
    const lower = label.toLowerCase();
    const prefix = scope(lower);
    return !present.some((name) => name === lower || (prefix && name.startsWith(prefix)));
  });
}

export function configuredDefaultLabels(file = '.squad/heroes.json') {
  let source;
  try {
    source = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const labels = JSON.parse(source).defaultIssueLabels ?? [];
  if (!Array.isArray(labels) || labels.some((label) => typeof label !== 'string' || !label.trim() || label.includes(','))) {
    throw new Error(`${file}: defaultIssueLabels must be an array of label names`);
  }
  return labels;
}

function addLabels(issue, labels, token) {
  const args = ['issue', 'edit', issue, ...labels.flatMap((label) => ['--add-label', label])];
  const result = spawnCommandSync('gh', args, ghOptions(currentGhHost(), { encoding: 'utf8', env: { ...process.env, GH_TOKEN: token } }));
  return result.status === 0 ? null : String(result.stderr ?? '').trim().split(/\r?\n/u)[0];
}

function main() {
  const issue = process.env.ISSUE_NUMBER;
  if (!/^\d+$/u.test(issue ?? '')) throw new Error('ISSUE_NUMBER is missing or invalid');
  const names = JSON.parse(process.env.ISSUE_LABELS || '[]');
  const defaults = missingDefaultLabels(configuredDefaultLabels(), names);
  const needsGo = missingGoLabel(names);
  if (!needsGo && defaults.length === 0) {
    return console.log(`Issue #${issue} already has a go:* label (${names.filter((name) => name.startsWith('go:')).join(', ')}) and all default labels; nothing to do.`);
  }
  const token = process.env.GH_REPOSITORY_TOKEN ?? process.env.GH_TOKEN;
  if (!token) throw new Error('Missing repository Actions token');
  // go:no first and on its own: a missing project label must never cost the approval default.
  if (needsGo) {
    const reason = addLabels(issue, [DEFAULT_GO_LABEL], token);
    if (reason !== null) {
      throw new Error(`Could not add ${DEFAULT_GO_LABEL} to #${issue}${reason ? `: ${reason}` : ''}. Is the label missing? Run the "Heroes configure labels" workflow.`);
    }
    console.log(`Issue #${issue} had no go:* label; added ${DEFAULT_GO_LABEL}.`);
  }
  if (defaults.length > 0) {
    const reason = addLabels(issue, defaults, token);
    if (reason !== null) {
      throw new Error(`Could not add ${defaults.join(', ')} to #${issue}${reason ? `: ${reason}` : ''}. defaultIssueLabels in .squad/heroes.json are project labels; create them in the repository.`);
    }
    console.log(`Issue #${issue}: added default labels ${defaults.join(', ')}.`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
