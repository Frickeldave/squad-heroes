import test from 'node:test';
import assert from 'node:assert/strict';
import { describeSchemaChanges, manualTodo } from '../src/installer.mjs';
import { STATUS_OPTION_NAMES } from '../src/config.mjs';
import { configureBoardProject, detectBoardProjects, diffStatusOptions } from '../src/preflight.mjs';
import { commandResult } from './helpers.mjs';

const githubDefaults = [
  { id: 'a', name: 'Backlog' }, { id: 'b', name: 'Ready' }, { id: 'c', name: 'In progress' },
  { id: 'd', name: 'In review' }, { id: 'e', name: 'Done' },
];
const target = ['Backlog', 'Needs Research', 'Ready to Implement', 'In Progress', 'In Review', 'Blocked', 'Done', 'Cancelled'];

function ghWith(options, calls = [], items = []) {
  return (command, args, opts = {}) => {
    calls.push({ args, input: opts.input });
    if (args[0] === 'project' && args[1] === 'field-list') {
      return commandResult(JSON.stringify({ fields: [{ id: 'F1', name: 'Status', options }] }));
    }
    if (args[0] === 'project' && args[1] === 'item-list') {
      return commandResult(JSON.stringify({ items: items.map((status) => ({ status })), totalCount: items.length }));
    }
    if (args[0] === 'api' && args[1] === 'graphql' && args.join(' ').includes('color description')) {
      return commandResult(JSON.stringify({ data: { node: { options: options.map((option) => ({
        ...option, color: 'BLUE', description: `d-${option.id}`,
      })) } } }));
    }
    return commandResult('{}');
  };
}
const update = (calls) => calls.find(({ input }) => input?.includes('updateProjectV2Field'));
const sentOptions = (calls) => JSON.parse(update(calls).input).variables.input.singleSelectOptions;

test('the fixed Status list has eight options in the final order including Cancelled', () => {
  assert.deepEqual([...STATUS_OPTION_NAMES], target);
});

test('case-only differences are renamed with ids; missing added; unused extras removed', () => {
  const diff = diffStatusOptions(githubDefaults, target, new Map());
  assert.deepEqual(diff.renames.map(({ from, to, id }) => [from, to, id]), [
    ['In progress', 'In Progress', 'c'], ['In review', 'In Review', 'd'],
  ]);
  assert.deepEqual(diff.missing, ['Needs Research', 'Ready to Implement', 'Blocked', 'Cancelled']);
  assert.deepEqual(diff.remove, ['Ready']);
  assert.equal(diff.reorder, false);
  const text = describeSchemaChanges({
    fieldExists: true, renameOptions: [{ from: 'Needs research', to: 'Needs Research' }], missingOptions: ['Cancelled'],
    removeOptions: ['Ready'], reorderOptions: target,
  }, 'en');
  assert.match(text, /^rename "Needs research" -> "Needs Research"; add "Cancelled"; remove option: Ready; reorder options: Backlog, Needs Research,/u);
  assert.match(describeSchemaChanges({
    fieldExists: true, renameOptions: [], missingOptions: [], removeOptions: ['Ready'], reorderOptions: [],
  }, 'de'), /^Option entfernen: Ready$/u);
});

test('configure renames, reorders and removes an unused extra preserving ids and colors', () => {
  const calls = [];
  configureBoardProject('o/r', { number: 3 }, { spawn: ghWith(githubDefaults, calls, ['Backlog', 'In progress']) });
  const sent = sentOptions(calls);
  assert.deepEqual(sent.map(({ name }) => name), target);
  assert.deepEqual(sent.filter(({ id }) => id).map(({ id, name }) => [id, name]), [
    ['a', 'Backlog'], ['c', 'In Progress'], ['d', 'In Review'], ['e', 'Done'],
  ]);
  assert.ok(sent.filter(({ id }) => id).every(({ color }) => color === 'BLUE'));
  assert.equal(sent.some(({ name }) => name === 'Ready'), false);
});

test('an extra option that items use, or that cannot be checked, is kept at the end', () => {
  const used = [];
  configureBoardProject('o/r', { number: 3 }, { spawn: ghWith(githubDefaults, used, ['Ready', 'Ready']) });
  assert.deepEqual(sentOptions(used).map(({ name }) => name), [...target, 'Ready']);
  const unknown = [];
  const spawn = ghWith(githubDefaults, unknown);
  configureBoardProject('o/r', { number: 3 }, {
    spawn: (command, args, opts) => (args[1] === 'item-list' ? { status: 1, stdout: '', stderr: 'x' } : spawn(command, args, opts)),
  });
  assert.equal(sentOptions(unknown).at(-1).name, 'Ready');
  const diff = diffStatusOptions(githubDefaults, target, new Map([['Ready', 2]]));
  assert.deepEqual(diff.inUse, [{ name: 'Ready', count: 2 }]);
});

