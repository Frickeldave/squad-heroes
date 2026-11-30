import { fail } from './errors.mjs';
import { safeRelativePath } from './io.mjs';

export const PROFILE_ID = '001';
export const PROFILE_NAME = '001 Typescript developer project';
export const LEGACY_PROFILE_ID = 'typescript-development';
export const AGENTS = Object.freeze([
  ['tony', 'Lead Architekt', 'Lead Architect'],
  ['pepper', 'Requirement Engineer', 'Requirement Engineer'],
  ['bruce', 'Backend Engineer', 'Backend Engineer'],
  ['clint', 'Tester', 'Tester'],
  ['maria', 'Dokumentation', 'Documentation'],
  ['natasha', 'Frontend Engineer', 'Frontend Engineer'],
  ['nick', 'DevOps Specialist', 'DevOps Specialist'],
]);
export const BOARD_SYNC_SCHEMA_VERSION = 4;
export const STATUS_FIELD_NAME = 'Status';
export const STATUS_OPTIONS = Object.freeze({
  backlog: 'Backlog',
  needsResearch: 'Needs research',
  readyToImplement: 'Ready to Implement',
  inProgress: 'In Progress',
  inReview: 'In Review',
  blocked: 'Blocked',
  done: 'Done',
});
export const STATUS_OPTION_NAMES = Object.freeze(Object.values(STATUS_OPTIONS));
export const FLOWS = Object.freeze(['reqeng', 'work', 'review']);
const ALLOWED_TOP_LEVEL = new Set([
  'schemaVersion', 'product', 'profile', 'deploymentBranches', 'language', 'modelDefaults',
  'repository', 'managed', 'recovery', 'extensions', 'reviewBaseline',
]);

export function migrateHeroesConfig(config) {
  if (config?.profile !== LEGACY_PROFILE_ID) return config;
  return { ...config, profile: PROFILE_ID };
}

const LEGACY_BOARD_SYNC_KEYS = Object.freeze(['secret', 'statusField', 'statusMap', 'statusOptions']);
const BOARD_SYNC_KEYS = Object.freeze(['enabled', 'number', 'owner', 'schemaVersion']);

// Upgrades the installer's own earlier board-sync output (schema 1-3) to the
// current shape. Anything else (unknown keys, bad shape, newer schema) is left
// untouched so validateHeroesConfig still fails closed.
export function migrateBoardSyncExtension(config) {
  const extension = config?.extensions?.['board-sync'];
  if (!extension || typeof extension !== 'object' || Array.isArray(extension)) return { config, migration: null };
  const dropped = LEGACY_BOARD_SYNC_KEYS.filter((key) => Object.hasOwn(extension, key));
  const legacyVersion = Number.isInteger(extension.schemaVersion) &&
    extension.schemaVersion >= 1 && extension.schemaVersion < BOARD_SYNC_SCHEMA_VERSION;
  if (!dropped.length && !legacyVersion) return { config, migration: null };
  const unknown = Object.keys(extension).some((key) =>
    !BOARD_SYNC_KEYS.includes(key) && !LEGACY_BOARD_SYNC_KEYS.includes(key));
  if (unknown || extension.enabled !== true || !Number.isInteger(extension.schemaVersion) ||
      extension.schemaVersion > BOARD_SYNC_SCHEMA_VERSION) {
    return { config, migration: null };
  }
  const migrated = {
    enabled: true,
    number: extension.number,
    owner: extension.owner,
    schemaVersion: BOARD_SYNC_SCHEMA_VERSION,
  };
  return {
    config: { ...config, extensions: { ...config.extensions, 'board-sync': migrated } },
    migration: { from: extension.schemaVersion, to: BOARD_SYNC_SCHEMA_VERSION, dropped },
  };
}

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
    if (typeof models[flow] !== 'string' || !models[flow].trim() || models[flow] === 'auto') {
      fail('model_default', `modelDefaults.${flow} must be a non-empty explicit model ID`);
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
    if (Object.hasOwn(extension, 'statusMap')) {
      fail('extension_status_map_removed', 'board-sync statusMap (label-to-status mapping) is no longer supported: the Project board status is leading and labels never drive status. Remove extensions.board-sync from .squad/heroes.json (or disable it) and re-run the installer to configure statusOptions.');
    }
    if (Object.hasOwn(extension, 'statusOptions')) {
      fail('extension_status_options_removed', 'board-sync statusOptions is no longer configurable: the seven status option names are fixed by the installer. Remove extensions.board-sync from .squad/heroes.json and re-run the installer.');
    }
    if (Object.hasOwn(extension, 'statusField')) {
      fail('extension_status_field_removed', 'board-sync statusField is no longer configurable: the Project status field is always named "Status". Remove extensions.board-sync from .squad/heroes.json and re-run the installer.');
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
  allowProjectPlaceholder = false,
}) {
  if (boardSync && Object.hasOwn(board, 'statusMap')) {
    fail('extension_status_map_removed', 'statusMap is no longer supported; the status labels are not configurable.');
  }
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
  };
  if (allowProjectPlaceholder && config.extensions['board-sync']) {
    return validateHeroesConfig(config, { allowProjectPlaceholder: true });
  }
  return validateHeroesConfig(config);
}
