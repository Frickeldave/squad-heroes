#!/usr/bin/env node
// Cosmetic go:* label mirror: Project status "Backlog" shows go:no, "Needs Research" shows go:needs-research.
// Purely visual: no gate, flow or workflow depends on these two labels (start-work only reads go:yes, which is Tony's and
// is never set, removed or replaced here). The script only READS the Project and only writes labels: labels never drive
// the status. It derives the label from the CURRENT status of each open issue, so it is idempotent and needs no memory of
// the previous status. Triggers (see the workflow): schedule/workflow_dispatch polling works for user and organization
// Projects; repository_dispatch carries a forwarded organization `projects_v2_item` webhook payload (changes.field_value.from/to).
import { spawnCommandSync } from './heroes-spawn.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { heroesLabels } from './heroes-labels.mjs';
import { currentGhHost, ghOptions } from './heroes-gh-host.mjs';
import { classifyGhFailure, readProjectItems } from './heroes-project-items.mjs';

export const STATUS_LABELS = Object.freeze({
  Backlog: 'go:no',
  'Needs Research': 'go:needs-research',
});
export const COSMETIC_LABELS = Object.freeze(Object.values(STATUS_LABELS));

const names = (labels = []) =>
  labels.map((label) => (typeof label === 'string' ? label : label?.name)).filter(Boolean);

// Decides what to change for one issue. go:yes (Tony's approval) and any unknown go:* label keep the issue untouched.
export function planLabelChange({ status, labels = [] }) {
  const wanted = STATUS_LABELS[status];
  if (!wanted) return { action: 'skip', reason: `status "${status ?? '(unset)'}" is not mirrored` };
  const present = names(labels);
  if (present.includes('go:yes'))
    return { action: 'skip', reason: "has go:yes (Tony's approval); labels left untouched" };
  const foreign = present.filter(
    (name) => name.startsWith('go:') && !COSMETIC_LABELS.includes(name)
  );
  if (foreign.length)
    return { action: 'skip', reason: `has ${foreign.join(', ')}; labels left untouched` };
  const remove = COSMETIC_LABELS.filter((name) => name !== wanted && present.includes(name));
  const add = present.includes(wanted) ? [] : [wanted];
  if (!add.length && !remove.length) return { action: 'ok', reason: `already ${wanted}` };
  return { action: 'change', add, remove, wanted };
}

// Parses an organization `projects_v2_item` webhook payload (direct, or forwarded as repository_dispatch client_payload).
export function parseProjectItemEvent(payload, { projectNumber } = {}) {
  const body = payload?.client_payload?.projects_v2_item ? payload.client_payload : payload;
  const item = body?.projects_v2_item;
  if (!item) return { relevant: false, reason: 'no projects_v2_item payload' };
  if (body.action && body.action !== 'edited')
    return { relevant: false, reason: `action "${body.action}" is not a field edit` };
  const change = body.changes?.field_value;
  if (!change) return { relevant: false, reason: 'no field value change' };
  if (String(change.field_name ?? '').toLowerCase() !== 'status')
    return { relevant: false, reason: `field "${change.field_name}" is not Status` };
  if (
    projectNumber &&
    change.project_number !== undefined &&
    String(change.project_number) !== String(projectNumber)
  ) {
    return {
      relevant: false,
      reason: `Project #${change.project_number} is not the configured Project #${projectNumber}`,
    };
  }
  if (item.content_type && item.content_type !== 'Issue')
    return { relevant: false, reason: `item is a ${item.content_type}, not an Issue` };
  const label = (value) => (typeof value === 'string' ? value : (value?.name ?? null));
  const from = label(change.from);
  const to = label(change.to);
  if (!STATUS_LABELS[to])
    return { relevant: false, reason: `new status "${to ?? '(unset)'}" is not mirrored` };
  if (!item.content_node_id) return { relevant: false, reason: 'no content_node_id' };
  return { relevant: true, from, to, contentNodeId: item.content_node_id };
}

