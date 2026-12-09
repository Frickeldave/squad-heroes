import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { HeroesError, INCOMPATIBLE_SQUAD_EXIT, fail } from './errors.mjs';
import { STATUS_FIELD_NAME, STATUS_OPTION_NAMES } from './config.mjs';
import { readUtf8 } from './io.mjs';
import { heroesLabels, planLabelChanges, rosterSlugs } from '../.squad/heroes/companion/scripts/heroes-labels.mjs';
import {
  isFamilySpec, parseModelCatalog, resolveModelSpec,
} from '../.squad/heroes/companion/scripts/heroes-models.mjs';
import { DEFAULT_GH_HOST, currentGhHost, ghEnv, resolveGhHost } from '../.squad/heroes/companion/scripts/heroes-gh-host.mjs';
import { resolveLanguage, translate } from './messages.mjs';
import { InterruptedError, assertNotInterrupted, activeTerminalSession } from './terminal.mjs';

export const SQUAD_MIN_VERSION = '2.0.0';
export const SQUAD_AGENT_PATH = '.github/agents/squad.agent.md';
export const GITHUB_HOST = DEFAULT_GH_HOST;

/** GitHub host for the gh preflight: options.githubHost, else GITHUB_SERVER_URL -> GH_HOST -> origin remote -> github.com. */
export function githubHost(options = {}) {
  if (options.githubHost) return options.githubHost;
  try {
    return currentGhHost({ env: options.env ?? process.env, cwd: options.cwd ?? process.cwd() });
  } catch (error) {
    return fail('gh_host', diagnostic(options, 'gh_host_invalid', { reason: error.message }), { category: 'host', localized: true });
  }
}

/** Pins GH_HOST to the host of the target repository's origin remote, so every later gh call of this run uses it. */
export function pinGithubHost(repoRoot, env = process.env) {
  if (env.GITHUB_SERVER_URL || env.GH_HOST) return githubHost({ env, cwd: repoRoot });
  const { host, source } = resolveGhHost({ env, cwd: repoRoot });
  if (source === 'remote') env.GH_HOST = host;
  return host;
}
export const VERIFIED_MODEL_FALLBACK = Object.freeze([
  'mai-code-2',
  'claude-sonnet-5.5',
  'gpt-6.1-terra',
]);

function stableSemVer(value) {
  const match = value.match(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/u
  );
  if (!match || match[4]) return null;
  return [BigInt(match[1]), BigInt(match[2]), BigInt(match[3])];
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] > right[index]) return 1;
    if (left[index] < right[index]) return -1;
  }
  return 0;
}

export function detectSquadVersion(repoRoot) {
  const filePath = path.join(repoRoot, SQUAD_AGENT_PATH);
  if (!existsSync(filePath)) return 'missing';
  let source;
  try {
    source = readUtf8(filePath);
  } catch {
    return 'invalid';
  }
  const matches = [...source.matchAll(/<!--\s*version:\s*([^>\s]+)\s*-->/gu)];
  if (matches.length === 0) return 'missing';
  if (matches.length > 1) return 'multiple';
  const value = matches[0][1];
  return stableSemVer(value) ? value : 'invalid';
}

export function detectSquadCli(options = {}) {
  const runner = options.spawn ?? spawnSync;
  let result;
  try {
    result = runner('squad', ['--version'], { encoding: 'utf8', env: options.env ?? process.env });
  } catch {
    return 'missing';
  }
  if (result?.error || result?.status !== 0) return 'missing';
  const version = String(result.stdout ?? '').match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?/u)?.[0];
  return version ?? 'unreadable';
}

const squadVersionOk = (detected) => {
  const version = stableSemVer(detected);
  return Boolean(version) && compareVersions(version, stableSemVer(SQUAD_MIN_VERSION)) >= 0;
};

// The CLI is probed only when the repository marker is unusable, so a valid
// marker never depends on `squad` being on the PATH.
function squadProblem(repoRoot, options = {}) {
  const repo = detectSquadVersion(repoRoot);
  const repoOk = squadVersionOk(repo);
  if (repoOk && !options.probeCli) return null;
  const cli = detectSquadCli(options);
  const cliOk = squadVersionOk(cli);
  if (repoOk && cliOk) return null;
  const lang = language(options);
  const t = (id, values) => translate(lang, id, values).text;
  const repoText = ['missing', 'invalid', 'multiple'].includes(repo)
    ? t(`squad_marker_${repo}`)
    : t('squad_version_old', { version: repo });
  const cliText = ['missing', 'unreadable'].includes(cli)
    ? t(`squad_cli_${cli}`)
    : t(cliOk ? 'squad_cli_version' : 'squad_version_old', { version: cli });
  const detected = [
    t('squad_detected_cli', { value: cliText }),
    t('squad_detected_repo', { value: repoText }),
  ].join('; ');
  const steps = [...(cliOk ? [] : [t('squad_step_cli')]), ...(repoOk ? [] : [t('squad_step_repo')])]
    .map((step, index, all) => (all.length > 1 ? `${index + 1}. ${step}` : step))
    .join('\n');
  return { t, detected, steps, repo, cli };
}

export function assertSquadCompatibility(repoRoot, options = {}) {
  const problem = squadProblem(repoRoot, options);
  if (!problem) return detectSquadVersion(repoRoot);
  throw new HeroesError(
    'squad_version',
    problem.t('squad_incompatible', { detected: problem.detected, steps: problem.steps }),
    { detected: problem.repo, cli: problem.cli, repo: problem.repo, exitCode: INCOMPATIBLE_SQUAD_EXIT, localized: true }
  );
}

const NODE_MIN_MAJOR = 20;

/**
 * Runs every check that needs no user input and reports all failures together,
 * before the first question. Never writes anything.
 */
export function assertStartupChecks(repoRoot, options = {}) {
  const lang = language(options);
  const t = (id, values) => translate(lang, id, values).text;
  const problems = [];
  let squadFailed = false;
  const nodeVersion = options.nodeVersion ?? process.versions.node;
  if (Number(String(nodeVersion).split('.')[0]) < NODE_MIN_MAJOR) {
    problems.push(t('startup_node_problem', { found: nodeVersion, minimum: NODE_MIN_MAJOR }));
  }
  if (!existsSync(repoRoot)) problems.push(t('startup_target_problem', { path: repoRoot }));
  let authentication = null;
  try {
    authentication = assertGithubAuthentication(options.github ?? { ...options, language: lang });
  } catch (error) {
    if (error instanceof InterruptedError) throw error;
    problems.push(String(error.message).trim());
  }
  const squad = existsSync(repoRoot) ? squadProblem(repoRoot, options) : null;
  if (squad) {
    squadFailed = true;
    problems.push(t('startup_squad_problem', { minimum: SQUAD_MIN_VERSION, detected: squad.detected, steps: squad.steps }));
  }
  if (problems.length > 0) {
    throw new HeroesError('preflight', t('startup_checks_failed', {
      problems: problems.map((problem, index) => `${index + 1}) ${problem}`).join('\n'),
    }), { exitCode: squadFailed ? INCOMPATIBLE_SQUAD_EXIT : 1, localized: true, problems });
  }
  return { authentication };
}