test('a matching project needs no update call and exact detection requires order and no removable extras', () => {
  const calls = [];
  configureBoardProject('o/r', { number: 3 }, { spawn: ghWith(target.map((name, index) => ({ id: `t${index}`, name })), calls) });
  assert.equal(update(calls), undefined);
  const detect = (options, items = []) => detectBoardProjects('o/r', { owner: 'o' }, {
    spawn: ghWith(options, [], items), projectCatalog: [{ number: 5, title: 'P' }],
  })[0];
  const exact = target.map((name, index) => ({ id: `t${index}`, name }));
  assert.equal(detect(exact).kind, 'exact');
  assert.equal(detect([...exact].reverse()).kind, 'adaptable');
  assert.deepEqual(detect([...exact].reverse()).reorderOptions, target);
  const withReady = [...exact, { id: 'r', name: 'Ready' }];
  assert.deepEqual(detect(withReady).removeOptions, ['Ready']);
  assert.equal(detect(withReady).kind, 'adaptable');
  assert.equal(detect(withReady, ['Ready']).kind, 'exact');
  const cased = detect(exact.map((option) => option.name === 'In Review' ? { ...option, name: 'in review ' } : option));
  assert.deepEqual(cased.renameOptions, [{ from: 'in review ', to: 'In Review' }]);
  const duplicated = detect([...exact, { id: 'x', name: 'In progress' }]);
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
  const plan = todoPlan({
    duplicateOptions: [['In Progress', 'In progress']],
    inUseOptions: [{ name: 'Ready', count: 2 }],
  });
  const en = manualTodo(plan, 'en', { spawn: viewUrl });
  assert.match(en, /^TODO – what you still have to do\n1\. Open the Project: https:\/\/github\.com\/users\/o\/projects\/3 \(o #3\)\n2\. /u);
  for (const name of ['Item closed', 'Item reopened', 'Pull request merged', 'Code review approved',
    'Code changes requested', 'Auto-close issue']) assert.match(en, new RegExp(`^   - ${name}$`, 'mu'));
  assert.match(en, /^3\. .*keep "Item added to project" enabled and set its target: Set Status → Backlog/mu);
  assert.match(en, /^4\. .*enable "Auto-add to project" for repository o\/r with filter `is:issue is:open`/mu);
  assert.match(en, /^5\. In the board view hide the columns Done and Cancelled/mu);
  assert.match(en, /^6\. .*delete the duplicate options.*"In progress"/mu);
  assert.doesNotMatch(en, /"In Progress"/u);
  assert.match(en, /^7\. Move the 2 items off the Status option "Ready"/mu);
  const de = manualTodo(plan, 'de', { spawn: viewUrl });
  assert.match(de, /^TODO – das musst du noch tun\n1\. Project öffnen:/u);
  assert.match(de, /^3\. .*„Item added to project“ aktiviert lassen.*Set Status → Backlog/mu);
  assert.match(de, /^4\. .*„Auto-add to project“ für das Repository o\/r mit dem Filter `is:issue is:open` aktivieren/mu);
  assert.match(de, /^5\. In der Board-Ansicht die Spalten Done und Cancelled ausblenden/mu);
  assert.match(de, /^6\. .*doppelten Optionen/mu);
  assert.doesNotMatch(manualTodo(todoPlan({ duplicateOptions: [] }), 'en', { spawn: viewUrl }), /^6\./mu);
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

const workflowGh = (nodes) => (_command, args) => {
  if (args[0] === 'project') return commandResult('{"id":"P3","url":"https://github.com/users/o/projects/3"}');
  return nodes === null
    ? { status: 1, stdout: '', stderr: 'scope' }
    : commandResult(JSON.stringify({ data: { node: { workflows: { nodes } } } }));
};
const every = ['Item added to project', 'Item closed', 'Item reopened', 'Pull request merged',
  'Code review approved', 'Code changes requested', 'Auto-close issue'];

test('TODO lists only built-in workflows that are still enabled', () => {
  const plan = todoPlan({});
  const some = manualTodo(plan, 'en', { spawn: workflowGh(every.map((name) => ({
    name, enabled: ['Item added to project', 'Item reopened'].includes(name),
  }))) });
  assert.match(some, /^   - Item reopened$/mu);
  assert.doesNotMatch(some, /^   - (Item closed|Pull request merged|Auto-close issue)$/mu);

  const done = manualTodo(plan, 'en', { spawn: workflowGh(every.map((name) => ({ name, enabled: name === 'Item added to project' }))) });
  assert.doesNotMatch(done, /built-in workflows/u);
  assert.match(done, /^2\. .*keep "Item added to project" enabled and set its target: Set Status → Backlog/mu);
  assert.match(done, /^3\. .*enable "Auto-add to project"/mu);
  assert.match(done, /^4\. In the board view hide the columns Done and Cancelled/mu);

  const autoAdded = manualTodo(plan, 'en', { spawn: workflowGh([
    { name: 'Item added to project', enabled: true },
    { name: 'Auto-add to project', enabled: true },
  ]) });
  assert.match(autoAdded, /^3\. .*check that "Auto-add to project" covers repository o\/r/mu);
  const subIssuesOnly = manualTodo(plan, 'en', { spawn: workflowGh([{ name: 'Auto-add sub-issues to project', enabled: true }]) });
  assert.match(subIssuesOnly, /enable "Auto-add to project"/u);

  const disabled = manualTodo(plan, 'en', { spawn: workflowGh(every.map((name) => ({ name, enabled: false }))) });
  assert.match(disabled, /enable "Item added to project" and set its target: Set Status → Backlog/u);

  const unreadable = manualTodo(plan, 'en', { spawn: workflowGh(null) });
  assert.match(unreadable, /^   - Item closed$/mu);
});

test('reorder text keeps the space in "Needs Research"', () => {
  const text = describeSchemaChanges({
    fieldExists: true, missingOptions: [], reorderOptions: ['Backlog', 'Needs Research', 'Done'],
  }, 'en');
  assert.match(text, /Backlog, Needs Research, Done/u);
});
