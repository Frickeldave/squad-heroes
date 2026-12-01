import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { classifyOperation, defaultPackageName, mergeManagedSection } from '../src/plan.mjs';
import { cleanup, fixture, write } from './helpers.mjs';

test('managed sections preserve bytes outside the approved marker range', () => {
  const existing = 'before\r\n<!-- squad-heroes:x:begin -->\r\nold\r\n<!-- squad-heroes:x:end -->\r\nafter\r\n';
  const incoming = '<!-- squad-heroes:x:begin -->\nnew\n<!-- squad-heroes:x:end -->\n';
  assert.equal(
    mergeManagedSection(existing, incoming, 'x', 'use'),
    `before\r\n${incoming.replace(/\n$/u, '')}\r\nafter\r\n`
  );
});

test('ambiguous markers are conflicts, never whole-file writes', () => {
  const root = fixture();
  try {
    write(root, '.squad/team.md', 'local team without markers\n');
    const operation = classifyOperation(root, {
      id: 'team',
      target: '.squad/team.md',
      rendered: '<!-- squad-heroes:team:begin -->new<!-- squad-heroes:team:end -->',
      mode: 'managed-section',
      section: 'team',
    });
    assert.equal(operation.action, 'conflict');
    assert.deepEqual(operation.options, ['use', 'keep', 'merge', 'abort']);
    assert.equal(operation.recommendation, 'merge');
  } finally {
    cleanup(root);
  }
});

test('markerless managed-section decisions preserve fresh Squad bytes according to choice', () => {
  const root = fixture();
  try {
    const local = 'fresh Squad local bytes\r\n';
    const incoming = '<!-- squad-heroes:team:begin -->\nmanaged\n<!-- squad-heroes:team:end -->\n';
    write(root, '.squad/team.md', local);
    const base = {
      id: 'team',
      target: '.squad/team.md',
      rendered: incoming,
      mode: 'managed-section',
      section: 'team',
    };

    const merged = classifyOperation(root, base, { '.squad/team.md': 'merge' });
    assert.ok(merged.content.startsWith(local));
    assert.match(merged.content, /squad-heroes:team:begin/u);

    const kept = classifyOperation(root, base, { '.squad/team.md': 'keep' });
    assert.equal(kept.action, 'noop');
    assert.equal(kept.content, local);

    const used = classifyOperation(root, base, { '.squad/team.md': 'use' });
    assert.equal(used.content, incoming);
    assert.throws(
      () => classifyOperation(root, base, { '.squad/team.md': 'abort' }),
      /Conflict aborted/u
    );
  } finally {
    cleanup(root);
  }
});

test('history append is idempotent and never rewrites existing bytes', () => {
  const root = fixture();
  try {
    write(root, '.squad/agents/tony/history.md', 'old\n');
    const item = { id: 'history', target: '.squad/agents/tony/history.md', rendered: '', appendId: '<!-- once -->', mode: 'append-only' };
    const first = classifyOperation(root, item);
    assert.equal(first.action, 'append');
    assert.equal(first.content, 'old\n\n<!-- once -->\n');
    write(root, item.target, first.content);
    assert.equal(classifyOperation(root, item).action, 'noop');
  } finally {
    cleanup(root);
  }
});

test('package scripts are created under the scripts key when package.json is absent', () => {
  const root = fixture();
  const target = `${root}/package.json`;
  const { rmSync } = process.getBuiltinModule('node:fs');
  try {
    rmSync(target);
    const operation = classifyOperation(root, {
      id: 'package-scripts',
      target: 'package.json',
      rendered: JSON.stringify({ 'start-work': 'node scripts/start-work.mjs' }),
      mode: 'package-json',
    });
    assert.equal(operation.action, 'create');
    assert.deepEqual(JSON.parse(operation.content), {
      scripts: { 'start-work': 'node scripts/start-work.mjs' },
    });
  } finally {
    cleanup(root);
  }
});

