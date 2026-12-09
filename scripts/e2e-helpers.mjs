// Pure helpers of scripts/e2e-snake.mjs (argument parsing, preflight, reports). No side effects except
// through the injected `run` function, so they can be tested with a fake gh.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { retryTransient } from '../.squad/heroes/companion/scripts/flow-gates.mjs';

// The E2E account has no built-in default: --account NAME, otherwise this environment variable.
export const ACCOUNT_ENV = 'HEROES_E2E_ACCOUNT';
export const MISSING_ACCOUNT = `E2E-Account fehlt: --account NAME angeben oder die Umgebungsvariable ${ACCOUNT_ENV} setzen.`;
export const REQUIRED_SCOPES = ['repo', 'project', 'delete_repo', 'workflow'];
export const MODEL = 'mai-code-2';
export const STAGES = ['stubs', 'real', 'all'];
export const PHASES = [
  'repo', 'squad', 'plugin', 'companion', 'push', 'project-manual', 'issue', 'reqeng', 'approve',
  'work', 'pr', 'review', 'merge', 'sync', 'statuses', 'verify',
];
export const BUILTIN_WORKFLOWS = [
  'Item closed', 'Item reopened', 'Pull request merged',
  'Code review approved', 'Code changes requested', 'Auto-close issue',
];

export class UsageError extends Error {}

export function defaultRun(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: options.timeout,
    cwd: options.cwd,
    env: options.env ?? process.env,
    input: options.input,
    stdio: options.inherit ? 'inherit' : undefined,
  });
  return { status: result.status ?? (result.error ? 127 : 1), stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error };
}

export function envAccount(env = process.env) {
  return env[ACCOUNT_ENV]?.trim() || null;
}

export function parseArgs(argv, env = process.env) {
  const options = {
    stage: 'stubs', account: envAccount(env), keep: false, preflightOnly: false, help: false,
    assumeManual: false, interactive: false, admin: false, switchAccount: false, reviewerAccount: null, resume: null, only: null,
    timeoutMinutes: 20, name: null, language: 'de',
  };
  const value = (index, flag) => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) throw new UsageError(`${flag} braucht einen Wert.`);
    return next;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--keep') options.keep = true;
    else if (arg === '--preflight-only') options.preflightOnly = true;
    else if (arg === '--yes-manual' || arg === '--assume-manual-done') options.assumeManual = true;
    else if (arg === '--interactive') options.interactive = true;
    else if (arg === '--admin') options.admin = true;
    else if (arg === '--switch-account') options.switchAccount = true;
    else if (arg === '--stage') {
      options.stage = value(index, arg); index += 1;
      if (!STAGES.includes(options.stage)) throw new UsageError(`--stage muss ${STAGES.join('|')} sein.`);
    } else if (arg === '--only') {
      options.only = value(index, arg); index += 1;
      if (!PHASES.includes(options.only)) throw new UsageError(`--only muss eine Phase sein: ${PHASES.join(', ')}.`);
    } else if (arg === '--resume') { options.resume = value(index, arg); index += 1; }
    else if (arg === '--account') { options.account = value(index, arg); index += 1; }
    else if (arg === '--reviewer-account') { options.reviewerAccount = value(index, arg); index += 1; }
    else if (arg === '--language') {
      options.language = value(index, arg); index += 1;
      if (!['de', 'en'].includes(options.language)) throw new UsageError('--language muss de|en sein.');
    } else if (arg === '--name') { options.name = value(index, arg); index += 1; }
    else if (arg === '--timeout-minutes') {
      options.timeoutMinutes = Number(value(index, arg)); index += 1;
      if (!Number.isFinite(options.timeoutMinutes) || options.timeoutMinutes <= 0) throw new UsageError('--timeout-minutes braucht eine positive Zahl.');
    } else throw new UsageError(`Unbekannter Schalter: ${arg}`);
  }
  if (options.interactive && options.assumeManual) throw new UsageError('--interactive und --yes-manual schließen sich aus (interaktiv macht der Mensch die Schritte selbst).');
  if (options.only && !options.resume) throw new UsageError('--only braucht --resume <name> (die Phasen bauen aufeinander auf).');
  if (options.resume && options.stage === 'all') throw new UsageError('--resume braucht --stage stubs oder real.');
  return options;
}