export const BOARD_SYNC_VARIABLE = 'HEROES_BOARD_SYNC';
export const PROJECT_OWNER_VARIABLE = 'HEROES_PROJECT_OWNER';
export const PROJECT_NUMBER_VARIABLE = 'HEROES_PROJECT_NUMBER';
export const BOARD_SYNC_VALUE = 'enabled';

function run(command, args, options = {}) {
  const terminal = options.terminalSession ?? activeTerminalSession();
  assertNotInterrupted(terminal);
  const runner = options.spawn ?? spawnSync;
  const env = options.env ?? process.env;
  const result = runner(command, args, {
    cwd: options.cwd,
    encoding: 'utf8',
    env: command === 'gh' ? ghEnv(githubHost(options), env) : env,
    ...(options.input !== undefined ? { input: options.input } : {}),
  });
  if (result?.signal === 'SIGINT' && terminal && !terminal.interrupted) terminal.interrupt();
  if (result?.signal === 'SIGINT') throw new InterruptedError();
  assertNotInterrupted(terminal);
  return result;
}

function repositoryParts(repository) {
  const match = String(repository ?? '').match(/^([-A-Za-z0-9_.]+)\/[-A-Za-z0-9_.]+$/u);
  if (!match) fail('repository', 'Repository must use owner/name syntax');
  return { owner: match[1], slug: String(repository) };
}

function repositoryOwner(repository) {
  return repositoryParts(repository).owner;
}

function language(options) {
  return resolveLanguage(options.language, null, options.locale ?? process.env).language;
}

function diagnostic(options, id, values) {
  return translate(language(options), id, values).text;
}

function safeGhAccount(value) {
  const login = String(value ?? '').trim();
  const publicLogin = /^[A-Za-z0-9-]+(?:_[A-Za-z0-9-]+)?$/u;
  return login.length <= 39 && publicLogin.test(login) ? login : null;
}

