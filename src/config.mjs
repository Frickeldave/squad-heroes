import { fail } from './errors.mjs';
import { safeRelativePath } from './io.mjs';
import { isValidModelSpec } from '../.squad/heroes/companion/scripts/heroes-models.mjs';
import { validateBadges } from '../.squad/heroes/companion/scripts/update-badges.mjs';

export const PROFILE_ID = '001';
export const PROFILE_NAME = '001 Typescript developer project';
export const AGENTS = Object.freeze([
  ['tony', 'Lead Architekt', 'Lead Architect'],
  ['pepper', 'Requirement Engineer', 'Requirement Engineer'],
  ['bruce', 'Backend Engineer', 'Backend Engineer'],
  ['clint', 'Tester', 'Tester'],
  ['maria', 'Dokumentation', 'Documentation'],
  ['natasha', 'Frontend Engineer', 'Frontend Engineer'],
  ['nick', 'DevOps Specialist', 'DevOps Specialist'],
]);
export const BOARD_SYNC_SCHEMA_VERSION = 1;
export const STATUS_FIELD_NAME = 'Status';
export const STATUS_OPTIONS = Object.freeze({
  backlog: 'Backlog',
  needsResearch: 'Needs Research',
  readyToImplement: 'Ready to Implement',
  inProgress: 'In Progress',
  inReview: 'In Review',
  blocked: 'Blocked',
  done: 'Done',
  cancelled: 'Cancelled',
});
export const STATUS_OPTION_NAMES = Object.freeze(Object.values(STATUS_OPTIONS));
export const FLOWS = Object.freeze(['reqeng', 'work', 'review']);
export const DEFAULT_RUNNER = 'ubuntu-latest';
export const RUNNER_WORKFLOWS = Object.freeze([
  'heroes-ci',
  'heroes-configure',
  'heroes-go-label-sync',
  'heroes-label-enforce',
  'heroes-pr-target-guard',
  'heroes-release-label',
  'heroes-sync-project-board',
  'heroes-update-badges',
]);
// Workflows Heroes no longer ships; a stored runner entry for them stays valid and is dropped on the next apply.
export const RETIRED_RUNNER_WORKFLOWS = Object.freeze(['heroes-issue-defaults']);
const RUNNER_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/u;
const MAX_RUNNER_LABELS = 10;
const ALLOWED_TOP_LEVEL = new Set([
  'schemaVersion', 'product', 'profile', 'deploymentBranches', 'language', 'modelDefaults',
  'repository', 'managed', 'recovery', 'extensions', 'reviewBaseline', 'runners', 'badges', 'flowPreflight',
  'defaultIssueLabels',
]);
// Project labels every new issue gets in addition to go:no and squad (issue form `labels:` and the defaults job of heroes-label-enforce).
// Rendered into a single-quoted YAML flow sequence, so quotes, backslashes, commas and control characters are rejected.
const ISSUE_LABEL = /^[^\s,'"`\\\p{Cc}](?:[^,'"`\\\p{Cc}]{0,48}[^\s,'"`\\\p{Cc}])?$/u;
const MAX_DEFAULT_ISSUE_LABELS = 10;
const BUILT_IN_ISSUE_LABELS = Object.freeze(['go:no', 'squad']);
const FLOW_PREFLIGHT_KEYS = Object.freeze(['enabled', 'siblingRepositories', 'expectedFiles', 'vscodeMultiline', 'copilotMouse']);
const SIBLING_REPOSITORY = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/u;
const MAX_PREFLIGHT_ENTRIES = 50;

export function validateHeroesConfig(config, { allowProjectPlaceholder = false } = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) fail('config_type', 'heroes.json must be an object');
  for (const key of Object.keys(config)) {
    if (!ALLOWED_TOP_LEVEL.has(key)) fail('config_key', `Unknown heroes.json key: ${key}`);
  }
  if (config.schemaVersion !== 1) fail('config_version', 'Unsupported or missing heroes.json schemaVersion');
  if (config.product !== 'squad-heroes') fail('config_product', 'product must be "squad-heroes"');
  if (config.profile !== PROFILE_ID) fail('config_profile', `profile must be ${PROFILE_ID} and cannot be changed in place`);
  if (!['de', 'en'].includes(config.language)) fail('config_language', 'language must be de or en');
  const models = config.modelDefaults;
  if (!models || typeof models !== 'object' || Array.isArray(models) ||
      Object.keys(models).sort().join(',') !== FLOWS.slice().sort().join(',')) {
    fail('model_defaults', 'modelDefaults must contain exactly reqeng, work and review');
  }
  for (const flow of FLOWS) {
    if (!isValidModelSpec(models[flow])) {
      fail('model_default', `modelDefaults.${flow} must be an explicit model ID or family:<prefix> ("auto" is not accepted)`);
    }
  }
  const branches = config.deploymentBranches;
  validateDeploymentBranches(branches);
  if (!/^[-A-Za-z0-9_.]+\/[-A-Za-z0-9_.]+$/u.test(config.repository ?? '')) {
    fail('repository', 'repository must use owner/name syntax');
  }
  if (!config.managed || config.managed !== 'squad-heroes') fail('managed', 'managed ownership marker is invalid');
  if (config.reviewBaseline !== undefined &&
      (typeof config.reviewBaseline !== 'string' || !/^[0-9a-f]{40,64}$/u.test(config.reviewBaseline))) {
    fail('review_baseline', 'reviewBaseline must be an immutable commit ID');
  }
  if (config.runners !== undefined) validateRunners(config.runners, { allowRetired: true });
  if (config.flowPreflight !== undefined) validateFlowPreflight(config.flowPreflight);
  if (config.defaultIssueLabels !== undefined) validateDefaultIssueLabels(config.defaultIssueLabels);
  if (config.badges !== undefined) {
    try {
      validateBadges(config.badges);
    } catch (error) {
      fail('badges', error.message);
    }
  }
  if (!config.recovery || typeof config.recovery.planVersion !== 'number') {
    fail('recovery', 'recovery.planVersion is required');
  }
  const recoveryKeys = Object.keys(config.recovery).sort().join(',');
  if (!['lastCompletedPlan,planVersion',
       'decisions,lastCompletedPlan,planVersion,targets',
       'lastCompletedPlan,planVersion,targets'].includes(recoveryKeys)) {
    fail('recovery', 'recovery contains unsupported keys');
  }
  for (const [target, checksum] of Object.entries(config.recovery.targets ?? {})) {
    if (!safeRelativePath(target) || !/^[0-9a-f]{64}$/u.test(checksum)) {
      fail('recovery', `invalid recovery baseline: ${target}`);
    }
  }
  for (const [name, extension] of Object.entries(config.extensions ?? {})) {
    if (name !== 'board-sync' || extension?.enabled !== true) {
      fail('extension', `Unsupported extension: ${name}`);
    }
    if (extension.schemaVersion !== BOARD_SYNC_SCHEMA_VERSION) {
      fail('extension', `board-sync extension schemaVersion must be ${BOARD_SYNC_SCHEMA_VERSION}`);
    }
    const keys = Object.keys(extension).sort().join(',');
    if (keys !== 'enabled,number,owner,schemaVersion') {
      fail('extension', 'board-sync extension must have the complete closed schema');
    }
    if (!/^[A-Za-z0-9_.-]+$/u.test(extension.owner ?? '') ||
        (!(
          Number.isInteger(extension.number) && extension.number > 0
        ) && !(allowProjectPlaceholder && extension.number === '{{PROJECT_NUMBER}}'))) {
      fail('extension', 'board-sync extension is incomplete');
    }
  }
  return config;
}

function validateRunnerLabels(labels, where) {
  if (!Array.isArray(labels) || labels.length < 1 || labels.length > MAX_RUNNER_LABELS) {
    fail('runners', `${where} must be an array of 1 to ${MAX_RUNNER_LABELS} runner labels`);
  }
  for (const label of labels) {
    if (typeof label !== 'string' || !RUNNER_LABEL.test(label)) {
      fail('runners', `${where} contains an invalid runner label: ${JSON.stringify(label)} (allowed: letters, digits, ".", "_", "-"; max. 100 characters)`);
    }
  }
  if (new Set(labels.map((label) => label.toLowerCase())).size !== labels.length) {
    fail('runners', `${where} contains duplicate runner labels`);
  }
}

export function validateRunners(runners, { allowRetired = false } = {}) {
  if (!runners || typeof runners !== 'object' || Array.isArray(runners)) {
    fail('runners', 'runners must be an object with optional "default" and "workflows" keys');
  }
  for (const key of Object.keys(runners)) {
    if (!['default', 'workflows'].includes(key)) fail('runners', `Unknown runners key: ${key}`);
  }
  if (runners.default !== undefined) validateRunnerLabels(runners.default, 'runners.default');
  if (runners.workflows !== undefined) {
    if (!runners.workflows || typeof runners.workflows !== 'object' || Array.isArray(runners.workflows)) {
      fail('runners', 'runners.workflows must map workflow names to runner label arrays');
    }
    for (const [workflow, labels] of Object.entries(runners.workflows)) {
      if (!RUNNER_WORKFLOWS.includes(workflow) && !(allowRetired && RETIRED_RUNNER_WORKFLOWS.includes(workflow))) {
        fail('runners', `Unknown workflow in runners.workflows: ${workflow} (known: ${RUNNER_WORKFLOWS.join(', ')})`);
      }
      validateRunnerLabels(labels, `runners.workflows.${workflow}`);
    }
  }
  return runners;
}

/** Optional flow preflight; absent or empty lists mean no project-specific expectations. */
export function validateFlowPreflight(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    fail('flow_preflight', 'flowPreflight must be an object');
  }
  for (const key of Object.keys(settings)) {
    if (!FLOW_PREFLIGHT_KEYS.includes(key)) fail('flow_preflight', `Unknown flowPreflight key: ${key}`);
  }
  for (const key of ['enabled', 'vscodeMultiline', 'copilotMouse']) {
    if (settings[key] !== undefined && typeof settings[key] !== 'boolean') fail('flow_preflight', `flowPreflight.${key} must be true or false`);
  }
  const list = (key, valid, hint) => {
    const values = settings[key];
    if (values === undefined) return;
    if (!Array.isArray(values) || values.length > MAX_PREFLIGHT_ENTRIES) {
      fail('flow_preflight', `flowPreflight.${key} must be an array of at most ${MAX_PREFLIGHT_ENTRIES} entries`);
    }
    for (const value of values) {
      if (!valid(value)) fail('flow_preflight', `flowPreflight.${key} contains an invalid entry: ${JSON.stringify(value)} (${hint})`);
    }
    if (new Set(values).size !== values.length) fail('flow_preflight', `flowPreflight.${key} contains duplicates`);
  };
  list('siblingRepositories', (value) => typeof value === 'string' && SIBLING_REPOSITORY.test(value),
    'directory name next to the main checkout, without slashes');
  list('expectedFiles', (value) => safeRelativePath(value), 'path relative to the main checkout, without ".."');
  return settings;
}

/** Additional default issue labels: up to 10 unique names; go:* and squad stay under Heroes control. */
export function validateDefaultIssueLabels(labels) {
  if (!Array.isArray(labels) || labels.length > MAX_DEFAULT_ISSUE_LABELS) {
    fail('default_issue_labels', `defaultIssueLabels must be an array of at most ${MAX_DEFAULT_ISSUE_LABELS} labels`);
  }
  for (const label of labels) {
    if (typeof label !== 'string' || !ISSUE_LABEL.test(label)) {
      fail('default_issue_labels', `defaultIssueLabels contains an invalid label: ${JSON.stringify(label)} (1-50 characters, no leading or trailing spaces, no comma, quote, backslash or control character)`);
    }
    if (/^go:/iu.test(label) || label.toLowerCase() === 'squad') {
      fail('default_issue_labels', `defaultIssueLabels must not contain ${label}: go:* and squad are managed by Heroes`);
    }
  }
  if (new Set(labels.map((label) => label.toLowerCase())).size !== labels.length) {
    fail('default_issue_labels', 'defaultIssueLabels contains duplicate labels');
  }
  return labels;
}

/** Labels of the issue form: the Heroes defaults first, then the project's additional labels. */
export function issueFormLabels(defaultIssueLabels = []) {
  return [...BUILT_IN_ISSUE_LABELS, ...defaultIssueLabels];
}

/** Labels for one workflow: per-workflow override, then default, then GitHub-hosted. */
export function runnerLabelsFor(runners, workflow) {
  return runners?.workflows?.[workflow] ?? runners?.default ?? [DEFAULT_RUNNER];
}

export function validateDeploymentBranches(branches) {
  if (!Array.isArray(branches) || branches.length < 1 || branches.length > 3) {
    fail('deployment_branches', 'deploymentBranches must contain one, two or three branches');
  }
  const normalized = branches.map((branch) => branch?.toLowerCase());
  if (new Set(normalized).size !== branches.length) fail('deployment_branch_duplicate', 'deployment branch names must be unique');
  for (const branch of branches) {
    if (typeof branch !== 'string' || !branch ||
        !/^[A-Za-z0-9][A-Za-z0-9._/-]*[A-Za-z0-9]$/u.test(branch) ||
        branch.includes('..') || branch.includes('//') || branch.endsWith('.lock') ||
        branch.includes('@{') || safeRelativePath(branch) === false) {
      fail('deployment_branch', `Invalid deployment branch: ${String(branch)}`);
    }
  }
  return branches;
}

export function buildHeroesConfig({
  repository,
  language,
  modelDefaults,
  branches,
  boardSync = false,
  board = {},
  reviewBaseline,
  runners,
  defaultIssueLabels,
  allowProjectPlaceholder = false,
}) {
  const config = {
    schemaVersion: 1,
    product: 'squad-heroes',
    profile: PROFILE_ID,
    deploymentBranches: branches,
    language,
    modelDefaults,
    repository,
    managed: 'squad-heroes',
    recovery: { planVersion: 1, lastCompletedPlan: null },
    extensions: boardSync ? {
      'board-sync': {
        schemaVersion: BOARD_SYNC_SCHEMA_VERSION,
        enabled: true,
        owner: board.owner,
        number: allowProjectPlaceholder && board.number === '{{PROJECT_NUMBER}}'
          ? '{{PROJECT_NUMBER}}'
          : Number(board.number),
      },
    } : {},
    ...(reviewBaseline ? { reviewBaseline } : {}),
    ...(runners ? { runners } : {}),
    ...(defaultIssueLabels?.length ? { defaultIssueLabels } : {}),
  };
  if (allowProjectPlaceholder && config.extensions['board-sync']) {
    return validateHeroesConfig(config, { allowProjectPlaceholder: true });
  }
  return validateHeroesConfig(config);
}

/** Runner settings without entries for retired workflows; undefined when nothing is left. */
export function withoutRetiredRunners(runners) {
  if (!runners?.workflows) return runners;
  const workflows = Object.fromEntries(Object.entries(runners.workflows)
    .filter(([workflow]) => !RETIRED_RUNNER_WORKFLOWS.includes(workflow)));
  const { workflows: _dropped, ...rest } = runners;
  const result = Object.keys(workflows).length ? { ...rest, workflows } : rest;
  return Object.keys(result).length ? result : undefined;
}
