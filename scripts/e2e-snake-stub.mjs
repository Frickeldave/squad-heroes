// Files the stub `copilot` writes for the work flow (`npm run e2e -- --stage stubs`): a small but really playable Snake
// (core, tests, canvas UI with keyboard input and a game loop, static dev server). Kept in its own module so that
// test/e2e-devcheck.test.mjs can generate exactly this project and prove that `npm test` and `npm run dev` work.

export const SNAKE_CORE = `// Deterministic Snake core (no rendering).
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
`;

export const SNAKE_CORE_TEST = `import test from 'node:test';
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
`;

export const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Snake</title>
  <link rel="stylesheet" href="src/style.css">
</head>
<body>
  <main>
    <h1>Snake</h1>
    <p>Score: <span id="score">0</span></p>
    <canvas id="board" width="300" height="300" tabindex="0" aria-label="Snake board"></canvas>
    <p id="status" role="status" aria-live="polite">Press an arrow key or WASD to start.</p>
    <p><button id="restart" type="button">Restart</button></p>
    <p>Controls: arrow keys or WASD. A turn never reverses the snake.</p>
  </main>
  <script type="module" src="src/main.mjs"></script>
</body>
</html>
`;

export const STYLE_CSS = `body { font-family: sans-serif; margin: 1rem; background: #fafafa; color: #111; }
main { max-width: 22rem; margin: 0 auto; }
canvas { display: block; width: 100%; height: auto; border: 2px solid #111; background: #fff; }
button { min-width: 6rem; min-height: 2.75rem; font-size: 1rem; }
`;

export const MAIN_MJS = `// Rendering and input of the Snake UI on top of the deterministic core in snake.mjs.
import { createGame, tick, turn, restart } from './snake.mjs';

export const KEY_DIRECTIONS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  w: 'up', s: 'down', a: 'left', d: 'right', W: 'up', S: 'down', A: 'left', D: 'right',
};

export function mount({ document, window, tickMs = 150 }) {
  const canvas = document.getElementById('board');
  const score = document.getElementById('score');
  const status = document.getElementById('status');
  const restartButton = document.getElementById('restart');
  const context = canvas.getContext('2d');
  let game = createGame();
  let timer = null;

  const render = () => {
    const cell = canvas.width / game.width;
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (game.food) {
      context.fillStyle = '#c0392b';
      context.fillRect(game.food.x * cell, game.food.y * cell, cell, cell);
    }
    game.snake.forEach((part, index) => {
      context.fillStyle = index === 0 ? '#145a32' : '#27ae60';
      context.fillRect(part.x * cell, part.y * cell, cell - 1, cell - 1);
    });
    score.textContent = String(game.score);
    status.textContent = game.over ? 'Game over - score ' + game.score + '. Press Restart.' : 'Playing - score ' + game.score + '.';
  };
  const stop = () => {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
  };
  const step = () => {
    tick(game);
    render();
    if (game.over) stop();
  };
  const start = () => {
    stop();
    timer = window.setInterval(step, tickMs);
  };

  window.addEventListener('keydown', (event) => {
    const direction = KEY_DIRECTIONS[event.key];
    if (!direction) return;
    event.preventDefault();
    turn(game, direction);
    if (timer === null && !game.over) start();
  });
  restartButton.addEventListener('click', () => {
    game = restart(game);
    render();
    start();
  });
  render();
  status.textContent = 'Press an arrow key or WASD to start.';
  return { step, stop, get game() { return game; }, get running() { return timer !== null; } };
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') mount({ document, window });
`;

export const MAIN_TEST_MJS = `import test from 'node:test';
import assert from 'node:assert/strict';
import { mount } from './main.mjs';

function fakeBrowser() {
  const elements = {};
  const timers = new Map();
  let nextTimer = 1;
  let keydown = null;
  const element = (id) => {
    elements[id] ??= {
      id, textContent: '', width: 300, height: 300, handlers: {},
      addEventListener(type, handler) { this.handlers[type] = handler; },
      getContext: () => ({ fillStyle: '', fillRect() {}, clearRect() {} }),
    };
    return elements[id];
  };
  const window = {
    addEventListener(type, handler) { if (type === 'keydown') keydown = handler; },
    setInterval(handler) { timers.set(nextTimer, handler); nextTimer += 1; return nextTimer - 1; },
    clearInterval(id) { timers.delete(id); },
  };
  return { window, document: { getElementById: element }, element, timers, press: (key) => keydown({ key, preventDefault() {} }) };
}

test('the first arrow key starts exactly one game loop and renders the score', () => {
  const browser = fakeBrowser();
  const ui = mount(browser);
  assert.equal(browser.timers.size, 0);
  browser.press('ArrowUp');
  browser.press('w');
  assert.equal(browser.timers.size, 1);
  ui.step();
  assert.equal(browser.element('score').textContent, '0');
  assert.match(browser.element('status').textContent, /Playing/);
});

test('game over stops the loop and restart starts exactly one new loop, even when clicked repeatedly', () => {
  const browser = fakeBrowser();
  const ui = mount(browser);
  browser.press('ArrowRight');
  for (let step = 0; step < 10; step += 1) ui.step();
  assert.equal(ui.game.over, true);
  assert.equal(browser.timers.size, 0);
  assert.match(browser.element('status').textContent, /Game over/);
  const click = browser.element('restart').handlers.click;
  click();
  click();
  assert.equal(ui.game.over, false);
  assert.equal(browser.timers.size, 1);
});

test('keys that are not controls are ignored', () => {
  const browser = fakeBrowser();
  mount(browser);
  browser.press('x');
  assert.equal(browser.timers.size, 0);
});
`;

export const DEV_SERVER_MJS = `// Minimal static dev server (Node only): serves index.html and src/ on http://localhost:$PORT.
// Without PORT it uses 5173 and moves on to the next free port; an explicit PORT that is busy is an error.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const explicit = process.env.PORT !== undefined && process.env.PORT !== '';
const firstPort = explicit ? Number(process.env.PORT) : 5173;
const types = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
    const file = path.resolve(root, relative);
    if (!(relative === 'index.html' || file.startsWith(path.join(root, 'src') + path.sep))) throw new Error('not served');
    const body = await readFile(file);
    response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    response.end(body);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
});

