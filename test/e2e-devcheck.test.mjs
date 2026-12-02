import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { DEV_DEFAULT_PORT, assetReferences, crawlGamePage, httpGet, playHint, portsFromOutput, verifyDevServer } from '../scripts/e2e-devcheck.mjs';
import { DEV_SERVER_MJS, INDEX_HTML, STUB_FILES, STUB_SCRIPTS } from '../scripts/e2e-snake-stub.mjs';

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

// The Snake project exactly as the stub copilot writes it for the work flow (see scripts/e2e-snake-stub.mjs).
const stubProject = () => project(STUB_SCRIPTS, STUB_FILES);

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

test('the stub Snake project passes npm test and npm run dev, serves every asset and is stopped afterwards', async () => {
  const dir = stubProject();
  try {
    const tested = spawnSync('npm', ['test'], { cwd: dir, encoding: 'utf8' });
    assert.equal(tested.status, 0, `${tested.stdout}${tested.stderr}`);
    const result = await verifyDevServer({ dir, timeoutMs: 15_000 });
    assert.equal(result.ok, true, result.problem);
    assert.match(result.url, /^http:\/\/(127\.0\.0\.1|localhost):\d+\/$/u);
    assert.equal(await httpGet(result.url, 500), null, 'the server must be stopped after the check');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a page that loads but is blank or misses assets fails the check with the reason', async () => {
  const hollow = project({ dev: 'node scripts/dev-server.mjs' }, {
    'scripts/dev-server.mjs': DEV_SERVER_MJS,
    'index.html': '<!doctype html><canvas id="board"></canvas><script type="module" src="src/snake.mjs"></script>',
    'src/snake.mjs': 'export const core = true;\n',
  });
  const missing = project({ dev: 'node scripts/dev-server.mjs' }, {
    'scripts/dev-server.mjs': DEV_SERVER_MJS, 'index.html': INDEX_HTML, 'src/main.mjs': STUB_FILES['src/main.mjs'], 'src/snake.mjs': STUB_FILES['src/snake.mjs'],
  });
  try {
    const blank = await verifyDevServer({ dir: hollow, timeoutMs: 15_000 });
    assert.equal(blank.ok, false);
    assert.match(blank.problem, /nicht spielbar.*keydown.*Darstellung.*Spielschleife/u);
    const lost = await verifyDevServer({ dir: missing, timeoutMs: 15_000 });
    assert.equal(lost.ok, false);
    assert.match(lost.problem, /lädt src\/style\.css nicht \(Status 404\)/u);
  } finally {
    rmSync(hollow, { recursive: true, force: true });
    rmSync(missing, { recursive: true, force: true });
  }
});

test('crawl follows scripts, styles and static imports and rejects a wrong module content type', async () => {
  assert.deepEqual(
    assetReferences('', '<link rel="stylesheet" href="a.css"><script type="module" src="/m.mjs"></script><script src="https://cdn/x.js"></script>'),
    ['/m.mjs', 'a.css'],
  );
  assert.deepEqual(assetReferences('m.mjs', "import { a } from './a.mjs';\nimport './b.mjs';\nexport * from './c.mjs';\nimport fs from 'node:fs';"), ['./a.mjs', './b.mjs', './c.mjs']);
  const files = {
    '/': { status: 200, type: 'text/html', body: '<script type="module" src="src/main.mjs"></script>' },
    '/src/main.mjs': { status: 200, type: 'text/plain', body: "import './core.mjs'; addEventListener('keydown', () => {}); setInterval(() => {}); document.body.textContent = 'x';" },
    '/src/core.mjs': { status: 200, type: 'text/javascript', body: 'export {};' },
  };
  const get = async (url) => files[new URL(url).pathname] ?? { status: 404, type: '', body: '' };
  assert.match(await crawlGamePage('http://x/', get), /Content-Type "text\/plain"/u);
  files['/src/main.mjs'].type = 'text/javascript; charset=utf-8';
  assert.equal(await crawlGamePage('http://x/', get), null);
  delete files['/src/core.mjs'];
  assert.match(await crawlGamePage('http://x/', get), /lädt src\/core\.mjs nicht/u);
});

test('the stub dev server reports a busy explicit PORT instead of crashing', async () => {
  const dir = project({ dev: 'node scripts/dev-server.mjs' }, { 'scripts/dev-server.mjs': DEV_SERVER_MJS });
  const blocker = createServer();
  try {
    await new Promise((resolve) => blocker.listen(0, resolve));
    const { port } = blocker.address();
    const result = spawnSync('node', ['scripts/dev-server.mjs'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PORT: String(port) }, timeout: 10_000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`Port ${port} is already in use.*PORT=${port + 1}`, 'u'));
    assert.doesNotMatch(result.stderr, /at .*node:/u);
  } finally {
    blocker.close();
    rmSync(dir, { recursive: true, force: true });
  }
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

test('the play hint only prepends npm install when package.json declares dependencies', () => {
  const plain = project({ dev: 'node dev-server.mjs' });
  const withDeps = project({ dev: 'vite' });
  try {
    writeFileSync(path.join(withDeps, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { vite: '^5' } }));
    assert.doesNotMatch(playHint('en', plain)[0], /npm install/u);
    assert.match(playHint('en', withDeps)[0], /&& npm install && npm run dev$/u);
  } finally {
    rmSync(plain, { recursive: true, force: true });
    rmSync(withDeps, { recursive: true, force: true });
  }
});
