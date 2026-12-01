#!/usr/bin/env node
// Deterministic stand-in for the `copilot` CLI used by `npm run e2e -- --stage stubs`.
// The flows launch `copilot --agent Squad --yolo --model <id> -i <prompt>` in their worktree; this stub does
// what a model would do for each flow, selected by E2E_STUB_FLOW (reqeng | work | review).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const flow = process.env.E2E_STUB_FLOW;
const issue = process.env.E2E_STUB_ISSUE;
const pr = process.env.E2E_STUB_PR;
const sh = (command, args) => {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) { console.error(`stub: ${command} ${args.join(' ')} failed`); process.exit(1); }
};

if (process.argv.includes('--version')) { console.log('copilot-stub 0.0.0'); process.exit(0); }
if (process.argv[2] === 'config' && process.argv[3] === 'model') process.exit(0);

if (flow === 'reqeng') {
  sh('gh', ['issue', 'comment', issue, '--body', 'Stub ReqEng: Anforderungen gelesen; keine offenen Fragen. Branch-Slug und Akzeptanzkriterien sind vorhanden.']);
} else if (flow === 'work') {
  mkdirSync('src', { recursive: true });
  writeFileSync('src/snake.mjs', `// Deterministic Snake core (no rendering).
export const DIRECTIONS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

export function createGame({ width = 10, height = 10, seed = 1 } = {}) {
  const snake = [{ x: 3, y: 5 }, { x: 2, y: 5 }, { x: 1, y: 5 }];
  const game = { width, height, snake, direction: 'right', pending: null, score: 0, over: false, seed, food: null };
  game.food = nextFood(game);
  return game;
}

function random(game) {
  game.seed = (game.seed * 1664525 + 1013904223) % 4294967296;
  return game.seed;
}

export function nextFood(game) {
  const free = [];
  for (let y = 0; y < game.height; y += 1) {
    for (let x = 0; x < game.width; x += 1) {
      if (!game.snake.some((part) => part.x === x && part.y === y)) free.push({ x, y });
    }
  }
  return free.length ? free[random(game) % free.length] : null;
}

export function turn(game, direction) {
  const [dx, dy] = DIRECTIONS[direction] ?? [];
  const [cx, cy] = DIRECTIONS[game.direction];
  if (dx === undefined || (dx === -cx && dy === -cy) || game.pending) return;
  game.pending = direction;
}

export function tick(game) {
  if (game.over) return game;
  if (game.pending) { game.direction = game.pending; game.pending = null; }
  const [dx, dy] = DIRECTIONS[game.direction];
  const head = { x: game.snake[0].x + dx, y: game.snake[0].y + dy };
  const eats = game.food && head.x === game.food.x && head.y === game.food.y;
  const body = eats ? game.snake : game.snake.slice(0, -1);
  if (head.x < 0 || head.y < 0 || head.x >= game.width || head.y >= game.height || body.some((part) => part.x === head.x && part.y === head.y)) {
    game.over = true;
    return game;
  }
  game.snake = [head, ...(eats ? game.snake : game.snake.slice(0, -1))];
  if (eats) { game.score += 1; game.food = nextFood(game); }
  return game;
}

export function restart(game) {
  return createGame({ width: game.width, height: game.height, seed: game.seed });
}
`);
  writeFileSync('src/snake.test.mjs', `import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, tick, turn, restart } from './snake.mjs';

test('moves one cell per tick along one axis', () => {
  const game = createGame();
  tick(game);
  assert.deepEqual(game.snake[0], { x: 4, y: 5 });
});

test('reversal is rejected and one turn applies per tick', () => {
  const game = createGame();
  turn(game, 'left');
  tick(game);
  assert.equal(game.direction, 'right');
  turn(game, 'up');
  turn(game, 'down');
  tick(game);
  assert.equal(game.direction, 'up');
});

test('eating grows the snake and raises the score; food never lands on the snake', () => {
  const game = createGame();
  game.food = { x: 4, y: 5 };
  tick(game);
  assert.equal(game.snake.length, 4);
  assert.equal(game.score, 1);
  assert.ok(!game.snake.some((part) => part.x === game.food.x && part.y === game.food.y));
});

test('wall and self collision end the game, restart starts a clean game', () => {
  const wall = createGame({ width: 5 });
  for (let step = 0; step < 4; step += 1) tick(wall);
  assert.equal(wall.over, true);
  assert.equal(restart(wall).over, false);
  const self = createGame();
  self.snake = [{ x: 5, y: 5 }, { x: 5, y: 6 }, { x: 4, y: 6 }, { x: 4, y: 5 }, { x: 4, y: 4 }, { x: 5, y: 4 }];
  self.direction = 'up';
  self.food = null;
  turn(self, 'left');
  tick(self);
  assert.equal(self.over, true);
});

test('same seed gives the same food sequence', () => {
  assert.deepEqual(createGame({ seed: 7 }).food, createGame({ seed: 7 }).food);
});
`);
  writeFileSync('index.html', '<!doctype html><meta charset="utf-8"><title>Snake</title><canvas id="board" width="200" height="200"></canvas><p>Score: <span id="score">0</span></p><script type="module" src="src/snake.mjs"></script>\n');
  mkdirSync('scripts', { recursive: true });
  writeFileSync('scripts/dev-server.mjs', `// Minimal static dev server (Node only): serves index.html and src/ on http://localhost:$PORT (default 5173).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT) || 5173;
const types = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

createServer(async (request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.resolve(root, relative);
  const allowed = relative === 'index.html' || file.startsWith(path.join(root, 'src') + path.sep);
  try {
    if (!allowed) throw new Error('not served');
    const body = await readFile(file);
    response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    response.end(body);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
}).listen(port, () => console.log('Snake dev server: http://localhost:' + port));
`);
  const pkg = existsSync('package.json') ? JSON.parse(readFileSync('package.json', 'utf8')) : { name: 'snake', version: '0.0.0', private: true, type: 'module' };
  pkg.scripts = { ...pkg.scripts, dev: 'node scripts/dev-server.mjs', test: 'node --test src/snake.test.mjs' };
  writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
  const readme = existsSync('README.md') ? readFileSync('README.md', 'utf8').trimEnd() : '# Snake';
  writeFileSync('README.md', `${readme}\n\n## Snake\n\n- Play: npm run dev, then open http://localhost:5173 (set PORT to change the port).\n- Controls: arrow keys.\n- Test: npm test.\n- Limits: stub implementation without rendering loop.\n`);
  sh('npm', ['install', '--package-lock-only', '--ignore-scripts']);
  sh('git', ['add', '-A']);
  sh('git', ['commit', '-m', `feat: add Snake game (#${issue})`]);
  sh('git', ['push']);
} else if (flow === 'review') {
  sh('gh', ['pr', 'review', pr, '--comment', '--body', 'Stub review: keine offenen Findings (Tests und Akzeptanzkriterien geprüft).']);
} else {
  console.error('stub: E2E_STUB_FLOW must be reqeng, work or review');
  process.exit(1);
}
