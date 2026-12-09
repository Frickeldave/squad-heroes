#!/usr/bin/env node
// Finds leftovers of old `npm run e2e` attempts (remote repos and Projects, work directories, logs, tmux sessions, worktrees) and removes them
// after an explicit confirmation. Only names matching exactly `squad-heroes-e2e-<YYYYMMDDHHMMSS>` and only the E2E owner account are touched.
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { retryTransient } from '../.squad/heroes/companion/scripts/flow-gates.mjs';
import { ACCOUNT_ENV, MISSING_ACCOUNT, UsageError, envAccount, defaultRun, formatDuration, guardCleanupTarget, pidAlive, readLock, redact, refreshCommand } from './e2e-helpers.mjs';

export const ATTEMPT_PATTERN = /^squad-heroes-e2e-\d{14}$/u;
const LOG_FILE = /^(squad-heroes-e2e-\d{14})\.log$/u;
const STATE_FILE = /^state-(squad-heroes-e2e-\d{14})\.json$/u;
const LOCK_FILE = /^lock-(squad-heroes-e2e-\d{14})\.json$/u;
const GONE = /could not resolve|not found|404|no such|does not exist|can't find/iu;
const KIND_ORDER = ['tmux', 'worktree', 'workdir', 'project', 'repo', 'file'];

export const CLEANUP_HELP = `Verwendung: npm run e2e:cleanup -- [Schalter]

Erkennt alte Versuche von 'npm run e2e' selbst und entfernt sie lokal und remote: Repositories und Projects des E2E-Accounts,
e2e-work/<Name>, e2e-logs (Log, State, Lock), tmux-Sessions und Worktrees aus e2e-work/<Name>.
Angefasst werden nur Namen, die exakt auf squad-heroes-e2e-<YYYYMMDDHHMMSS> passen, und nur beim E2E-Account (Repository privat).
Andere Accounts, Organisationen und Repos (z. B. squad-heroes, squad-heroes-snake) werden nie berührt.

Ablauf: finden → Plan anzeigen → Rückfrage [j/N] (Standard Nein) → löschen → Zusammenfassung. Bereits Gelöschtes ist kein Fehler.

  --dry-run             nur auflisten, nichts löschen
  --yes                 Rückfrage überspringen (nötig ohne TTY)
  --only NAME           nur diesen Versuch (mehrfach oder kommagetrennt möglich)
  --older-than DAUER    nur Versuche älter als DAUER (z. B. 30m, 12h, 2d, 1w; Alter laut Zeitstempel im Namen)
  --local-only          nur lokale Spuren (kein gh-Zugriff)
  --remote-only         nur Remote-Spuren (Repos, Projects)
  --account NAME        E2E-Account (Standard: Umgebungsvariable ${ACCOUNT_ENV}; ohne beides nur mit --local-only)
  --switch-account      bei falschem aktivem gh-Account selbst 'gh auth switch -u NAME' ausführen und danach den vorherigen Account wiederherstellen
  --help

Ein laufender Versuch (e2e-logs/lock-NAME.json mit lebendem Prozess) wird übersprungen.
Fehlende Token-Scopes werden nur gemeldet ('gh auth refresh' führt das Script nie aus).
Exit-Code: 0 ok, 1 etwas blieb übrig, 2 Voraussetzung rot, 64 Aufruffehler.
`;

