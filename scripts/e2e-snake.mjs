#!/usr/bin/env node
// Interactive end-to-end run of docs/de/testplan-snake-automated.md (manual counterpart: testplan-snake-manuell.md) against GitHub. Not part of `npm run check`.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { retryTransient } from '../.squad/heroes/companion/scripts/flow-gates.mjs';
import { heroesLabels, rosterSlugs } from '../.squad/heroes/companion/scripts/heroes-labels.mjs';
import {
  BUILTIN_WORKFLOWS, E2E_RELEASE_LABEL, HELP, MISSING_ACCOUNT, ISSUE_STATUS_QUERY, MODEL, PHASES, PROJECT_SETTINGS_QUERY, UsageError, addIssueToProject, defaultRun, guardCleanupTarget,
  parseArgs, preflightPassed, projectSettingsProblems, redact, removeLock, renderPreflight, renderResults, runPreflight, statusFromIssueQuery,
  configureRunProblem, missingLabels, packageProblem, teamMemberSlug, timestampName, updateMainCheckout, waitForFreshReleaseRun, verifyGoLabelAfterMove, reqengGoLabelProblem, writeLock,
} from './e2e-helpers.mjs';
import { playHint, verifyDevServer } from './e2e-devcheck.mjs';
import { PauseAborted, buildStep, humanPause, interactiveProblem, introLines, keepOffer } from './e2e-interactive.mjs';

const heroesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cwd = process.cwd();
const logDir = path.join(cwd, 'e2e-logs');
const workRoot = path.join(cwd, 'e2e-work');
const STATUSES = ['Backlog', 'Needs Research', 'Ready to Implement', 'In Progress', 'In Review', 'Blocked', 'Done', 'Cancelled'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class PhaseError extends Error {}
let logFile = null;
let keepOffered = false;
const say = (line = '') => {
  console.log(line);
  if (logFile) appendFileSync(logFile, `${redact(line)}\n`);
};

function main_run(ctx, command, args, options = {}) {
  say(`  $ ${[command, ...args].join(' ')}`);
  const result = defaultRun(command, args, { cwd: ctx.repoDir ?? cwd, ...options });
  if (logFile) appendFileSync(logFile, `${redact(result.stdout)}${redact(result.stderr)}`);
  return result;
}

function must(ctx, command, args, options = {}) {
  const result = main_run(ctx, command, args, options);
  if (result.status !== 0) throw new PhaseError(`${command} ${args.slice(0, 3).join(' ')} schlug fehl (Exit ${result.status}): ${redact(result.stderr || result.stdout).trim().split('\n').slice(-3).join(' | ')}`);
  return result;
}

// Like must(), for Project writes: transient GitHub conflicts are retried with backoff, each attempt is logged.
function mustRetry(ctx, command, args) {
  const result = retryTransient(() => main_run(ctx, command, args), { log: say, label: `${command} ${args.slice(0, 2).join(' ')}` });
  if (result.status !== 0) throw new PhaseError(`${command} ${args.slice(0, 3).join(' ')} schlug fehl (Exit ${result.status}): ${redact(result.stderr || result.stdout).trim().split('\n').slice(-3).join(' | ')}`);
  return result;
}

const statePath = (name) => path.join(logDir, `state-${name}.json`);
const saveState = (state) => { mkdirSync(logDir, { recursive: true }); writeFileSync(statePath(state.name), `${JSON.stringify(state, null, 2)}\n`); };

async function confirm(ctx, text, flag = '--yes-manual') {
  say(`\n? ${text}`);
  if (ctx.options.assumeManual) { say(`  (angenommen: ${flag})`); return true; }
  if (!process.stdin.isTTY) throw new PhaseError(`Rückfrage ohne TTY: "${text}" – Schalter ${flag} setzen.`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question('  [j/N] ')).trim().toLowerCase();
    return answer === 'j' || answer === 'y';
  } finally { rl.close(); }
}

// Pauses for a human step, then verifies it through `check` where the API allows.
async function manual(ctx, title, steps, check) {
  say(`\n▶ MANUELL: ${title}`);
  for (const step of steps) say(`   - ${step}`);
  for (;;) {
    if (!await confirm(ctx, 'Erledigt?')) throw new PhaseError(`Manueller Schritt nicht bestätigt: ${title}`);
    const problem = check ? await check() : null;
    if (!problem) return;
    say(`  ✘ Prüfung: ${problem}`);
    if (ctx.options.assumeManual) throw new PhaseError(`${title}: ${problem}`);
  }
}

async function ask(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl+C must reach the process-level handler (cleanup/--keep) instead of silently closing the prompt.
  rl.on('SIGINT', () => { rl.close(); process.kill(process.pid, 'SIGINT'); });
  try { return await rl.question(prompt); } catch { return 'a'; } finally { rl.close(); }
}

function ghTry(ctx, args) {
  const result = main_run(ctx, 'gh', args);
  try { return result.status === 0 ? JSON.parse(result.stdout || 'null') : null; } catch { return null; }
}

// Lookups used by the interactive checks; every one is a read-only gh call.
function interactiveApi(ctx) {
  const repo = slug(ctx);
  return {
    status: () => readStatus(ctx),
    issue: () => {
      const issue = ghTry(ctx, ['issue', 'view', String(ctx.state.issue), '--repo', repo, '--json', 'body,comments']);
      return issue && { body: issue.body ?? '', comments: (issue.comments ?? []).length };
    },
    labels: () => (ghTry(ctx, ['issue', 'view', String(ctx.state.issue), '--repo', repo, '--json', 'labels'])?.labels ?? []).map(({ name }) => name),
    prs: () => ghTry(ctx, ['pr', 'list', '--repo', repo, '--state', 'open', '--json', 'number,headRefName']) ?? [],
    pr: () => ghTry(ctx, ['pr', 'view', String(ctx.state.pr), '--repo', repo, '--json', 'state,isDraft']),
    prLabels: () => (ghTry(ctx, ['pr', 'view', String(ctx.state.pr), '--repo', repo, '--json', 'labels'])?.labels ?? []).map(({ name }) => name),
    reviews: () => (ghTry(ctx, ['pr', 'view', String(ctx.state.pr), '--repo', repo, '--json', 'reviews'])?.reviews ?? []).map((review) => ({ author: review.author?.login ?? '', state: review.state })),
    permission: (login) => main_run(ctx, 'gh', ['api', `repos/${repo}/collaborators/${login}/permission`, '--jq', '.permission']).stdout,
    exists: (target) => existsSync(target),
    projectSettings: () => projectSettings(ctx),
  };
}

