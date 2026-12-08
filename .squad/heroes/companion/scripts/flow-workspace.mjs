import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { isWindows, spawnCommandSync } from './heroes-spawn.mjs';
import { currentGhHost, ghOptions } from './heroes-gh-host.mjs';

// Branch, worktree, tmux and draft-PR handling shared by the Heroes flows. Everything that touches
// git or gh goes through an injectable `run(command, args, { cwd })` so it can be tested without a repository.

export const BRANCH_SLUG_FIELD = 'Branch-Slug (EN)';
const MAX_SLUG_LENGTH = 60;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const GENERIC_SLUGS = new Set(['fix', 'feature', 'update', 'issue', 'work', 'task', 'bug', 'change']);

export function defaultRun(command, args, options = {}) {
  const spawnOptions = { encoding: 'utf8', cwd: options.cwd };
  const result = spawnCommandSync(command, args, command === 'gh'
    ? ghOptions(currentGhHost({ cwd: options.cwd ?? process.cwd() }), spawnOptions)
    : spawnOptions);
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error };
}

export function normalizeBranchSlug(value) {
  if (typeof value !== 'string') return null;
  const slug = value.trim().replace(/^[`'"]+|[`'"]+$/gu, '').toLowerCase().replace(/[\s_]+/gu, '-');
  if (!slug || slug.length > MAX_SLUG_LENGTH || !SLUG_PATTERN.test(slug) || GENERIC_SLUGS.has(slug)) return null;
  return slug;
}

const stripListMarker = (value) => value.replace(/^\s*(?:[-*+]|\d+[.)])\s+/u, '').trim();
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

// Reads "Branch-Slug (EN)" from an issue body (heading section or inline field).
export function extractBranchSlug(body) {
  if (!body) return null;
  const text = String(body).replace(/<!--[\s\S]*?-->/gu, '');
  const name = escapeRegExp(BRANCH_SLUG_FIELD);
  const inline = text.match(new RegExp(`^[ \\t>*_-]*${name}[*_]*[ \\t]*:[*_ \\t]*(.+)$`, 'imu'));
  if (inline) return normalizeBranchSlug(stripListMarker(inline[1]));
  const section = text.match(new RegExp(`^#{1,6}[ \\t]*${name}[ \\t]*$([\\s\\S]*?)(?=^#{1,6}[ \\t]|(?![\\s\\S]))`, 'imu'));
  const first = section?.[1].split(/\r?\n/u).map((line) => line.trim()).find(Boolean);
  return first ? normalizeBranchSlug(stripListMarker(first)) : null;
}

// ASCII-folded title; only a proposal, an explicit --slug or the issue field wins.
export function proposeBranchSlug(title) {
  const folded = String(title ?? '')
    .replace(/^(?:\s*\[[^\]]+\]\s*)+/u, '')
    .replace(/ß/gu, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 48)
    .replace(/-+$/gu, '');
  return normalizeBranchSlug(folded);
}

export function buildIssueBranchName(issue, slug) {
  const normalized = normalizeBranchSlug(slug);
  if (!normalized) throw new Error(`Invalid branch slug "${slug}" for issue #${issue}.`);
  return `squad/${issue}-${normalized}`;
}

export const isIssueBranchName = (issue, name) =>
  typeof name === 'string' && name.startsWith(`squad/${issue}-`) && name.length > `squad/${issue}-`.length;

// Canonical branch > already linked > any other squad/<issue>-* remote branch (alphabetical).
export function selectExistingBranch({ issue, slug, linked = [], remote = [] }) {
  const remoteSet = new Set(remote);
  if (slug) {
    const canonical = buildIssueBranchName(issue, slug);
    if (remoteSet.has(canonical) || linked.includes(canonical)) return canonical;
  }
  const own = linked.filter((name) => isIssueBranchName(issue, name)).sort();
  if (own.length) return own[0];
  return [...remoteSet].filter((name) => isIssueBranchName(issue, name)).sort()[0] ?? null;
}

export function canonicalRef(kind, number) {
  if (!['issue', 'pr'].includes(kind) || !/^[1-9]\d*$/u.test(String(number))) throw new Error(`invalid work reference: ${kind} ${number}`);
  return `${kind === 'issue' ? 'IS' : 'PR'}_${number}`;
}