function parseAuthScopes(output, account) {
  const text = String(output ?? '').replace(/\x1B\[[0-?]*[ -/]*[@-~]/gu, '');
  const sections = text.split(/\n(?=(?:\s*-\s*)?Logged in to\s+|(?:\s*)github\.com\b)/iu);
  const escapedAccount = account.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const active = sections.find((section) =>
    new RegExp(`\\baccount\\s+${escapedAccount}\\b`, 'iu').test(section)
  ) ?? (sections.length === 1 ? text : '');
  const line = active.match(/Token scopes:\s*([^\r\n]+)/iu)?.[1] ?? '';
  return [...line.matchAll(/['"]([A-Za-z0-9:_-]+)['"]/gu)]
    .map((match) => match[1].toLowerCase())
    .filter((scope, index, scopes) => scopes.indexOf(scope) === index);
}

function scopeStatus(scopes, options = {}) {
  const status = [];
  if (scopes.includes('project')) status.push(translate(language(options), 'scope_project_granted').text);
  if (scopes.includes('read:project')) status.push(translate(language(options), 'scope_read_project_granted').text);
  if (!status.length) status.push(translate(language(options),
    scopes.length ? 'scope_project_absent' : 'scope_project_unverified').text);
  return status.join(language(options) === 'de' ? '; ' : '; ');
}

function safeStatusSummary(result) {
  const stderr = String(result?.stderr ?? '');
  const http = stderr.match(/\bHTTP\s+([1-5]\d\d)\b/iu);
  if (http) return `HTTP ${http[1]}`;
  if (['ENOENT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT']
    .includes(result?.error?.code)) {
    return `process error ${result.error.code}`;
  }
  if (Number.isInteger(result?.status)) return `exit status ${result.status}`;
  return 'command failed';
}

function stop(category, options, id, values, details = {}) {
  fail(`gh_${category}`, diagnostic(options, id, values), {
    category,
    host: githubHost(options),
    localized: true,
    ...details,
  });
}

function assertGhInstalled(result, options) {
  if (result?.error?.code === 'ENOENT') {
    stop('cli_missing', options, 'gh_cli_missing', { host: githubHost(options) });
  }
}

export function assertGithubAuthentication(options = {}) {
  const auth = run('gh', ['auth', 'status', '--hostname', githubHost(options)], options);
  assertGhInstalled(auth, options);
  if (auth.status !== 0) {
    stop('auth_failed', options, 'gh_auth_failed', {
      host: githubHost(options),
      summary: safeStatusSummary(auth),
      repository: options.repository ?? 'not selected yet',
    }, { summary: safeStatusSummary(auth), repository: options.repository });
  }
  const account = run('gh', ['api', 'user', '--jq', '.login'], options);
  assertGhInstalled(account, options);
  const login = safeGhAccount(account.stdout);
  if (account.status !== 0 || !login) {
    stop('auth_failed', options, 'gh_auth_failed', {
      host: githubHost(options),
      summary: safeStatusSummary(account),
      repository: options.repository ?? 'not selected yet',
    }, { summary: safeStatusSummary(account), repository: options.repository });
  }
  const expectedAccount = safeGhAccount(options.expectedAccount);
  if (options.expectedAccount && !expectedAccount) {
    fail(
      'gh_account_mismatch',
      diagnostic(options, 'gh_account_invalid', { active: login }),
      { category: 'account_mismatch', host: githubHost(options), activeAccount: login, localized: true }
    );
  }
  if (expectedAccount && expectedAccount.toLowerCase() !== login.toLowerCase()) {
    fail('gh_account_mismatch', diagnostic(options, 'gh_account_mismatch', {
      active: login,
      expected: expectedAccount,
      repository: options.repository ?? 'not selected yet',
      host: githubHost(options),
    }), { category: 'account_mismatch', host: githubHost(options), activeAccount: login, expectedAccount, localized: true });
  }
  const scopes = parseAuthScopes(`${auth.stdout ?? ''}\n${auth.stderr ?? ''}`, login);
  return {
    account: login,
    host: githubHost(options),
    projectScope: scopes.includes('project'),
    scopes,
    scopeStatus: scopeStatus(scopes, options),
  };
}

export function assertGithubProjectScope(authentication, options = {}) {
  if (authentication?.projectScope === true) return authentication;
  const active = safeGhAccount(authentication?.account) ?? 'unknown';
  const status = typeof authentication?.scopeStatus === 'string'
    ? authentication.scopeStatus
    : scopeStatus([]);
  stop('project_scope', options, 'gh_project_scope', {
    active,
    owner: options.owner ?? repositoryOwner(options.repository),
    host: githubHost(options),
    summary: status,
    scopeStatus: status,
    project: options.projectNumber ? ` #${options.projectNumber}` : '',
  }, {
    summary: status,
    scopeStatus: status,
    repository: options.repository,
    activeAccount: active,
    owner: options.owner ?? repositoryOwner(options.repository),
  });
  return authentication;
}

export function assertGithubRepositoryAccess(repository, options = {}) {
  const slug = repositoryParts(repository).slug;
  const authentication = options.authentication ?? assertGithubAuthentication({
    ...options,
    repository: slug,
  });
  const login = authentication.account;
  const verification = run('gh', ['api', `repos/${slug}`, '--jq', '.permissions'], options);
  assertGhInstalled(verification, options);
  if (verification.status !== 0) {
    const summary = safeStatusSummary(verification);
    if (summary === 'HTTP 404') {
      stop('repository_not_found', options, 'gh_repository_not_found', {
        active: login,
        repository: slug,
        host: githubHost(options),
        summary,
      }, { summary, repository: slug, activeAccount: login });
    }
    if (summary === 'HTTP 401') {
      stop('auth_failed', options, 'gh_auth_failed', {
        host: githubHost(options),
        summary,
        repository: slug,
      }, { summary, repository: slug, activeAccount: login });
    }
    stop('api_error', options, 'gh_api_error', {
      active: login,
      repository: slug,
      host: githubHost(options),
      summary,
    }, { summary, repository: slug, activeAccount: login });
  }

  let permissions;
  try {
    permissions = JSON.parse(String(verification.stdout));
  } catch {
    permissions = null;
  }
  if (!permissions || typeof permissions !== 'object') {
    stop('api_error', options, 'gh_api_error', {
      active: login,
      repository: slug,
      host: githubHost(options),
      summary: 'invalid permissions response',
    }, { summary: 'invalid permissions response', repository: slug, activeAccount: login });
  }
  const safePermissions = {
    read: permissions.read === true || permissions.pull === true,
    push: permissions.push === true,
    admin: permissions.admin === true,
    triage: permissions.triage === true,
  };
  const renderedPermissions = JSON.stringify(safePermissions);
  if (!safePermissions.read) {
    stop('repository_read_denied', options, 'gh_repository_read_denied', {
      active: login,
      repository: slug,
      host: githubHost(options),
      permissions: renderedPermissions,
    }, { repository: slug, activeAccount: login, permissions: safePermissions });
  }
  if (!safePermissions.push) {
    stop('repository_push_denied', options, 'gh_repository_push_denied', {
      active: login,
      repository: slug,
      host: githubHost(options),
      permissions: renderedPermissions,
    }, { repository: slug, activeAccount: login, permissions: safePermissions });
  }
  return {
    repository: slug,
    owner: repositoryOwner(slug),
    account: login,
    host: githubHost(options),
    ...safePermissions,
  };
}

export function assertGithubWriteAccess(repository, options = {}) {
  return assertGithubRepositoryAccess(repository, options);
}

export function discoverModels(options = {}) {
  const result = run('copilot', ['help', 'config'], options);
  const models = result?.status === 0 ? parseModelCatalog(result.stdout) : [];
  if (!models.length) return { models: [...VERIFIED_MODEL_FALLBACK], fallback: true };
  return { models, fallback: false };
}

/**
 * Resolves family:<prefix> model defaults against the live model list (cache under .squad/ as fallback).
 * Returns one entry per family spec: { flow, spec, model, source } or { flow, spec, error }.
 * The static fallback list is never used to resolve a family.
 */
export function resolveModelFamilies(modelDefaults, options = {}) {
  const specs = Object.entries(modelDefaults ?? {}).filter(([, spec]) => isFamilySpec(spec));
  if (!specs.length) return [];
  let live;
  const listModels = () => {
    if (live === undefined) {
      const discovery = discoverModels(options);
      live = discovery.fallback ? null : discovery.models;
    }
    return live;
  };
  return specs.map(([flow, spec]) => {
    try {
      return { flow, spec, ...resolveModelSpec(spec, { listModels, root: options.cwd ?? '.', writeCache: false }) };
    } catch (error) {
      return { flow, spec, error: error.message };
    }
  });
}

function parseProjects(result) {
  try {
    const parsed = JSON.parse(String(result.stdout));
    return Array.isArray(parsed) ? parsed : parsed.projects;
  } catch {
    fail('gh_project', 'GitHub Project discovery returned an invalid response. Confirm Project access and retry.');
  }
}

function normalizeOwnerType(value) {
  const type = String(value ?? '').toLowerCase();
  if (type === 'organization') return 'Organization';
  if (type === 'user') return 'User';
  return null;
}

function projectOwnerType(project) {
  return normalizeOwnerType(
    project?.owner?.type ??
    project?.ownerType ??
    project?.owner_type
  );
}

function graphqlErrorCode(error) {
  return String(error?.extensions?.code ?? error?.type ?? '').toUpperCase();
}

function graphqlErrorBranch(error) {
  const path = Array.isArray(error?.path) ? error.path[0] : null;
  if (path === 'organization' || path === 'user') return path;
  const message = String(error?.message ?? '');
  if (/organization/iu.test(message)) return 'organization';
  if (/\buser\b/iu.test(message)) return 'user';
  return null;
}

function isOwnerNotFound(error) {
  return graphqlErrorCode(error) === 'NOT_FOUND' ||
    /could not resolve to an? (organization|user)/iu.test(String(error?.message ?? ''));
}

function partialGraphqlIsSafe(result, payload, matchingBranch) {
  const errors = Array.isArray(payload?.errors) ? payload.errors : [];
  if (result.status === 0) return errors.length === 0;
  if (matchingBranch === 'repositoryOwner') return false;
  if (
    errors.length === 0 ||
    errors.some((error) =>
      !isOwnerNotFound(error) ||
      !graphqlErrorBranch(error) ||
      graphqlErrorBranch(error) === matchingBranch
    )
  ) return false;
  const stderr = String(result?.stderr ?? '').trim();
  if (!stderr) return true;
  return stderr.split(/\r?\n/u).every((line) =>
    !line.trim() ||
    /^(?:gh:\s*)?(?:GraphQL:\s*)?Could not resolve to an? (?:Organization|User)\b.*$/iu.test(line.trim())
  );
}

function parseGraphqlResult(result, { matchingBranch, summary } = {}) {
  let payload;
  try {
    payload = JSON.parse(String(result.stdout));
  } catch {
    return null;
  }
  if (!partialGraphqlIsSafe(result, payload, matchingBranch)) {
    fail('gh_project', `${summary ?? 'GitHub GraphQL response'} failed or included a non-owner error. No mutation was started.`);
  }
  return payload;
}

function identityFromPayload(payload) {
  const repositoryOwner = payload?.data?.repositoryOwner;
  if (repositoryOwner) return { identity: repositoryOwner, branch: 'repositoryOwner' };
  const organization = payload?.data?.organization;
  const user = payload?.data?.user;
  if (organization && user) return null;
  if (organization) return { identity: organization, branch: 'organization' };
  if (user) return { identity: user, branch: 'user' };
  return null;
}

function resolveProjectOwnerIdentity(repository, options = {}, ownerHint = null) {
  const owner = repositoryOwner(repository);
  const hinted = normalizeOwnerType(ownerHint);
  if (hinted) return { owner, ownerType: hinted };
  const query = 'query($login:String!){repositoryOwner(login:$login){id login __typename ... on Organization{viewerCanAdminister} ... on User{isViewer}}}';
  const result = run('gh', [
    'api', 'graphql', '-f', `query=${query}`, '-F', `login=${owner}`,
  ], options);
  assertGhInstalled(result, options);
  let payload;
  try {
    payload = JSON.parse(String(result.stdout));
  } catch {
    payload = null;
  }
  const selected = identityFromPayload(payload);
  if (!selected || !partialGraphqlIsSafe(result, payload, selected.branch)) {
    projectScopeFailure(owner, repository, options, result);
  }
  const identity = selected.identity;
  const ownerType = normalizeOwnerType(identity?.__typename);
  if (
    ownerType === null ||
    typeof identity.id !== 'string' ||
    !identity.id ||
    identity.login?.toLowerCase() !== owner.toLowerCase()
  ) {
    fail('gh_project_owner', `GitHub could not resolve a valid User or Organization identity for "${owner}". No mutation was started.`);
  }
  return {
    owner,
    ownerId: identity.id,
    ownerType,
    viewerCanAdminister: identity.viewerCanAdminister,
    isViewer: identity.isViewer,
  };
}

function projectScopeFailure(owner, repository, options, result, number) {
  const active = safeGhAccount(options.account) ?? 'unknown';
  const summary = safeStatusSummary(result);
  const output = String(result?.stderr ?? '');
  if (/\b(read:project|project)\b/iu.test(output) || /\bscope\b/iu.test(output)) {
    stop('project_scope', options, 'gh_project_scope', {
      active,
      owner,
      host: githubHost(options),
      summary,
      scopeStatus: 'API reported missing or inadequate Project scope',
      project: number ? ` #${number}` : '',
    }, { summary, repository, activeAccount: active, owner, projectNumber: number });
  }
  stop('project_access', options, 'gh_project_access', {
    active,
    owner,
    host: githubHost(options),
    summary,
    project: number ? ` #${number}` : '',
  }, { summary, repository, activeAccount: active, owner, projectNumber: number });
}

export function listBoardProjects(repository, options = {}) {
  const owner = repositoryOwner(repository);
  const listed = run('gh', [
    'project', 'list', '--owner', owner, '--limit', '100', '--format', 'json',
  ], options);
  if (listed.status !== 0) {
    assertGhInstalled(listed, options);
    projectScopeFailure(owner, repository, options, listed);
  }
  const candidates = parseProjects(listed);
  if (!Array.isArray(candidates)) fail('gh_project', 'GitHub Project discovery returned an invalid response.');
  return candidates;
}

export function resolveBoardProject(repository, board = {}, options = {}) {
  const owner = repositoryOwner(repository);
  if (board.owner && board.owner !== owner) {
    fail('project_owner', `Project owner must be derived from repository ${repository}: expected "${owner}".`);
  }
  board.owner = owner;
  const configured = board.number === undefined || board.number === null || board.number === ''
    ? options.configuredNumber
    : board.number;
  let selected;
  if (configured !== undefined && configured !== null && configured !== '') {
    selected = { number: Number(configured) };
    if (!Number.isInteger(selected.number) || selected.number <= 0) {
      fail('project_number', diagnostic(options, 'project_number_invalid', { value: configured }), { localized: true });
    }
  } else {
    const candidates = options.projectCatalog ?? listBoardProjects(repository, options);
    if (candidates.length === 0) {
      fail('project_missing', `No GitHub Project is available for "${owner}". Choose Companion Project creation, or cancel and supply/share an existing Project. No mutation was started.`);
    }
    if (candidates.length === 1) selected = candidates[0];
    else {
      fail('project_ambiguous', `Multiple GitHub Projects are available for "${owner}". Pass a validated --project-number override in non-interactive mode or select one from the interactive menu.`);
    }
  }
  const number = Number(selected?.number);
  if (!Number.isInteger(number) || number <= 0) {
    fail('project_number', diagnostic(options, 'project_number_missing'), { localized: true });
  }
  const cached = options.projectCatalog?.find((candidate) => Number(candidate?.number) === number);
  let ownerType = normalizeOwnerType(board.ownerType) ??
    projectOwnerType(selected) ??
    projectOwnerType(cached);
  if (!cached) {
    const viewed = run('gh', [
      'project', 'view', String(number), '--owner', owner, '--format', 'json',
    ], options);
    if (viewed.status !== 0) {
      assertGhInstalled(viewed, options);
      projectScopeFailure(owner, repository, options, viewed, number);
    }
    try {
      const value = JSON.parse(String(viewed.stdout));
      if (Number(value.number ?? number) !== number) throw new Error('number mismatch');
      ownerType ??= projectOwnerType(value);
    } catch {
      fail('gh_project', `GitHub Project #${number} for "${owner}" returned an invalid response. No mutation was started.`);
    }
  }
  board.number = number;
  return { ...board, owner, number, ...(ownerType ? { ownerType } : {}) };
}

export function validateProjectTitle(value) {
  const title = String(value ?? '').trim();
  if (
    title.length < 1 ||
    title.length > 120 ||
    title !== String(value ?? '') ||
    /[\u0000-\u001f\u007f]/u.test(title) ||
    /^(?:\.{1,2}|untitled|project)$/iu.test(title)
  ) {
    fail('project_title', 'Project title must be explicit, 1-120 printable characters, trimmed, and not generic or ambiguous.');
  }
  return title;
}

export function resolveProjectOwnerForCreate(repository, title, options = {}) {
  const owner = repositoryOwner(repository);
  const safeTitle = validateProjectTitle(title);
  const authentication = options.authentication ?? assertGithubAuthentication({ ...options, repository });
  assertGithubProjectScope(authentication, { ...options, repository, owner });
  const query = 'query($login:String!){repositoryOwner(login:$login){id login __typename ... on Organization{viewerCanAdminister} ... on User{isViewer}}}';
  const result = run('gh', [
    'api', 'graphql', '-f', `query=${query}`, '-F', `login=${owner}`,
  ], options);
  assertGhInstalled(result, options);
  let payload;
  try {
    payload = JSON.parse(String(result.stdout));
  } catch {
    fail('gh_project_owner', `GitHub owner "${owner}" returned an invalid identity response. No mutation was started.`);
  }
  const selected = identityFromPayload(payload);
  if (!selected || !partialGraphqlIsSafe(result, payload, selected.branch)) {
    projectScopeFailure(owner, repository, options, result);
  }
  const identity = selected.identity;
  const ownerType = normalizeOwnerType(identity.__typename ?? (
    selected.branch === 'organization' ? 'Organization' :
      selected.branch === 'user' ? 'User' : null
  ));
  if (!identity || !ownerType || typeof identity.id !== 'string' || !identity.id) {
    fail('gh_project_owner', `GitHub could not resolve exactly one owner identity for "${owner}". No mutation was started.`);
  }
  if (identity.login?.toLowerCase() !== owner.toLowerCase()) {
    fail('gh_project_owner', `GitHub owner identity does not match derived owner "${owner}". No mutation was started.`);
  }
  const ownerMutable = ownerType === 'Organization'
    ? identity.viewerCanAdminister === true
    : identity.isViewer === true;
  if (!ownerMutable) {
    const manual = diagnostic(options, 'github_project_manual_instructions', {
      active: authentication.account,
      owner,
      title: safeTitle,
    });
    stop('project_create_denied', options, 'gh_project_create_access', {
      active: authentication.account,
      owner,
      host: githubHost(options),
      kind: ownerType,
      summary: 'owner update capability is false (403)',
      manual,
    }, {
      summary: 'owner update capability is false (403)',
      repository,
      activeAccount: authentication.account,
      owner,
      ownerId: identity.id,
    });
  }
  return {
    owner,
    ownerId: identity.id,
    ownerType,
    title: safeTitle,
    ownerMutable: true,
  };
}

export function createBoardProject(repository, ownerIdentity, options = {}) {
  const authentication = options.authentication ?? assertGithubAuthentication({ ...options, repository });
  assertGithubProjectScope(authentication, { ...options, repository, owner: ownerIdentity.owner });
  const verifiedOwner = resolveProjectOwnerForCreate(
    repository,
    ownerIdentity.title,
    { ...options, authentication }
  );
  if (verifiedOwner.ownerId !== ownerIdentity.ownerId || verifiedOwner.ownerType !== ownerIdentity.ownerType) {
    fail('gh_project_owner', 'GitHub Project owner identity changed after planning. No Project was created.');
  }
  const current = listBoardProjects(repository, {
    ...options,
    account: authentication.account,
  });
  const sameTitles = current.filter((project) =>
    String(project.title ?? project.name ?? '') === verifiedOwner.title
  );
  if (sameTitles.length > 1) {
    fail('project_ambiguous', `Multiple GitHub Projects are already named "${verifiedOwner.title}". Refusing to create a duplicate.`);
  }
  if (sameTitles.length === 1) {
    const number = Number(sameTitles[0].number);
    if (!Number.isInteger(number) || number <= 0) {
      fail('project_number', 'The matching recovery Project has no valid number.');
    }
    try {
      const existing = assertProjectWriteAccess(repository, { owner: verifiedOwner.owner, number }, {
        ...options,
        authentication,
        projectCatalog: current,
      });
      return { ...existing, created: false };
    } catch (error) {
      if (error instanceof HeroesError && error.details && typeof error.details === 'object') {
        error.details.existingProject = true;
      }
      throw error;
    }
  }
  const query = 'mutation($ownerId:ID!,$title:String!){createProjectV2(input:{ownerId:$ownerId,title:$title}){projectV2{id number title viewerCanUpdate}}}';
  const result = run('gh', [
    'api', 'graphql', '-f', `query=${query}`,
    '-F', `ownerId=${verifiedOwner.ownerId}`, '-f', `title=${verifiedOwner.title}`,
  ], options);
  if (result.status !== 0) {
    assertGhInstalled(result, options);
    projectScopeFailure(verifiedOwner.owner, repository, options, result);
  }
  let payload;
  try {
    payload = JSON.parse(String(result.stdout));
  } catch {
    fail('gh_project_create', 'GitHub Project creation returned an invalid response. No local state was written; inspect and recover manually.');
  }
  const created = payload?.data?.createProjectV2?.projectV2;
  if (!created || created.viewerCanUpdate !== true ||
      !Number.isInteger(Number(created.number)) || Number(created.number) <= 0 ||
      typeof created.id !== 'string' || !created.id) {
    fail('gh_project_create', 'GitHub did not return a writable Project node and number. No local state was written; inspect and recover manually.');
  }
  if (created.title !== verifiedOwner.title) {
    fail('gh_project_create', 'GitHub returned a Project with an unexpected title. No local state was written; inspect and recover manually.');
  }
  return {
    owner: verifiedOwner.owner,
    number: Number(created.number),
    id: created.id,
    title: created.title,
    created: true,
  };
}

const normalizeOptionName = (name) => String(name ?? '').trim().replace(/\s+/gu, ' ').toLowerCase();

/**
 * Compares existing single-select options with the Heroes target names and
 * order. Names differing only by case/whitespace are renamed (keeps the option
 * id and its items); absent names are added; the final list follows the target
 * order. Extra options are removed only when `usage` proves that no item uses
 * them; used or unknown ones are kept (`inUse`). Repeated variants of a target
 * are duplicates: reported, never changed.
 */
export function diffStatusOptions(existingOptions, targets = STATUS_OPTION_NAMES, usage = null) {
  const existing = Array.isArray(existingOptions) ? existingOptions : [];
  const renames = [];
  const missing = [];
  const duplicates = [];
  const claimed = new Map();
  for (const target of targets) {
    const exact = existing.find((option) => option.name === target);
    const variants = existing.filter((option) => normalizeOptionName(option.name) === normalizeOptionName(target));
    if (exact) claimed.set(target, exact);
    else if (variants.length) {
      claimed.set(target, variants[0]);
      renames.push({ from: variants[0].name, to: target, id: variants[0].id });
    } else {
      missing.push(target);
    }
    if (variants.length > 1) duplicates.push(variants.map((option) => option.name));
  }
  const claimedOptions = new Set(claimed.values());
  const targetKeys = new Set(targets.map(normalizeOptionName));
  const rest = existing.filter((option) => !claimedOptions.has(option));
  const extraOptions = rest.filter((option) => !targetKeys.has(normalizeOptionName(option.name)));
  const remove = [];
  const inUse = [];
  for (const option of extraOptions) {
    const count = usage instanceof Map ? (usage.get(option.name) ?? 0) : null;
    if (count === 0) remove.push(option.name);
    else inUse.push({ name: option.name, count });
  }
  const kept = rest.filter((option) => !remove.includes(option.name));
  const finalExisting = [...targets.map((target) => claimed.get(target)).filter(Boolean), ...kept];
  const present = existing.filter((option) => !remove.includes(option.name));
  const reorder = finalExisting.some((option, index) => option !== present[index]);
  return {
    renames,
    missing,
    extra: extraOptions.map((option) => option.name),
    remove,
    inUse,
    duplicates,
    reorder,
    finalOrder: [...targets, ...kept.map((option) => option.name)],
    finalExisting,
  };
}

// Number of items per Status option; null when it cannot be proven.
export function statusOptionUsage(repository, number, options = {}) {
  const listed = run('gh', [
    'project', 'item-list', String(number), '--owner', repositoryOwner(repository),
    '--format', 'json', '--limit', '1000',
  ], options);
  if (listed.status !== 0) return null;
  try {
    const payload = JSON.parse(String(listed.stdout));
    if (!Array.isArray(payload.items) || Number(payload.totalCount) > payload.items.length) return null;
    const usage = new Map();
    for (const item of payload.items) {
      const value = item[STATUS_FIELD_NAME.toLowerCase()];
      if (typeof value === 'string' && value) usage.set(value, (usage.get(value) ?? 0) + 1);
    }
    return usage;
  } catch {
    return null;
  }
}

export function configureBoardProject(repository, board, options = {}) {
  const owner = repositoryOwner(repository);
  const number = Number(board.number);
  const fieldName = STATUS_FIELD_NAME;
  const statuses = [...STATUS_OPTION_NAMES];
  const listed = run('gh', [
    'project', 'field-list', String(number), '--owner', owner, '--format', 'json',
  ], options);
  if (listed.status !== 0) {
    assertGhInstalled(listed, options);
    projectScopeFailure(owner, repository, options, listed, number);
  }
  let fields;
  try {
    fields = JSON.parse(String(listed.stdout)).fields;
  } catch {
    fail('project_schema', 'GitHub Project field discovery returned an invalid response.');
  }
  if (!Array.isArray(fields)) fail('project_schema', 'GitHub Project field discovery returned no fields array.');
  let field = fields.find((candidate) => candidate.name === fieldName);
  if (!field) {
    const created = run('gh', [
      'project', 'field-create', String(number), '--owner', owner,
      '--name', fieldName, '--data-type', 'SINGLE_SELECT',
      '--single-select-options', statuses.join(','), '--format', 'json',
    ], options);
    if (created.status !== 0) {
      assertGhInstalled(created, options);
      if (/\bscope\b/iu.test(String(created.stderr ?? ''))) {
        projectScopeFailure(owner, repository, options, created, number);
      }
      fail('project_schema', `Could not create Project field "${fieldName}" (${safeStatusSummary(created)}). The Project creation already occurred and no local state was written; inspect/recover the Project schema manually without creating another Project.`);
    }
    field = { id: JSON.parse(String(created.stdout)).id, name: fieldName, options: statuses.map((name) => ({ name })) };
  } else {
    const existingOptions = Array.isArray(field.options) ? field.options : [];
    const diff = diffStatusOptions(existingOptions, statuses, statusOptionUsage(repository, number, options));
    if (diff.missing.length || diff.renames.length || diff.remove.length || diff.reorder) {
      const query = 'mutation($input:UpdateProjectV2FieldInput!){updateProjectV2Field(input:$input){clientMutationId}}';
      const details = new Map();
      const detailQuery = run('gh', [
        'api', 'graphql', '-f',
        'query=query($id:ID!){node(id:$id){... on ProjectV2SingleSelectField{options{id name color description}}}}',
        '-F', `id=${field.id}`,
      ], options);
      if (detailQuery.status === 0) {
        try {
          for (const option of JSON.parse(String(detailQuery.stdout)).data.node.options) details.set(option.id, option);
        } catch {
          // Without color/description details the option ids and names are still preserved.
        }
      }
      const renamed = new Map(diff.renames.map((rename) => [rename.id, rename.to]));
      const optionInput = (option) => {
        const known = details.get(option.id) ?? option;
        return {
          ...(option.id ? { id: option.id } : {}),
          name: renamed.get(option.id) ?? option.name,
          color: known.color ?? 'GRAY',
          description: known.description ?? '',
        };
      };
      const ordered = [];
      for (const name of diff.finalOrder) {
        const option = diff.finalExisting.find((candidate) => (renamed.get(candidate.id) ?? candidate.name) === name);
        ordered.push(option ? optionInput(option) : { name, color: 'GRAY', description: '' });
      }
      const input = { fieldId: field.id, singleSelectOptions: ordered };
      const updated = run('gh', ['api', 'graphql', '--input', '-'], {
        ...options,
        input: JSON.stringify({ query, variables: { input } }),
      });
      if (updated.status !== 0) {
        assertGhInstalled(updated, options);
        fail('project_schema', `Could not add Project status options for "${fieldName}". The Project may be partially configured; recover manually from this safe plan. ${safeStatusSummary(updated)}`);
      }
    }
  }
  return { number, fieldId: field.id, fieldName, statuses };
}

export function configureDefaultBoardView(repository, project, options = {}) {
  const projectId = String(project?.id ?? '');
  if (!projectId) fail('project_view', 'GitHub Project default Board view requires the created Project node ID.');
  const fieldSelection = `... on ProjectV2Field{id name}
    ... on ProjectV2SingleSelectField{id name}
    ... on ProjectV2IterationField{id name}
    ... on ProjectV2MultiSelectField{id name}`;
  const commonFields = '... on ProjectV2FieldCommon{id name dataType}';
  const viewed = run('gh', [
    'api', 'graphql', '-f',
    `query=query($projectId:ID!){node(id:$projectId){... on ProjectV2{fields(first:100){nodes{${commonFields}}} views(first:100){nodes{id number name layout configuration{visibleFields(first:100){nodes{${commonFields}}}} groupByFields(first:10){nodes{${fieldSelection}}}}}}}}`,
    '-F', `projectId=${projectId}`,
  ], options);
  if (viewed.status !== 0) {
    assertGhInstalled(viewed, options);
    fail('project_view', `Could not inspect the newly created GitHub Project's default view (${safeStatusSummary(viewed)}). The Project may be partially configured; no local state was written.`);
  }
  let defaultView;
  let labelsField;
  try {
    const node = JSON.parse(String(viewed.stdout)).data.node;
    const views = node.views.nodes;
    if (!Array.isArray(views) || !Array.isArray(node.fields?.nodes)) throw new Error('invalid views');
    defaultView = views.find((view) => Number(view?.number) === 1);
    labelsField = node.fields.nodes.find((field) => field?.dataType === 'LABELS');
  } catch {
    fail('project_view', 'GitHub Project default view discovery returned an invalid response. No local state was written.');
  }
  if (!defaultView?.id) {
    fail('project_view', 'The newly created GitHub Project has no identifiable default view (#1). No local state was written; inspect the Project before retrying.');
  }
  if (!labelsField?.id) {
    fail('project_view', 'The newly created GitHub Project has no Labels field, so the Board view cannot show labels. No local state was written; inspect the Project before retrying.');
  }
  // The Labels field is appended to the visible card fields; existing visible fields keep their order.
  const visibleIds = (defaultView.configuration?.visibleFields?.nodes ?? []).map((field) => field?.id).filter(Boolean);
  if (!visibleIds.includes(labelsField.id)) visibleIds.push(labelsField.id);
  const query = `mutation($input:UpdateProjectV2ViewInput!){
    updateProjectV2View(input:$input){
      projectV2View{id number name layout configuration{visibleFields(first:100){nodes{${commonFields}}}} groupByFields(first:10){nodes{${fieldSelection}}}}
    }
  }`;
  const input = {
    viewId: defaultView.id,
    name: 'Board',
    layout: 'BOARD_LAYOUT',
    configuration: { visibleFieldIds: visibleIds },
  };
  const updated = run('gh', ['api', 'graphql', '--input', '-'], {
    ...options,
    input: JSON.stringify({ query, variables: { input } }),
  });
  if (updated.status !== 0) {
    assertGhInstalled(updated, options);
    fail('project_view', `Could not configure the newly created GitHub Project's default Board view (${safeStatusSummary(updated)}). The Project exists and may be partially configured; no local state was written.`);
  }
  let boardView;
  try {
    boardView = JSON.parse(String(updated.stdout)).data.updateProjectV2View.projectV2View;
    const grouped = boardView.groupByFields?.nodes;
    const groupingIsStatus = Array.isArray(grouped) &&
      (grouped.length === 0 ||
        (grouped.length === 1 && grouped[0]?.name === STATUS_FIELD_NAME));
    if (boardView.layout !== 'BOARD_LAYOUT' || !groupingIsStatus) throw new Error('unexpected view');
  } catch {
    fail('project_view', 'GitHub did not confirm a Board layout with implicit or explicit Status grouping. The Project may be partially configured; no local state was written.');
  }
  const confirmed = boardView.configuration?.visibleFields?.nodes ?? [];
  if (!confirmed.some((field) => field?.id === labelsField.id)) {
    fail('project_view', 'GitHub did not confirm the Labels field as visible in the default Board view. The Project may be partially configured; show Labels in the view settings (Fields) by hand. No local state was written.');
  }
  return {
    id: boardView.id,
    number: boardView.number,
    name: boardView.name,
    layout: boardView.layout,
  };
}

export function inspectBoardProjectSchema(repository, board, options = {}) {
  const owner = repositoryOwner(repository);
  const number = Number(board.number);
  const fieldName = STATUS_FIELD_NAME;
  const statuses = [...STATUS_OPTION_NAMES];
  if (!Number.isInteger(number) || number <= 0) {
    fail('project_schema', 'Project schema requires an existing Project number.');
  }
  const listed = run('gh', [
    'project', 'field-list', String(number), '--owner', owner, '--format', 'json',
  ], options);
  if (listed.status !== 0) {
    assertGhInstalled(listed, options);
    projectScopeFailure(owner, repository, options, listed, number);
  }
  let fields;
  try {
    fields = JSON.parse(String(listed.stdout)).fields;
  } catch {
    fail('project_schema', 'GitHub Project field discovery returned an invalid response.');
  }
  if (!Array.isArray(fields)) fail('project_schema', 'GitHub Project field discovery returned no fields array.');
  const field = fields.find((candidate) => candidate.name === fieldName);
  if (field && !Array.isArray(field.options)) {
    fail('project_schema', `Project field "${fieldName}" exists but is not a single-select field; rename it or choose another Project.`);
  }
  const hasExtras = (field?.options ?? []).some((option) =>
    !statuses.some((status) => normalizeOptionName(status) === normalizeOptionName(option.name)));
  const diff = diffStatusOptions(
    field?.options ?? [],
    statuses,
    hasExtras ? statusOptionUsage(repository, number, options) : null
  );
  return {
    fieldExists: Boolean(field),
    fieldId: field?.id ?? null,
    missingOptions: diff.missing,
    renameOptions: diff.renames.map(({ from, to }) => ({ from, to })),
    extraOptions: diff.extra,
    removeOptions: diff.remove,
    inUseOptions: diff.inUse,
    duplicateOptions: diff.duplicates,
    reorderOptions: diff.reorder ? diff.finalOrder : [],
  };
}

/**
 * Read-only comparison of every Project of the owner with the Heroes status
 * target. `exact`: field and all target options exist; `adaptable`: the Status
 * field and/or some options are missing and can be added after confirmation. Unreadable Projects are skipped, never mutated.
 */
export function schemaNeedsAdapt(schema) {
  return !schema.fieldExists || schema.missingOptions.length > 0 ||
    (schema.renameOptions?.length ?? 0) > 0 || (schema.removeOptions?.length ?? 0) > 0 ||
    (schema.reorderOptions?.length ?? 0) > 0;
}

export function detectBoardProjects(repository, board, options = {}) {
  const candidates = options.projectCatalog ?? listBoardProjects(repository, options);
  const detected = [];
  for (const project of candidates) {
    const number = Number(project?.number);
    if (!Number.isInteger(number) || number <= 0) continue;
    let schema;
    try {
      schema = inspectBoardProjectSchema(repository, { ...board, number }, options);
    } catch (error) {
      if (!(error instanceof HeroesError) || ['gh_cli_missing', 'gh_project_scope'].includes(error.code)) throw error;
      continue;
    }
    const kind = schema.fieldExists && !schemaNeedsAdapt(schema)
      ? 'exact'
      : 'adaptable';
    detected.push({
      number,
      title: String(project.title ?? project.name ?? 'Project'),
      kind,
      missingOptions: schema.missingOptions,
      renameOptions: schema.renameOptions,
      extraOptions: schema.extraOptions,
      removeOptions: schema.removeOptions,
      inUseOptions: schema.inUseOptions,
      reorderOptions: schema.reorderOptions,
      duplicateOptions: schema.duplicateOptions,
    });
  }
  return detected;
}

export function boardProjectUrl(repository, number, options = {}) {
  const viewed = run('gh', [
    'project', 'view', String(number), '--owner', repositoryOwner(repository), '--format', 'json',
  ], options);
  if (viewed.status !== 0) return null;
  try {
    const { url } = JSON.parse(String(viewed.stdout));
    return typeof url === 'string' && /^https:\/\//u.test(url) ? url : null;
  } catch {
    return null;
  }
}

/**
 * Read-only: names of the Project's workflows that are currently enabled.
 * Returns null when they cannot be read (scope, network, gh), so callers keep
 * the manual hint instead of assuming a state.
 */
export function enabledProjectWorkflows(repository, number, options = {}) {
  const viewed = run('gh', [
    'project', 'view', String(number), '--owner', repositoryOwner(repository), '--format', 'json',
  ], options);
  if (viewed.status !== 0) return null;
  try {
    const { id } = JSON.parse(String(viewed.stdout));
    if (typeof id !== 'string' || !id) return null;
    const queried = run('gh', [
      'api', 'graphql', '-f',
      'query=query($id:ID!){node(id:$id){... on ProjectV2{workflows(first:50){nodes{name enabled}}}}}',
      '-F', `id=${id}`,
    ], options);
    if (queried.status !== 0) return null;
    const nodes = JSON.parse(String(queried.stdout))?.data?.node?.workflows?.nodes;
    if (!Array.isArray(nodes)) return null;
    return nodes.filter((node) => node?.enabled === true).map((node) => String(node.name));
  } catch {
    return null;
  }
}

export function setBoardSyncVariable(repository, options = {}) {
  const result = run('gh', ['variable', 'set', BOARD_SYNC_VARIABLE, '--body', BOARD_SYNC_VALUE, '--repo', repository], options);
  if (result.status !== 0) {
    assertGhInstalled(result, options);
    stop('project', options, 'board_variable_failed', {
      name: BOARD_SYNC_VARIABLE,
      repository,
      reason: safeStatusSummary(result),
    });
  }
  return { name: BOARD_SYNC_VARIABLE, value: BOARD_SYNC_VALUE };
}

// heroes-configure needs owner and number of the board; a missing right only skips with a manual hint.
export function setProjectVariables(repository, { owner, number }, options = {}) {
  const set = [];
  const failed = [];
  let reason = '';
  for (const [name, value] of [[PROJECT_OWNER_VARIABLE, owner], [PROJECT_NUMBER_VARIABLE, String(number)]]) {
    const result = run('gh', ['variable', 'set', name, '--body', value, '--repo', repository], options);
    if (result.status === 0) {
      set.push(name);
      continue;
    }
    assertGhInstalled(result, options);
    failed.push(name);
    reason ||= safeStatusSummary(result);
  }
  return { owner, number, set, failed, reason };
}

// Aligns the Heroes labels in the repository: creates missing ones and updates the colour/description of existing
// Heroes labels that drifted. Labels Heroes does not define are never touched. With `dryRun` it only reads and returns
// what would change. Not fatal: a repository without admin/triage rights is told to run the heroes-configure workflow.
export function ensureRepositoryLabels(repository, teamSource, options = {}) {
  const slugs = rosterSlugs(teamSource);
  const empty = { created: [], updated: [], existing: [], failed: [], error: null };
  const listed = run('gh', ['label', 'list', '--repo', repository, '--limit', '1000', '--json', 'name,color,description'], options);
  if (listed.status !== 0) return { ...empty, error: safeStatusSummary(listed) };
  let current;
  try {
    current = JSON.parse(String(listed.stdout));
    if (!Array.isArray(current)) throw new Error('not an array');
  } catch {
    return { ...empty, error: 'unreadable gh label list output' };
  }
  const plan = planLabelChanges(heroesLabels(slugs), current);
  const result = { ...empty, existing: plan.unchanged };
  if (options.dryRun) {
    return { ...result, created: plan.create.map(({ name }) => name), updated: plan.update.map(({ name }) => name) };
  }
  for (const { name, color, description } of plan.create) {
    const created = run('gh', ['label', 'create', name, '--repo', repository, '--color', color, '--description', description], options);
    (created.status === 0 ? result.created : result.failed).push(name);
  }
  for (const { name, color, description } of plan.update) {
    const edited = run('gh', ['label', 'edit', name, '--repo', repository, '--color', color, '--description', description], options);
    (edited.status === 0 ? result.updated : result.failed).push(name);
  }
  return result;
}

export function linkBoardProject(repository, project, options = {}) {
  const repositoryNode = run('gh', [
    'api', 'graphql', '-f',
    'query=query($owner:String!,$name:String!){repository(owner:$owner,name:$name){id}}',
    '-F', `owner=${repositoryOwner(repository)}`,
    '-F', `name=${repository.split('/')[1]}`,
  ], options);
  if (repositoryNode.status !== 0) projectScopeFailure(repositoryOwner(repository), repository, options, repositoryNode);
  let repoId;
  try {
    repoId = JSON.parse(String(repositoryNode.stdout)).data.repository.id;
  } catch {
    fail('project_link', 'GitHub repository node ID could not be resolved for Project linkage.');
  }
  const linkedCheck = run('gh', [
    'api', 'graphql', '-f',
    'query=query($projectId:ID!){node(id:$projectId){... on ProjectV2{repositories(first:100){nodes{id}}}}}',
    '-F', `projectId=${project.id}`,
  ], options);
  if (linkedCheck.status === 0) {
    try {
      const repositories = JSON.parse(String(linkedCheck.stdout)).data.node.repositories.nodes;
      if (repositories.some((candidate) => candidate.id === repoId)) {
        return { projectId: project.id, repositoryId: repoId, linked: true };
      }
    } catch {
      fail('project_link', 'GitHub Project repository links returned an invalid response. No local state was written.');
    }
  }
  const query = 'mutation($projectId:ID!,$repositoryId:ID!){linkProjectV2ToRepository(input:{projectId:$projectId,repositoryId:$repositoryId}){clientMutationId}}';
  const linked = run('gh', [
    'api', 'graphql', '-f', `query=${query}`,
    '-F', `projectId=${project.id}`, '-F', `repositoryId=${repoId}`,
  ], options);
  if (linked.status !== 0) {
    const output = String(linked.stderr ?? '');
    if (/already linked/iu.test(output)) return { projectId: project.id, repositoryId: repoId, linked: true };
    assertGhInstalled(linked, options);
    fail('project_link', `GitHub Project repository linkage failed (${safeStatusSummary(linked)}). No local state was written; recover this linkage manually.`);
  }
  return { projectId: project.id, repositoryId: repoId, linked: true };
}
export function assertProjectWriteAccess(repository, board, options = {}) {
  const authentication = options.authentication ?? assertGithubAuthentication({
    ...options,
    repository,
  });
  const owner = repositoryOwner(repository);
  assertGithubProjectScope(authentication, {
    ...options,
    repository,
    owner,
    projectNumber: board.number,
  });
  const resolved = resolveBoardProject(repository, { ...board }, {
    ...options,
    account: authentication.account,
    authentication,
  });
  const ownerIdentity = resolveProjectOwnerIdentity(
    repository,
    { ...options, authentication, account: authentication.account },
    resolved.ownerType ?? board.ownerType
  );
  const branch = ownerIdentity.ownerType === 'Organization' ? 'organization' : 'user';
  const query = `query($login:String!,$number:Int!){${branch}(login:$login){projectV2(number:$number){id number viewerCanUpdate}}}`;
  const verification = run('gh', [
    'api', 'graphql',
    '-f', `query=${query}`,
    '-F', `login=${resolved.owner}`,
    '-F', `number=${resolved.number}`,
  ], options);
  assertGhInstalled(verification, options);
  const summary = safeStatusSummary(verification);
  if (verification.status !== 0 && !(() => {
    try {
      const payload = JSON.parse(String(verification.stdout));
      return partialGraphqlIsSafe(verification, payload, branch);
    } catch {
      return false;
    }
  })()) {
    stop('project_access', options, 'gh_project_write_access', {
      active: authentication.account,
      owner: resolved.owner,
      host: githubHost(options),
      summary,
      project: ` #${resolved.number}`,
      number: resolved.number,
    }, {
      summary,
      repository,
      activeAccount: authentication.account,
      owner: resolved.owner,
      projectNumber: resolved.number,
    });
  }
  const payload = parseGraphqlResult(verification, {
    matchingBranch: branch,
    summary: 'GitHub Project write verification',
  });
  const project = payload?.data?.[branch]?.projectV2;
  if (
    !project ||
    typeof project.id !== 'string' ||
    !project.id ||
    Number(project.number) !== resolved.number ||
    project.viewerCanUpdate !== true
  ) {
    stop('project_write_denied', options, 'gh_project_write_access', {
      active: authentication.account,
      owner: resolved.owner,
      host: githubHost(options),
      summary: project ? 'write access is false' : 'Project not found or not visible (404)',
      project: ` #${resolved.number}`,
      number: resolved.number,
    }, {
      summary: project ? 'write access is false' : 'Project not found or not visible (404)',
      repository,
      activeAccount: authentication.account,
      owner: resolved.owner,
      projectNumber: resolved.number,
    });
  }
  return {
    ...resolved,
    ownerType: ownerIdentity.ownerType,
    id: project.id,
    viewerCanUpdate: project.viewerCanUpdate,
  };
}

export function preflightGithubAccess(repository, options = {}) {
  const authentication = options.authentication ?? assertGithubAuthentication(options);
  const access = assertGithubRepositoryAccess(repository, {
    ...options,
    authentication,
    repository,
  });
  assertGithubProjectScope(authentication, {
    ...options,
    repository,
    owner: access.owner,
  });
  const projects = listBoardProjects(repository, {
    ...options,
    repository,
    account: access.account,
  });
  return { ...access, projects, projectScope: authentication.projectScope, scopeStatus: authentication.scopeStatus };
}

export function assertReviewBaseline(repoRoot, baseline, options = {}) {
  if (!baseline) return undefined;
  const result = run('git', ['-C', repoRoot, 'rev-parse', '--verify', `${baseline}^{commit}`], options);
  const resolved = String(result.stdout ?? '').trim();
  if (result.status !== 0 || !/^[0-9a-f]{40,64}$/u.test(resolved)) {
    fail('review_baseline', `Review baseline "${baseline}" is not a provable commit in the target repository.`);
  }
  return resolved;
}