// Reads which built-in workflows are enabled and how the Board view looks (see projectSettingsProblems in e2e-helpers.mjs).
function projectSettings(ctx) {
  const info = projectInfo(ctx);
  const response = JSON.parse(main_run(ctx, 'gh', ['api', 'graphql', '-f', `query=${PROJECT_SETTINGS_QUERY}`, '-F', `projectId=${info.id}`]).stdout || '{}');
  return projectSettingsProblems(response);
}

// One pause of the interactive mode: explanation, wait for the human, verification (see scripts/e2e-interactive.mjs).
async function human(ctx, id, extra = {}) {
  const view = {
    lang: ctx.options.language, stage: ctx.stage, slug: slug(ctx), repo: ctx.state.name, workdir: ctx.workdir, repoDir: ctx.repoDir,
    issue: ctx.state.issue, pr: ctx.state.pr, projectUrl: ctx.state.projectUrl, reviewer: ctx.options.reviewerAccount,
    admin: ctx.options.admin, builtins: BUILTIN_WORKFLOWS, ...extra,
  };
  try { return await humanPause({ say, ask, lang: ctx.options.language }, buildStep(id, view, interactiveApi(ctx))); } catch (error) {
    if (error instanceof PauseAborted) throw new PhaseError(error.message);
    throw error;
  }
}

function ghJson(ctx, args) {
  return JSON.parse(must(ctx, 'gh', args).stdout || '{}');
}

function projectInfo(ctx) {
  const view = ghJson(ctx, ['project', 'view', String(ctx.state.project), '--owner', ctx.owner, '--format', 'json']);
  const fields = ghJson(ctx, ['project', 'field-list', String(ctx.state.project), '--owner', ctx.owner, '--format', 'json']).fields;
  const status = fields.find((field) => field.name === 'Status');
  if (!status) throw new PhaseError('Das Project hat kein Feld "Status".');
  return { id: view.id, url: view.url, fieldId: status.id, options: Object.fromEntries(status.options.map((option) => [option.name, option.id])) };
}

function readStatus(ctx) {
  const response = JSON.parse(main_run(ctx, 'gh', ['api', 'graphql', '-f', `query=${ISSUE_STATUS_QUERY}`, '-F', `owner=${ctx.owner}`, '-F', `repo=${ctx.state.name}`, '-F', `number=${ctx.state.issue}`]).stdout || '{}');
  return statusFromIssueQuery(response, ctx.state.project);
}

async function assertStatus(ctx, expected, { wait = 0 } = {}) {
  const deadline = Date.now() + wait;
  let found = readStatus(ctx);
  while (found.status !== expected && Date.now() < deadline) { await sleep(5000); found = readStatus(ctx); }
  if (found.status !== expected) throw new PhaseError(`Board-Status ist "${found.status ?? 'leer'}", erwartet "${expected}".`);
  say(`  ✔ Board-Status = ${expected}`);
}

// Cosmetic go-label sync (heroes-go-label-sync.yml): a card move alone creates no issue event, so the E2E touches the issue like a real user
// would (short comment -> issue_comment trigger) or, failing that, dispatches the workflow, then polls the labels (see waitForGoLabel).
async function verifyGoLabelSync(ctx, expected, transition) {
  say(`  Label-Sync prüfen (${transition}): Ein Kartenzug allein löst keinen Sync aus (kein Issue-Ereignis); das Script fasst das Issue an (Kommentar, Trigger issue_comment) bzw. startet den Sync per workflow_dispatch.`);
  const result = await verifyGoLabelAfterMove({
    readStatus: () => readStatus(ctx).status, run: (command, args) => main_run(ctx, command, args), repo: slug(ctx), issue: ctx.state.issue, expected, sleep, log: say,
  });
  if (result.outcome === 'failed') throw new PhaseError(result.problem);
  if (result.outcome === 'skipped') {
    // Skipped board check (or card not moved): the label check proves nothing, so it is reported as skipped instead of failing.
    say(`  ! ${result.message}`);
    (ctx.skippedChecks ??= []).push(`Label-Sync ${transition}`);
    return;
  }
  say(`  ✔ Kosmetischer Label-Sync: ${transition} → ${expected} (ohne Wirkung auf Gates; go:yes bleibt unberührt).`);
}

// Reverse path: Needs Research → Backlog → go:no, then back to Needs Research → go:needs-research (the status moves stand in for the human).
async function reverseSync(ctx) {
  say('  (Mensch-Schritt per API) Rückweg: Needs Research → Backlog → Needs Research.');
  setStatus(ctx, 'Backlog');
  await assertStatus(ctx, 'Backlog');
  await verifyGoLabelSync(ctx, 'go:no', 'Needs Research → Backlog');
  setStatus(ctx, 'Needs Research');
  await assertStatus(ctx, 'Needs Research');
  await verifyGoLabelSync(ctx, 'go:needs-research', 'Backlog → Needs Research');
}

async function optionalReverseSync(ctx) {
  if (!await confirm(ctx, 'Optional: auch den Rückweg des Label-Syncs prüfen (Needs Research → Backlog → go:no, danach wieder Needs Research)? Dauert 2 zusätzliche Board-Züge.', '--yes-manual')) return;
  await human(ctx, 'board-backlog-again');
  await verifyGoLabelSync(ctx, 'go:no', 'Needs Research → Backlog');
  await human(ctx, 'board-needs-research-again');
  await verifyGoLabelSync(ctx, 'go:needs-research', 'Backlog → Needs Research');
}

function setStatus(ctx, name) {
  const info = projectInfo(ctx);
  const { item } = readStatus(ctx);
  if (!item) throw new PhaseError('Das Issue ist nicht im Project.');
  mustRetry(ctx, 'gh', ['project', 'item-edit', '--id', item, '--project-id', info.id, '--field-id', info.fieldId, '--single-select-option-id', info.options[name]]);
  say(`  (Mensch-Schritt per API) Status → ${name}`);
}

// The generated game must be playable in a browser: `npm run dev` has to serve the page (started in the background, then stopped).
async function checkDevServer(ctx, dir) {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (!existsSync(path.join(dir, 'node_modules')) && (manifest.dependencies || manifest.devDependencies)) must({ ...ctx, repoDir: dir }, 'npm', ['install']);
  const result = await verifyDevServer({ dir, say, sleep, timeoutMs: ctx.stage === 'real' ? 45_000 : 20_000 });
  if (!result.ok) throw new PhaseError(`npm run dev: ${result.problem}`);
  say(`  ✔ npm run dev liefert die Spielseite (${result.url})`);
}

