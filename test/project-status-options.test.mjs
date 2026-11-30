import test from 'node:test';
import assert from 'node:assert/strict';
import { describeSchemaChanges, manualTodo } from '../src/installer.mjs';
import { configureBoardProject, detectBoardProjects, diffStatusOptions } from '../src/preflight.mjs';
import { commandResult } from './helpers.mjs';

const githubDefaults = [
  { id: 'a', name: 'Backlog' }, { id: 'b', name: 'Ready' }, { id: 'c', name: 'In progress' },
  { id: 'd', name: 'In review' }, { id: 'e', name: 'Done' },
];

function ghWith(options, calls = []) {
  return (command, args, opts = {}) => {
    calls.push({ args, input: opts.input });
    if (args[0] === 'project' && args[1] === 'field-list') {
      return commandResult(JSON.stringify({ fields: [{ id: 'F1', name: 'Status', options }] }));
    }
    if (args[0] === 'api' && args[1] === 'graphql' && args.join(' ').includes('color description')) {
      return commandResult(JSON.stringify({ data: { node: { options: options.map((option) => ({
        ...option, color: 'BLUE', description: `d-${option.id}`,
      })) } } }));
    }
    return commandResult('{}');
  };
}

test('case-only differences are renamed with their ids, only missing options are added', () => {
  const diff = diffStatusOptions(githubDefaults);
  assert.deepEqual(diff.renames.map(({ from, to, id }) => [from, to, id]), [
    ['In progress', 'In Progress', 'c'], ['In review', 'In Review', 'd'],
  ]);
  assert.deepEqual(diff.missing, ['Needs research', 'Ready to Implement', 'Blocked']);
  assert.deepEqual(diff.extra, ['Ready']);
  assert.equal(describeSchemaChanges({
    fieldExists: true, renameOptions: [{ from: 'In progress', to: 'In Progress' }], missingOptions: ['Blocked'],
  }, 'en'), 'rename "In progress" -> "In Progress"; add "Blocked"');
  assert.match(describeSchemaChanges({
    fieldExists: true, renameOptions: [{ from: 'In progress', to: 'In Progress' }], missingOptions: ['Blocked'],
  }, 'de'), /„In progress“ -> „In Progress“ umbenennen; „Blocked“ ergänzen/u);
});

test('configure renames in place preserving ids, colors and extra options without duplicates', () => {
  const calls = [];
  configureBoardProject('o/r', { number: 3 }, { spawn: ghWith(githubDefaults, calls) });
  const update = calls.find(({ input }) => input?.includes('updateProjectV2Field'));
  const sent = JSON.parse(update.input).variables.input.singleSelectOptions;
  const names = sent.map(({ name }) => name);
  assert.equal(new Set(names.map((name) => name.toLowerCase())).size, names.length);
  assert.deepEqual(sent.slice(0, 5).map(({ id, name }) => [id, name]), [
    ['a', 'Backlog'], ['b', 'Ready'], ['c', 'In Progress'], ['d', 'In Review'], ['e', 'Done'],
  ]);
  assert.ok(sent.slice(0, 5).every(({ color }) => color === 'BLUE'));
  assert.deepEqual(names.slice(5), ['Needs research', 'Ready to Implement', 'Blocked']);
});

test('detection: case-only differences are adaptable, duplicates are reported not fatal', () => {
  const target = ['Backlog', 'Needs research', 'Ready to Implement', 'In Progress', 'In Review', 'Blocked', 'Done']
    .map((name, index) => ({ id: `t${index}`, name }));
  const run = (options) => detectBoardProjects('o/r', { owner: 'o' }, {
    spawn: ghWith(options),
    projectCatalog: [{ number: 5, title: 'P' }],
  })[0];
  assert.equal(run(target).kind, 'exact');
  const cased = run(target.map((option) => option.name === 'In Review' ? { ...option, name: 'in review ' } : option));
  assert.equal(cased.kind, 'adaptable');
  assert.deepEqual(cased.renameOptions, [{ from: 'in review ', to: 'In Review' }]);
  const duplicated = run([...target, { id: 'x', name: 'In progress' }]);
  assert.equal(duplicated.kind, 'exact');
  assert.deepEqual(duplicated.duplicateOptions, [['In Progress', 'In progress']]);
});

const todoPlan = (schema) => ({
  config: { repository: 'o/r', extensions: { 'board-sync': { owner: 'o', number: 3 } } },
  operations: [
    { id: 'heroes-state', content: JSON.stringify({ extensions: { 'board-sync': { owner: 'o', number: 3 } } }) },
    { id: 'project-schema', actionDetails: { currentSchema: schema } },
  ],
});
const viewUrl = () => commandResult('{"url":"https://github.com/users/o/projects/3"}');

test('TODO block lists project link, built-in workflows and duplicate cleanup as a numbered checklist', () => {
  const plan = todoPlan({ duplicateOptions: [['In Progress', 'In progress']], extraOptions: ['Ready'] });
  const en = manualTodo(plan, 'en', { spawn: viewUrl });
  assert.match(en, /^TODO – what you still have to do\n1\. Open the Project: https:\/\/github\.com\/users\/o\/projects\/3 \(o #3\)\n2\. /u);
  for (const name of ['Item closed', 'Item reopened', 'Pull request merged', 'Code review approved',
    'Code changes requested', 'Auto-close issue']) assert.match(en, new RegExp(`^   - ${name}$`, 'mu'));
  assert.match(en, /Keep "Item added to project" enabled\./u);
  assert.match(en, /^3\. .*delete the duplicate options.*"In progress"/mu);
  assert.doesNotMatch(en, /"In Progress"/u);
  assert.match(en, /Ready/u);
  const de = manualTodo(plan, 'de', { spawn: viewUrl });
  assert.match(de, /^TODO – das musst du noch tun\n1\. Project öffnen:/u);
  assert.match(de, /^3\. .*doppelten Optionen/mu);
  assert.doesNotMatch(manualTodo(todoPlan({ duplicateOptions: [] }), 'en', { spawn: viewUrl }), /^3\./mu);
  assert.match(manualTodo(plan, 'en', { preview: true }), /^TODO – what you will have to do after a real run\n1\. Open the Project: o #3\n/u);
});

test('TODO heading is cyan only on a TTY without NO_COLOR, and absent without board sync', () => {
  const plan = todoPlan({});
  const render = (stream, env) => manualTodo(plan, 'en', { spawn: viewUrl, color: true, stream, env });
  assert.match(render({ isTTY: true }, {}), /^\x1B\[36mTODO – what you still have to do\x1B\[0m\n/u);
  assert.doesNotMatch(render({ isTTY: false }, {}), /\x1B/u);
  assert.doesNotMatch(render({ isTTY: true }, { NO_COLOR: '1' }), /\x1B/u);
  assert.equal(manualTodo({ ...plan, config: { repository: 'o/r' } }, 'en', { spawn: viewUrl }), '');
});
