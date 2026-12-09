import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_OPTION_NAMES,
  STATUS_OPTIONS,
  buildHeroesConfig,
  runnerLabelsFor,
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

test('modelDefaults accept family:<prefix> next to explicit IDs and still reject auto', () => {
  const config = validateHeroesConfig({
    ...valid(),
    modelDefaults: { reqeng: 'family:claude-opus', work: 'family:gpt-5', review: 'claude-opus-5.5' },
  });
  assert.equal(config.modelDefaults.reqeng, 'family:claude-opus');
  for (const spec of ['family:', 'family:gpt-', 'family:-gpt', 'family:auto x', 'auto', 'family:gpt 5']) {
    assert.throws(() => validateHeroesConfig({
      ...valid(),
      modelDefaults: { ...valid().modelDefaults, work: spec },
    }), /explicit model ID or family:<prefix>/u, spec);
  }
});

test('badges config is optional, closed and validated', () => {
  const badges = {
    workflows: ['heroes-ci.yml', 'build.yaml'], issues: false, pullRequests: true, release: false,
    custom: [{ label: 'License', image: 'https://img.shields.io/badge/license-MIT-green', link: 'LICENSE' }, { label: 'Docs', image: 'https://example.com/d.svg' }],
  };
  assert.deepEqual(validateHeroesConfig({ ...valid(), badges }).badges, badges);
  for (const [bad, message] of [
    [[], /badges must be an object/u],
    [{ colors: true }, /Unknown badges key: colors/u],
    [{ issues: 'yes' }, /badges\.issues must be true or false/u],
    [{ workflows: ['../x.yml'] }, /badges\.workflows/u],
    [{ custom: [{ label: 'x', image: 'http://insecure' }] }, /image must be an https URL/u],
    [{ custom: [{ label: 'a](evil', image: 'https://e.com/x.svg' }] }, /label/u],
    [{ custom: [{ label: 'x', image: 'https://e.com/x.svg', link: '../secret' }] }, /link/u],
    [{ custom: [{ label: 'x', image: 'https://e.com/x.svg', extra: 1 }] }, /label, image and optional link/u],
  ]) {
    assert.throws(() => validateHeroesConfig({ ...valid(), badges: bad }), message, JSON.stringify(bad));
  }
});