// The product must create its labels (installer right after the files are written, heroes-configure.yml on push). The E2E
// only verifies that; it never creates a label itself.
function verifyLabels(ctx) {
  const team = existsSync(path.join(ctx.repoDir, '.squad/team.md')) ? readFileSync(path.join(ctx.repoDir, '.squad/team.md'), 'utf8') : '';
  const required = heroesLabels(rosterSlugs(team)).map(({ name }) => name);
  const listed = must(ctx, 'gh', ['label', 'list', '--repo', slug(ctx), '--limit', '1000', '--json', 'name']).stdout;
  const missing = missingLabels(JSON.parse(listed || '[]'), required);
  if (missing.length) throw new PhaseError(`Heroes-Labels fehlen im Repository: ${missing.join(', ')}. Der Installer bzw. heroes-configure.yml hätte sie anlegen müssen (gh workflow run heroes-configure.yml).`);
  say(`  ✔ Alle ${required.length} Heroes-Labels vorhanden (${required.join(', ')}).`);
}

// heroes-configure.yml runs on the first push (roster/workflow file changed): it must have succeeded, otherwise labels and the
// Project statuses are not guaranteed.
async function verifyConfigureRun(ctx) {
  let runs = [];
  for (let attempt = 0; attempt < 36; attempt += 1) {
    const listed = main_run(ctx, 'gh', ['run', 'list', '--repo', slug(ctx), '--workflow', 'heroes-configure.yml', '--limit', '1', '--json', 'databaseId,status,conclusion']);
    runs = listed.status === 0 ? JSON.parse(listed.stdout || '[]') : [];
    if (runs[0]?.status === 'completed') break;
    await sleep(5000);
  }
  if (!runs.length) return say('  ! Kein Lauf von heroes-configure.yml nach dem Push gefunden (Pfadfilter?); die Labels wurden vom Installer angelegt.');
  const problem = configureRunProblem(runs);
  if (problem) throw new PhaseError(problem);
  if (runs[0].status !== 'completed') return say('  ! heroes-configure.yml läuft noch; Ergebnis nicht abgewartet.');
  say(`  ✔ heroes-configure.yml erfolgreich (Lauf ${runs[0].databaseId}).`);
}

// heroes-label-enforce.yml (job defaults): an issue opened without any label (like `gh issue create` or the API do) must get go:no.
async function verifyIssueDefaults(ctx) {
  if (ctx.state.defaultsIssue) return say(`  Prüf-Issue #${ctx.state.defaultsIssue} existiert bereits.`);
  const url = must(ctx, 'gh', ['issue', 'create', '--repo', slug(ctx), '--title', 'E2E: Standard-Label go:no', '--body', 'Ohne Label angelegt; heroes-label-enforce.yml (Job defaults) muss go:no ergänzen. Wird automatisch geschlossen.']).stdout.trim();
  const number = Number(url.match(/\/issues\/(\d+)/u)?.[1]);
  if (!number) throw new PhaseError(`Issue-Nummer nicht lesbar: ${url}`);
  ctx.state.defaultsIssue = number;
  saveState(ctx.state);
  let labels = [];
  for (let attempt = 0; attempt < 18 && !labels.includes('go:no'); attempt += 1) {
    if (attempt) await sleep(5000);
    labels = (ghTry(ctx, ['issue', 'view', String(number), '--repo', slug(ctx), '--json', 'labels'])?.labels ?? []).map(({ name }) => name);
  }
  main_run(ctx, 'gh', ['issue', 'close', String(number), '--repo', slug(ctx), '--reason', 'not planned']);
  if (!labels.includes('go:no')) throw new PhaseError(`Ein Issue ohne Label bekam kein go:no (Issue #${number}). Prüfe den Job defaults von heroes-label-enforce.yml: gh run list --workflow heroes-label-enforce.yml`);
  say(`  ✔ heroes-label-enforce.yml (Job defaults) hat dem Issue #${number} ohne Label go:no gegeben (danach geschlossen).`);
}

// The ticket only demands a minimal contract (npm run dev, npm test); the model chooses the file layout, so package.json is checked.
function scriptsCheck(dir, where) {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const missing = ['dev', 'test'].filter((name) => !manifest.scripts?.[name]);
  if (missing.length) throw new PhaseError(`package.json ${where} hat kein Script ${missing.map((name) => `"${name}"`).join(' und ')} (Mindestvertrag des Tickets: npm run dev, npm test).`);
}

// The flows never update the user's main checkout: the game lives on the branch/worktree and, after the merge, on origin/main.
// Pulls main into the checkout (when clean) and proves that `npm run dev` works exactly there, where the user would run it.
async function updateAndCheckMainCheckout(ctx, { check = true } = {}) {
  const updated = updateMainCheckout({ run: (command, args, options) => main_run(ctx, command, args, options), dir: ctx.repoDir, language: ctx.options.language });
  if (!updated.pulled) {
    say(`  ! ${updated.instructions}`);
    return false;
  }
  say(`  ✔ Haupt-Checkout ${ctx.repoDir} auf origin/main aktualisiert (${updated.detail || 'git pull --ff-only'}).`);
  if (!check) return true;
  scriptsCheck(ctx.repoDir, 'im Haupt-Checkout');
  await checkDevServer(ctx, ctx.repoDir);
  return true;
}

function stubEnv(ctx, flow, extra = {}) {
  return {
    ...process.env,
    PATH: `${path.join(ctx.workdir, 'stub-bin')}${path.delimiter}${process.env.PATH}`,
    E2E_STUB_FLOW: flow, E2E_STUB_LANG: ctx.options.language, E2E_STUB_ISSUE: String(ctx.state.issue ?? ''), E2E_STUB_PR: String(ctx.state.pr ?? ''),
    ...extra,
  };
}

// Runs a start-* flow. stubs: deterministic copilot stand-in; real: the model with a timeout and a fallback question.
async function runFlow(ctx, flow, ref, { env } = {}) {
  const script = { reqeng: 'start-reqeng', work: 'start-work', review: 'start-review' }[flow];
  const base = ['run', script, '--', '--notmux'];
  const real = ctx.stage === 'real';
  const args = [...base, ...(real ? ['--model', MODEL] : ['--noprompt']), ref];
  const result = main_run(ctx, 'npm', args, {
    env: { ...(real ? process.env : stubEnv(ctx, flow)), ...env },
    timeout: real ? ctx.options.timeoutMinutes * 60_000 : 600_000,
  });
  if (result.status === 0) return;
  if (!real) throw new PhaseError(`${script} schlug fehl (Exit ${result.status}): ${redact(result.stderr).trim().split('\n').slice(-3).join(' | ')}`);
  say(`  ✘ ${script} mit ${MODEL} fehlgeschlagen oder Zeitlimit (${ctx.options.timeoutMinutes} min).`);
  if (!await confirm(ctx, `Mit dem deterministischen Stub-Ersatz für ${script} fortfahren?`)) throw new PhaseError(`${script} mit ${MODEL} fehlgeschlagen.`);
  must(ctx, 'npm', [...base, '--noprompt', ref], { env: { ...stubEnv(ctx, flow), ...env } });
}