let port = firstPort;
server.on('error', (error) => {
  if (error.code === 'EADDRINUSE' && !explicit && port < firstPort + 20) {
    port += 1;
    server.listen(port);
    return;
  }
  console.error(error.code === 'EADDRINUSE' ? 'Port ' + port + ' is already in use. Set another one, for example: PORT=' + (port + 1) + ' npm run dev' : error.message);
  process.exit(1);
});
server.on('listening', () => console.log('Snake dev server: http://localhost:' + port));
server.listen(port);
`;

export const STUB_FILES = {
  'src/snake.mjs': SNAKE_CORE,
  'src/snake.test.mjs': SNAKE_CORE_TEST,
  'src/main.mjs': MAIN_MJS,
  'src/main.test.mjs': MAIN_TEST_MJS,
  'src/style.css': STYLE_CSS,
  'index.html': INDEX_HTML,
  'scripts/dev-server.mjs': DEV_SERVER_MJS,
};

export const STUB_SCRIPTS = { dev: 'node scripts/dev-server.mjs', test: 'node --test src/snake.test.mjs src/main.test.mjs' };

export const stubReadme = (existing) => `${(existing ?? '# Snake').trimEnd()}

## Snake

- Play: npm run dev, then open http://localhost:5173 (the command prints the URL; set PORT to change the port, without PORT the next free port is used when 5173 is busy).
- Controls: arrow keys or WASD; the Restart button starts a new game.
- Test: npm test.
- Limits: fixed 10x10 board, no touch controls, no persistence.
`;

// What the stub stands in for Pepper (ReqEng) posts: the rough ticket (goal, frame, minimal contract) is refined into
// acceptance criteria, edge cases and open questions with recommendations. The E2E run checks that this comment exists.
export const STUB_REQENG_COMMENT = {
  de: `**Stub ReqEng (Pepper): Verfeinerung des groben Tickets**

Gelesen: Ziel, Rahmen und Mindestvertrag (\`npm run dev\`, \`npm test\`). Vorschlag:

### Akzeptanzkriterien
- Die Schlange bewegt sich pro Tick um ein Feld, Pfeiltasten steuern sie, eine direkte Umkehr wird ignoriert.
- Fressen lässt sie wachsen und erhöht den Punktestand; Wand- oder Selbstkontakt beendet das Spiel.
- Nach Spielende startet ein Neustart per Taste ein neues Spiel.
- \`npm run dev\` liefert die Spielseite, \`npm test\` ist grün.

### Randfälle
- Futter erscheint nie auf der Schlange.

### Offene Fragen
1. Spielfeldgröße? Empfehlung: 10 × 10.
2. Tempo? Empfehlung: konstant, 150 ms pro Tick.
3. Highscore speichern? Empfehlung: nein (kein Backend).

Antworten bitte ins Ticket; danach setzt Tony go:yes.`,
  en: `**Stub ReqEng (Pepper): refinement of the rough ticket**

Read: goal, frame and minimal contract (\`npm run dev\`, \`npm test\`). Proposal:

### Acceptance criteria
- The snake moves one cell per tick, the arrow keys steer it, a direct reversal is ignored.
- Eating makes it grow and raises the score; touching a wall or itself ends the game.
- After game over a restart key starts a new game.
- \`npm run dev\` serves the game page, \`npm test\` is green.

### Edge cases
- Food never appears on the snake.

### Open questions
1. Board size? Recommendation: 10 × 10.
2. Speed? Recommendation: constant, 150 ms per tick.
3. Store a high score? Recommendation: no (no backend).

Please answer in the ticket; Tony then sets go:yes.`,
};
