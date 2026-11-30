#!/usr/bin/env node
// Minimal gh stand-in for end-to-end installer tests. State lives in the
// JSON file named by FAKE_GH_STATE; every call is appended to FAKE_GH_LOG.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const statePath = process.env.FAKE_GH_STATE;
const stdin = args.includes('--input') ? readFileSync(0, 'utf8') : '';
appendFileSync(process.env.FAKE_GH_LOG, `${JSON.stringify({ args, stdin })}\n`);
const state = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, 'utf8'))
  : { options: ['Backlog', 'Ready', 'In progress', 'Done'] };
const out = (value) => process.stdout.write(typeof value === 'string' ? value : `${JSON.stringify(value)}\n`);
const text = args.join(' ');

if (args[0] === 'auth') out("- Token scopes: 'repo', 'project'\n");
else if (args[0] === 'api' && args[1] === 'user') out('octocat\n');
else if (args[0] === 'api' && String(args[1]).startsWith('repos/')) out({ id: 1, pull: true, push: true });
else if (args[0] === 'project' && args[1] === 'list') {
  out({ projects: [{ number: 3, title: 'board', owner: { type: 'User' } }] });
} else if (args[0] === 'project' && args[1] === 'view') {
  out({ number: 3, id: 'P3', url: 'https://github.com/users/frickeldave-test/projects/3' });
} else if (args[0] === 'project' && args[1] === 'field-list') {
  out({ fields: [{
    id: 'F1', name: 'Status', type: 'ProjectV2SingleSelectField',
    options: state.options.map((name, index) => ({ id: `o${index}`, name })),
  }] });
} else if (args[0] === 'project' && args[1] === 'item-list') out({ items: [], totalCount: 0 });
else if (args[0] === 'api' && args[1] === 'graphql') {
  if (stdin.includes('updateProjectV2Field')) {
    const input = JSON.parse(stdin).variables.input;
    state.options = input.singleSelectOptions.map((option) => option.name);
    writeFileSync(statePath, JSON.stringify(state));
    out({ data: { updateProjectV2Field: { clientMutationId: '1' } } });
  } else if (text.includes('isViewer')) {
    out({ data: { organization: null, user: { id: 'U1', login: 'frickeldave-test', __typename: 'User', isViewer: true } } });
  } else if (text.includes('projectV2(number:')) {
    out({ data: { user: { projectV2: { id: 'P3', number: 3, viewerCanUpdate: true } } } });
  } else if (text.includes('repository(owner:')) out({ data: { repository: { id: 'R1' } } });
  else if (text.includes('repositories(first:100)')) out({ data: { node: { repositories: { nodes: [] } } } });
  else if (text.includes('linkProjectV2ToRepository')) out({ data: { linkProjectV2ToRepository: { clientMutationId: '1' } } });
  else if (text.includes('workflows(first')) out({ data: { node: { workflows: { nodes: [] } } } });
  else out({ data: { node: { options: [] } } });
} else out('');