const slug = (ctx) => `${ctx.owner}/${ctx.state.name}`;

const phases = {
  async repo(ctx) {
    mkdirSync(ctx.workdir, { recursive: true });
    ctx.state.workdir = ctx.workdir;
    saveState(ctx.state);
    must({ ...ctx, repoDir: ctx.workdir }, 'gh', ['repo', 'create', slug(ctx), '--private', '--clone']);
    ctx.state.repoCreated = true;
    saveState(ctx.state);
    const name = main_run(ctx, 'git', ['config', 'user.email']).stdout.trim();
    if (!name) {
      must(ctx, 'git', ['config', 'user.email', `${ctx.owner}@users.noreply.github.com`]);
      must(ctx, 'git', ['config', 'user.name', ctx.owner]);
    }
    mkdirSync(path.join(ctx.workdir, 'stub-bin'), { recursive: true });
    const stub = path.join(ctx.workdir, 'stub-bin', 'copilot');
    copyFileSync(path.join(heroesDir, 'scripts/e2e-stub-copilot.mjs'), stub);
    copyFileSync(path.join(heroesDir, 'scripts/e2e-snake-stub.mjs'), path.join(ctx.workdir, 'stub-bin', 'e2e-snake-stub.mjs'));
    chmodSync(stub, 0o755);
  },
  async squad(ctx) {
    must(ctx, 'squad', ['init']);
    must(ctx, 'squad', ['upgrade']);
    const agent = path.join(ctx.repoDir, '.github/agents/squad.agent.md');
    const markers = existsSync(agent) ? readFileSync(agent, 'utf8').match(/<!-- version:\s*\d+\.\d+\.\d+[^>]*-->/gu) ?? [] : [];
    if (markers.length !== 1) throw new PhaseError(`Erwartet genau einen Squad-Versionsmarker, gefunden: ${markers.length}.`);
  },
  async plugin(ctx) {
    must(ctx, 'squad', ['plugin', 'validate', heroesDir]);
    must(ctx, 'squad', ['plugin', 'dry-run', heroesDir]);
    must(ctx, 'squad', ['plugin', 'install', heroesDir]);
    must(ctx, 'squad', ['plugin', 'enable', 'squad-heroes']);
    must(ctx, 'squad', ['plugin', 'verify']);
  },
  async companion(ctx) {
    const flags = [
      '--target', ctx.repoDir, '--repository', slug(ctx), '--project-type', '001', '--language', ctx.options.language,
      '--deployment-branches', '1', '--deployment-branch-1', 'main',
      '--model-reqeng', MODEL, '--model-work', 'claude-sonnet-5.5', '--model-review', 'gpt-6.1-terra',
      '--board-sync', '--create-project', '--project-title', ctx.state.name, '--conflict-policy', 'merge', '--yes',
    ];
    const installer = path.join(ctx.repoDir, '.squad/templates/squad-heroes/companion/scripts/install');
    must(ctx, 'node', [installer, ...flags, '--dry-run']);
    if (existsSync(path.join(ctx.repoDir, '.squad/heroes.json'))) throw new PhaseError('Der Dry-run hat .squad/heroes.json geschrieben.');
    must(ctx, 'node', [installer, ...flags]);
    const config = JSON.parse(readFileSync(path.join(ctx.repoDir, '.squad/heroes.json'), 'utf8'));
    ctx.state.project = Number(config.extensions?.['board-sync']?.number);
    if (!Number.isInteger(ctx.state.project) || ctx.state.project < 1) throw new PhaseError('heroes.json enthält keine echte Project-Nummer.');
    saveState(ctx.state);
    verifyLabels(ctx);
  },
  async push(ctx) {
    for (const file of ['scripts/start-work.mjs', '.github/workflows/heroes-ci.yml', '.github/workflows/heroes-sync-project-board.yml', '.github/workflows/heroes-go-label-sync.yml', 'scripts/sync-go-labels.mjs', '.squad/heroes.json']) {
      if (!existsSync(path.join(ctx.repoDir, file))) throw new PhaseError(`Datei fehlt nach der Installation: ${file}`);
    }
    // The installer itself must provide name and version (release gate); no baseline package.json or lockfile is added here,
    // so the first CI run on main also exercises the lockfile-less install path.
    const manifestFile = path.join(ctx.repoDir, 'package.json');
    if (!existsSync(manifestFile)) throw new PhaseError('Der Installer hat keine package.json angelegt.');
    const problem = packageProblem(JSON.parse(readFileSync(manifestFile, 'utf8')));
    if (problem) throw new PhaseError(problem);
    must(ctx, 'git', ['add', '-A']);
    must(ctx, 'git', ['commit', '-m', 'Install squad-heroes']);
    // The local branch is named like the remote one, so the main checkout never carries a stale second main.
    must(ctx, 'git', ['branch', '-M', 'main']);
    must(ctx, 'git', ['push', '-u', 'origin', 'main']);
    if (!await confirm(ctx, `Das Token des aktiven gh-Accounts (${ctx.owner}) als Repository-Secret HEROES_PROJECT_TOKEN im Testrepo setzen? (Das Repo wird am Ende gelöscht.)`)) {
      throw new PhaseError('Ohne HEROES_PROJECT_TOKEN kann der Sync-Workflow nicht prüfen.');
    }
    const token = must(ctx, 'gh', ['auth', 'token']).stdout.trim();
    must(ctx, 'gh', ['secret', 'set', 'HEROES_PROJECT_TOKEN', '--repo', slug(ctx)], { input: token });
    const team = existsSync(path.join(ctx.repoDir, '.squad/team.md')) ? readFileSync(path.join(ctx.repoDir, '.squad/team.md'), 'utf8') : '';
    ctx.state.member = teamMemberSlug(team);
    saveState(ctx.state);
    await verifyConfigureRun(ctx);
    verifyLabels(ctx);
  },
  async 'project-manual'(ctx) {
    const info = projectInfo(ctx);
    ctx.state.projectUrl = info.url;
    saveState(ctx.state);
    if (ctx.options.interactive) await human(ctx, 'project-settings');
    else {
      await manual(ctx, 'Project-Workflows einstellen', [
        `Öffne ${info.url} → Einstellungen (…) → Workflows.`,
        `Deaktiviere: ${BUILTIN_WORKFLOWS.map((name) => `"${name}"`).join(', ')}.`,
        '"Item added to project": aktiviert lassen, Ziel „Set Status → Backlog“ einstellen (per API nicht lesbar, nicht geprüft).',
        'Spalten „Done“ und „Cancelled“ in der Board-Ansicht ausblenden (optional).',
      ], () => projectSettings(ctx).workflows[0] ?? null);
    }
    say('  ✔ Keiner der Built-in-Workflows, die Status schreiben würden, ist aktiv (Ziel von „Item added to project“ und „Pull request linked to issue“ sind per API nicht lesbar).');
    // The installer shows Labels on the Board view via the API; this verifies it and asks for the manual step only if it is missing.
    const view = projectSettings(ctx).view;
    if (!view.length) return say('  ✔ Board-Ansicht: Feld „Labels“ sichtbar, Gruppierung nach „Status“.');
    say(`  ! ${view.join(' ')}`);
    if (ctx.options.interactive) return human(ctx, 'view-labels');
    return manual(ctx, 'Board-Ansicht: Feld „Labels“ einblenden', [
      `Öffne ${info.url} → Ansicht „Board“ → Menü → „Fields“ → „Labels“ einschalten; Gruppierung nach „Status“ beibehalten.`,
    ], () => projectSettings(ctx).view[0] ?? null);
  },
  async issue(ctx) {
    const english = ctx.options.language === 'en';
    const body = path.join(heroesDir, `docs/${ctx.options.language}/testplan-snake-issue.md`);
    const title = english ? '[FEATURE] Browser-based Snake game' : '[FEATURE] Browserbasiertes Snake-Spiel';
    // A resumed run reuses the issue created before the failing project step instead of opening a second one.
    const known = ctx.state.issue ? main_run(ctx, 'gh', ['issue', 'view', String(ctx.state.issue), '--repo', slug(ctx), '--json', 'url']) : null;
    let url = known?.status === 0 ? JSON.parse(known.stdout).url : null;
    if (url) say(`  Issue #${ctx.state.issue} existiert bereits, wird wiederverwendet.`);
    else {
      url = must(ctx, 'gh', ['issue', 'create', '--repo', slug(ctx), '--title', title,
        '--body-file', body, '--label', 'squad', '--label', `squad:${ctx.state.member}`, '--label', 'go:no', '--assignee', '@me']).stdout.trim();
      ctx.state.issue = Number(url.match(/\/issues\/(\d+)/u)?.[1]);
      if (!ctx.state.issue) throw new PhaseError(`Issue-Nummer nicht lesbar: ${url}`);
      saveState(ctx.state);
    }
    // The ticket starts "not approved": go:no (issue form default) and nothing else of the go family.
    const goLabels = interactiveApi(ctx).labels().filter((name) => name.startsWith('go:'));
    if (goLabels.join() !== 'go:no') throw new PhaseError(`Das neue Ticket muss genau das go-Label go:no tragen, gefunden: ${goLabels.join(', ') || 'keins'}.`);
    say('  ✔ Ticket nach standard.yaml angelegt, Label go:no (noch nicht freigegeben).');
    const added = addIssueToProject({
      run: (command, args) => main_run(ctx, command, args), project: ctx.state.project, owner: ctx.owner,
      repo: ctx.state.name, issue: ctx.state.issue, url, retry: { log: say },
    });
    if (added.present) say(`  Issue #${ctx.state.issue} ist bereits im Project #${ctx.state.project}, kein erneutes Hinzufügen.`);
    if (added.status !== 0) throw new PhaseError(`gh project item-add ${ctx.state.project} schlug fehl (Exit ${added.status}): ${redact(added.stderr || added.stdout).trim().split('\n').slice(-3).join(' | ')}`);
    try { await assertStatus(ctx, 'Backlog', { wait: 30_000 }); } catch (error) {
      if (ctx.options.interactive) {
        say(`  ! ${error.message} "Item added to project" setzt Backlog offenbar nicht.`);
        return human(ctx, 'board-backlog');
      }
      say(`  ! ${error.message} "Item added to project" setzt Backlog offenbar nicht – Fallback: per API setzen.`);
      setStatus(ctx, 'Backlog');
      await assertStatus(ctx, 'Backlog');
    }
    await verifyIssueDefaults(ctx);
  },
  async reqeng(ctx) {
    if (ctx.options.interactive) {
      await human(ctx, 'board-needs-research');
      await verifyGoLabelSync(ctx, 'go:needs-research', 'Backlog → Needs Research');
      await optionalReverseSync(ctx);
      await human(ctx, 'run-reqeng');
    } else {
      setStatus(ctx, 'Needs Research');
      await assertStatus(ctx, 'Needs Research');
      await verifyGoLabelSync(ctx, 'go:needs-research', 'Backlog → Needs Research');
      await reverseSync(ctx);
      await runFlow(ctx, 'reqeng', `IS${ctx.state.issue}`);
    }
    await assertStatus(ctx, 'Needs Research');
    // ReqEng owns the go family: go:needs-research while clarifying; go:yes if Tony already cleared the requirements in the session (prompt step 5).
    const goLabels = interactiveApi(ctx).labels().filter((name) => name.startsWith('go:'));
    const goProblem = reqengGoLabelProblem(goLabels);
    if (goProblem) throw new PhaseError(`Nach ReqEng: ${goProblem}`);
    say(goLabels[0] === 'go:yes'
      ? '  ✔ go:yes steht bereits (Tony hat die Anforderungen in der Sitzung freigegeben); die Phase approve setzt dann nur noch „Ready to Implement“.'
      : '  ✔ go:no → go:needs-research (ReqEng klärt die Anforderungen).');
    if (ctx.stage === 'stubs' && !ctx.options.interactive) {
      // The stub stands in for Pepper: it must have refined the rough ticket (acceptance criteria and open questions as a comment).
      const comments = ghJson(ctx, ['issue', 'view', String(ctx.state.issue), '--repo', slug(ctx), '--json', 'comments']).comments ?? [];
      if (!comments.some(({ body }) => /akzeptanzkriterien|acceptance criteria/iu.test(body))) throw new PhaseError('ReqEng hat das grobe Ticket nicht verfeinert (kein Kommentar mit Akzeptanzkriterien).');
      say('  ✔ ReqEng hat das Ticket verfeinert (Akzeptanzkriterien und offene Fragen als Kommentar).');
    }
  },
  // Dual approval: go:yes comes from Tony (the Lead, once the requirements are clarified), "Ready to Implement" from the human.
  // The script plays Tony for the label; the human part is the board move (interactive) or its API stand-in.
  async approve(ctx) {
    const present = interactiveApi(ctx).labels().filter((name) => name.startsWith('go:'));
    if (present.join() === 'go:yes') say('  go:yes steht bereits (Tony hat es in der reqeng-Sitzung gesetzt) – nur „Ready to Implement“ fehlt noch.');
    else {
      say('  (Rolle Tony/Lead, automatisiert – kein Mensch-Schritt) Anforderungen geklärt → Label go:yes setzen.');
      // One edit: with separate calls the cosmetic go-label sync could put go:needs-research back between removal and go:yes.
      must(ctx, 'gh', ['issue', 'edit', String(ctx.state.issue), '--repo', slug(ctx), '--add-label', 'go:yes', '--remove-label', 'go:no', '--remove-label', 'go:needs-research']);
    }
    if (ctx.options.interactive) await human(ctx, 'approve');
    else {
      say('  (Mensch-Schritt per API) Karte auf „Ready to Implement“ setzen.');
      setStatus(ctx, 'Ready to Implement');
    }
    const labels = interactiveApi(ctx).labels();
    if (!labels.includes('go:yes')) throw new PhaseError('Das Label go:yes (Tonys Freigabe) fehlt am Issue.');
    await assertStatus(ctx, 'Ready to Implement');
    say('  ✔ Doppelte Freigabe vorhanden: go:yes (Tony) und „Ready to Implement“ (Mensch).');
  },
  async work(ctx) {
    if (ctx.options.interactive) await human(ctx, 'run-work');
    else await runFlow(ctx, 'work', `IS${ctx.state.issue}`);
    await assertStatus(ctx, 'In Progress');
    const prs = ghJson(ctx, ['pr', 'list', '--repo', slug(ctx), '--state', 'open', '--json', 'number,headRefName']);
    if (!prs.length) throw new PhaseError('Kein offener PR zum Issue gefunden.');
    ctx.state.pr = prs[0].number;
    ctx.state.branch = prs[0].headRefName;
    ctx.state.worktree = path.join(ctx.workdir, `${ctx.state.name}_IS_${ctx.state.issue}`);
    saveState(ctx.state);
    const tree = existsSync(ctx.state.worktree) ? ctx.state.worktree : ctx.repoDir;
    scriptsCheck(tree, 'im Worktree');
    must({ ...ctx, repoDir: tree }, 'npm', ['test']);
    await checkDevServer(ctx, tree);
  },
  async pr(ctx) {
    if (ctx.options.interactive) {
      await human(ctx, 'pr-release-label');
      await human(ctx, 'pr-ready');
    } else {
      // The release gate needs exactly one release label; start-work opens the PR without one.
      must(ctx, 'gh', ['pr', 'edit', String(ctx.state.pr), '--repo', slug(ctx), '--add-label', E2E_RELEASE_LABEL]);
      must(ctx, 'gh', ['pr', 'ready', String(ctx.state.pr), '--repo', slug(ctx)]);
    }
    if (interactiveApi(ctx).pr()?.isDraft !== false) throw new PhaseError('Der PR ist noch ein Draft.');
    await assertStatus(ctx, 'In Progress');
    say('  ✔ PR bereit (kein Draft), Issue „In Progress“: Voraussetzung für start-review erfüllt.');
    const fresh = await waitForFreshReleaseRun({
      run: (command, args) => main_run(ctx, command, args), repo: slug(ctx), pr: ctx.state.pr, branch: ctx.state.branch, sleep, log: say,
    });
    if (fresh.run) say(`  ✔ Release-Check nach dem Label neu gestartet (Lauf ${fresh.run.databaseId}).`);
    else say('  ! Kein neuer Lauf des Release-Checks nach dem Label gefunden; es werden die aktuellen Checks abgewartet.');
    const checks = main_run(ctx, 'gh', ['pr', 'checks', String(ctx.state.pr), '--repo', slug(ctx), '--watch', '--fail-fast'], { timeout: 20 * 60_000 });
    if (checks.status !== 0 && !/no checks reported/iu.test(checks.stderr + checks.stdout)) throw new PhaseError('CI-Checks des PR sind nicht grün.');
  },
  async review(ctx) {
    const reviewer = ctx.options.reviewerAccount;
    const api = interactiveApi(ctx);
    const reviewTree = path.join(ctx.workdir, `${ctx.state.name}_PR_${ctx.state.pr}`);
    // Precondition of start-review (gate): PR ready for review, issue "In Progress".
    if (api.pr()?.isDraft !== false) throw new PhaseError('Der PR ist noch ein Draft; start-review braucht einen bereiten PR (gh pr ready).');
    await assertStatus(ctx, 'In Progress');
    if (!reviewer) {
      // One account only: the human would run `npm run start-review IS<n>` as the PR author and the gate refuses it; a review comment replaces the approval.
      if (ctx.options.interactive) await human(ctx, 'run-review-refused');
      else {
        const refused = main_run(ctx, 'npm', ['run', 'start-review', '--', '--notmux', '--noprompt', `IS${ctx.state.issue}`], { env: stubEnv(ctx, 'review'), timeout: 120_000 });
        if (refused.status === 0 || !/cannot review their own PR/u.test(`${refused.stdout}${refused.stderr}`)) {
          throw new PhaseError('start-review hätte den PR-Autor ablehnen müssen („cannot review their own PR“).');
        }
        say('  ✔ start-review als PR-Autor abgelehnt (erwartet: eigener PR kann nicht reviewt werden).');
        if (existsSync(reviewTree)) throw new PhaseError(`Review-Worktree ${reviewTree} existiert trotz Ablehnung.`);
        await assertStatus(ctx, 'In Progress');
      }
      if (ctx.options.interactive) await human(ctx, 'review-comment');
      else must(ctx, 'gh', ['pr', 'review', String(ctx.state.pr), '--repo', slug(ctx), '--comment', '--body', 'E2E-Review (Kommentar): keine Findings.']);
      if (!api.reviews().length) throw new PhaseError('Am PR gibt es kein Review.');
      say('  ! Ersatz ohne zweiten Account (--reviewer-account): Review-Kommentar statt Approve.');
      ctx.state.reviewSkipped = true;
      return;
    }
    must(ctx, 'gh', ['api', '-X', 'PUT', `repos/${slug(ctx)}/collaborators/${reviewer}`, '-f', 'permission=push']);
    if (ctx.options.interactive) await human(ctx, 'accept-invitation');
    else await manual(ctx, `Einladung für ${reviewer} annehmen`, [`${reviewer} nimmt die Einladung zu ${slug(ctx)} an: https://github.com/${slug(ctx)}/invitations`], () => {
      const permission = main_run(ctx, 'gh', ['api', `repos/${slug(ctx)}/collaborators/${reviewer}/permission`, '--jq', '.permission']);
      return permission.status === 0 && /write|admin/u.test(permission.stdout) ? null : 'Die Einladung ist noch nicht angenommen.';
    });
    const token = ctx.options.interactive ? null : must(ctx, 'gh', ['auth', 'token', '-u', reviewer]).stdout.trim();
    must(ctx, 'gh', ['pr', 'edit', String(ctx.state.pr), '--repo', slug(ctx), '--add-reviewer', reviewer]);
    const approved = () => api.reviews().some((review) => review.state === 'APPROVED' && review.author.toLowerCase() === reviewer.toLowerCase());
    if (ctx.options.interactive) {
      await human(ctx, 'run-review');
      // The stub copilot submits the approval itself (as the reviewer); with the real model the human approves.
      if (ctx.stage === 'real') await human(ctx, 'approve-pr');
    } else {
      await runFlow(ctx, 'review', `IS${ctx.state.issue}`, { env: { GH_TOKEN: token } });
      if (!approved() && ctx.stage === 'real') {
        say('  (Mensch-Schritt per API) Approve als Reviewer.');
        must(ctx, 'gh', ['pr', 'review', String(ctx.state.pr), '--repo', slug(ctx), '--approve'], { env: { ...process.env, GH_TOKEN: token } });
      }
    }
    if (!approved()) throw new PhaseError(`Kein APPROVED-Review von ${reviewer} am PR.`);
    if (!existsSync(reviewTree)) throw new PhaseError(`Review-Worktree ${reviewTree} fehlt.`);
    await assertStatus(ctx, 'In Progress');
    say('  ✔ Review abgegeben (APPROVED); start-review schreibt keinen Status, das Issue bleibt „In Progress“.');
  },
  async merge(ctx) {
    const args = ['pr', 'merge', String(ctx.state.pr), '--repo', slug(ctx), '--squash', ...(ctx.options.admin ? ['--admin'] : [])];
    ctx.state.mergeStartedAt = new Date().toISOString();
    saveState(ctx.state);
    if (ctx.options.interactive) await human(ctx, 'merge');
    const merged = ctx.options.interactive ? { status: 0 } : main_run(ctx, 'gh', args);
    if (merged.status !== 0) {
      await manual(ctx, 'PR manuell mergen', [`Merge (Squash) in ${slug(ctx)}: https://github.com/${slug(ctx)}/pull/${ctx.state.pr}`], () => {
        const view = main_run(ctx, 'gh', ['pr', 'view', String(ctx.state.pr), '--repo', slug(ctx), '--json', 'state', '--jq', '.state']);
        return view.stdout.trim() === 'MERGED' ? null : 'Der PR ist noch nicht gemergt.';
      });
    }
    const state = main_run(ctx, 'gh', ['pr', 'view', String(ctx.state.pr), '--repo', slug(ctx), '--json', 'state', '--jq', '.state']).stdout.trim();
    if (state !== 'MERGED') throw new PhaseError(`PR-Status ist ${state}, erwartet MERGED.`);
    // Without this the main checkout keeps the "Install" commit and `npm run dev` there fails with "Missing script: dev".
    await updateAndCheckMainCheckout(ctx, { check: false });
  },
  async sync(ctx) {
    const since = ctx.state.mergeStartedAt ?? new Date(0).toISOString();
    let run = null;
    for (let attempt = 0; attempt < 18 && !run; attempt += 1) {
      const list = JSON.parse(main_run(ctx, 'gh', ['run', 'list', '--repo', slug(ctx), '--workflow', 'heroes-sync-project-board.yml', '--limit', '5', '--json', 'databaseId,createdAt,status']).stdout || '[]');
      run = list.find((entry) => entry.createdAt >= since);
      if (!run) await sleep(5000);
    }
    if (!run) {
      throw new PhaseError('Kein Lauf von heroes-sync-project-board.yml gefunden. Prüfe Repository-Variable HEROES_BOARD_SYNC=enabled und das Secret HEROES_PROJECT_TOKEN.');
    }
    const watched = main_run(ctx, 'gh', ['run', 'watch', String(run.databaseId), '--repo', slug(ctx), '--exit-status'], { timeout: 15 * 60_000 });
    if (watched.status !== 0) {
      if (!await confirm(ctx, `Der Sync-Lauf ${run.databaseId} ist fehlgeschlagen (Hängen? Secret?). Lauf prüfen: https://github.com/${slug(ctx)}/actions/runs/${run.databaseId}. Weiter ohne Sync?`, '--yes-manual')) {
        throw new PhaseError('Sync-Workflow fehlgeschlagen.');
      }
      if (ctx.options.interactive) await human(ctx, 'board-in-review');
      else setStatus(ctx, 'In Review');
    }
    await assertStatus(ctx, 'In Review', { wait: 30_000 });
    // No built-in workflow and no other run may move the card on its own afterwards (Done and Cancelled are human decisions).
    say('  Stabilitätsprüfung: 20 s warten, Status erneut lesen …');
    await sleep(20_000);
    await assertStatus(ctx, 'In Review');
  },
  async statuses(ctx) {
    await assertStatus(ctx, 'In Review');
    if (ctx.options.interactive) await human(ctx, 'board-done');
    else {
      say('  (Mensch-Schritt per API) Nach der Review-Runde setzt der Mensch „Done“.');
      setStatus(ctx, 'Done');
    }
    await assertStatus(ctx, 'Done');
  },
  // Verifies the merged main in a fresh clone (independent of local state) and in the user's main checkout (pulled after the merge;
  // skipped with instructions if it is dirty, on another branch or blocked by untracked files such as a lockfile of a manual npm install).
  async verify(ctx) {
    const dir = path.join(ctx.workdir, `${ctx.state.name}_verify`);
    const sub = { ...ctx, repoDir: dir };
    if (existsSync(dir)) must(sub, 'git', ['pull', '--ff-only', 'origin', 'main']);
    else must({ ...ctx, repoDir: ctx.workdir }, 'gh', ['repo', 'clone', slug(ctx), dir, '--', '--branch', 'main']);
    ctx.state.verifyDir = dir;
    saveState(ctx.state);
    scriptsCheck(dir, 'auf main');
    // Same rule as the consumer CI: npm ci needs a lockfile, otherwise npm install.
    must(sub, 'npm', [existsSync(path.join(dir, 'package-lock.json')) ? 'ci' : 'install']);
    must(sub, 'npm', ['test']);
    const pr = ghJson(ctx, ['pr', 'view', String(ctx.state.pr), '--repo', slug(ctx), '--json', 'state']);
    if (pr.state !== 'MERGED') throw new PhaseError('PR ist nicht gemergt.');
    await assertStatus(ctx, 'Done');
    await checkDevServer(ctx, dir);
    const mainReady = await updateAndCheckMainCheckout(ctx);
    if (ctx.options.keep) {
      say('');
      for (const line of playHint(ctx.options.language, mainReady ? ctx.repoDir : dir)) say(line);
    }
  },
};