test('flowPreflight is optional, closed and validated', () => {
  assert.equal(valid().flowPreflight, undefined);
  const flowPreflight = { enabled: true, siblingRepositories: ['shared-data'], expectedFiles: ['.env.local', 'config/app.json'], vscodeMultiline: true, copilotMouse: false };
  assert.deepEqual(validateHeroesConfig({ ...valid(), flowPreflight }).flowPreflight, flowPreflight);
  assert.deepEqual(validateHeroesConfig({ ...valid(), flowPreflight: { siblingRepositories: [], expectedFiles: [] } }).flowPreflight.siblingRepositories, []);
  for (const [bad, message] of [
    [[], /flowPreflight must be an object/u],
    [{ repos: [] }, /Unknown flowPreflight key: repos/u],
    [{ enabled: 'yes' }, /flowPreflight\.enabled must be true or false/u],
    [{ siblingRepositories: ['../escape'] }, /siblingRepositories contains an invalid entry/u],
    [{ siblingRepositories: ['..'] }, /siblingRepositories contains an invalid entry/u],
    [{ siblingRepositories: ['a', 'a'] }, /duplicates/u],
    [{ expectedFiles: ['/etc/passwd'] }, /expectedFiles contains an invalid entry/u],
    [{ expectedFiles: ['../secret'] }, /expectedFiles contains an invalid entry/u],
    [{ expectedFiles: '.env' }, /must be an array/u],
  ]) {
    assert.throws(() => validateHeroesConfig({ ...valid(), flowPreflight: bad }), message, JSON.stringify(bad));
  }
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
    repository: 'example-test/squad-heroes-snake',
    language: 'en',
    modelDefaults: { reqeng: 'a', work: 'b', review: 'c' },
    branches: ['main'],
    boardSync: true,
    board: {
      owner: 'example-test',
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

test('unknown board-sync extension keys are rejected generically', () => {
  for (const extra of [{ statusField: 'Stage' }, { statusMap: {} }, { statusOptions: STATUS_OPTIONS }, { surprise: true }]) {
    const board = { schemaVersion: 1, enabled: true, owner: 'owner', number: 7, ...extra };
    assert.throws(() => validateHeroesConfig({ ...valid(), extensions: { 'board-sync': board } }),
      (error) => error.code === 'extension' && /closed schema/u.test(error.message));
  }
});
test('companion scripts embed the same fixed status names as the installer constant', () => {
  const dir = new URL('../.squad/heroes/companion/scripts/', import.meta.url);
  const sync = readFileSync(new URL('sync-project-board.mjs', dir), 'utf8');
  const configure = readFileSync(new URL('heroes-configure.mjs', dir), 'utf8');
  assert.ok(sync.includes(`const sourceStatus = '${STATUS_OPTIONS.inProgress}'`));
  assert.ok(sync.includes(`const targetStatus = '${STATUS_OPTIONS.inReview}'`));
  for (const name of STATUS_OPTION_NAMES) assert.ok(configure.includes(`'${name}'`), name);
});

test('the eight status option names are one fixed constant in order', () => {
  assert.deepEqual([...STATUS_OPTION_NAMES],
    ['Backlog', 'Needs Research', 'Ready to Implement', 'In Progress', 'In Review', 'Blocked', 'Done', 'Cancelled']);
});

test('runner mapping accepts label arrays and per-workflow overrides win over the default', () => {
  const runners = { default: ['self-hosted', 'linux'], workflows: { 'heroes-ci': ['self-hosted', 'large'] } };
  assert.deepEqual(validateHeroesConfig({ ...valid(), runners }).runners, runners);
  assert.deepEqual(runnerLabelsFor(runners, 'heroes-ci'), ['self-hosted', 'large']);
  assert.deepEqual(runnerLabelsFor(runners, 'heroes-configure'), ['self-hosted', 'linux']);
  assert.deepEqual(runnerLabelsFor(undefined, 'heroes-ci'), ['ubuntu-latest']);
  assert.equal('runners' in valid(), false);
});

test('defaultIssueLabels accepts project labels and rejects unsafe, duplicate and Heroes-managed names', () => {
  const labels = ['priority:p1', 'type:feature', 'good first issue'];
  assert.deepEqual(validateHeroesConfig({ ...valid(), defaultIssueLabels: labels }).defaultIssueLabels, labels);
  assert.deepEqual(validateHeroesConfig({ ...valid(), defaultIssueLabels: [] }).defaultIssueLabels, []);
  for (const [defaultIssueLabels, message] of [
    ['priority:p1', /must be an array of at most 10/u],
    [Array.from({ length: 11 }, (_, index) => `l${index}`), /must be an array of at most 10/u],
    [['a,b'], /invalid label: "a,b"/u],
    [["it's"], /invalid label/u],
    [[' padded'], /invalid label/u],
    [['x'.repeat(51)], /invalid label/u],
    [['line\nbreak'], /invalid label/u],
    [[7], /invalid label: 7/u],
    [['go:yes'], /go:\* and squad are managed by Heroes/u],
    [['Squad'], /go:\* and squad are managed by Heroes/u],
    [['type:bug', 'Type:Bug'], /duplicate labels/u],
  ]) {
    assert.throws(() => validateHeroesConfig({ ...valid(), defaultIssueLabels }), message, JSON.stringify(defaultIssueLabels));
  }
});

test('invalid runner mappings are rejected with a clear message', () => {
  for (const [runners, message] of [
    [['self-hosted'], /runners must be an object/u],
    [{ labels: ['x'] }, /Unknown runners key: labels/u],
    [{ default: [] }, /runners\.default must be an array of 1 to 10/u],
    [{ default: 'self-hosted' }, /runners\.default must be an array/u],
    [{ default: ['self hosted'] }, /invalid runner label: "self hosted"/u],
    [{ default: ['a', 'A'] }, /duplicate runner labels/u],
    [{ workflows: ['x'] }, /runners\.workflows must map/u],
    [{ workflows: { 'heroes-unknown': ['x'] } }, /Unknown workflow in runners\.workflows: heroes-unknown/u],
    [{ workflows: { 'heroes-ci': ['x', 7] } }, /runners\.workflows\.heroes-ci contains an invalid runner label/u],
  ]) {
    assert.throws(() => validateHeroesConfig({ ...valid(), runners }), message);
  }
});
