#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// The Project board status is leading; labels never drive it. The only automatic
// write is: merged PR into a deployment branch -> each closing-reference issue
// moves In Progress -> In Review. Every other status is left to humans/flows.

const dryRun = process.argv.includes('--dry-run');
const owner = process.env.HEROES_PROJECT_OWNER;
const number = process.env.HEROES_PROJECT_NUMBER;
const field = process.env.HEROES_PROJECT_STATUS_FIELD;
const sourceStatus = process.env.HEROES_PROJECT_STATUS_IN_PROGRESS;
const targetStatus = process.env.HEROES_PROJECT_STATUS_IN_REVIEW;
const repository = process.env.GITHUB_REPOSITORY;
const baseBranches = JSON.parse(process.env.HEROES_SYNC_BASE_BRANCHES ?? '[]');
if (!owner || !number || !field || !sourceStatus || !targetStatus || !repository || baseBranches.length === 0) {
  throw new Error('Board sync requires complete Project owner, number, status field, status option names and base branches');
}

function gh(args) {
  const isProject = args[0] === 'project' ||
    (args[0] === 'api' && args[1] === 'graphql' && args.join(' ').includes('ProjectV2'));
  const token = isProject
    ? process.env.GH_PROJECT_TOKEN
    : (process.env.GH_REPOSITORY_TOKEN ?? process.env.GH_TOKEN);
  if (!token) throw new Error(`Missing ${isProject ? 'Project' : 'repository'} Actions token`);
  let last;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = spawnSync('gh', args, {
      encoding: 'utf8',
      env: { ...process.env, GH_TOKEN: token },
    });
    if (result.status === 0) return result.stdout.trim();
    last = result;
    if (attempt < 3) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 250);
  }
  throw new Error(`gh failed after retry: ${last?.stderr.trim()}`);
}

function pullRequest() {
  if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    const input = process.env.HEROES_PR_NUMBER;
    if (!/^\d+$/u.test(input ?? '')) throw new Error('workflow_dispatch requires a numeric pull request number');
    return JSON.parse(gh(['api', `repos/${repository}/pulls/${input}`]));
  }
  const payload = process.env.GITHUB_EVENT_PATH
    ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
    : null;
  return payload?.pull_request ?? null;
}

function closingIssues(body) {
  const pattern = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/giu;
  const numbers = new Set();
  for (const match of String(body ?? '').matchAll(pattern)) {
    if (!match[1] || match[1].toLowerCase() === repository.toLowerCase()) numbers.add(Number(match[2]));
  }
  return [...numbers];
}

function statusOf(item) {
  const camel = field.split(/\s+/u)
    .map((word, index) => index === 0 ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1).toLowerCase())
    .join('');
  for (const key of [field, field.toLowerCase(), camel]) {
    const value = item.fieldValues?.[key] ?? item[key];
    if (value !== undefined) return value?.name ?? value;
  }
  return null;
}

const pr = pullRequest();
if (!pr?.merged_at && pr?.merged !== true) {
  console.log('Pull request is not merged; nothing to sync');
  process.exit(0);
}
if (!baseBranches.includes(pr.base?.ref)) {
  console.log(`Pull request merged into "${pr.base?.ref}", not a deployment branch; nothing to sync`);
  process.exit(0);
}
const references = closingIssues(pr.body);
if (references.length === 0) {
  console.log('Pull request has no closing issue references; nothing to sync');
  process.exit(0);
}

// Verify writable Project access before the first side effect.
const access = JSON.parse(gh([
  'api', 'graphql',
  '-f', 'query=query($login:String!,$number:Int!){repositoryOwner(login:$login){... on ProjectV2Owner{projectV2(number:$number){id viewerCanUpdate}}}}',
  '-F', `login=${owner}`, '-F', `number=${number}`,
]));
const project = access?.data?.repositoryOwner?.projectV2;
if (!project?.id || project.viewerCanUpdate !== true) {
  throw new Error('Project is not writable with HEROES_PROJECT_TOKEN (the project scope with write access is required)');
}
const fields = JSON.parse(gh(['project', 'field-list', number, '--owner', owner, '--format', 'json']));
const fieldDefinition = fields.fields.find((candidate) => candidate.name === field);
const option = fieldDefinition?.options?.find((candidate) => candidate.name === targetStatus);
if (!fieldDefinition) throw new Error(`Project field is missing: ${field}`);
if (!option) throw new Error(`Project status option is missing: ${targetStatus}`);

const items = JSON.parse(gh(['project', 'item-list', number, '--owner', owner, '--limit', '10000', '--format', 'json'])).items;
for (const issueNumber of references) {
  const item = items.find((candidate) =>
    candidate.content?.number === issueNumber &&
    (!candidate.content.repository || candidate.content.repository.toLowerCase() === repository.toLowerCase()));
  if (!item) {
    console.log(`#${issueNumber} is not on the Project board; skipping`);
    continue;
  }
  const current = statusOf(item);
  if (current !== sourceStatus) {
    console.log(`#${issueNumber} stays at ${current ?? '(unset)'}; only ${sourceStatus} -> ${targetStatus} is automated`);
    continue;
  }
  console.log(`${dryRun ? 'would move' : 'moving'} #${issueNumber}: ${sourceStatus} -> ${targetStatus}`);
  if (dryRun) continue;
  gh(['project', 'item-edit', '--id', item.id, '--project-id', project.id, '--field-id', fieldDefinition.id, '--single-select-option-id', option.id]);
}