export function parseDuration(text) {
  const match = /^(\d+)\s*([smhdw])$/u.exec(String(text).trim());
  if (!match || Number(match[1]) < 1) throw new UsageError(`Ungültige Dauer "${text}" (Beispiele: 30m, 12h, 2d, 1w).`);
  return Number(match[1]) * { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[match[2]];
}

// The timestamp in the generated name is UTC; null when it is not a real date.
export function attemptTime(name) {
  const m = /^squad-heroes-e2e-(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/u.exec(name);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day && date.getUTCHours() === hour ? date : null;
}

export function parseCleanupArgs(argv, env = process.env) {
  const options = { dryRun: false, yes: false, only: [], olderThan: null, localOnly: false, remoteOnly: false, account: envAccount(env), switchAccount: false, help: false };
  const value = (index, flag) => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) throw new UsageError(`${flag} braucht einen Wert.`);
    return next;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--yes' || arg === '-y') options.yes = true;
    else if (arg === '--local-only') options.localOnly = true;
    else if (arg === '--remote-only') options.remoteOnly = true;
    else if (arg === '--switch-account') options.switchAccount = true;
    else if (arg === '--only') {
      for (const name of value(index, arg).split(',').map((entry) => entry.trim()).filter(Boolean)) {
        if (!ATTEMPT_PATTERN.test(name)) throw new UsageError(`--only: "${name}" passt nicht auf squad-heroes-e2e-<YYYYMMDDHHMMSS>.`);
        options.only.push(name);
      }
      index += 1;
    } else if (arg === '--older-than') { options.olderThan = parseDuration(value(index, arg)); index += 1; }
    else if (arg === '--account') { options.account = value(index, arg); index += 1; }
    else throw new UsageError(`Unbekannter Schalter: ${arg}`);
  }
  if (options.localOnly && options.remoteOnly) throw new UsageError('--local-only und --remote-only schließen sich aus.');
  return options;
}

const emptyAttempt = (name) => ({ name, files: [], workdir: null, tmux: [], worktrees: [], repo: null, projects: [], lock: null, state: null });