export const tmuxSessionName = (kind, number) => canonicalRef(kind, number).replace('_', '');

export function parseWorktrees(porcelain) {
  const entries = [];
  let current = null;
  for (const line of String(porcelain).split(/\r?\n/u)) {
    if (line.startsWith('worktree ')) {
      current = { path: line.slice('worktree '.length), branch: null, prunable: false };
      entries.push(current);
    } else if (current && line.startsWith('branch ')) current.branch = line.slice('branch '.length).replace(/^refs\/heads\//u, '');
    else if (current && line.startsWith('prunable')) current.prunable = true;
  }
  return entries;
}

export function listWorktrees(run, cwd) {
  const result = run('git', ['worktree', 'list', '--porcelain'], { cwd });
  if (result.status !== 0) throw new Error('git worktrees could not be listed.');
  return parseWorktrees(result.stdout);
}

// The first registered worktree is the main checkout, independent of the current directory.
export function mainCheckout(run, cwd = process.cwd()) {
  const first = listWorktrees(run, cwd)[0];
  if (!first) throw new Error('The main checkout could not be determined.');
  return first.path;
}

export function canonicalWorktreePath(mainPath, kind, number) {
  return resolve(dirname(mainPath), `${basename(mainPath)}_${canonicalRef(kind, number)}`);
}

const git = (run, cwd, args) => run('git', args, { cwd });

function refExists(run, cwd, ref) {
  return git(run, cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).status === 0;
}

export function resolveBaseRef(run, cwd, base) {
  git(run, cwd, ['fetch', 'origin', base]);
  for (const ref of [`origin/${base}`, base]) if (refExists(run, cwd, ref)) return ref;
  throw new Error(`Base branch "${base}" was not found locally or on origin.`);
}

// Reuses the worktree that already holds the branch, otherwise creates the canonical one. Never forces,
// resets or detaches; an occupied canonical path or branch aborts before any mutation.
export function prepareWorktree({ run = defaultRun, cwd = process.cwd(), kind, number, branch, base, exists = existsSync }) {
  const main = mainCheckout(run, cwd);
  const target = canonicalWorktreePath(main, kind, number);
  const worktrees = listWorktrees(run, main).filter((entry) => !entry.prunable);
  const holder = worktrees.find((entry) => entry.branch === branch);
  if (holder) {
    if (resolve(holder.path) !== target && exists(target)) {
      throw new Error(`Branch ${branch} is checked out in "${holder.path}", but the canonical path "${target}" is occupied. Resolve it first.`);
    }
    return { path: holder.path, main, reused: true, branch };
  }
  if (exists(target)) {
    const registered = worktrees.find((entry) => resolve(entry.path) === target);
    throw new Error(registered
      ? `Worktree "${target}" is on branch ${registered.branch ?? '(detached)'}, not ${branch}. Resolve it first.`
      : `Path "${target}" exists but is not a registered worktree. Resolve it first.`);
  }
  const localExists = refExists(run, main, `refs/heads/${branch}`);
  let args;
  if (localExists) args = ['worktree', 'add', target, branch];
  else if (refExists(run, main, `refs/remotes/origin/${branch}`)) args = ['worktree', 'add', '-b', branch, target, `origin/${branch}`];
  else args = ['worktree', 'add', '-b', branch, target, resolveBaseRef(run, main, base)];
  const created = git(run, main, args);
  if (created.status !== 0) throw new Error(`Worktree could not be created: ${created.stderr.trim()}`);
  return { path: target, main, reused: false, branch };
}

// Review worktree: exact PR head, fast-forward only, HEAD must equal headRefOid before launch.
export function prepareReviewWorktree({ run = defaultRun, cwd = process.cwd(), number, branch, headOid, exists = existsSync }) {
  const main = mainCheckout(run, cwd);
  const fetched = git(run, main, ['fetch', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
  if (fetched.status !== 0) throw new Error(`PR head ${branch} could not be fetched.`);
  const remote = git(run, main, ['rev-parse', `refs/remotes/origin/${branch}`]);
  if (remote.stdout.trim() !== headOid) throw new Error('The fetched PR head differs from the head GitHub reported; reload the PR and retry.');
  const prepared = prepareWorktree({ run, cwd, kind: 'pr', number, branch, base: branch, exists });
  const status = git(run, prepared.path, ['status', '--porcelain']);
  const head = () => git(run, prepared.path, ['rev-parse', 'HEAD']).stdout.trim();
  if (head() !== headOid) {
    if (status.stdout.trim()) throw new Error(`Worktree "${prepared.path}" has local changes and is not at the PR head; not updating.`);
    const merged = git(run, prepared.path, ['merge', '--ff-only', `origin/${branch}`]);
    if (merged.status !== 0 || head() !== headOid) throw new Error(`Worktree "${prepared.path}" cannot be fast-forwarded to the PR head.`);
  }
  return prepared;
}

// A reused worktree can lag behind the base branch. Merge it in only when clean; never fail the flow.
export function syncWithBase({ run = defaultRun, path, base, log = console }) {
  git(run, path, ['fetch', 'origin', base]);
  const behind = git(run, path, ['rev-list', '--count', `HEAD..origin/${base}`]);
  if (behind.status !== 0 || Number.parseInt(behind.stdout.trim(), 10) === 0) return 'current';
  if (git(run, path, ['status', '--porcelain']).stdout.trim()) {
    log.warn(`Worktree ${path} is behind origin/${base} but has local changes; not updating.`);
    return 'dirty';
  }
  if (git(run, path, ['merge', '--no-edit', `origin/${base}`]).status !== 0) {
    git(run, path, ['merge', '--abort']);
    log.warn(`Worktree ${path} could not be updated from origin/${base} (conflicts).`);
    return 'conflict';
  }
  log.log(`Updated worktree ${path} with origin/${base}.`);
  return 'updated';
}

// Merge base of the PR base and head: the review looks only at what the PR adds.
export function mergeBaseOf({ run = defaultRun, cwd = process.cwd(), baseRef, headOid }) {
  git(run, cwd, ['fetch', 'origin', baseRef]);
  const result = git(run, cwd, ['merge-base', `origin/${baseRef}`, headOid]);
  const sha = result.stdout.trim();
  if (result.status !== 0 || !/^[0-9a-f]{40,64}$/u.test(sha)) throw new Error(`The merge base of ${baseRef} and the PR head could not be resolved.`);
  return sha;
}

// Finds or creates (and links) the issue branch. `gh issue develop` creates the remote branch and the link.
export function resolveIssueBranch({ run = defaultRun, cwd = process.cwd(), issue, slug, base }) {
  const validSlug = slug ? normalizeBranchSlug(slug) : null;
  const listed = run('gh', ['issue', 'develop', '--list', String(issue)], { cwd });
  const linked = listed.status === 0
    ? listed.stdout.split(/\r?\n/u).map((line) => line.split('\t')[0].trim()).filter(Boolean)
    : [];
  const remoteOut = run('git', ['ls-remote', '--heads', 'origin', `squad/${issue}-*`], { cwd });
  const remote = remoteOut.stdout.split(/\r?\n/u).map((line) => line.split('refs/heads/')[1]).filter(Boolean);
  const existing = selectExistingBranch({ issue, slug: validSlug, linked, remote });
  if (existing) {
    if (!linked.includes(existing)) run('gh', ['issue', 'develop', String(issue), '--name', existing], { cwd });
    return { branch: existing, action: linked.includes(existing) ? 'reused-linked' : 'linked-existing' };
  }
  if (!validSlug) throw new Error(`Issue #${issue} needs a branch slug: add "${BRANCH_SLUG_FIELD}: <lower-kebab-case>" to the issue body or pass --slug.`);
  const branch = buildIssueBranchName(issue, validSlug);
  const created = run('gh', ['issue', 'develop', String(issue), '--name', branch, '--base', base], { cwd });
  if (created.status !== 0) throw new Error(`Branch ${branch} could not be created and linked: ${created.stderr.trim()}`);
  return { branch, action: 'created' };
}

export function ensureDraftPr({ run = defaultRun, path, issue, title, branch, base, log = console }) {
  const found = run('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,isDraft'], { cwd: path });
  const open = found.status === 0 ? JSON.parse(found.stdout || '[]') : [];
  if (open.length) return { number: open[0].number, created: false };
  const ahead = git(run, path, ['rev-list', '--count', `origin/${base}..HEAD`]);
  if (Number.parseInt(ahead.stdout.trim(), 10) === 0) {
    const empty = git(run, path, ['commit', '--allow-empty', '-m', `chore: start work on #${issue}`]);
    if (empty.status !== 0) throw new Error(`The bootstrap commit failed: ${empty.stderr.trim()}`);
  }
  const pushed = git(run, path, ['push', '-u', 'origin', branch]);
  if (pushed.status !== 0) throw new Error(`Branch ${branch} could not be pushed: ${pushed.stderr.trim()}`);
  const created = run('gh', ['pr', 'create', '--draft', '--base', base, '--head', branch, '--title', `#${issue} ${title}`.slice(0, 200), '--body', `Closes #${issue}`], { cwd: path });
  if (created.status !== 0) throw new Error(`The draft PR could not be created: ${created.stderr.trim()}`);
  log.log(`Draft PR created: ${created.stdout.trim()}`);
  const number = Number(created.stdout.trim().match(/\/pull\/(\d+)/u)?.[1]);
  return { number: Number.isInteger(number) ? number : null, created: true };
}

// Human reviewers come from the "## Human Members" table of .squad/team.md (last column = GitHub login).
export function humanMemberLogins(teamMarkdown) {
  const lines = String(teamMarkdown ?? '').replace(/\r\n/gu, '\n').split('\n');
  const start = lines.findIndex((line) => /^##\s+Human Members\s*$/u.test(line));
  if (start === -1) return [];
  const logins = [];
  let header = false;
  for (const line of lines.slice(start + 1)) {
    if (/^##\s+/u.test(line)) break;
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (!header) {
      header = cells[0]?.toLowerCase() === 'name' && cells.at(-1)?.toLowerCase() === 'github';
      continue;
    }
    if (cells.every((cell) => cell === '' || /^:?-+:?$/u.test(cell))) continue;
    if (cells.at(-1)) logins.push(cells.at(-1).replace(/^@/u, ''));
  }
  return [...new Set(logins)];
}

export function requestReviewers({ run = defaultRun, path, pr, reviewers, author, log = console }) {
  for (const reviewer of reviewers.filter((login) => login !== author)) {
    const result = run('gh', ['api', `repos/{owner}/{repo}/pulls/${pr}/requested_reviewers`, '--method', 'POST', '--raw-field', `reviewers[]=${reviewer}`], { cwd: path });
    if (result.status !== 0 && !/already/iu.test(result.stderr)) log.warn(`Could not request reviewer "${reviewer}" on PR #${pr}: ${result.stderr.trim()}`);
  }
}

export function readTeamReviewers(mainPath, read = readFileSync) {
  try {
    return humanMemberLogins(read(resolve(mainPath, '.squad/team.md'), 'utf8'));
  } catch {
    return [];
  }
}

// Native Windows has no tmux: the flows always launch in the foreground there (as with --notmux).
export function tmuxAvailable(run = defaultRun, platform = process.platform) {
  if (isWindows(platform)) return false;
  return run('tmux', ['-V']).status === 0;
}

// Aborts when the canonical session exists and the flow runs outside tmux (nothing to do with --notmux or inside tmux).
export function ensureTmuxSessionAvailable(session, { notmux = false, available = tmuxAvailable(), env = process.env, run = defaultRun } = {}) {
  if (notmux || !available || env.TMUX) return;
  if (run('tmux', ['has-session', '-t', `=${session}`]).status === 0) {
    throw new Error(`tmux session "${session}" already exists. Switch to it with \`tmux attach -t ${session}\` and run the flow there, or use --notmux.`);
  }
}

export function launchInTmux(session, path, shellCommand, { run = defaultRun, spawn = spawnCommandSync } = {}) {
  const create = run('tmux', ['new-session', '-d', '-s', session, '-n', 'copilot', '-c', path, shellCommand]);
  if (create.status !== 0) throw new Error(`tmux session "${session}" could not be created: ${create.stderr.trim()}`);
  run('tmux', ['set-option', '-t', session, 'mouse', 'off']);
  return spawn('tmux', ['attach-session', '-t', session], { stdio: 'inherit' }).status ?? 1;
}

export function shellQuote(value) {
  return `'${String(value).replace(/'/gu, `'\\''`)}'`;
}