const SCRIPTS = JSON.stringify({ 'start-work': 'node scripts/start-work.mjs' });
const IDENTITY = { name: 'my-repo', version: '0.1.0' };
const packageItem = (extra = {}) => ({
  id: 'package-scripts', target: 'package.json', rendered: SCRIPTS, mode: 'package-json', packageDefaults: IDENTITY, ...extra,
});

test('package name is derived from the repository part as an npm-valid lowercase name', () => {
  assert.equal(defaultPackageName('Owner/My-Repo'), 'my-repo');
  assert.equal(defaultPackageName('owner/.github'), 'github');
  assert.equal(defaultPackageName('owner/Foo Bar.js'), 'foo-bar.js');
  assert.equal(defaultPackageName('owner/___'), 'project');
});

test('absent package.json is created with name, version 0.1.0, private and the scripts', () => {
  const root = fixture();
  try {
    rmSync(`${root}/package.json`);
    const operation = classifyOperation(root, packageItem());
    assert.equal(operation.action, 'create');
    const created = JSON.parse(operation.content);
    assert.deepEqual(Object.keys(created), ['name', 'version', 'private', 'scripts']);
    assert.deepEqual({ ...created, scripts: undefined }, { name: 'my-repo', version: '0.1.0', private: true, scripts: undefined });
  } finally {
    cleanup(root);
  }
});

test('existing package.json gets only the missing name and version in front, never overwritten', () => {
  const root = fixture();
  try {
    write(root, 'package.json', `${JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`);
    const both = classifyOperation(root, packageItem());
    assert.equal(both.action, 'merge');
    assert.deepEqual(Object.keys(JSON.parse(both.content)), ['name', 'version', 'type', 'scripts']);
    assert.equal(JSON.parse(both.content).private, undefined);
    assert.equal(JSON.parse(both.content).scripts.test, 'node --test');

    write(root, 'package.json', `${JSON.stringify({ name: 'mine', description: 'x' }, null, 2)}\n`);
    const versionOnly = JSON.parse(classifyOperation(root, packageItem()).content);
    assert.deepEqual(Object.keys(versionOnly), ['name', 'version', 'description', 'scripts']);
    assert.equal(versionOnly.name, 'mine');

    write(root, 'package.json', `${JSON.stringify({ version: '3.2.1', type: 'module' }, null, 2)}\n`);
    const nameOnly = JSON.parse(classifyOperation(root, packageItem()).content);
    assert.deepEqual(Object.keys(nameOnly), ['name', 'version', 'type', 'scripts']);
    assert.equal(nameOnly.version, '3.2.1');
  } finally {
    cleanup(root);
  }
});

test('complete package.json keeps name, version and key order; second run is a noop', () => {
  const root = fixture();
  try {
    const complete = { version: '2.0.0', name: 'mine', scripts: { 'start-work': 'node scripts/start-work.mjs' } };
    write(root, 'package.json', `${JSON.stringify(complete, null, 2)}\n`);
    assert.equal(classifyOperation(root, packageItem()).action, 'noop');

    write(root, 'package.json', `${JSON.stringify({ type: 'module' }, null, 2)}\n`);
    const merged = classifyOperation(root, packageItem());
    write(root, 'package.json', merged.content);
    assert.equal(classifyOperation(root, packageItem()).action, 'noop');
  } finally {
    cleanup(root);
  }
});

test('keep leaves package.json without name and version untouched', () => {
  const root = fixture();
  try {
    const local = `${JSON.stringify({ type: 'module' }, null, 2)}\n`;
    write(root, 'package.json', local);
    const kept = classifyOperation(root, packageItem(), { 'package.json': 'keep' });
    assert.equal(kept.action, 'noop');
    assert.equal(kept.content, local);
    assert.throws(() => classifyOperation(root, packageItem(), { 'package.json': 'abort' }), /Conflict aborted/u);
  } finally {
    cleanup(root);
  }
});