export const HELP = `Verwendung: npm run e2e -- [Schalter]

Spielt docs/de/testplan-snake-automated.md (Gegenstück: testplan-snake-manuell.md) gegen GitHub durch (legt ein privates Testrepo an und löscht es am Ende).
Läuft NICHT in npm run check und nicht in CI.

  --stage stubs|real|all   stubs: Flows mit deterministischem Copilot-Ersatz (Standard); real: echtes Modell ${MODEL}; all: beide nacheinander
  --preflight-only         nur die Voraussetzungen prüfen, nichts anlegen
  --keep                   Repo, Project und Arbeitsverzeichnis am Ende behalten
  --resume NAME            vorhandenen Lauf (e2e-logs/state-NAME.json) fortsetzen
  --only PHASE             nur diese Phase ausführen (braucht --resume); Phasen: ${PHASES.join(', ')}
  --account NAME           erwarteter gh-Account (Standard: Umgebungsvariable ${ACCOUNT_ENV}; ohne beides Abbruch mit Exit 64)
  --switch-account         bei falschem aktivem Account selbst 'gh auth switch -u NAME' ausführen
  --reviewer-account NAME  zweiter gh-Account für Review/Approve (ohne: start-review wird als PR-Autor ausgeführt und vom Gate abgelehnt, ersatzweise Kommentar-Review)
  --admin                  PR mit 'gh pr merge --admin' mergen
  --interactive            interaktiver Modus: der Mensch macht, was ein Mensch sonst macht (Board-Übergänge, 'npm run start-reqeng|start-work|start-review', Release-Label, PR bereit, Review, Merge; go:yes setzt das Script in der Rolle von Tony); das Script pausiert mit Erklärung und prüft danach (braucht TTY, nicht mit --yes-manual; --keep empfohlen)
  --yes-manual             alle manuellen Schritte und Rückfragen als erledigt/bejaht annehmen (auch --assume-manual-done)
  --timeout-minutes N      Zeitlimit je Modell-Phase im Stage real (Standard 20)
  --language de|en         Sprache von Companion und Issue-Vorlage (Standard de)
  --name NAME              Repo-Name (Standard squad-heroes-e2e-<Zeitstempel>)
  --help

Alte Versuche aufräumen (Repos, Projects, Arbeitsverzeichnisse, Logs): npm run e2e:cleanup -- --help

Ohne TTY braucht jede Rückfrage ihren Schalter (--yes-manual, --switch-account, --admin); --interactive braucht ein TTY.
Exit-Code: 0 ok, 1 Phase fehlgeschlagen, 2 Voraussetzung rot, 64 Aufruffehler.
Logs: ./e2e-logs/   Arbeitsverzeichnis: ./e2e-work/
`;

export function semverAtLeast(version, minimum) {
  const parse = (text) => String(text).match(/(\d+)\.(\d+)\.(\d+)/u)?.slice(1).map(Number);
  const [have, need] = [parse(version), parse(minimum)];
  if (!have || !need) return false;
  for (let index = 0; index < 3; index += 1) {
    if (have[index] !== need[index]) return have[index] > need[index];
  }
  return true;
}

