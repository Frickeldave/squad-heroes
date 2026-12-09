#!/usr/bin/env node
// Minimal gh stand-in for end-to-end installer tests. State lives in the
// JSON file named by FAKE_GH_STATE; every call (args, stdin, GH_HOST) is appended to FAKE_GH_LOG.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const statePath = process.env.FAKE_GH_STATE;
const stdin = args.includes('--input') ? readFileSync(0, 'utf8') : '';
appendFileSync(process.env.FAKE_GH_LOG, `${JSON.stringify({ args, stdin, host: process.env.GH_HOST ?? null })}\n`);
const state = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, 'utf8'))
  : { options: ['Backlog', 'Ready', 'In progress', 'Done'] };
const out = (value) => process.stdout.write(typeof value === 'string' ? value : `${JSON.stringify(value)}\n`);
const text = args.join(' ');
const projectNumber = state.created ? 7 : 3;

if (args[0] === 'auth') out("- Token scopes: 'repo', 'project'\n");
else if (args[0] === 'api' && args[1] === 'user') out('octocat\n');
else if (args[0] === 'api' && String(args[1]).startsWith('repos/') && state.repositoryMissing) {
  process.stderr.write('gh: Not Found (HTTP 404)\n');
  process.exitCode = 1;
} else if (args[0] === 'api' && String(args[1]).startsWith('repos/')) out({ id: 1, pull: true, push: true });
else if (args[0] === 'variable' && (state.variableDenied ?? []).includes(args[2])) {
  // state.variableDenied: variable names whose `gh variable set` fails like a missing admin right
  process.stderr.write('HTTP 403: Resource not accessible by integration\n');
  process.exitCode = 1;
} else if (args[0] === 'label' && args[1] === 'list') {
  // state.labels: names (no colour/description) or { name, color, description }
  out((state.labels ?? []).map((label) => (typeof label === 'string' ? { name: label } : label)));
} else if (args[0] === 'label' && (args[1] === 'create' || args[1] === 'edit')) {
  const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const label = { name: args[2], color: flag('--color'), description: flag('--description') };
  const others = (state.labels ?? []).filter((entry) => (typeof entry === 'string' ? entry : entry.name) !== args[2]);
  state.labels = [...others, label];
  writeFileSync(statePath, JSON.stringify(state));
  out('');
} else if (args[0] === 'project' && args[1] === 'list') {
  // state.empty: no Project until createProjectV2 ran (then the new one is number 7)
  out({ projects: state.empty && !state.created ? [] : [{ number: projectNumber, title: state.title ?? 'board', owner: { type: 'User' } }] });
} else if (args[0] === 'project' && args[1] === 'view') {
  out({ number: projectNumber, id: `P${projectNumber}`, url: `https://github.com/users/example-test/projects/${projectNumber}` });
} else if (args[0] === 'project' && args[1] === 'field-list') {
  out({ fields: [{
    id: 'F1', name: 'Status', type: 'ProjectV2SingleSelectField',
    options: state.options.map((name, index) => ({ id: `o${index}`, name })),
  }] });
} else if (args[0] === 'project' && args[1] === 'item-list') out({ items: [], totalCount: 0 });
else if (args[0] === 'api' && args[1] === 'graphql') {
  if (text.includes('createProjectV2(')) {
    state.created = true;
    state.title = args.find((arg) => arg.startsWith('title='))?.slice(6);
    writeFileSync(statePath, JSON.stringify(state));
    out({ data: { createProjectV2: { projectV2: { id: 'P7', number: 7, title: state.title, viewerCanUpdate: true } } } });
  } else if (stdin.includes('updateProjectV2Field')) {
    const input = JSON.parse(stdin).variables.input;
    state.options = input.singleSelectOptions.map((option) => option.name);
    writeFileSync(statePath, JSON.stringify(state));
    out({ data: { updateProjectV2Field: { clientMutationId: '1' } } });
  } else if (stdin.includes('updateProjectV2View')) {
    out({ data: { updateProjectV2View: { projectV2View: {
      id: 'V7-1', number: 1, name: 'Board', layout: 'BOARD_LAYOUT', groupByFields: { nodes: [] },
      configuration: { visibleFields: { nodes: [{ id: 'F-title', name: 'Title' }, { id: 'F-labels', name: 'Labels' }] } },
    } } } });
  } else if (text.includes('views(first:100)')) {
    out({ data: { node: { fields: { nodes: [{ id: 'F-title', name: 'Title', dataType: 'TITLE' }, { id: 'F-labels', name: 'Labels', dataType: 'LABELS' }] }, views: { nodes: [{
      id: 'V7-1', number: 1, name: 'View 1', layout: 'TABLE_LAYOUT', groupByFields: { nodes: [] },
      configuration: { visibleFields: { nodes: [{ id: 'F-title', name: 'Title' }] } },
    }] } } } });
  } else if (text.includes('isViewer')) {
    out({ data: { organization: null, user: { id: 'U1', login: 'example-test', __typename: 'User', isViewer: true } } });
  } else if (text.includes('projectV2(number:')) {
    out({ data: { user: { projectV2: { id: `P${projectNumber}`, number: projectNumber, viewerCanUpdate: true } } } });
  } else if (text.includes('repository(owner:')) out({ data: { repository: { id: 'R1' } } });
  else if (text.includes('repositories(first:100)')) out({ data: { node: { repositories: { nodes: [] } } } });
  else if (text.includes('linkProjectV2ToRepository')) out({ data: { linkProjectV2ToRepository: { clientMutationId: '1' } } });
  else if (text.includes('workflows(first')) out({ data: { node: { workflows: { nodes: [] } } } });
  else out({ data: { node: { options: [] } } });
} else out('');