// Collects every artifact per attempt name. Throws when remote listing fails (nothing is deleted then).
export function discover({ run = defaultRun, logDir, workRoot, cwd = process.cwd(), options, now = new Date(), isAlive = pidAlive, remote = true, local = true }) {
  const attempts = new Map();
  const entry = (name) => { if (!attempts.has(name)) attempts.set(name, emptyAttempt(name)); return attempts.get(name); };
  const warnings = [];

  const isPlain = (file, type) => { try { const stat = lstatSync(file); return type === 'dir' ? stat.isDirectory() : stat.isFile(); } catch { return false; } };
  // Locks are read even with --remote-only, so a running attempt is never removed.
  if (existsSync(logDir)) {
    for (const file of readdirSync(logDir)) {
      for (const [pattern, kind] of [[LOG_FILE, 'log'], [STATE_FILE, 'state'], [LOCK_FILE, 'lock']]) {
        const name = pattern.exec(file)?.[1];
        if (!name || (!local && kind !== 'lock')) continue;
        const full = path.join(logDir, file);
        if (!isPlain(full, 'file')) { warnings.push(`${path.relative(cwd, full)} ist keine normale Datei – übersprungen.`); continue; }
        const attempt = entry(name);
        if (kind === 'lock') attempt.lock = { file: full, ...readLock(full) };
        else {
          if (kind === 'state') {
            try { attempt.state = JSON.parse(readFileSync(full, 'utf8')); } catch { warnings.push(`${file} ist kein lesbares JSON.`); }
          }
          attempt.files.push(full);
        }
      }
    }
  }
  if (local) {
    if (existsSync(workRoot)) {
      for (const name of readdirSync(workRoot)) {
        if (!ATTEMPT_PATTERN.test(name)) continue;
        const full = path.join(workRoot, name);
        if (isPlain(full, 'dir')) entry(name).workdir = full;
        else warnings.push(`${path.relative(cwd, full)} ist kein normales Verzeichnis – übersprungen.`);
      }
    }
    const underWork = (target) => {
      const relative = path.relative(workRoot, path.resolve(target));
      const name = relative.split(path.sep)[0];
      return relative && !relative.startsWith('..') && !path.isAbsolute(relative) && ATTEMPT_PATTERN.test(name) ? name : null;
    };
    const sessions = run('tmux', ['list-sessions', '-F', '#{session_name}|#{session_path}'], { timeout: 30_000 });
    if (sessions.status === 0) {
      for (const line of sessions.stdout.split('\n')) {
        const split = line.indexOf('|');
        const name = split > 0 ? underWork(line.slice(split + 1).trim()) : null;
        if (name) entry(name).tmux.push(line.slice(0, split));
      }
    }
    const trees = run('git', ['worktree', 'list', '--porcelain'], { cwd, timeout: 30_000 });
    if (trees.status === 0) {
      for (const line of trees.stdout.split('\n')) {
        const target = line.startsWith('worktree ') ? line.slice(9).trim() : null;
        const name = target ? underWork(target) : null;
        if (name) entry(name).worktrees.push(target);
      }
    }
  }

  if (remote) {
    const account = options.account;
    const repos = run('gh', ['repo', 'list', account, '--limit', '1000', '--json', 'name,isPrivate,owner'], { timeout: 120_000 });
    if (repos.status !== 0) throw new Error(`Repository-Liste von ${account} nicht lesbar: ${redact(repos.stderr).trim().split('\n')[0]}`);
    for (const repo of JSON.parse(repos.stdout || '[]')) {
      if (!ATTEMPT_PATTERN.test(repo.name) || String(repo.owner?.login).toLowerCase() !== account.toLowerCase()) continue;
      if (repo.isPrivate !== true) { warnings.push(`${account}/${repo.name} ist nicht privat – das erzeugt der E2E nie, übersprungen.`); continue; }
      entry(repo.name).repo = `${account}/${repo.name}`;
    }
    const projects = run('gh', ['project', 'list', '--owner', account, '--closed', '--limit', '1000', '--format', 'json'], { timeout: 120_000 });
    if (projects.status !== 0) throw new Error(`Project-Liste von ${account} nicht lesbar: ${redact(projects.stderr).trim().split('\n')[0]}`);
    const listed = JSON.parse(projects.stdout || '{}').projects ?? [];
    for (const project of listed) {
      if (ATTEMPT_PATTERN.test(String(project.title)) && Number.isInteger(project.number)) entry(project.title).projects.push({ number: project.number, title: project.title });
    }
  }

  const skipped = [];
  const selected = [];
  for (const attempt of [...attempts.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    if (options.only.length && !options.only.includes(attempt.name)) continue;
    const owner = attempt.state?.owner;
    if (owner && options.account && owner.toLowerCase() !== options.account.toLowerCase()) warnings.push(`${attempt.name}: State nennt Owner ${owner} – Remote-Spuren dieses Accounts werden nie angefasst.`);
    if (attempt.lock && isAlive(attempt.lock.pid)) { skipped.push({ name: attempt.name, reason: `läuft noch (PID ${attempt.lock.pid})` }); continue; }
    if (options.olderThan) {
      const time = attemptTime(attempt.name);
      if (!time || now.getTime() - time.getTime() < options.olderThan) { skipped.push({ name: attempt.name, reason: 'jünger als --older-than' }); continue; }
    }
    if (attempt.lock) attempt.files.push(attempt.lock.file);
    selected.push(attempt);
  }
  return { attempts: selected, skipped, warnings };
}

// Flat, ordered list of removal steps (tmux → worktrees → directory → Project → repo → logs/state/lock).
export function buildPlan(attempts, { workRoot, options }) {
  const items = [];
  const add = (name, kind, label, data = {}) => items.push({ name, kind, label, remote: kind === 'project' || kind === 'repo', ...data });
  for (const attempt of attempts) {
    for (const session of attempt.tmux) add(attempt.name, 'tmux', `tmux-Session ${session}`, { session });
    for (const target of attempt.worktrees) add(attempt.name, 'worktree', `Worktree ${target}`, { target });
    if (attempt.workdir) add(attempt.name, 'workdir', `Arbeitsverzeichnis ${path.relative(process.cwd(), attempt.workdir) || attempt.workdir}`, { target: attempt.workdir, workRoot });
    for (const project of attempt.projects) add(attempt.name, 'project', `Project #${project.number} "${project.title}" (${options.account})`, { number: project.number, title: project.title });
    if (attempt.repo) add(attempt.name, 'repo', `Repository ${attempt.repo} (privat)`, { slug: attempt.repo });
    for (const file of attempt.files) add(attempt.name, 'file', `Datei ${path.relative(process.cwd(), file)}`, { target: file });
  }
  return items.filter((item) => (options.localOnly ? !item.remote : options.remoteOnly ? item.remote : true))
    .sort((a, b) => a.name.localeCompare(b.name) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}

export function renderPlan(items, { skipped = [], warnings = [], now = new Date() } = {}) {
  const lines = [];
  const names = [...new Set(items.map((item) => item.name))];
  lines.push(names.length ? `Plan: ${items.length} Schritt(e) für ${names.length} Versuch(e)` : 'Plan: nichts zu löschen.');
  for (const name of names) {
    const time = attemptTime(name);
    lines.push('', `${name}${time ? `  (vor ${formatDuration(Math.max(0, now - time))})` : ''}`);
    for (const item of items.filter((entry) => entry.name === name)) lines.push(`  ${item.remote ? 'Remote' : 'Lokal '}  ${item.label}`);
  }
  for (const { name, reason } of skipped) lines.push('', `Übersprungen: ${name} (${reason})`);
  for (const warning of warnings) lines.push('', `Hinweis: ${warning}`);
  return lines.join('\n');
}

// Runs the plan; every step is idempotent and a failure never stops the others. Logs/state of an attempt stay when one of its steps failed.
export function executePlan(items, { run = defaultRun, say = console.log, options, cwd = process.cwd(), env = process.env, retry = {} } = {}) {
  const result = { done: 0, gone: 0, failed: [] };
  const failedNames = new Set();
  const retrying = (label, args, timeout = 120_000) => retryTransient(() => run('gh', args, { timeout }), { label, log: say, ...retry });
  const currentTmux = env.TMUX ? run('tmux', ['display-message', '-p', '#{session_name}'], { timeout: 30_000 }).stdout.trim() : null;
  let prune = false;

  const step = (item, action) => {
    if (item.kind === 'file' && failedNames.has(item.name)) {
      say(`  - ${item.label}: behalten (Versuch nicht vollständig entfernt)`);
      return;
    }
    let outcome;
    try { outcome = action(); } catch (error) { outcome = { ok: false, detail: error.message }; }
    if (outcome.ok) {
      result[outcome.gone ? 'gone' : 'done'] += 1;
      say(`  ✔ ${item.label}${outcome.gone ? ' (war schon weg)' : ''}`);
    } else {
      failedNames.add(item.name);
      result.failed.push({ ...item, detail: outcome.detail });
      say(`  ✘ ${item.label}: ${outcome.detail}`);
    }
  };
  const detail = (output) => redact(output.stderr || output.stdout || `Exit ${output.status}`).trim().split('\n').slice(-2).join(' | ');

  for (const item of items) {
    step(item, () => {
      if (item.kind === 'tmux') {
        if (currentTmux === item.session) return { ok: false, detail: 'aktuelle tmux-Sitzung, nicht beendet' };
        const killed = run('tmux', ['kill-session', '-t', `=${item.session}`], { timeout: 30_000 });
        if (killed.status === 0) return { ok: true };
        return run('tmux', ['has-session', '-t', `=${item.session}`], { timeout: 30_000 }).status === 0 ? { ok: false, detail: detail(killed) } : { ok: true, gone: true };
      }
      if (item.kind === 'worktree') {
        prune = true;
        if (!existsSync(item.target)) return { ok: true, gone: true };
        const removed = run('git', ['worktree', 'remove', '--force', item.target], { cwd, timeout: 60_000 });
        return removed.status === 0 ? { ok: true } : { ok: false, detail: detail(removed) };
      }
      if (item.kind === 'workdir') {
        if (!guardCleanupTarget(item.workRoot, item.target) || !ATTEMPT_PATTERN.test(path.basename(item.target))) return { ok: false, detail: 'Pfad liegt nicht direkt unter e2e-work/ – nicht gelöscht' };
        if (!existsSync(item.target)) return { ok: true, gone: true };
        if (!lstatSync(item.target).isDirectory()) return { ok: false, detail: 'kein normales Verzeichnis – nicht gelöscht' };
        rmSync(item.target, { recursive: true, force: true });
        return existsSync(item.target) ? { ok: false, detail: 'Verzeichnis nach dem Löschen noch vorhanden' } : { ok: true };
      }
      if (item.kind === 'project') {
        const deleted = retrying('gh project delete', ['project', 'delete', String(item.number), '--owner', options.account]);
        if (deleted.status === 0) return { ok: true };
        const listed = run('gh', ['project', 'list', '--owner', options.account, '--closed', '--limit', '1000', '--format', 'json'], { timeout: 120_000 });
        if (listed.status !== 0) return { ok: false, detail: detail(deleted) };
        const still = (JSON.parse(listed.stdout || '{}').projects ?? []).some(({ number, title }) => number === item.number && title === item.title);
        return still ? { ok: false, detail: detail(deleted) } : { ok: true, gone: true };
      }
      if (item.kind === 'repo') {
        const deleted = retrying('gh repo delete', ['repo', 'delete', item.slug, '--yes']);
        if (deleted.status === 0) return { ok: true };
        const viewed = run('gh', ['repo', 'view', item.slug, '--json', 'name'], { timeout: 60_000 });
        return viewed.status !== 0 && GONE.test(`${viewed.stderr}\n${viewed.stdout}`) ? { ok: true, gone: true } : { ok: false, detail: detail(deleted) };
      }
      if (!existsSync(item.target)) return { ok: true, gone: true };
      if (!lstatSync(item.target).isFile()) return { ok: false, detail: 'keine normale Datei – nicht gelöscht' };
      rmSync(item.target, { force: true });
      return { ok: true };
    });
  }
  if (prune) run('git', ['worktree', 'prune'], { cwd, timeout: 60_000 });
  return result;
}

export function renderSummary(result) {
  const lines = ['', `Zusammenfassung: ${result.done} entfernt, ${result.gone} waren schon weg, ${result.failed.length} fehlgeschlagen.`];
  for (const item of result.failed) lines.push(`  ✘ ${item.name}: ${item.label} – ${item.detail}`);
  if (result.failed.length) lines.push('Übrig gebliebenes bleibt auffindbar; Aufruf einfach wiederholen (idempotent).');
  return lines.join('\n');
}

const activeLogin = (run) => {
  const user = run('gh', ['api', 'user', '--jq', '.login'], { timeout: 30_000 });
  return user.status === 0 ? user.stdout.trim() : '';
};

// Scopes of the active account come from the API response header (`gh auth status` lists every account).
function activeScopes(run) {
  const response = run('gh', ['api', '-i', 'user'], { timeout: 30_000 });
  const line = response.stdout.split(/\r?\n/u).find((entry) => /^x-oauth-scopes:/iu.test(entry)) ?? '';
  return line.slice(line.indexOf(':') + 1).split(',').map((scope) => scope.trim()).filter(Boolean);
}

export async function cleanupMain({
  argv, run = defaultRun, ask = async () => 'n', isTTY = false, say = console.log, cwd = process.cwd(), now = new Date(), env = process.env,
  isAlive = pidAlive, retry = {}, signals = false,
} = {}) {
  let options;
  try { options = parseCleanupArgs(argv, env); } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`${error.message}\n\n${CLEANUP_HELP}`);
    return 64;
  }
  if (options.help) { say(CLEANUP_HELP); return 0; }
  if (!options.localOnly && !options.account) {
    console.error(MISSING_ACCOUNT);
    return 64;
  }
  if (!options.dryRun && !options.yes && !isTTY) {
    console.error('Rückfrage ohne TTY: --yes setzen (oder --dry-run zum Auflisten).');
    return 64;
  }
  const logDir = path.join(cwd, 'e2e-logs');
  const workRoot = path.join(cwd, 'e2e-work');
  const needsRemote = !options.localOnly;
  let previous = null;
  let switched = false;
  const restore = () => {
    if (!switched) return;
    switched = false;
    const back = run('gh', ['auth', 'switch', '--hostname', 'github.com', '-u', previous], { timeout: 60_000 });
    const after = back.status === 0 ? activeLogin(run) : '';
    say(after.toLowerCase() === previous.toLowerCase() ? `gh-Account wiederhergestellt: ${previous}.` : `✘ gh-Account konnte nicht auf ${previous} zurückgesetzt werden: gh auth switch -u ${previous}`);
  };
  const onSignal = (signal) => { say(`\n${signal} empfangen.`); restore(); process.exit(130); };
  if (signals) { process.once('SIGINT', onSignal); process.once('SIGTERM', onSignal); }
  try {
    if (needsRemote) {
      const login = activeLogin(run);
      if (!login) { console.error('Nicht bei gh angemeldet (oder GitHub nicht erreichbar): gh auth login --hostname github.com --web'); return 2; }
      if (login.toLowerCase() !== options.account.toLowerCase()) {
        let agreed = options.switchAccount;
        if (!agreed && isTTY) agreed = /^(j|y)/iu.test((await ask(`Aktiver gh-Account ist ${login}, erwartet ${options.account}. Mit 'gh auth switch -u ${options.account}' wechseln und danach zurückwechseln? [j/N] `)).trim());
        if (!agreed) { console.error(`Aktiver gh-Account ist ${login}, erwartet ${options.account}: gh auth switch -u ${options.account} (oder --switch-account, oder --local-only).`); return 2; }
        const result = run('gh', ['auth', 'switch', '--hostname', 'github.com', '-u', options.account], { timeout: 60_000 });
        if (result.status !== 0) { console.error(`Wechsel fehlgeschlagen: ${redact(result.stderr).trim()}`); return 2; }
        previous = login;
        switched = true;
        say(`gh-Account gewechselt zu ${options.account} (vorher ${login}).`);
        if (activeLogin(run).toLowerCase() !== options.account.toLowerCase()) { console.error('Account-Wechsel nicht bestätigt.'); return 2; }
      }
      const scopes = activeScopes(run);
      const missing = ['repo', 'project', ...(options.dryRun ? [] : ['delete_repo'])].filter((scope) => !scopes.includes(scope));
      if (missing.length) { console.error(`Token-Scopes fehlen: ${missing.join(', ')}. Manuell ausführen: ${refreshCommand(missing)}`); return 2; }
    }

    let found;
    try {
      found = discover({ run, logDir, workRoot, cwd, options, now, isAlive, remote: needsRemote, local: !options.remoteOnly });
    } catch (error) {
      console.error(`${error.message}\nNichts wurde gelöscht.`);
      return 2;
    }
    const plan = buildPlan(found.attempts, { workRoot, options });
    say(renderPlan(plan, { ...found, now }));
    if (!plan.length) return 0;
    if (options.dryRun) { say('\n--dry-run: nichts gelöscht.'); return 0; }
    if (!options.yes) {
      const answer = await ask('\n? Diese Spuren jetzt endgültig löschen? [j/N] ');
      if (!/^(j|y)/iu.test(answer.trim())) { say('Abgebrochen, nichts gelöscht.'); return 0; }
    }
    say('\nLösche …');
    const result = executePlan(plan, { run, say, options, cwd, env, retry });
    say(renderSummary(result));
    return result.failed.length ? 1 : 0;
  } finally {
    restore();
    if (signals) { process.removeListener('SIGINT', onSignal); process.removeListener('SIGTERM', onSignal); }
  }
}

async function terminalAsk(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => { rl.close(); process.kill(process.pid, 'SIGINT'); });
  try { return await rl.question(prompt); } catch { return 'n'; } finally { rl.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await cleanupMain({ argv: process.argv.slice(2), ask: terminalAsk, isTTY: Boolean(process.stdin.isTTY), signals: true });
}
