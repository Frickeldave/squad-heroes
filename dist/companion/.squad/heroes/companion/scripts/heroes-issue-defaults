#!/usr/bin/env node
// Default approval label: an issue that arrives without any go:* label gets go:no ("not approved yet").
// Runs from the heroes-issue-defaults workflow on `issues: opened`; the issue form's `labels:` list only applies to the web form.
import { spawnCommandSync } from './heroes-spawn.mjs';
import { fileURLToPath } from 'node:url';
import { currentGhHost, ghOptions } from './heroes-gh-host.mjs';

export const DEFAULT_GO_LABEL = 'go:no';

export function missingGoLabel(labelNames = []) {
  return !labelNames.some((name) => String(name).startsWith('go:'));
}

function main() {
  const issue = process.env.ISSUE_NUMBER;
  if (!/^\d+$/u.test(issue ?? '')) throw new Error('ISSUE_NUMBER is missing or invalid');
  const names = JSON.parse(process.env.ISSUE_LABELS || '[]');
  if (!missingGoLabel(names)) return console.log(`Issue #${issue} already has a go:* label (${names.filter((name) => name.startsWith('go:')).join(', ')}); nothing to do.`);
  const token = process.env.GH_REPOSITORY_TOKEN ?? process.env.GH_TOKEN;
  if (!token) throw new Error('Missing repository Actions token');
  const result = spawnCommandSync('gh', ['issue', 'edit', issue, '--add-label', DEFAULT_GO_LABEL], ghOptions(currentGhHost(), { encoding: 'utf8', env: { ...process.env, GH_TOKEN: token } }));
  if (result.status !== 0) {
    const reason = String(result.stderr ?? '').trim().split(/\r?\n/u)[0];
    throw new Error(`Could not add ${DEFAULT_GO_LABEL} to #${issue}${reason ? `: ${reason}` : ''}. Is the label missing? Run the "Heroes configure labels" workflow.`);
  }
  console.log(`Issue #${issue} had no go:* label; added ${DEFAULT_GO_LABEL}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
