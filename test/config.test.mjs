import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_OPTION_NAMES,
  STATUS_OPTIONS,
  buildHeroesConfig,
  migrateHeroesConfig,
  validateDeploymentBranches,
  validateHeroesConfig,
} from '../src/config.mjs';

const valid = () => buildHeroesConfig({
  repository: 'owner/repository',
  language: 'en',
  modelDefaults: { reqeng: 'mai-code-2', work: 'claude-sonnet-5.5', review: 'claude-opus-5.5' },
  branches: ['main'],
});

test('creates the minimal closed v1 companion config', () => {
  const config = valid();
  assert.deepEqual(config.modelDefaults, {
    reqeng: 'mai-code-2',
    work: 'claude-sonnet-5.5',
    review: 'claude-opus-5.5',
  });
  assert.equal(config.profile, '001');
});

test('rejects unknown state and model keys', () => {
  assert.throws(() => validateHeroesConfig({ ...valid(), arbitrary: true }), /Unknown/);
  assert.throws(() => validateHeroesConfig({
    ...valid(),
    modelDefaults: { reqeng: 'a', work: 'b', review: 'c', extra: 'd' },
  }), /exactly/);
});

test('rejects profile changes and auto model fallback', () => {
  assert.throws(() => validateHeroesConfig({ ...valid(), profile: 'other' }), /immutable|cannot be changed|profile must/);
  assert.throws(() => validateHeroesConfig({
    ...valid(),
    modelDefaults: { ...valid().modelDefaults, work: 'auto' },
  }), /explicit model/);
});

test('migrates the legacy TypeScript profile once to profile 001', () => {
  const legacy = { ...valid(), profile: 'typescript-development' };
  const migrated = migrateHeroesConfig(legacy);
  assert.equal(legacy.profile, 'typescript-development');
  assert.equal(migrated.profile, '001');
  assert.equal(migrateHeroesConfig(migrated).profile, '001');
  assert.equal(validateHeroesConfig(migrated).profile, '001');
});

test('accepts exactly one to three distinct branch refs without normalization', () => {
  assert.deepEqual(validateDeploymentBranches(['dev']), ['dev']);
  assert.deepEqual(validateDeploymentBranches(['dev', 'int', 'prd']), ['dev', 'int', 'prd']);
  assert.throws(() => validateDeploymentBranches([]), /one, two or three/);
  assert.throws(() => validateDeploymentBranches(['dev', 'DEV']), /unique/);
  assert.throws(() => validateDeploymentBranches(['bad..branch']), /Invalid/);
});

test('board state remains valid after Project number resolution', () => {
  const config = buildHeroesConfig({
    repository: 'frickeldave-test/squad-heroes-snake',
    language: 'en',
    modelDefaults: { reqeng: 'a', work: 'b', review: 'c' },
    branches: ['main'],
    boardSync: true,
    board: {
      owner: 'frickeldave-test',
      number: 42,
    },
  });
  assert.equal(validateHeroesConfig(config).extensions['board-sync'].number, 42);
  assert.throws(() => validateHeroesConfig({
    ...config,
    extensions: {
      'board-sync': { ...config.extensions['board-sync'], number: '{{PROJECT_NUMBER}}' },
    },
  }), /incomplete/u);
});

test('legacy statusMap board state is rejected with a clear diagnostic', () => {
  const config = valid();
  const board = {
    schemaVersion: 1, enabled: true, owner: 'owner', number: 7,
    statusMap: { 'go:yes': 'Ready' },
  };
  assert.throws(() => validateHeroesConfig({ ...config, extensions: { 'board-sync': board } }),
    (error) => error.code === 'extension_status_map_removed' && /statusMap/u.test(error.message));
  assert.throws(() => buildHeroesConfig({
    repository: 'owner/repository', language: 'en', branches: ['main'], boardSync: true,
    modelDefaults: { reqeng: 'a', work: 'b', review: 'c' },
    board: { owner: 'owner', number: 7, statusMap: {} },
  }), /statusMap/u);
});

test('a configurable statusField is rejected: the field name is fixed', () => {
  const board = { schemaVersion: 4, enabled: true, owner: 'owner', number: 7, statusField: 'Stage' };
  assert.throws(() => validateHeroesConfig({ ...valid(), extensions: { 'board-sync': board } }),
    (error) => error.code === 'extension_status_field_removed');
});

test('companion scripts embed the same fixed status names as the installer constant', () => {
  const dir = new URL('../.squad/heroes/companion/scripts/', import.meta.url);
  const sync = readFileSync(new URL('sync-project-board.mjs', dir), 'utf8');
  const configure = readFileSync(new URL('heroes-configure.mjs', dir), 'utf8');
  assert.ok(sync.includes(`const sourceStatus = '${STATUS_OPTIONS.inProgress}'`));
  assert.ok(sync.includes(`const targetStatus = '${STATUS_OPTIONS.inReview}'`));
  for (const name of STATUS_OPTION_NAMES) assert.ok(configure.includes(`'${name}'`), name);
});

test('configurable statusOptions are rejected: the seven option names are fixed', () => {
  const board = { schemaVersion: 4, enabled: true, owner: 'owner', number: 7, statusOptions: STATUS_OPTIONS };
  assert.throws(() => validateHeroesConfig({ ...valid(), extensions: { 'board-sync': board } }),
    (error) => error.code === 'extension_status_options_removed');
  assert.deepEqual([...STATUS_OPTION_NAMES],
    ['Backlog', 'Needs research', 'Ready to Implement', 'In Progress', 'In Review', 'Blocked', 'Done']);
});
