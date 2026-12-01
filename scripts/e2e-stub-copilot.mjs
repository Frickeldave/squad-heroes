#!/usr/bin/env node
// Deterministic stand-in for the `copilot` CLI used by `npm run e2e -- --stage stubs`.
// The flows launch `copilot --agent Squad --yolo --model <id> -i <prompt>` in their worktree; this stub does
// what a model would do for each flow, selected by E2E_STUB_FLOW (reqeng | work | review).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { STUB_FILES, STUB_SCRIPTS, stubReadme } from './e2e-snake-stub.mjs';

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
  for (const [file, content] of Object.entries(STUB_FILES)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  const pkg = existsSync('package.json') ? JSON.parse(readFileSync('package.json', 'utf8')) : { name: 'snake', version: '0.0.0', private: true, type: 'module' };
  pkg.scripts = { ...pkg.scripts, ...STUB_SCRIPTS };
  writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync('README.md', stubReadme(existsSync('README.md') ? readFileSync('README.md', 'utf8') : null));
  sh('npm', ['test']);
  sh('npm', ['install', '--package-lock-only', '--ignore-scripts']);
  sh('git', ['add', '-A']);
  sh('git', ['commit', '-m', `feat: add Snake game (#${issue})`]);
  sh('git', ['push']);
} else if (flow === 'review') {
  // start-review cannot run as the PR author, so this always runs as the reviewer account (GH_TOKEN): the review ends with an approval.
  sh('gh', ['pr', 'review', pr, '--approve', '--body', 'Stub review: keine offenen Findings (Tests und Akzeptanzkriterien geprüft).']);
} else {
  console.error('stub: E2E_STUB_FLOW must be reqeng, work or review');
  process.exit(1);
}