function cleanup(state, options) {
  if (options.keep) {
    say(`\nBehalten (--keep). Aufräumen später:\n  gh repo delete ${state.owner}/${state.name} --yes\n  gh project delete ${state.project ?? '<n>'} --owner ${state.owner}\n  rm -rf ${state.workdir ?? ''}`);
    return;
  }
  say('\nAufräumen …');
  const attempt = (label, command, args) => {
    const result = defaultRun(command, args, { timeout: 120_000 });
    say(`  ${result.status === 0 ? '✔' : '✘'} ${label}`);
    return result.status === 0;
  };
  // Only sessions that were started inside this run's work directory are killed.
  for (const session of [`IS${state.issue}`, `PR${state.pr}`]) {
    const session_path = defaultRun('tmux', ['display-message', '-p', '-t', `=${session}`, '#{session_path}']);
    if (state.workdir && session_path.status === 0 && session_path.stdout.trim().startsWith(state.workdir)) {
      attempt(`tmux-Session ${session}`, 'tmux', ['kill-session', '-t', `=${session}`]);
    }
  }
  if (state.workdir && guardCleanupTarget(workRoot, state.workdir)) {
    if (existsSync(path.join(state.workdir, state.name))) defaultRun('git', ['worktree', 'prune'], { cwd: path.join(state.workdir, state.name) });
    rmSync(state.workdir, { recursive: true, force: true });
    say('  ✔ Arbeitsverzeichnis und Worktrees');
  }
  if (state.project) attempt(`Project #${state.project}`, 'gh', ['project', 'delete', String(state.project), '--owner', state.owner]);
  if (state.repoCreated) attempt(`Repository ${state.owner}/${state.name}`, 'gh', ['repo', 'delete', `${state.owner}/${state.name}`, '--yes']);
}

