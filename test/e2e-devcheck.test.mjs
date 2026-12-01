import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEV_DEFAULT_PORT, httpGet, playHint, portsFromOutput, verifyDevServer } from '../scripts/e2e-devcheck.mjs';

const root = path.resolve(import.meta.dirname, '..');
const workRoot = path.join(root, 'e2e-work');

// Project directories live under the git-ignored e2e-work/ and are removed again.
function project(scripts, files = {}) {
  mkdirSync(workRoot, { recursive: true });
  const dir = mkdtempSync(path.join(workRoot, 'devcheck-test-'));
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo', version: '0.1.0', private: true, type: 'module', scripts }));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

// The dev server the stub writes into the generated Snake project, taken verbatim from the stub source.
const stubDevServer = () => {
  const source = readFileSync(path.join(root, 'scripts/e2e-stub-copilot.mjs'), 'utf8');
  const match = /writeFileSync\('scripts\/dev-server\.mjs', `([\s\S]*?)`\);/u.exec(source);
  assert.ok(match, 'dev-server.mjs template not found in the stub');
  return match[1];
};

test('portsFromOutput reads announced URLs and the play hint names command and URL', () => {
  assert.deepEqual(portsFromOutput('  ➜  Local:   http://localhost:5173/\n  http://127.0.0.1:5173 and http://0.0.0.0:8080'), [5173, 8080]);
  assert.deepEqual(portsFromOutput('nothing here'), []);
  const [command, url] = playHint('en', '/w/demo');
  assert.match(command, /cd \/w\/demo && npm run dev/u);
  assert.match(url, new RegExp(`http://localhost:${DEV_DEFAULT_PORT}`, 'u'));
  assert.match(playHint('de', '/w/demo')[1], /Browser/u);
});

test('a project without a dev script fails without starting anything', async () => {
  const dir = project({ test: 'node --test' });
  try {
    const result = await verifyDevServer({ dir, spawnFn: () => assert.fail('must not spawn') });
    assert.equal(result.ok, false);
    assert.match(result.problem, /kein Script "dev"/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the stub dev server passes the check on a free port and is stopped afterwards', async () => {
  const dir = project({ dev: 'node scripts/dev-server.mjs' }, {
    'scripts/dev-server.mjs': stubDevServer(),
    'index.html': '<!doctype html><canvas id="board"></canvas><script type="module" src="src/snake.mjs"></script>',
    'src/snake.mjs': 'export const ok = true;\n',
  });
  try {
    const result = await verifyDevServer({ dir, timeoutMs: 15_000 });
    assert.equal(result.ok, true, result.problem);
    assert.match(result.url, /^http:\/\/(127\.0\.0\.1|localhost):\d+\/$/u);
    assert.equal(await httpGet(result.url, 500), null, 'the server must be stopped after the check');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a dev server that exits early or serves no page is reported with its output', async () => {
  const crashing = project({ dev: 'node -e "console.error(\'boom\'); process.exit(3)"' });
  const silent = project({ dev: 'node -e "setTimeout(() => {}, 30000)"' });
  try {
    const early = await verifyDevServer({ dir: crashing, timeoutMs: 10_000 });
    assert.equal(early.ok, false);
    assert.match(early.problem, /vorzeitig \(Exit 3\).*boom/u);
    const started = Date.now();
    const none = await verifyDevServer({ dir: silent, timeoutMs: 1500 });
    assert.equal(none.ok, false);
    assert.match(none.problem, /keine Seite/u);
    assert.ok(Date.now() - started < 10_000, 'timeout must be honoured and the process group stopped');
  } finally {
    rmSync(crashing, { recursive: true, force: true });
    rmSync(silent, { recursive: true, force: true });
  }
});