const repositoryOf = (item) =>
  String(item.content?.repository ?? '')
    .replace(/^https:\/\/github\.com\//u, '')
    .toLowerCase();

export function projectIssues(items, repository) {
  return items
    .filter(
      (item) =>
        item.content?.type === 'Issue' &&
        Number.isInteger(Number(item.content.number)) &&
        (!item.content.repository || repositoryOf(item) === repository.toLowerCase())
    )
    .map((item) => ({
      number: Number(item.content.number),
      status: item.status ?? item.fieldValues?.Status?.name ?? item.fieldValues?.Status ?? null,
      labels: Array.isArray(item.labels) ? names(item.labels) : null,
    }));
}

// Core run with an injected `gh(args) -> { status, stdout, stderr }`, so tests need no process.
export function syncGoLabels({
  gh,
  repository,
  owner,
  number,
  only = null,
  dryRun = false,
  log = console.log,
}) {
  const issues = projectIssues(readProjectItems({ gh, owner, number }), repository);
  const summary = { checked: 0, changed: 0, untouched: 0, failed: [] };
  for (const issue of issues) {
    if (only !== null && issue.number !== only) continue;
    if (!STATUS_LABELS[issue.status]) continue;
    summary.checked += 1;
    let plan = issue.labels ? planLabelChange(issue) : { action: 'change' };
    if (plan.action === 'ok') continue;
    if (plan.action === 'skip') {
      summary.untouched += 1;
      log(`#${issue.number} (${issue.status}): ${plan.reason}`);
      continue;
    }
    // Re-read right before writing: labels may have changed since the Project listing (for example Tony set go:yes).
    const view = gh([
      'issue',
      'view',
      String(issue.number),
      '--repo',
      repository,
      '--json',
      'state,labels',
    ]);
    if (view.status !== 0) {
      summary.failed.push(
        `#${issue.number}: ${String(view.stderr).trim().split(/\r?\n/u)[0] || 'issue lookup failed'}`
      );
      continue;
    }
    const fresh = JSON.parse(view.stdout || '{}');
    if (String(fresh.state).toUpperCase() !== 'OPEN') {
      log(
        `#${issue.number} is ${String(fresh.state).toLowerCase()}; closed issues are not touched`
      );
      continue;
    }
    plan = planLabelChange({ status: issue.status, labels: fresh.labels });
    if (plan.action === 'ok') continue;
    if (plan.action === 'skip') {
      summary.untouched += 1;
      log(`#${issue.number} (${issue.status}): ${plan.reason}`);
      continue;
    }
    log(
      `${dryRun ? 'would set' : 'setting'} #${issue.number} (${issue.status}): ${plan.add
        .map((name) => `+${name}`)
        .concat(plan.remove.map((name) => `-${name}`))
        .join(' ')}`
    );
    if (dryRun) continue;
    const edit = [
      'issue',
      'edit',
      String(issue.number),
      '--repo',
      repository,
      ...plan.add.flatMap((name) => ['--add-label', name]),
      ...plan.remove.flatMap((name) => ['--remove-label', name]),
    ];
    let result = gh(edit);
    if (
      result.status !== 0 &&
      /not found|could not add label/iu.test(`${result.stderr}${result.stdout}`)
    ) {
      // heroes-configure normally creates the label; create it on demand from the shared catalog instead of failing.
      const definition = heroesLabels([]).find(({ name }) => name === plan.wanted);
      const created = gh([
        'label',
        'create',
        plan.wanted,
        '--repo',
        repository,
        '--color',
        definition.color,
        '--description',
        definition.description,
      ]);
      if (created.status === 0) result = gh(edit);
    }
    if (result.status !== 0) {
      summary.failed.push(
        `#${issue.number}: ${String(result.stderr).trim().split(/\r?\n/u)[0] || 'label edit failed'}`
      );
      continue;
    }
    summary.changed += 1;
  }
  // A single-issue run (issue event) can find the issue not on the board yet (the item is added a moment after `opened`) or in another status.
  if (only !== null && !summary.checked) {
    const seen = issues.find((issue) => issue.number === only);
    log(
      `#${only}: ${seen ? `status "${seen.status ?? '(unset)'}" is not mirrored` : 'not on the board (yet)'}; nothing to do.`
    );
  }
  return summary;
}

function realGh(args) {
  const isProject = args[0] === 'project' || args.some((arg) => /projectV2\(/u.test(arg));
  const token = isProject
    ? process.env.GH_PROJECT_TOKEN
    : (process.env.GH_REPOSITORY_TOKEN ?? process.env.GH_TOKEN);
  if (!token) throw new Error(`Missing ${isProject ? 'Project' : 'repository'} Actions token`);
  let result;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    result = spawnCommandSync(
      'gh',
      args,
      ghOptions(currentGhHost(), {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GH_TOKEN: token },
      })
    );
    if (
      result.status === 0 ||
      !/temporary conflict|try again|50\d|rate limit/iu.test(String(result.stderr))
    )
      break;
    if (attempt < 3) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 500);
  }
  return {
    status: result.error ? null : (result.status ?? null),
    error: result.error,
    signal: result.signal,
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
}

// Issue number for a forwarded webhook payload (content node id -> issue of this repository).
function issueFromNode(gh, nodeId, repository) {
  const result = gh([
    'api',
    'graphql',
    '-f',
    'query=query($id:ID!){node(id:$id){... on Issue{number repository{nameWithOwner}}}}',
    '-F',
    `id=${nodeId}`,
  ]);
  if (result.status !== 0)
    throw new Error(
      `Issue for the Project item could not be resolved: ${classifyGhFailure(result)}`
    );
  const issue = JSON.parse(result.stdout || '{}')?.data?.node;
  if (!issue?.number || issue.repository?.nameWithOwner?.toLowerCase() !== repository.toLowerCase())
    return null;
  return Number(issue.number);
}

function main() {
  const owner = process.env.HEROES_PROJECT_OWNER;
  const number = process.env.HEROES_PROJECT_NUMBER;
  const repository = process.env.GITHUB_REPOSITORY;
  if (!owner || !number || !repository)
    throw new Error(
      'Go-label sync requires HEROES_PROJECT_OWNER, HEROES_PROJECT_NUMBER and GITHUB_REPOSITORY'
    );
  let only = null;
  if (/^\d+$/u.test(process.env.HEROES_ISSUE_NUMBER ?? ''))
    only = Number(process.env.HEROES_ISSUE_NUMBER);
  if (process.env.GITHUB_EVENT_NAME === 'repository_dispatch' && process.env.GITHUB_EVENT_PATH) {
    const parsed = parseProjectItemEvent(
      JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')),
      { projectNumber: number }
    );
    if (!parsed.relevant) return console.log(`Nothing to do: ${parsed.reason}.`);
    console.log(`Project event: Status ${parsed.from ?? '(unset)'} -> ${parsed.to}.`);
    only = issueFromNode(realGh, parsed.contentNodeId, repository);
    if (only === null)
      return console.log('The item is not an issue of this repository; nothing to do.');
  }
  const summary = syncGoLabels({
    gh: realGh,
    repository,
    owner,
    number,
    only,
    dryRun: process.argv.includes('--dry-run'),
  });
  console.log(
    `Go-label sync: ${summary.checked} issue(s) in Backlog/Needs Research checked, ${summary.changed} changed, ${summary.untouched} left untouched.`
  );
  if (summary.failed.length) throw new Error(`Could not update: ${summary.failed.join('; ')}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