async function scenario(options, stage, resumeState) {
  const name = resumeState?.name ?? (options.name ? `${options.name}${options.stage === 'all' && stage === 'real' ? '-real' : ''}` : timestampName());
  const state = resumeState ?? { name, owner: options.account, stage, done: [] };
  const ctx = { options, stage, owner: state.owner, state, workdir: path.join(workRoot, name), repoDir: path.join(workRoot, name, name) };
  mkdirSync(logDir, { recursive: true });
  logFile = path.join(logDir, `${name}.log`);
  const checks = runPreflight({ options: { ...options, stage }, workdir: workRoot, repoName: resumeState ? undefined : name });
  say(renderPreflight(checks));
  if (!preflightPassed(checks)) return { code: 2, rows: [] };
  if (options.preflightOnly) return { code: 0, rows: [] };
  if (options.interactive) {
    for (const line of introLines(options.language)) say(line);
    if (!options.keep && !keepOffered) {
      keepOffered = true;
      if (/^(j|y)/iu.test((await ask(`\n? ${keepOffer(options.language)} [j/N] `)).trim())) options.keep = true;
    }
  }
  const rows = [];
  let aborted = false;
  const onSignal = (signal) => { aborted = true; say(`\n${signal} empfangen – räume auf.`); cleanup(state, options); removeLock(logDir, name); process.exit(130); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  let code = 0;
  writeLock(logDir, name);
  try {
    say(`\n=== Stage ${stage}: ${slug(ctx)} ===`);
    for (const [index, phase] of PHASES.entries()) {
      if (options.only && options.only !== phase) continue;
      if (!options.only && state.done.includes(phase)) { rows.push({ phase, status: 'übersprungen', ms: 0 }); continue; }
      say(`\n[${index + 1}/${PHASES.length}] ${phase}`);
      const started = Date.now();
      try {
        await phases[phase](ctx);
        if (!state.done.includes(phase)) state.done.push(phase);
        saveState(state);
        const skippedChecks = ctx.skippedChecks?.splice(0) ?? [];
        rows.push({ phase, status: ctx.state.reviewSkipped && phase === 'review' ? 'ok (Kommentar)' : skippedChecks.length ? 'ok (übersp.)' : 'ok', ms: Date.now() - started });
        if (skippedChecks.length) say(`  ! Übersprungene Prüfungen in ${phase}: ${skippedChecks.join('; ')} (nicht aussagekräftig, kein Fehler).`);
      } catch (error) {
        say(`  ✘ ${error.message}`);
        rows.push({ phase, status: 'FEHLER', ms: Date.now() - started });
        code = 1;
        break;
      }
    }
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    if (!aborted && options.only) say('\nEinzelphase (--only): kein Aufräumen.');
    else if (!aborted) {
      if (code !== 0 && !options.keep) say('\nFehler: Testrepo wird trotzdem aufgeräumt (mit --keep behalten).');
      cleanup(state, options);
    }
    removeLock(logDir, name);
  }
  return { code, rows };
}

// Switches the active gh account only on explicit request (--switch-account) or after a confirmed question.
async function ensureAccount(options) {
  const active = defaultRun('gh', ['api', 'user', '--jq', '.login'], { timeout: 30_000 });
  const login = active.stdout.trim();
  if (active.status !== 0 || !login || login.toLowerCase() === options.account.toLowerCase()) return;
  let agreed = options.switchAccount;
  if (!agreed && process.stdin.isTTY && !options.assumeManual) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await rl.question(`Aktiver gh-Account ist ${login}, erwartet ${options.account}. Mit 'gh auth switch -u ${options.account}' wechseln? [j/N] `);
      agreed = /^(j|y)/iu.test(answer.trim());
    } finally { rl.close(); }
  }
  if (!agreed) return;
  const switched = defaultRun('gh', ['auth', 'switch', '--hostname', 'github.com', '-u', options.account]);
  console.log(switched.status === 0 ? `gh-Account gewechselt zu ${options.account}.` : `Wechsel fehlgeschlagen: ${redact(switched.stderr).trim()}`);
}

