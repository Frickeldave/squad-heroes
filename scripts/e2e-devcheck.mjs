// `npm run dev` check of the E2E run: the generated Snake project must start a local server that serves the game page,
// so a human can open it in a browser and play. The check starts the server in the background on a free port, requests
// the page, and always stops the server again. Used by the work and verify phases of scripts/e2e-snake.mjs.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import path from 'node:path';

export const DEV_DEFAULT_PORT = 5173;

export const devScript = (dir) => {
  try { return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts?.dev ?? null; } catch { return null; }
};

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// Ports a dev server announces in its output (for example "http://localhost:5173/"), in order of appearance.
export function portsFromOutput(output) {
  const ports = [...String(output).matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):(\d{2,5})/gu)].map((match) => Number(match[1]));
  return [...new Set(ports)];
}

export function httpGet(url, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const request = http.get(url, { timeout: timeoutMs }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { if (body.length < 100_000) body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body }));
      response.on('error', () => resolve(null));
    });
    request.on('timeout', () => { request.destroy(); resolve(null); });
    request.on('error', () => resolve(null));
  });
}

const looksLikeGamePage = ({ status, body }) => status === 200 && /<!doctype html|<html|<body|<canvas|<script/iu.test(body);

function stopTree(child, closed) {
  const signal = (name) => { try { process.kill(-child.pid, name); } catch { try { child.kill(name); } catch { /* already gone */ } } };
  signal('SIGTERM');
  return Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 3000))]).then(() => signal('SIGKILL'));
}

// Starts `npm run dev` in `dir` with PORT set to a free port and waits until the page is served. Servers that ignore PORT
// are found through the URL they print. Returns { ok, url, problem }.
export async function verifyDevServer({
  dir, timeoutMs = 20_000, spawnFn = spawn, getFn = httpGet, portFn = freePort, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), say = () => {},
}) {
  if (!devScript(dir)) return { ok: false, problem: 'package.json hat kein Script "dev" (npm run dev).' };
  const port = await portFn();
  let output = '';
  let exited = null;
  const child = spawnFn('npm', ['run', 'dev'], { cwd: dir, env: { ...process.env, PORT: String(port), BROWSER: 'none' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = new Promise((resolve) => child.once('close', (code) => { exited = code ?? 1; resolve(); }));
  const failed = new Promise((resolve) => child.once('error', (error) => { exited = 127; output += error.message; resolve(); }));
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', (chunk) => { output = (output + chunk).slice(-4000); });
  say(`  $ PORT=${port} npm run dev   (Hintergrund, wird nach der Prüfung beendet)`);
  const tail = () => output.trim().split('\n').slice(-3).join(' | ');
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (exited !== null) return { ok: false, problem: `npm run dev endete vorzeitig (Exit ${exited}): ${tail()}` };
      for (const candidate of [...new Set([port, ...portsFromOutput(output)])]) {
        for (const host of ['127.0.0.1', 'localhost']) {
          const url = `http://${host}:${candidate}/`;
          const response = await getFn(url);
          if (response && looksLikeGamePage(response)) return { ok: true, url };
        }
      }
      await Promise.race([sleep(300), failed]);
    }
    return { ok: false, problem: `npm run dev lieferte innerhalb von ${Math.round(timeoutMs / 1000)} s keine Seite auf Port ${port}: ${tail() || 'keine Ausgabe'}` };
  } finally {
    await stopTree(child, closed);
  }
}

// Printed at the end of the verify phase of a kept attempt: how to play the generated game.
export function playHint(lang, dir) {
  if (lang === 'en') {
    return [`Play the game: cd ${dir} && npm run dev`, `Then open http://localhost:${DEV_DEFAULT_PORT} in a browser (the command prints the URL; set PORT=… to change it).`];
  }
  return [`Spiel starten und spielen: cd ${dir} && npm run dev`, `Danach im Browser http://localhost:${DEV_DEFAULT_PORT} öffnen (die Ausgabe des Befehls nennt die URL; Port per PORT=… änderbar).`];
}
