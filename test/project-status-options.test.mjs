import test from 'node:test';
import assert from 'node:assert/strict';
import { boardNextSteps, describeSchemaChanges } from '../src/installer.mjs';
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

test('next steps block repeats the built-in workflow hint with project number and link', () => {
  const plan = {
    config: { repository: 'o/r', extensions: { 'board-sync': { owner: 'o', number: 3 } } },
    operations: [{ id: 'heroes-state', content: JSON.stringify({ extensions: { 'board-sync': { owner: 'o', number: 3 } } }) }],
  };
  const spawn = () => commandResult('{"url":"https://github.com/users/o/projects/3"}');
  const en = boardNextSteps(plan, 'en', { spawn });
  assert.match(en, /^Next steps:/u);
  assert.match(en, /Project #3/u);
  assert.match(en, /https:\/\/github\.com\/users\/o\/projects\/3/u);
  assert.match(en, /Item closed/u);
  assert.match(boardNextSteps(plan, 'de', { spawn }), /^Nächste Schritte:/u);
  assert.equal(boardNextSteps({ ...plan, config: { repository: 'o/r' } }, 'en', { spawn }), '');
});