export function parseScopes(output) {
  const line = String(output).replace(/\x1B\[[0-?]*[ -/]*[@-~]/gu, '').match(/Token scopes:\s*([^\r\n]+)/iu)?.[1] ?? '';
  return [...line.matchAll(/['"]?([A-Za-z0-9:_-]+)['"]?(?:,|$)/gu)].map((match) => match[1]);
}

export function refreshCommand(missing) {
  return `gh auth refresh -h github.com -s ${missing.join(',')}`;
}

export function timestampName(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `squad-heroes-e2e-${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
}

export function formatDuration(ms) {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

export function renderResults(rows) {
  const width = Math.max(5, ...rows.map(({ phase }) => phase.length));
  const lines = [`${'Phase'.padEnd(width)}  Status        Dauer`];
  for (const { phase, status, ms } of rows) lines.push(`${phase.padEnd(width)}  ${status.padEnd(12)}  ${formatDuration(ms ?? 0)}`);
  return lines.join('\n');
}

const MARK = { ok: '✔', warn: '!', fail: '✘' };
export function renderPreflight(checks) {
  const lines = ['Voraussetzungen:'];
  for (const check of checks) {
    lines.push(`  ${MARK[check.level]} ${check.label}${check.detail ? `: ${check.detail}` : ''}`);
    if (check.fix && check.level !== 'ok') lines.push(`      → ${check.fix}`);
  }
  const failed = checks.filter(({ level }) => level === 'fail').length;
  lines.push(failed ? `\n${failed} Voraussetzung(en) rot – es wurde nichts angelegt.` : '\nAlle Pflicht-Voraussetzungen erfüllt.');
  return lines.join('\n');
}

export function preflightPassed(checks) {
  return checks.every(({ level }) => level !== 'fail');
}

// Collects every finding instead of stopping at the first one.
export function runPreflight({ run = defaultRun, options, workdir = path.resolve('e2e-work'), repoName, nodeVersion = process.versions.node, statfs = statfsSync } = {}) {
  const checks = [];
  const add = (id, label, level, detail = '', fix = '') => checks.push({ id, label, level, detail, fix });
  const tool = (command, args = ['--version']) => run(command, args, { timeout: 30_000 });
  const needsModel = options.stage !== 'stubs';

  add('node', 'Node.js ≥ 20', Number(nodeVersion.split('.')[0]) >= 20 ? 'ok' : 'fail', nodeVersion, 'Node.js 20 oder neuer installieren.');
  const git = tool('git');
  add('git', 'git', git.status === 0 ? 'ok' : 'fail', git.stdout.trim(), 'git installieren.');
  const gh = tool('gh');
  add('gh', 'gh (GitHub CLI)', gh.status === 0 ? 'ok' : 'fail', gh.stdout.split('\n')[0], 'GitHub CLI installieren: https://cli.github.com');
  const tmux = tool('tmux', ['-V']);
  add('tmux', 'tmux (optional)', tmux.status === 0 ? 'ok' : 'warn', tmux.stdout.trim(), 'Ohne tmux laufen die Flows mit --notmux; das reicht für den Test.');
  const squad = tool('squad');
  const squadVersion = squad.stdout.match(/\d+\.\d+\.\d+/u)?.[0];
  add('squad', 'Squad CLI ≥ 2.0.0', squad.status === 0 && squadVersion && semverAtLeast(squadVersion, '2.0.0') ? 'ok' : 'fail',
    squad.status === 0 ? `gefunden ${squadVersion ?? 'unbekannt'}` : 'nicht gefunden', '`squad upgrade --self` ausführen (bei EACCES: npm-Präfix im Benutzerverzeichnis nutzen, kein sudo nötig).');

  if (gh.status === 0) {
    const net = run('gh', ['api', 'rate_limit'], { timeout: 30_000 });
    add('network', 'Netzwerk/GitHub erreichbar', net.status === 0 ? 'ok' : 'fail', '', 'Netzwerk prüfen und `gh auth login` ausführen.');
    const login = run('gh', ['api', 'user', '--jq', '.login'], { timeout: 30_000 }).stdout.trim();
    const wrong = login && login.toLowerCase() !== options.account.toLowerCase();
    add('account', `Aktiver gh-Account = ${options.account}`, !login ? 'fail' : wrong ? 'fail' : 'ok', login ? `aktiv: ${login}` : 'nicht angemeldet',
      login ? `gh auth switch -u ${options.account}  (oder Schalter --switch-account)` : 'gh auth login --hostname github.com --web');
    const status = run('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 30_000 });
    const scopes = parseScopes(`${status.stdout}\n${status.stderr}`);
    const missing = REQUIRED_SCOPES.filter((scope) => !scopes.includes(scope));
    add('scopes', `Token-Scopes ${REQUIRED_SCOPES.join(', ')}`, missing.length ? 'fail' : 'ok', missing.length ? `fehlt: ${missing.join(', ')}` : scopes.join(', '), refreshCommand(missing));
    add('workflow-run', 'Workflows anlegen/ausführen (Scope workflow)', scopes.includes('workflow') ? 'ok' : 'fail', '', refreshCommand(['workflow']));
    const projects = run('gh', ['api', 'graphql', '-f', 'query=query{viewer{projectsV2(first:1){totalCount}}}'], { timeout: 30_000 });
    let projectsOk = projects.status === 0;
    try { projectsOk &&= !JSON.parse(projects.stdout).errors; } catch { projectsOk = false; }
    add('projects', 'Project-Zugriff (viewer.projectsV2)', projectsOk ? 'ok' : 'fail', '', refreshCommand(['project']));
    add('repo-create', 'Repository anlegen (Scope repo, Account)', scopes.includes('repo') && !wrong ? 'ok' : 'fail', '', 'Scope repo und richtiger Account nötig.');
    if (repoName) {
      const exists = run('gh', ['repo', 'view', `${options.account}/${repoName}`, '--json', 'name'], { timeout: 30_000 });
      add('collision', `Name ${options.account}/${repoName} frei`, exists.status === 0 ? 'fail' : 'ok', '', '--name mit einem anderen Namen verwenden.');
    }
    if (options.reviewerAccount) {
      const token = run('gh', ['auth', 'token', '-u', options.reviewerAccount], { timeout: 30_000 });
      add('reviewer', `Reviewer-Account ${options.reviewerAccount} angemeldet`, token.status === 0 && token.stdout.trim() ? 'ok' : 'fail', '', `gh auth login --hostname github.com --web (als ${options.reviewerAccount})`);
    } else {
      add('reviewer', 'Reviewer-Account (optional)', 'warn', 'nicht angegeben', 'Ohne --reviewer-account: Kommentar-Review und manueller Merge-Schritt (oder --admin).');
    }
  }
  const copilot = tool('copilot');
  add('copilot', `Copilot CLI (${MODEL})`, copilot.status === 0 ? 'ok' : needsModel ? 'fail' : 'warn',
    copilot.status === 0 ? copilot.stdout.split('\n')[0] : 'nicht gefunden',
    `Copilot CLI installieren und anmelden${needsModel ? '' : ' (nur für --stage real nötig)'}. Die Verfügbarkeit von ${MODEL} ist vorab nicht prüfbar; die Phase hat Zeitlimit und Fallback-Frage.`);

  let dir = workdir;
  while (!existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  let writable = true;
  try { accessSync(dir, constants.W_OK); } catch { writable = false; }
  add('workdir', `Arbeitsverzeichnis ${path.relative(process.cwd(), workdir) || '.'} beschreibbar`, writable ? 'ok' : 'fail', dir, 'Schreibrecht prüfen.');
  try {
    const info = statfs(dir);
    const freeMb = Math.floor((info.bavail * info.bsize) / 1_048_576);
    add('space', 'Freier Platz ≥ 500 MB', freeMb >= 500 ? 'ok' : 'fail', `${freeMb} MB`, 'Platz schaffen.');
  } catch { add('space', 'Freier Platz', 'warn', 'nicht ermittelbar'); }
  return checks;
}

export function statusFromIssueQuery(payload, projectNumber) {
  const nodes = payload?.data?.repository?.issue?.projectItems?.nodes ?? [];
  const node = nodes.find((entry) => Number(entry?.project?.number) === Number(projectNumber));
  if (!node) return { item: null, status: null };
  return { item: node.id, status: node.fieldValueByName?.name ?? null, projectId: node.project?.id };
}

export const ISSUE_STATUS_QUERY = 'query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){issue(number:$number){projectItems(first:20){nodes{id project{id number} fieldValueByName(name:"Status"){... on ProjectV2ItemFieldSingleSelectValue{name}}}}}}}';

// Project settings the script can read: which workflows are enabled and how the Board view looks (Labels visible, Status grouping).
export const PROJECT_SETTINGS_QUERY = 'query($projectId:ID!){node(id:$projectId){... on ProjectV2{workflows(first:50){nodes{name enabled}} views(first:20){nodes{number name layout configuration{visibleFields(first:100){nodes{... on ProjectV2FieldCommon{name dataType}}}} groupByFields(first:10){nodes{... on ProjectV2FieldCommon{name}}} verticalGroupByFields(first:10){nodes{... on ProjectV2FieldCommon{name}}}}}}}}';

// Problems of the project settings in the human's terms; the target of a built-in workflow ("Set Status → Backlog", "Pull request linked to issue") is not readable via the API.
export function projectSettingsProblems(payload, builtins = BUILTIN_WORKFLOWS) {
  const node = payload?.data?.node;
  if (!node) return { workflows: ['Die Project-Einstellungen sind per API nicht lesbar.'], view: [] };
  const enabled = (node.workflows?.nodes ?? []).filter((workflow) => workflow?.enabled && builtins.includes(workflow.name)).map((workflow) => workflow.name);
  const board = (node.views?.nodes ?? []).find((view) => Number(view?.number) === 1);
  const view = [];
  if (!board) view.push('Die Board-Ansicht (#1) wurde nicht gefunden.');
  else {
    const visible = (board.configuration?.visibleFields?.nodes ?? []).map((field) => field?.name);
    if (!visible.includes('Labels')) view.push('Das Feld „Labels“ ist in der Board-Ansicht nicht sichtbar.');
    const grouped = [...(board.groupByFields?.nodes ?? []), ...(board.verticalGroupByFields?.nodes ?? [])].map((field) => field?.name);
    if (board.layout !== 'BOARD_LAYOUT' || grouped.some((name) => name !== 'Status')) view.push('Die Board-Ansicht ist kein Board mit Gruppierung nach „Status“.');
  }
  return { workflows: enabled.length ? [`Built-in-Workflows aktiv: ${enabled.join(', ')} – bitte deaktivieren.`] : [], view };
}

export function teamMemberSlug(teamMarkdown) {
  const rows = [...String(teamMarkdown).matchAll(/^\|\s*([a-z0-9][a-z0-9-]*)\s*\|/gmu)].map((match) => match[1]);
  return rows.find((name) => !['name', 'member'].includes(name)) ?? 'tony';
}

export function redact(text) {
  return String(text).replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github[_]pat[_][A-Za-z0-9_]{20,})\b/gu, '[redacted]');
}

// A run holds e2e-logs/lock-NAME.json while it is active, so `npm run e2e:cleanup` never removes a running attempt.
export const lockPath = (logDir, name) => path.join(logDir, `lock-${name}.json`);

export function writeLock(logDir, name, { pid = process.pid, now = new Date() } = {}) {
  writeFileSync(lockPath(logDir, name), `${JSON.stringify({ pid, startedAt: now.toISOString() })}\n`);
}

export function removeLock(logDir, name) {
  rmSync(lockPath(logDir, name), { force: true });
}

export function readLock(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

export function guardCleanupTarget(workdir, target) {
  const root = path.resolve(workdir);
  const resolved = path.resolve(target);
  return resolved !== root && resolved.startsWith(`${root}${path.sep}`);
}

// Adds an issue to a Project idempotently: skips the add when the issue is already an item and re-checks before every retry,
// because a transient "temporary conflict" can mean the add went through. Returns { status, stderr, stdout, present }.
export function addIssueToProject({ run = defaultRun, project, owner, repo, issue, url, retry = {} }) {
  const wanted = `${owner}/${repo}`.toLowerCase();
  const isMember = () => {
    const listed = run('gh', ['project', 'item-list', String(project), '--owner', owner, '--limit', '10000', '--format', 'json']);
    if (listed.status !== 0) return false;
    try {
      return (JSON.parse(listed.stdout).items ?? []).some(({ content }) => content?.url === url
        || (Number(content?.number) === Number(issue) && String(content?.repository ?? '').toLowerCase() === wanted));
    } catch { return false; }
  };
  let present = false;
  const result = retryTransient(() => {
    if (isMember()) { present = true; return { status: 0, stdout: '', stderr: '' }; }
    return run('gh', ['project', 'item-add', String(project), '--owner', owner, '--url', url]);
  }, { label: 'gh project item-add', ...retry });
  return { ...result, present };
}

// The automated run labels the PR itself; Snake never changes the package version, which is what release:no requires.
export const E2E_RELEASE_LABEL = 'release:no';

// The installer must leave a consumer repo with a package name and a strict X.Y.Z version (release gate); returns a problem text or null.
export function packageProblem(manifest) {
  if (!manifest || typeof manifest.name !== 'string' || manifest.name === '') return 'package.json hat keinen name (der Installer muss ihn anlegen).';
  if (!/^\d+\.\d+\.\d+$/u.test(String(manifest.version ?? ''))) return `package.json hat keine strikte Version X.Y.Z (gefunden: ${manifest.version ?? 'keine'}); der Installer muss sie anlegen.`;
  return null;
}

// Newest `labeled` event of a release:* label from `GET /repos/{repo}/issues/{pr}/events`, or null.
export function latestReleaseLabelTime(events) {
  const times = (Array.isArray(events) ? events : [])
    .filter((entry) => entry?.event === 'labeled' && String(entry.label?.name ?? '').startsWith('release:') && entry.created_at)
    .map((entry) => entry.created_at)
    .sort();
  return times.at(-1) ?? null;
}

// Labeling restarts the "Heroes release label" check. Waits until that restarted run exists, so `gh pr checks --watch`
// never reports the stale failed run from before the label. Returns { run, since }; run is null if none showed up in time.
export async function waitForFreshReleaseRun({ run = defaultRun, repo, pr, branch, sleep, timeoutMs = 90_000, intervalMs = 5000, now = Date.now, log = () => {} }) {
  const events = run('gh', ['api', `repos/${repo}/issues/${pr}/events?per_page=100`]);
  let parsed = [];
  try { parsed = events.status === 0 ? JSON.parse(events.stdout || '[]') : []; } catch { parsed = []; }
  const since = latestReleaseLabelTime(parsed);
  if (!since) return { run: null, since: null };
  const deadline = now() + timeoutMs;
  for (;;) {
    const listed = run('gh', ['run', 'list', '--repo', repo, '--workflow', 'heroes-release-label.yml', '--event', 'pull_request',
      ...(branch ? ['--branch', branch] : []), '--limit', '20', '--json', 'databaseId,createdAt,status,conclusion']);
    let runs = [];
    try { runs = listed.status === 0 ? JSON.parse(listed.stdout || '[]') : []; } catch { runs = []; }
    const fresh = runs.find((entry) => entry.createdAt >= since);
    if (fresh) return { run: fresh, since };
    if (now() >= deadline) return { run: null, since };
    log(`  Warte auf den durch das Release-Label gestarteten Lauf (seit ${since}) …`);
    await sleep(intervalMs);
  }
}

export const GO_LABEL_WORKFLOW = 'heroes-go-label-sync.yml';

// Null when the go:* labels are exactly [expected], otherwise a problem text.
export function goLabelProblem(labelNames, expected) {
  const found = (labelNames ?? []).filter((name) => name.startsWith('go:'));
  return found.join() === expected ? null : `Das Issue trägt die go-Labels [${found.join(', ') || 'keins'}], erwartet genau ${expected}.`;
}

// After a real reqeng session two end states are legitimate: go:needs-research (session not finished, or the stub) or go:yes (Tony cleared the
// requirements, as the start-reqeng prompt says). go:yes is untouched by the sync and the script. Anything else is a failure.
export const REQENG_GO_LABELS = Object.freeze(['go:needs-research', 'go:yes']);

export function reqengGoLabelProblem(labelNames) {
  const found = (labelNames ?? []).filter((name) => name.startsWith('go:'));
  return found.length === 1 && REQENG_GO_LABELS.includes(found[0])
    ? null
    : `Das Issue trägt die go-Labels [${found.join(', ') || 'keins'}], nach start-reqeng erwartet genau go:needs-research (Sitzung nicht abgeschlossen) oder genau go:yes (Tony hat die Anforderungen freigegeben).`;
}

export const GO_LABEL_TOUCH_COMMENT = 'Heroes E2E: Board-Status geändert; dieser Kommentar fasst das Issue an und löst den kosmetischen Label-Sync aus (kein Inhalt).';

// The board status each cosmetic label mirrors. A label check only says something while the card actually stands on that status
// (a skipped board check leaves the card where it was, and the sync then correctly changes nothing).
export const GO_LABEL_BOARD_STATUS = Object.freeze({ 'go:no': 'Backlog', 'go:needs-research': 'Needs Research' });

// Label check after a board move: {outcome: 'skipped', message} when the board status is not the one the label mirrors (not a failure),
// {outcome: 'ok'} or {outcome: 'failed', problem} otherwise. `readStatus` returns the current board status name (or null).
export async function verifyGoLabelAfterMove({ readStatus, expected, ...waitOptions }) {
  const required = GO_LABEL_BOARD_STATUS[expected];
  const status = required ? readStatus() : null;
  if (required && status !== required) {
    return { outcome: 'skipped', message: `Board-Status ist „${status ?? 'leer'}“, nicht „${required}“ → Label-Prüfung auf ${expected} übersprungen (nicht aussagekräftig; der Sync spiegelt den aktuellen Board-Status).` };
  }
  const problem = await waitForGoLabel({ expected, ...waitOptions });
  return problem ? { outcome: 'failed', problem } : { outcome: 'ok' };
}

// Cosmetic go-label sync (heroes-go-label-sync.yml): a card move on the Project board creates no issue event, so nothing starts the sync by itself.
// The E2E does what any real touch of the issue does: it posts a short comment with the E2E account's own token (events made with the repository
// GITHUB_TOKEN would not start workflows, a user token does), which fires the `issue_comment` trigger for exactly this issue. If no run shows up
// within `touchWaitMs` (or the comment cannot be posted) it falls back to workflow_dispatch and logs which path worked. Then it polls the labels.
// Returns null on success, otherwise a problem text. Idempotent: labels that are already right need neither touch nor dispatch.
export async function waitForGoLabel({ run = defaultRun, repo, issue, expected, sleep, timeoutMs = 300_000, touchWaitMs = 60_000, intervalMs = 5000, now = Date.now, log = () => {} }) {
  const readLabels = () => {
    const result = run('gh', ['issue', 'view', String(issue), '--repo', repo, '--json', 'labels']);
    try { return result.status === 0 ? JSON.parse(result.stdout || '{}').labels.map(({ name }) => name) : null; } catch { return null; }
  };
  const readRuns = () => {
    const listed = run('gh', ['run', 'list', '--repo', repo, '--workflow', GO_LABEL_WORKFLOW, '--limit', '20', '--json', 'databaseId,status,conclusion,event']);
    try { return listed.status === 0 ? JSON.parse(listed.stdout || '[]') : []; } catch { return []; }
  };
  if (goLabelProblem(readLabels(), expected) === null) {
    log(`  ${expected} ist bereits gesetzt (Label-Sync oder Flow war schneller); weder Touch noch Workflow-Start nötig.`);
    return null;
  }
  const startedAt = now();
  const deadline = startedAt + timeoutMs;
  // Runs older than this call (for example the previous touch of the same E2E) must not be mistaken for ours.
  const knownRunId = Math.max(0, ...readRuns().map((entry) => Number(entry.databaseId) || 0));
  const touch = run('gh', ['issue', 'comment', String(issue), '--repo', repo, '--body', GO_LABEL_TOUCH_COMMENT]);
  const touched = touch.status === 0;
  if (!touched) log(`  Kommentar-Touch nicht möglich (${`${touch.stderr ?? ''}${touch.stdout ?? ''}`.trim().split('\n').pop() || 'unbekannter Fehler'}); Fallback auf workflow_dispatch.`);
  else log('  Issue angefasst (Kommentar); der Trigger issue_comment startet den Label-Sync für genau dieses Issue.');
  let path = touched ? 'touch' : 'dispatch';
  let dispatched = false;
  let dispatchError = '';
  let workflowRun = null;
  let settle = 0;
  for (;;) {
    const labels = readLabels();
    if (goLabelProblem(labels, expected) === null) {
      log(`  Pfad: ${path === 'touch' ? 'Kommentar-Touch (issue_comment-Trigger)' : 'workflow_dispatch (Fallback; ein Touch löste keinen Lauf aus oder war nicht möglich)'}.`);
      return null;
    }
    workflowRun = readRuns().find((entry) => Number(entry.databaseId) > knownRunId) ?? workflowRun;
    if (path === 'touch' && !workflowRun && now() - startedAt >= touchWaitMs) {
      path = 'dispatch';
      log(`  Der Touch hat binnen ${Math.round(touchWaitMs / 1000)} s keinen Lauf von ${GO_LABEL_WORKFLOW} erzeugt; Fallback auf workflow_dispatch.`);
    }
    if (path === 'dispatch' && !dispatched) {
      // Right after the push the workflow may not be registered yet; retry on the next poll.
      const started = run('gh', ['workflow', 'run', GO_LABEL_WORKFLOW, '--repo', repo, '-f', `issue=${issue}`]);
      dispatched = started.status === 0;
      dispatchError = `${started.stderr ?? ''}${started.stdout ?? ''}`.trim().split('\n').pop();
      if (dispatched) log(`  Workflow ${GO_LABEL_WORKFLOW} per workflow_dispatch gestartet.`);
    }
    if (workflowRun?.status === 'completed' && !['success', 'skipped'].includes(workflowRun.conclusion)) {
      return `${GO_LABEL_WORKFLOW} (Lauf ${workflowRun.databaseId}, ${workflowRun.event ?? 'unbekanntes Ereignis'}) endete mit "${workflowRun.conclusion}"; Logs: gh run view ${workflowRun.databaseId} --repo ${repo} --log-failed (Secret HEROES_PROJECT_TOKEN und Variable HEROES_BOARD_SYNC=enabled prüfen).`;
    }
    // A successful run that left the labels wrong gets two more polls (API lag), then it is a real finding.
    if (workflowRun?.status === 'completed' && (settle += 1) > 2) {
      return `${GO_LABEL_WORKFLOW} lief ohne Fehler (Ergebnis: ${workflowRun.conclusion}), aber ${goLabelProblem(labels, expected)} (hat das Issue go:yes oder ist HEROES_BOARD_SYNC nicht „enabled“? Das bleibt dann absichtlich unberührt; sonst Board-Status prüfen).`;
    }
    if (now() >= deadline) {
      const reason = workflowRun || dispatched ? `Lauf von ${GO_LABEL_WORKFLOW} nicht rechtzeitig fertig (${Math.round(timeoutMs / 1000)} s).` : `Weder der Kommentar-Touch noch workflow_dispatch haben einen Lauf von ${GO_LABEL_WORKFLOW} erzeugt (${dispatchError || 'kein Fehler gemeldet'}); ohne Trigger käme erst der Zeitplan (~15 Minuten).`;
      return `${goLabelProblem(labels, expected)} ${reason}`;
    }
    log(`  Warte auf ${expected} am Issue #${issue} …`);
    await sleep(intervalMs);
  }
}

// Names from `gh label list --json name` that are not in `required`.
export function missingLabels(listed, required) {
  const present = new Set((Array.isArray(listed) ? listed : []).map((entry) => entry?.name));
  return required.filter((name) => !present.has(name));
}

// Judges `gh run list --workflow heroes-configure.yml --json status,conclusion,databaseId`: null when the latest run is fine or
// still running, a problem text when it failed. The workflow is the second way (besides the installer) labels get created.
export function configureRunProblem(runs) {
  const latest = Array.isArray(runs) ? runs[0] : null;
  if (!latest) return null;
  if (latest.status === 'completed' && latest.conclusion !== 'success') {
    return `heroes-configure.yml (Lauf ${latest.databaseId}) endete mit "${latest.conclusion}"; Logs: gh run view ${latest.databaseId} --log-failed`;
  }
  return null;
}

// The user's main checkout is never updated by the flows: start-work and the merge happen on a branch in a worktree and on GitHub,
// so the checkout still shows the "Install" commit (no `dev`/`test` scripts) and `npm run dev` fails with "Missing script: dev".
// Fast-forwards it to origin/main when that is safe (on main, no tracked changes). Otherwise nothing is touched and the caller
// prints `instructions`. Returns { pulled, reason, detail, instructions }.
export function updateMainCheckout({ run = defaultRun, dir, branch = 'main', language = 'de' }) {
  const git = (...args) => run('git', args, { cwd: dir });
  const command = `cd ${dir} && git pull --ff-only origin ${branch}`;
  const de = language !== 'en';
  const current = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
  if (current !== branch) {
    return { pulled: false, reason: 'branch', detail: current, instructions: de
      ? `Der Haupt-Checkout steht auf "${current}", nicht auf ${branch}; er wurde nicht angefasst. Wechseln und aktualisieren: cd ${dir} && git switch ${branch} && git pull --ff-only origin ${branch}`
      : `The main checkout is on "${current}", not ${branch}; it was left untouched. Switch and update: cd ${dir} && git switch ${branch} && git pull --ff-only origin ${branch}` };
  }
  const dirty = git('status', '--porcelain', '--untracked-files=no').stdout.trim();
  if (dirty) {
    return { pulled: false, reason: 'dirty', detail: dirty, instructions: de
      ? `Der Haupt-Checkout hat lokale Änderungen an versionierten Dateien und wurde nicht angefasst. Sichern (git stash) und dann: ${command}`
      : `The main checkout has local changes to tracked files and was left untouched. Stash them (git stash), then: ${command}` };
  }
  const pulled = git('pull', '--ff-only', 'origin', branch);
  if (pulled.status !== 0) {
    const detail = `${pulled.stderr}${pulled.stdout}`.trim().split('\n').slice(0, 4).join(' | ');
    return { pulled: false, reason: 'pull-failed', detail, instructions: de
      ? `git pull in ${dir} schlug fehl (${detail}). Meist liegt eine unversionierte Datei (z. B. package-lock.json aus einem manuellen npm install) im Weg: verschieben oder löschen, dann: ${command}`
      : `git pull in ${dir} failed (${detail}). Usually an untracked file (for example package-lock.json from a manual npm install) is in the way: move or delete it, then: ${command}` };
  }
  return { pulled: true, reason: null, detail: pulled.stdout.trim().split('\n').at(-1) ?? '', instructions: null };
}