async function main() {
  let options;
  try { options = parseArgs(process.argv.slice(2)); } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`${error.message}\n\n${HELP}`);
    return 64;
  }
  if (options.help) { console.log(HELP); return 0; }
  const unusable = interactiveProblem(options, process.stdin.isTTY);
  if (unusable) { console.error(unusable); return 64; }
  if (!options.account) { console.error(MISSING_ACCOUNT); return 64; }
  if (options.resume && !existsSync(statePath(options.resume))) {
    console.error(`Kein Lauf ${options.resume}: ${statePath(options.resume)} fehlt.`);
    return 64;
  }
  await ensureAccount(options);
  const resumeState = options.resume ? JSON.parse(readFileSync(statePath(options.resume), 'utf8')) : null;
  const stages = options.stage === 'all' ? ['stubs', 'real'] : [options.stage];
  let worst = 0;
  const all = [];
  for (const stage of stages) {
    const result = await scenario(options, stage, resumeState);
    all.push(...result.rows.map((row) => ({ ...row, phase: `${stage}/${row.phase}` })));
    worst = Math.max(worst, result.code);
    if (result.code !== 0) break;
  }
  if (all.length) say(`\n${renderResults(all)}\n\nErgebnis: ${worst === 0 ? 'OK' : 'FEHLER'}   Log: ${path.relative(cwd, logFile)}`);
  return worst;
}

process.exitCode = await main();
