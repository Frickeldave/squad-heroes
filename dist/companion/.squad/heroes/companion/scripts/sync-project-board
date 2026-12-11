#!/usr/bin/env node
import { spawnCommandSync } from './heroes-spawn.mjs';
import { readFileSync } from 'node:fs';
import { currentGhHost, ghOptions } from './heroes-gh-host.mjs';
import { classifyGhFailure, readProjectItems } from './heroes-project-items.mjs';

// The Project board status is leading; labels never drive it. The only automatic
// write is: merged PR into the integration branch (first deployment branch) -> each
// closing-reference issue (GraphQL closingIssuesReferences) moves In Progress -> In Review. Every other status is left to humans/flows.

const dryRun = process.argv.includes('--dry-run');
const owner = process.env.HEROES_PROJECT_OWNER;
const number = process.env.HEROES_PROJECT_NUMBER;
const field = 'Status';
const sourceStatus = 'In Progress';
const targetStatus = 'In Review';
const repository = process.env.GITHUB_REPOSITORY;
const baseBranch = process.env.HEROES_SYNC_BASE_BRANCH;
if (!owner || !number || !field || !sourceStatus || !targetStatus || !repository || !baseBranch) {
  throw new Error(
    'Board sync requires complete Project owner, number, status field, status option names and integration branch'
  );
}

function ghRun(args) {
  const isProject =
    args[0] === 'project' ||
    (args[0] === 'api' &&
      args[1] === 'graphql' &&
      (args.join(' ').includes('ProjectV2') || args.some((arg) => /projectV2\(/u.test(arg))));
  const token = isProject
    ? process.env.GH_PROJECT_TOKEN
    : (process.env.GH_REPOSITORY_TOKEN ?? process.env.GH_TOKEN);
  if (!token) throw new Error(`Missing ${isProject ? 'Project' : 'repository'} Actions token`);
  let last;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = spawnCommandSync(
      'gh',
      args,
      ghOptions(currentGhHost(), {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GH_TOKEN: token },
      })
    );
    last = result;
    if (result.status === 0 || result.error) break;
    if (attempt < 3) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 250);
  }
  return {
    status: last.error ? null : (last.status ?? null),
    error: last.error,
    signal: last.signal,
    stdout: String(last.stdout ?? ''),
    stderr: String(last.stderr ?? ''),
  };
}

function gh(args) {
  const result = ghRun(args);
  if (result.status === 0) return result.stdout.trim();
  throw new Error(`gh failed: ${classifyGhFailure(result)}`);
}

function pullRequest() {
  if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    const input = process.env.HEROES_PR_NUMBER;
    if (!/^\d+$/u.test(input ?? ''))
      throw new Error('workflow_dispatch requires a numeric pull request number');
    return JSON.parse(gh(['api', `repos/${repository}/pulls/${input}`]));
  }
  const payload = process.env.GITHUB_EVENT_PATH
    ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
    : null;
  return payload?.pull_request ?? null;
}

// Closing references as GitHub resolves them (not a text match); pull requests are never issues here.
function closingIssues(prNumber) {
  const [repoOwner, repoName] = repository.split('/');
  const payload = JSON.parse(
    gh([
      'api',
      'graphql',
      '-f',
      'query=query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){closingIssuesReferences(first:50){nodes{number repository{nameWithOwner}}}}}}',
      '-F',
      `owner=${repoOwner}`,
      '-F',
      `name=${repoName}`,
      '-F',
      `number=${prNumber}`,
    ])
  );
  const nodes = payload?.data?.repository?.pullRequest?.closingIssuesReferences?.nodes;
  if (!Array.isArray(nodes)) throw new Error('Closing references could not be read');
  return [
    ...new Set(
      nodes
        .filter(
          (node) => node?.repository?.nameWithOwner?.toLowerCase() === repository.toLowerCase()
        )
        .map((node) => Number(node.number))
    ),
  ];
}

function statusOf(item) {
  const camel = field
    .split(/\s+/u)
    .map((word, index) =>
      index === 0 ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1).toLowerCase()
    )
    .join('');
  for (const key of [field, field.toLowerCase(), camel]) {
    const value = item.fieldValues?.[key] ?? item[key];
    if (value !== undefined) return value?.name ?? value;
  }
  return null;
}

const pr = pullRequest();
if (!pr?.merged_at && pr?.merged !== true) {
  console.log(
    'Pull request was closed without a merge; the status stays unchanged (a human decides: Blocked, Cancelled, Backlog or a new PR); Done is never written'
  );
  process.exit(0);
}
if (pr.base?.ref !== baseBranch) {
  console.log(
    `Pull request merged into "${pr.base?.ref}", not the integration branch "${baseBranch}"; nothing to sync`
  );
  process.exit(0);
}
const references = closingIssues(pr.number);
if (references.length === 0) {
  console.log('Pull request has no closing issue references; nothing to sync');
  process.exit(0);
}

// Verify writable Project access before the first side effect.
const access = JSON.parse(
  gh([
    'api',
    'graphql',
    '-f',
    'query=query($login:String!,$number:Int!){repositoryOwner(login:$login){... on ProjectV2Owner{projectV2(number:$number){id viewerCanUpdate}}}}',
    '-F',
    `login=${owner}`,
    '-F',
    `number=${number}`,
  ])
);
const project = access?.data?.repositoryOwner?.projectV2;
if (!project?.id || project.viewerCanUpdate !== true) {
  throw new Error(
    'Project is not writable with HEROES_PROJECT_TOKEN (the project scope with write access is required)'
  );
}
const fields = JSON.parse(
  gh(['project', 'field-list', number, '--owner', owner, '--format', 'json'])
);
const fieldDefinition = fields.fields.find((candidate) => candidate.name === field);
const option = fieldDefinition?.options?.find((candidate) => candidate.name === targetStatus);
if (!fieldDefinition) throw new Error(`Project field is missing: ${field}`);
if (!option) throw new Error(`Project status option is missing: ${targetStatus}`);

const items = readProjectItems({ gh: ghRun, owner, number });
for (const issueNumber of references) {
  const item = items.find(
    (candidate) =>
      candidate.content?.number === issueNumber &&
      (!candidate.content.repository ||
        candidate.content.repository.toLowerCase() === repository.toLowerCase())
  );
  if (!item) {
    console.log(`#${issueNumber} is not on the Project board; skipping`);
    continue;
  }
  const current = statusOf(item);
  if (current !== sourceStatus) {
    console.log(
      `#${issueNumber} stays at ${current ?? '(unset)'}; only ${sourceStatus} -> ${targetStatus} is automated`
    );
    continue;
  }
  console.log(
    `${dryRun ? 'would move' : 'moving'} #${issueNumber}: ${sourceStatus} -> ${targetStatus}`
  );
  if (dryRun) continue;
  gh([
    'project',
    'item-edit',
    '--id',
    item.id,
    '--project-id',
    project.id,
    '--field-id',
    fieldDefinition.id,
    '--single-select-option-id',
    option.id,
  ]);
}
