import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  assertSquadCompatibility,
  assertProjectWriteAccess,
  assertReviewBaseline,
  configureBoardProject,
  configureDefaultBoardView,
  createBoardProject,
  inspectBoardProjectSchema,
  boardProjectUrl,
  enabledProjectWorkflows,
  schemaNeedsAdapt,
  linkBoardProject,
  setBoardSyncVariable,
  BOARD_SYNC_VARIABLE,
  PROJECT_OWNER_VARIABLE,
  PROJECT_NUMBER_VARIABLE,
  setProjectVariables,
  BOARD_SYNC_VALUE,
  preflightGithubAccess,
  resolveBoardProject,
  resolveProjectOwnerForCreate,
} from './preflight.mjs';
import {
  buildHeroesConfig,
  issueFormLabels,
  STATUS_OPTION_NAMES,
  STATUS_FIELD_NAME,
  PROFILE_ID,
  PROFILE_NAME,
  RUNNER_WORKFLOWS,
  withoutRetiredRunners,
  runnerLabelsFor,
  validateHeroesConfig,
  validateRunners,
  validateDefaultIssueLabels,
} from './config.mjs';
import {
  classifyOperation, assertPlanSafe, summarizePlan, recoveryBaselines, sha256,
  defaultPackageName, DEFAULT_PACKAGE_VERSION,
} from './plan.mjs';
import {
  assertObsoleteTarget,
  obsoleteWorkflowOperations,
  pruneEmptyParents,
  retiredFileOperations,
  legacyLayerLeftovers,
  LEGACY_LAYER_DIR,
} from './obsolete.mjs';
import { parseJsonFile, readUtf8, assertSafeTarget } from './io.mjs';
import { HeroesError, fail } from './errors.mjs';
import { resolveLanguage, translate, validateMessageCatalogs } from './messages.mjs';
import { validateManifest } from './manifest.mjs';
import { createHash } from 'node:crypto';
import { assertNotInterrupted, colorizeCyan, isInterrupted } from './terminal.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const VERSION = parseJsonFile(path.join(ROOT, 'package.json')).version;

const ADDED_TO_PROJECT_WORKFLOW = 'Item added to project';
const AUTO_ADD_WORKFLOW = /^auto-add to project\b/u;
const PROJECT_NUMBER_PLACEHOLDER = '{{PROJECT_NUMBER}}';

export function projectManualInstructions(language, { owner, title, active }) {
  return translate(language, 'github_project_manual_instructions', {
    owner,
    title,
    active,
  }).text;
}

function safeTechnicalError(language, error) {
  if (error instanceof HeroesError && error.details?.localized === true) {
    return error.message;
  }
  return translate(language, 'technical_error_summary', {
    category: error instanceof HeroesError ? error.code : translate(language, 'error_category_unexpected').text,
  }).text;
}

export const CONFLICT_POLICIES = Object.freeze(['merge', 'heroes', 'keep', 'cancel']);
export const POLICY_CHOICE = Object.freeze({ merge: 'merge', heroes: 'use', keep: 'keep', cancel: 'abort' });

export function parseInstallArguments(argv) {
  const options = {
    dryRun: false,
    verify: false,
    jsonPlan: false,
    planJsonPath: null,
    boardSync: false,
    boardSyncExplicit: false,
    boardSyncVariable: true,
    labels: true,
    board: {},
    createProject: false,
    createProjectApproved: false,
    adaptProject: false,
    projectTitle: null,
    repository: null,
    expectedAccount: null,
    profile: null,
    language: null,
    models: { reqeng: 'mai-code-2', work: 'claude-sonnet-5.5', review: 'gpt-6.1-terra' },
    explicitModels: {},
    branches: null,
    runners: null,
    defaultIssueLabels: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--json-plan') options.jsonPlan = true;
    else if (arg === '--plan-json') {
      options.planJsonPath = argv[++index];
      if (!options.planJsonPath) fail('argument', '--plan-json requires a file path');
    }
    else if (arg === '--verify') options.verify = true;
    else if (arg === '--enable-board-sync' || arg === '--board-sync') {
      options.boardSync = true;
      options.boardSyncExplicit = true;
    }
    else if (arg === '--disable-board-sync' || arg === '--no-board-sync') {
      options.boardSync = false;
      options.boardSyncExplicit = true;
    }
    else if (arg === '--board-sync-variable') options.boardSyncVariable = true;
    else if (arg === '--no-board-sync-variable') options.boardSyncVariable = false;
    else if (arg === '--labels') options.labels = true;
    else if (arg === '--no-labels') options.labels = false;
    else if (arg === '--project-owner') options.board.owner = argv[++index];
    else if (arg === '--project-number') options.board.number = argv[++index];
    else if (arg === '--create-project') {
      options.createProject = true;
      options.createProjectApproved = true;
    }
    else if (arg === '--project-title') options.projectTitle = argv[++index];
    else if (arg === '--adapt-project') {
      options.adaptProject = true;
      options.adaptProjectExplicit = true;
    }
    else if (arg === '--no-adapt-project') {
      options.adaptProject = false;
      options.adaptProjectExplicit = true;
    }
    else if (arg === '--yes' || arg === '-y' || arg === '--approve-apply') options.yes = true;
    else if (arg === '--conflict-policy') {
      options.conflictPolicy = argv[++index];
      if (!CONFLICT_POLICIES.includes(options.conflictPolicy)) {
        fail('argument', `--conflict-policy must be one of: ${CONFLICT_POLICIES.join(', ')}`);
      }
    }
    else if (arg === '--review-baseline') options.reviewBaseline = argv[++index];
    else if (arg === '--repository') options.repository = argv[++index];
    else if (arg === '--expected-github-account') options.expectedAccount = argv[++index];
    else if (arg === '--profile') options.profile = argv[++index];
    else if (arg === '--project-type') options.profile = argv[++index];
    else if (arg === '--language') options.language = argv[++index];
    else if (arg === '--target') options.target = argv[++index];
    else if (arg === '--deployment-branches') options.branchCount = Number(argv[++index]);
    else if (arg.match(/^--deployment-branch-[123]$/u)) {
      options.branches ??= [];
      options.branches[Number(arg.at(-1)) - 1] = argv[++index];
    }
    else if (arg === '--model-reqeng') {
      options.models.reqeng = argv[++index];
      options.explicitModels.reqeng = true;
    }
    else if (arg === '--model-work') {
      options.models.work = argv[++index];
      options.explicitModels.work = true;
    }
    else if (arg === '--model-review') {
      options.models.review = argv[++index];
      options.explicitModels.review = true;
    }
    else if (arg === '--runner') {
      options.runners ??= {};
      options.runners.default = parseRunnerLabels(argv[++index], '--runner');
    }
    else if (arg === '--runner-workflow') {
      const value = argv[++index] ?? '';
      const separator = value.indexOf('=');
      if (separator < 1) fail('argument', '--runner-workflow requires WORKFLOW=LABEL[,LABEL...]');
      options.runners ??= {};
      options.runners.workflows ??= {};
      options.runners.workflows[value.slice(0, separator)] = parseRunnerLabels(value.slice(separator + 1), '--runner-workflow');
    }
    else if (arg === '--default-issue-labels') options.defaultIssueLabels = parseIssueLabels(argv[++index]);
    else if (arg === '--no-default-issue-labels') options.defaultIssueLabels = [];
    else if (arg === '--decisions') options.decisionFile = argv[++index];
    else if (arg === '--help' || arg === '-h') options.help = true;
    else fail('argument', `Unknown argument: ${arg}`);
  }
  if (options.branchCount !== undefined && ![1, 2, 3].includes(options.branchCount)) {
    fail('branch_count', '--deployment-branches must be 1, 2 or 3');
  }
  if (options.branches && options.branchCount !== undefined && options.branches.length !== options.branchCount) {
    fail('branch_count', 'The branch count must match the number of branch values');
  }
  if (options.profile === PROFILE_NAME) options.profile = PROFILE_ID;
  if (options.runners) validateRunners(options.runners);
  if (options.defaultIssueLabels) validateDefaultIssueLabels(options.defaultIssueLabels);
  return options;
}

export function parseIssueLabels(value) {
  if (typeof value !== 'string' || !value.trim()) fail('argument', '--default-issue-labels requires comma-separated labels (use --no-default-issue-labels to remove them)');
  return value.split(',').map((label) => label.trim()).filter(Boolean);
}

export function parseRunnerLabels(value, flag = '--runner') {
  if (typeof value !== 'string' || !value.trim()) fail('argument', `${flag} requires comma-separated runner labels`);
  return value.split(',').map((label) => label.trim()).filter(Boolean);
}

/** Merges explicit runner choices over the stored ones; per-workflow overrides accumulate. */
export function mergeRunners(stored, explicit) {
  if (!explicit) return stored;
  const merged = {
    ...(explicit.default ?? stored?.default ? { default: explicit.default ?? stored.default } : {}),
  };
  const workflows = { ...(stored?.workflows ?? {}), ...(explicit.workflows ?? {}) };
  if (Object.keys(workflows).length > 0) merged.workflows = workflows;
  return merged;
}

const YAML_RESERVED_SCALARS = new Set(['y', 'n', 'yes', 'no', 'true', 'false', 'on', 'off', 'null']);

/** Renders runner labels as a `runs-on` value: one label as plain scalar, several as flow sequence. */
export function renderRunsOn(labels) {
  const scalars = labels.map((label) => (
    /^[A-Za-z][A-Za-z0-9._-]*$/u.test(label) && !YAML_RESERVED_SCALARS.has(label.toLowerCase())
      ? label
      : JSON.stringify(label)
  ));
  return scalars.length === 1 ? scalars[0] : `[${scalars.join(', ')}]`;
}

// Only exact `{{key}}` tokens are replaced, so GitHub `${{ expr }}` expressions stay untouched.
function render(source, values) {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{{${key}}}`, String(value)),
    source
  );
}

function runnerValues(runners) {
  return Object.fromEntries(RUNNER_WORKFLOWS.map((workflow) => [
    `runner:${workflow}`,
    renderRunsOn(runnerLabelsFor(runners, workflow)),
  ]));
}

const LAYER_MAX_BYTES = 65_536;

// A project layer (for example .github/PULL_REQUEST_TEMPLATE.custom.md) is project-owned; its content is
// rendered into the Heroes section right before the end marker, so the single file GitHub reads contains
// both and every apply reproduces it. A missing layer, an empty one or one holding only the leading
// HTML comment (installer guidance) adds nothing.
function withProjectLayer(repoRoot, rendered, entry) {
  if (!entry.layer) return rendered;
  const layerPath = assertSafeTarget(repoRoot, entry.layer);
  if (!lstatSync(layerPath, { throwIfNoEntry: false })) return rendered;
  const content = readUtf8(layerPath, { maxBytes: LAYER_MAX_BYTES })
    .replace(/^\uFEFF?\s*<!--[\s\S]*?-->[ \t]*(?:\r?\n)*/u, '')
    .replace(/\s+$/u, '');
  if (!content.trim()) return rendered;
  if (content.includes('squad-heroes:')) {
    fail('layer_markers', `${entry.layer} must not contain squad-heroes markers`);
  }
  const end = `<!-- squad-heroes:${entry.section}:end -->`;
  const at = rendered.lastIndexOf(end);
  if (at === -1) fail('section_marker', `Missing end marker for ${entry.section}`);
  return `${rendered.slice(0, at)}\n${content}\n${rendered.slice(at)}`;
}

function operationsFromCatalog(repoRoot, config, baselines = {}) {
  const catalog = parseJsonFile(path.join(ROOT, '.squad/heroes/companion-targets.json'));
  return catalog.targets.filter((entry) => !entry.extension || config.extensions?.[entry.extension]?.enabled).map((entry) => {
    const sourcePath = render(entry.source, { language: config.language });
    const source = readUtf8(path.join(ROOT, sourcePath));
    let target = render(entry.target, { language: config.language });
    let rendered = render(source, {
      product: 'squad-heroes',
      repository: config.repository,
      branches: JSON.stringify(config.deploymentBranches),
      integrationBranch: config.deploymentBranches[0],
      language: config.language,
      version: VERSION,
      reqengModel: config.modelDefaults.reqeng,
      workModel: config.modelDefaults.work,
      reviewModel: config.modelDefaults.review,
      projectOwner: config.extensions?.['board-sync']?.owner ?? '',
      projectNumber: config.extensions?.['board-sync']?.number ?? '',
      issueLabels: issueFormLabels(config.defaultIssueLabels).map((label) => `'${label}'`).join(', '),
      ...runnerValues(config.runners),
    });
    rendered = withProjectLayer(repoRoot, rendered, entry);
    assertNotInterrupted();
    if (rendered.includes('{{runner:')) {
      fail('catalog_render', `Unresolved runner placeholder in ${sourcePath}`);
    }
    if (target.includes('{{agent}}')) {
      fail('catalog_render', 'Unresolved agent placeholder in companion target catalog');
    }
    return {
      ...entry,
      target,
      rendered,
      owner: 'companion',
      baselineHash: baselines[target],
    };
  });
  assertNotInterrupted();
}

// Profile and charter sources are read from the installed payload (ROOT), never copied into
// the consumer; only the charter in the configured language is materialized.
function addProfileOperations(config, baselines = {}) {
  const profileRoot = '.squad/heroes/001';
  const profile = parseJsonFile(path.join(ROOT, profileRoot, 'profile.json'));
  const language = config.selectedLanguage ?? config.language;
  const operations = [];
  for (const agent of profile.agents) {
    assertNotInterrupted();
    const source = `${profileRoot}/agents/${agent.id}.${language}.md`;
    operations.push({
      id: `agent-${agent.id}`,
      target: `.squad/agents/${agent.id}/charter.md`,
      source,
      rendered: readUtf8(path.join(ROOT, source)),
      owner: 'companion',
      mode: 'managed-section',
      section: `charter:${agent.id}`,
      baselineHash: baselines[`.squad/agents/${agent.id}/charter.md`],
    });
    operations.push({
      id: `history-${agent.id}`,
      target: `.squad/agents/${agent.id}/history.md`,
      rendered: `${translate(config.language, 'history_installed').text}\n`,
      appendId: `<!-- squad-heroes:history:v${VERSION} -->`,
      owner: 'companion',
      mode: 'append-only',
    });
  }
  return operations;
}

const PR_TEMPLATE = '.github/PULL_REQUEST_TEMPLATE.md';

// GitHub picks one pull request template from the root, .github/ or docs/, matching the name
// case-insensitively. Heroes manages the uppercase file; any other spelling is a duplicate the
// project has to delete. The same file seen through a case-insensitive file system is skipped.
export function prTemplateDuplicates(repoRoot) {
  const managed = lstatSync(path.join(repoRoot, PR_TEMPLATE), { throwIfNoEntry: false });
  const found = [];
  for (const directory of ['', '.github', 'docs']) {
    let entries;
    try {
      entries = readdirSync(path.join(repoRoot, directory));
    } catch {
      continue;
    }
    for (const name of entries) {
      const relative = directory ? `${directory}/${name}` : name;
      if (relative === PR_TEMPLATE || !/^pull_request_template(?:\.md)?$/iu.test(name)) continue;
      const stat = lstatSync(path.join(repoRoot, relative));
      if (managed && stat.ino === managed.ino && stat.dev === managed.dev) continue;
      found.push(stat.isDirectory() ? `${relative}/` : relative);
    }
  }
  return found.sort();
}

export function prTemplateWarningLines(plan, language) {
  const duplicates = plan.prTemplateDuplicates ?? [];
  if (duplicates.length === 0) return [];
  return [translate(language, 'pr_template_duplicate', { managed: PR_TEMPLATE, paths: duplicates.join(', ') }).text];
}

export function buildInstallPlan(repoRoot, options = {}, injected = {}) {
  const terminal = injected.terminalSession;
  assertNotInterrupted(terminal);
  validateMessageCatalogs();
  const manifest = parseJsonFile(path.join(ROOT, '.squad/heroes/manifest.json'));
  validateManifest(ROOT, manifest);

  const configPath = path.join(repoRoot, '.squad/heroes.json');
  const stored = existsSync(configPath) ? parseJsonFile(configPath) : null;
  const existing = stored ? structuredClone(stored) : null;
  if (existing?.extensions?.['board-sync']) delete existing.extensions['board-sync'].secret;
  const accessRepository = options.repository ?? existing?.repository;
  if (!accessRepository) fail('repository_missing', '--repository owner/name is required for initial installation');
  const language = resolveLanguage(
    options.language,
    existing?.language,
    options.locale ?? process.env
  ).language;
  if (existing) validateHeroesConfig({ ...existing, language });
  assertSquadCompatibility(repoRoot, { language });
  const cachedAccess = injected.githubPreflight?.repository === accessRepository
    ? injected.githubPreflight
    : null;
  assertNotInterrupted(terminal);
  const access = cachedAccess ?? preflightGithubAccess(accessRepository, {
    ...injected,
    language,
    expectedAccount: options.expectedAccount ?? injected.expectedAccount,
  });
  let projectCreation = null;
  let projectState = null;
  let verifiedProject = null;
  let projectSchema = null;
  let projectAdapt = false;
  if (options.boardSync) {
    const existingBoard = existing?.extensions?.['board-sync'];
    // A planned create leaves the placeholder in options.board.number; a re-plan after
    // conflict resolution must still treat the Project as "not created yet".
    if (options.board.number === PROJECT_NUMBER_PLACEHOLDER) options.board.number = undefined;
    const configuredNumber = options.board.number ?? existingBoard?.number;
    if (
      (configuredNumber === undefined || configuredNumber === null || configuredNumber === '') &&
      (access.projects.length === 0 || options.createProject)
    ) {
      const terminal = injected.terminalSession;
      assertNotInterrupted(terminal);
      if (options.board.owner && options.board.owner !== access.owner) {
        fail('project_owner', `Project owner must be derived from repository ${accessRepository}: expected "${access.owner}".`);
      }
      if (!options.createProject || !options.projectTitle) {
        const manual = projectManualInstructions(language, {
          owner: access.owner,
          title: options.projectTitle ?? accessRepository.split('/')[1],
          active: access.account,
        });
        fail(
          'project_create_flags',
          'No GitHub Project exists. In CI pass both --create-project and --project-title; interactive users must select Companion or manual creation.\n\n' + manual
        );
      }
      const title = options.projectTitle;
      const manual = projectManualInstructions(language, {
        owner: access.owner,
        title,
        active: access.account,
      });
      let identity;
      try {
        identity = resolveProjectOwnerForCreate(accessRepository, title, {
          ...injected,
          language,
          authentication: access,
          account: access.account,
        });
        assertNotInterrupted(terminal);
      } catch (error) {
        if (isInterrupted(error)) throw error;
        throw new HeroesError(
          error instanceof HeroesError ? error.code : 'gh_project_create',
          `${safeTechnicalError(language, error)}\n\n${manual}`,
          {
            category: 'project_recovery',
            owner: access.owner,
            activeAccount: access.account,
          }
        );
      }
      options.board.owner = access.owner;
      options.board.number = PROJECT_NUMBER_PLACEHOLDER;
      projectCreation = {
        ...identity,
        approved: options.createProjectApproved === true,
      };
      projectState = 'PLANNED_CREATE';
    } else {
      const resolved = resolveBoardProject(accessRepository, options.board, {
        ...injected,
        language,
        account: access.account,
        configuredNumber,
        projectCatalog: access.projects,
      });
      verifiedProject = assertProjectWriteAccess(accessRepository, resolved, {
        ...injected,
        language,
        authentication: {
          account: access.account,
          scopes: access.projectScope ? ['project'] : [],
          projectScope: access.projectScope,
          scopeStatus: access.scopeStatus,
        },
        projectCatalog: access.projects,
      });
      projectSchema = inspectBoardProjectSchema(accessRepository, {
        ...resolved,
      }, {
        ...injected,
        language,
        account: access.account,
      });
      options.board = { ...resolved, number: verifiedProject.number };
      projectAdapt = schemaNeedsAdapt(projectSchema);
      if (projectAdapt && !options.adaptProject && !options.dryRun) {
        fail('project_adapt_required', translate(language, 'project_adapt_required', {
          number: verifiedProject.number,
          field: STATUS_FIELD_NAME,
          missing: describeSchemaChanges(projectSchema, language),
        }).text, { localized: true });
      }
      projectState = 'EXISTING_PROJECT';
    }
  }
  const reviewBaseline = assertReviewBaseline(
    repoRoot,
    options.reviewBaseline ?? existing?.reviewBaseline,
    injected
  );
  const selectedProfile = options.profile ?? existing?.profile;
  if (!selectedProfile) fail('profile_missing', 'Choose --project-type 001 or --profile 001 for non-interactive installation');
  if (existing && selectedProfile !== existing.profile) {
    fail('profile_change', 'The selected profile is immutable; uninstall/reinstall before changing profile.');
  }
  if (!options.branches && !existing?.deploymentBranches) {
    fail('branches_missing', 'Pass --deployment-branches and the matching --deployment-branch-N values');
  }
  const config = existing
    ? validateHeroesConfig({
        ...existing,
        language,
        modelDefaults: {
          ...existing.modelDefaults,
          ...Object.fromEntries(Object.keys(options.explicitModels ?? {}).map((flow) => [flow, options.models[flow]])),
        },
        deploymentBranches: options.branches ?? existing.deploymentBranches,
        runners: withoutRetiredRunners(mergeRunners(existing.runners, options.runners ?? undefined)),
        defaultIssueLabels: options.defaultIssueLabels
          ? (options.defaultIssueLabels.length ? options.defaultIssueLabels : undefined)
          : existing.defaultIssueLabels,
        extensions: options.boardSync
          ? buildHeroesConfig({
              repository: existing.repository,
              language,
              modelDefaults: existing.modelDefaults,
              branches: options.branches ?? existing.deploymentBranches,
              boardSync: true,
              board: options.board,
              allowProjectPlaceholder: Boolean(projectCreation),
            }).extensions
          : options.boardSyncExplicit ? {} : existing.extensions,
        ...(reviewBaseline ? { reviewBaseline } : {}),
      }, { allowProjectPlaceholder: Boolean(projectCreation) })
    : buildHeroesConfig({
        repository: options.repository,
        language,
        modelDefaults: options.models,
        branches: options.branches,
        boardSync: options.boardSync,
        board: options.board,
        reviewBaseline,
        runners: options.runners ?? undefined,
        defaultIssueLabels: options.defaultIssueLabels ?? undefined,
        allowProjectPlaceholder: Boolean(projectCreation),
      });
  const fileDecisions = options.decisionFile ? parseJsonFile(path.resolve(options.decisionFile)) : {};
  if (!fileDecisions || Array.isArray(fileDecisions) || typeof fileDecisions !== 'object') {
    fail('decisions', '--decisions must point to a JSON object keyed by target path');
  }
  const decisions = {
    ...fileDecisions,
    ...(options.decisions ?? {}),
  };
  const operations = [
    ...operationsFromCatalog(repoRoot, config, existing?.recovery?.targets),
    ...addProfileOperations(
      { ...config, selectedLanguage: language },
      existing?.recovery?.targets
    ),
  ];
  operations.push({
    id: 'heroes-state',
    target: '.squad/heroes.json',
    rendered: `${JSON.stringify(config, null, 2)}\n`,
    owner: 'companion',
    mode: 'whole-file',
  });
  operations.push({
    id: 'package-scripts',
    target: 'package.json',
    rendered: JSON.stringify({
      'start-reqeng': 'node scripts/start-reqeng.mjs',
      'start-work': 'node scripts/start-work.mjs',
      'start-review': 'node scripts/start-review.mjs',
      'badges': 'node scripts/update-badges.mjs',
      'badges:check': 'node scripts/update-badges.mjs --check',
      'versionbump': 'node scripts/versionbump.mjs',
      'check-release-label': 'node scripts/check-release-label.mjs',
    }, null, 2),
    owner: 'companion',
    mode: 'package-json',
    packageDefaults: { name: defaultPackageName(config.repository), version: DEFAULT_PACKAGE_VERSION },
  });
  if (config.extensions?.['board-sync']) {
    if (projectCreation) {
      operations.unshift({
        id: 'project-create',
        target: `github-project:${projectCreation.owner}/${projectCreation.title}`,
        rendered: '',
        owner: 'github',
        mode: 'external',
        externalAction: 'create-project',
        actionDetails: {
          state: 'PLANNED_CREATE',
          owner: projectCreation.owner,
          ownerType: projectCreation.ownerType,
          ownerId: projectCreation.ownerId,
          title: projectCreation.title,
          number: PROJECT_NUMBER_PLACEHOLDER,
          approval: projectCreation.approved ? 'explicit' : 'required',
        },
      });
    }
    operations.push(
      {
        id: 'project-schema',
        target: `github-project:${config.extensions['board-sync'].owner}/#${config.extensions['board-sync'].number}`,
        rendered: '',
        owner: 'github',
        mode: 'external',
        externalAction: 'configure-project-schema',
        actionDetails: {
          state: projectState,
          deferred: projectState === 'PLANNED_CREATE',
          owner: config.extensions['board-sync'].owner,
          number: projectCreation ? PROJECT_NUMBER_PLACEHOLDER : config.extensions['board-sync'].number,
          field: STATUS_FIELD_NAME,
          options: [...STATUS_OPTION_NAMES],
          approval: projectAdapt
            ? (options.adaptProject ? 'explicit' : 'required')
            : 'not-needed',
          ...(projectSchema ? { currentSchema: projectSchema } : {}),
        },
      },
      ...(projectCreation ? [{
        id: 'project-board-view',
        target: `github-project:${config.extensions['board-sync'].owner}/#${config.extensions['board-sync'].number}:board-view`,
        rendered: '',
        owner: 'github',
        mode: 'external',
        externalAction: 'configure-board-view',
        actionDetails: {
          state: projectState,
          deferred: projectState === 'PLANNED_CREATE',
          owner: config.extensions['board-sync'].owner,
          number: projectCreation ? PROJECT_NUMBER_PLACEHOLDER : config.extensions['board-sync'].number,
          field: STATUS_FIELD_NAME,
          layout: 'BOARD_LAYOUT',
          onlyForNewProject: true,
        },
      }] : []),
      {
        id: 'project-link',
        target: `github-project:${config.extensions['board-sync'].owner}/#${config.extensions['board-sync'].number}:repository`,
        rendered: '',
        owner: 'github',
        mode: 'external',
        externalAction: 'link-repository',
        actionDetails: {
          state: projectState,
          deferred: projectState === 'PLANNED_CREATE',
          owner: config.extensions['board-sync'].owner,
          number: projectCreation ? PROJECT_NUMBER_PLACEHOLDER : config.extensions['board-sync'].number,
          repository: config.repository,
        },
      }
    );
    if (options.boardSyncVariable !== false) {
      operations.push({
        id: 'board-sync-variable',
        target: `github-variable:${config.repository}/${BOARD_SYNC_VARIABLE}`,
        rendered: '',
        owner: 'github',
        mode: 'external',
        externalAction: 'set-repository-variable',
        actionDetails: {
          state: projectState,
          deferred: projectState === 'PLANNED_CREATE',
          repository: config.repository,
          name: BOARD_SYNC_VARIABLE,
          value: BOARD_SYNC_VALUE,
        },
      }, {
        id: 'project-variables',
        target: `github-variable:${config.repository}/${PROJECT_OWNER_VARIABLE},${PROJECT_NUMBER_VARIABLE}`,
        rendered: '',
        owner: 'github',
        mode: 'external',
        externalAction: 'set-project-variables',
        actionDetails: {
          state: projectState,
          deferred: projectState === 'PLANNED_CREATE',
          repository: config.repository,
          owner: config.extensions['board-sync'].owner,
          number: projectCreation ? PROJECT_NUMBER_PLACEHOLDER : config.extensions['board-sync'].number,
        },
      });
    }
  }
  const planned = [
    ...operations.map((entry) => classifyOperation(repoRoot, entry, decisions)),
    ...obsoleteWorkflowOperations(repoRoot, ROOT, {
      choice: options.conflictChoice ?? POLICY_CHOICE[options.conflictPolicy],
      decisions,
    }),
    ...retiredFileOperations(repoRoot, ROOT),
  ];
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(summarizePlan(planned.filter((entry) => entry.mode !== 'external'))))
    .digest('hex');
  const completed = {
    ...config,
    recovery: {
      planVersion: 1,
      lastCompletedPlan: fingerprint,
      targets: recoveryBaselines(planned),
      decisions,
    },
  };
  const stateOperation = planned.find((entry) => entry.target === '.squad/heroes.json');
  if (stateOperation) {
    stateOperation.content = `${JSON.stringify(completed, null, 2)}\n`;
    // Refresh stale baselines even when no other setting changed; the plan fingerprint alone
    // does not justify a write, so an identical rerun stays a no-op.
    if (stateOperation.action === 'noop' &&
        JSON.stringify(existing?.recovery?.targets ?? {}) !== JSON.stringify(completed.recovery.targets)) {
      stateOperation.action = 'update';
    }
  }
  assertPlanSafe(planned);
  return {
    config: completed,
    operations: planned,
    conflicts: planned.filter((item) => item.action === 'conflict'),
    projectCreate: projectCreation ? { ...projectCreation } : null,
    projectState,
    verifiedProject,
    projectSchema,
    projectAdapt: projectAdapt && options.adaptProject === true,
    projectAdaptRequired: projectAdapt,
    prTemplateDuplicates: prTemplateDuplicates(repoRoot),
    legacyLayerFiles: legacyLayerLeftovers(repoRoot, planned),
  };
}

export function applyPlan(
  repoRoot,
  plan,
  { dryRun = false, verify = false, expectedAccount } = {},
  injected = {}
) {
  const terminal = injected.terminalSession;
  assertNotInterrupted(terminal);
  const conflicts = plan.conflicts;
  if (conflicts.length) {
    const targets = conflicts.map(({ target }) => `  - ${target}`).join('\n');
    fail(
      'conflicts',
      translate(plan.config.language, 'conflicts_apply', {
        count: conflicts.length,
        targets,
      }).text
    );
  }
  if (verify || dryRun) return { changed: 0, removed: [], plan: summarizePlan(plan.operations) };
  if (plan.projectCreate && plan.projectCreate.approved !== true) {
    fail('project_create_approval', 'Project creation is visible and irreversible-ish. Review and explicitly approve the rendered plan before apply.');
  }
  if (plan.projectAdaptRequired && plan.projectAdapt !== true) {
    fail('project_adapt_required', translate(plan.config.language, 'project_adapt_required', {
      number: plan.config.extensions['board-sync'].number,
      field: STATUS_FIELD_NAME,
      missing: plan.projectSchema ? describeSchemaChanges(plan.projectSchema, plan.config.language) : '',
    }).text, { localized: true });
  }
  assertSquadCompatibility(repoRoot, { language: plan.config.language });
  const access = plan.config.repository
    ? preflightGithubAccess(plan.config.repository, {
        ...injected,
        language: plan.config.language,
        expectedAccount: expectedAccount ?? injected.expectedAccount,
      })
    : null;
  const externalBoard = { ...plan.config.extensions?.['board-sync'] };
  if (plan.projectCreate) {
    let phase = plan.config.language === 'de' ? 'Erstellung' : 'creation';
    let projectEstablished = false;
    try {
      const created = createBoardProject(plan.config.repository, plan.projectCreate, {
        ...injected,
        language: plan.config.language,
        authentication: access,
        account: access.account,
      });
      assertNotInterrupted(terminal);
      projectEstablished = true;
      phase = plan.config.language === 'de' ? 'Schreibzugriffprüfung' : 'write-access verification';
      const verified = assertProjectWriteAccess(plan.config.repository, created, {
        ...injected,
        language: plan.config.language,
        expectedAccount: expectedAccount ?? injected.expectedAccount,
        authentication: access,
      });
      assertNotInterrupted(terminal);
      plan.projectState = 'APPLY_CREATE';
      externalBoard.number = verified.number;
      externalBoard.owner = verified.owner;
      const resolvedState = structuredClone(plan.config);
      resolvedState.extensions['board-sync'].number = verified.number;
      validateHeroesConfig(resolvedState);
      for (const operation of plan.operations) {
        if (operation.mode === 'external') {
          operation.actionDetails.number = verified.number;
          operation.actionDetails.state = 'APPLY_CREATE';
          operation.actionDetails.deferred = false;
          continue;
        }
        operation.content = operation.target === '.squad/heroes.json'
          ? ''
          : operation.content.replaceAll(PROJECT_NUMBER_PLACEHOLDER, String(verified.number));
      }
      resolvedState.recovery.lastCompletedPlan = createHash('sha256')
        .update(JSON.stringify(summarizePlan(plan.operations.filter((entry) => entry.mode !== 'external'))))
        .digest('hex');
      resolvedState.recovery.targets = recoveryBaselines(plan.operations);
      validateHeroesConfig(resolvedState);
      const stateOperation = plan.operations.find((entry) => entry.id === 'heroes-state');
      stateOperation.content = `${JSON.stringify(resolvedState, null, 2)}\n`;
      phase = plan.config.language === 'de' ? 'Schema-Konfiguration' : 'schema configuration';
      configureBoardProject(plan.config.repository, externalBoard, {
        ...injected,
        language: plan.config.language,
        account: access.account,
      });
      assertNotInterrupted(terminal);
      if (created.created !== false) {
        phase = plan.config.language === 'de' ? 'Standard-Board-Ansicht' : 'default Board view';
        configureDefaultBoardView(plan.config.repository, verified, {
          ...injected,
          language: plan.config.language,
          account: access.account,
        });
        assertNotInterrupted(terminal);
      }
      phase = plan.config.language === 'de' ? 'Repository-Verknüpfung' : 'repository linking';
      linkBoardProject(plan.config.repository, verified, {
        ...injected,
        language: plan.config.language,
        account: access.account,
      });
      assertNotInterrupted(terminal);
    } catch (error) {
      if (isInterrupted(error)) throw error;
      const manual = projectManualInstructions(plan.config.language, {
        owner: plan.projectCreate.owner,
        title: plan.projectCreate.title,
        active: access.account,
      });
      const recovery = translate(plan.config.language, 'github_project_apply_failed', {
        phase,
        owner: plan.projectCreate.owner,
      }).text;
      const includeManualCreate = !projectEstablished &&
        error?.details?.existingProject !== true;
      throw new HeroesError(
        error instanceof HeroesError ? error.code : 'gh_project_apply_failed',
        `${safeTechnicalError(plan.config.language, error)}\n\n${recovery}${includeManualCreate ? `\n\n${manual}` : ''}`,
        {
          category: 'project_recovery',
          owner: plan.projectCreate.owner,
          activeAccount: access.account,
          phase,
        }
      );
    }
  } else if (plan.config.extensions?.['board-sync']) {
    const verified = assertProjectWriteAccess(plan.config.repository, externalBoard, {
      ...injected,
      language: plan.config.language,
      expectedAccount: expectedAccount ?? injected.expectedAccount,
    });
    assertNotInterrupted(terminal);
    configureBoardProject(plan.config.repository, verified, {
      ...injected,
      language: plan.config.language,
      account: access?.account,
    });
    assertNotInterrupted(terminal);
    const projectIdentity = injected.projectIdentity ?? { ...verified, id: verified.id };
    if (projectIdentity.id) {
      linkBoardProject(plan.config.repository, projectIdentity, {
        ...injected,
        language: plan.config.language,
        account: access?.account,
      });
      assertNotInterrupted(terminal);
    }
  }
  if (plan.operations.some(({ id }) => id === 'board-sync-variable')) {
    setBoardSyncVariable(plan.config.repository, { ...injected, language: plan.config.language });
    assertNotInterrupted(terminal);
  }
  let projectVariables = null;
  if (plan.operations.some(({ id }) => id === 'project-variables')) {
    projectVariables = setProjectVariables(plan.config.repository, externalBoard, { ...injected, language: plan.config.language });
    assertNotInterrupted(terminal);
  }
  let changed = 0;
  const removed = [];
  for (const operation of [...plan.operations.filter(({ id }) => id !== 'heroes-state'),
                           ...plan.operations.filter(({ id }) => id === 'heroes-state')]) {
    if (operation.action === 'noop' || operation.mode === 'external') continue;
    assertNotInterrupted(terminal);
    const target = assertSafeTarget(repoRoot, operation.target);
    if (operation.action === 'remove') {
      assertObsoleteTarget(ROOT, operation.target);
      const current = lstatSync(target, { throwIfNoEntry: false });
      if (!current) continue;
      if (!current.isFile() || sha256(readUtf8(target)) !== sha256(operation.before)) {
        fail('obsolete_changed', `Obsolete file changed since the plan was built: ${operation.target}`);
      }
      unlinkSync(target);
      if (operation.obsolete.kind === 'retired') pruneEmptyParents(repoRoot, operation.target);
      removed.push({ target: operation.target, state: operation.obsolete.state, kind: operation.obsolete.kind });
      changed += 1;
      continue;
    }
    mkdirSync(path.dirname(target), { recursive: true });
    const staging = `${target}.squad-heroes-staging`;
    writeFileSync(staging, operation.content, { encoding: 'utf8', mode: 0o600 });
    assertNotInterrupted(terminal);
    renameSync(staging, target);
    assertNotInterrupted(terminal);
    changed += 1;
  }
  return { changed, removed, projectVariables, plan: summarizePlan(plan.operations) };
}

function operationReason(operation, language) {
  if (operation.mode === 'managed-section' && operation.action === 'conflict') {
    return translate(language, operation.recommendation === 'merge'
      ? 'plan_merge_managed'
      : 'plan_review_file').text;
  }
  if (operation.mode === 'package-json') return translate(language, 'plan_merge_package').text;
  if (operation.action === 'append') return translate(language, 'plan_append_history').text;
  if (operation.action === 'update') return translate(language, 'plan_update_review').text;
  return translate(language, operation.action === 'merge'
    ? 'plan_preserve_local'
    : 'plan_review_file').text;
}

const normalizeName = (name) => String(name).trim().replace(/\s+/gu, ' ').toLowerCase();

const BUILTIN_PROJECT_WORKFLOWS = Object.freeze([
  'Item closed', 'Item reopened', 'Pull request merged',
  'Code review approved', 'Code changes requested', 'Auto-close issue',
]);

// Numbered checklist of manual follow-ups; empty when nothing is left to do.
export function manualTodo(plan, language, { preview = false, lookupUrl = !preview, color = false, ...options } = {}) {
  const board = plan.config.extensions?.['board-sync'];
  if (!board) return '';
  const state = plan.operations.find(({ id }) => id === 'heroes-state');
  let stored;
  try {
    stored = JSON.parse(state?.content ?? '{}')?.extensions?.['board-sync'];
  } catch {
    stored = undefined;
  }
  const owner = stored?.owner ?? board.owner;
  const number = Number(stored?.number ?? board.number);
  const known = Number.isInteger(number) && number > 0;
  const url = known && lookupUrl ? boardProjectUrl(plan.config.repository, number, options) : null;
  const schema = plan.operations.find(({ id }) => id === 'project-schema')?.actionDetails?.currentSchema;
  const items = [];
  const enabled = known ? enabledProjectWorkflows(plan.config.repository, number, options) : null;
  const pending = enabled
    ? BUILTIN_PROJECT_WORKFLOWS.filter((name) => enabled.some((entry) => normalizeName(entry) === normalizeName(name)))
    : [...BUILTIN_PROJECT_WORKFLOWS];
  if (pending.length) {
    items.push([
      translate(language, 'todo_disable_workflows').text,
      ...pending.map((name) => `   - ${name}`),
    ]);
  }
  // The workflow's target value (Set: Status -> Backlog) is neither readable nor settable via API.
  const addedDisabled = enabled && !enabled.some((entry) => normalizeName(entry) === normalizeName(ADDED_TO_PROJECT_WORKFLOW));
  items.push([translate(language, addedDisabled ? 'todo_added_workflow_enable' : 'todo_added_workflow').text]);
  // Heroes never adds issues to the Project itself; the repository filter of Auto-add is not readable via API.
  const autoAdd = enabled?.some((entry) => AUTO_ADD_WORKFLOW.test(normalizeName(entry)));
  items.push([translate(language, autoAdd ? 'todo_auto_add_check' : 'todo_auto_add_enable', {
    repository: plan.config.repository,
  }).text]);
  // Hidden board columns are not exposed by the GitHub API, so this stays manual.
  items.push([translate(language, 'todo_hide_columns').text]);
  const duplicates = (schema?.duplicateOptions ?? []).flatMap((group) => {
    const kept = group.filter((name) => !STATUS_OPTION_NAMES.includes(name));
    return kept.length === group.length ? kept.slice(1) : kept;
  });
  if (duplicates.length) {
    items.push([
      translate(language, 'todo_delete_duplicates', { names: duplicates.map((name) => `"${name}"`).join(', ') }).text,
    ]);
  }
  for (const { name, count } of schema?.inUseOptions ?? []) {
    items.push([translate(language, count === null ? 'todo_in_use_unknown' : 'todo_in_use', { name, count }).text]);
  }
  items.unshift([known
    ? translate(language, url ? 'todo_open_project' : 'todo_open_project_plain', { url, owner, number }).text
    : translate(language, 'todo_open_project_new', { owner }).text]);
  const heading = translate(language, preview ? 'todo_heading_preview' : 'todo_heading').text;
  const lines = [
    color ? colorizeCyan(heading, options) : heading,
    ...items.flatMap((item, index) => [`${index + 1}. ${item[0]}`, ...item.slice(1).map((line) => line.startsWith('   ') ? line : `   ${line}`)]),
  ];
  return lines.join('\n');
}

export function describeSchemaChanges(schema, language) {
  if (!schema.fieldExists) {
    return translate(language, 'project_change_field', {
      field: STATUS_FIELD_NAME,
      options: STATUS_OPTION_NAMES.join(', '),
    }).text;
  }
  return [
    ...(schema.renameOptions ?? []).map(({ from, to }) =>
      translate(language, 'project_change_rename', { from, to }).text),
    ...schema.missingOptions.map((name) => translate(language, 'project_change_add', { name }).text),
    ...(schema.removeOptions ?? []).map((name) => translate(language, 'project_change_remove', { name }).text),
    ...(schema.reorderOptions?.length
      ? [translate(language, 'project_change_reorder', { order: schema.reorderOptions.join(', ') }).text]
      : []),
  ].join('; ');
}

function projectActionText(operation, language) {
  const details = operation.actionDetails ?? {};
  if (operation.externalAction === 'create-project') {
    return translate(language, 'plan_project_create', { title: details.title }).text;
  }
  if (operation.externalAction === 'configure-project-schema') {
    const project = details.state === 'EXISTING_PROJECT'
      ? `${translate(language, 'github_project').text} #${details.number}`
      : translate(language, 'plan_project_after_create').text;
    const schema = details.currentSchema;
    const lines = [translate(language, 'plan_project_schema', { field: details.field, project }).text];
    if (schema && schemaNeedsAdapt(schema)) {
      lines.push(translate(language, 'plan_project_adapt', {
        changes: describeSchemaChanges(schema, language),
      }).text);
    }
    for (const { name, count } of schema?.inUseOptions ?? []) {
      lines.push(translate(language, count === null ? 'plan_project_in_use_unknown' : 'plan_project_in_use', { name, count }).text);
    }
    if (schema?.duplicateOptions?.length) {
      lines.push(translate(language, 'plan_project_duplicates', {
        names: schema.duplicateOptions.map((group) => group.join(' / ')).join('; '),
      }).text);
    }
    return lines.join('\n');
  }
  if (operation.externalAction === 'link-repository') {
    const project = details.state === 'EXISTING_PROJECT'
      ? `${translate(language, 'github_project').text} #${details.number}`
      : translate(language, 'plan_project_after_create').text;
    return translate(language, 'plan_project_link', {
      repository: details.repository,
      project,
    }).text;
  }
  if (operation.externalAction === 'configure-board-view') {
    return translate(language, 'plan_project_board_view_new', {
      field: details.field,
    }).text;
  }
  if (operation.externalAction === 'set-project-variables') {
    return translate(language, 'plan_project_variables', {
      owner: details.owner,
      number: details.state === 'PLANNED_CREATE' ? translate(language, 'plan_project_variables_new').text : details.number,
      repository: details.repository,
    }).text;
  }
  if (operation.externalAction === 'set-repository-variable') {
    return translate(language, 'plan_board_variable', { name: details.name, value: details.value, repository: details.repository }).text;
  }
  return translate(language, 'plan_project_existing').text;
}

function boundedPaths(operations, limit = 3) {
  const representatives = [
    /^scripts\/start-work\.mjs$/u,
    /^\.github\/workflows\/heroes-ci\.yml$/u,
    /^\.github\/prompts\/startwork\.prompt\.md$/u,
    /^\.squad\/agents\/tony\/charter\.md$/u,
    /^\.squad\/team\.md$/u,
    /^\.squad\/routing\.md$/u,
  ];
  const selected = [];
  for (const pattern of representatives) {
    const operation = operations.find((item) => pattern.test(item.target));
    if (operation && !selected.includes(operation)) selected.push(operation);
  }
  for (const operation of operations) {
    if (selected.length >= limit) break;
    if (!selected.includes(operation)) selected.push(operation);
  }
  return selected.slice(0, limit).map((operation) => operation.target);
}

function obsoleteState(language, state) {
  return translate(language, state === 'modified' ? 'obsolete_state_modified' : 'obsolete_state_stock').text;
}

function obsoletePlanLines(plan, language, dryRun) {
  const all = plan.operations.filter(({ mode }) => mode === 'remove-obsolete');
  return [
    ...workflowPlanLines(all.filter(({ obsolete }) => obsolete.kind !== 'retired'), language, dryRun),
    ...retiredPlanLines(all.filter(({ obsolete }) => obsolete.kind === 'retired'), language, dryRun),
  ];
}

function retiredPlanLines(retired, language, dryRun) {
  if (retired.length === 0) return [];
  const remove = retired.filter(({ action }) => action === 'remove');
  return [
    translate(language, dryRun ? 'plan_retired_heading_dry' : 'plan_retired_heading', {
      remove: remove.length,
      keep: retired.length - remove.length,
    }).text,
    ...retired.map(({ action, target, obsolete }) => {
      if (action === 'remove') return translate(language, 'plan_retired_remove', { target }).text;
      if (obsolete.hint === 'layer-config') return translate(language, 'plan_retired_layer_config', { target }).text;
      return obsolete.moveTo
        ? translate(language, 'plan_retired_move', { target, moveTo: obsolete.moveTo }).text
        : translate(language, 'plan_retired_keep', { target }).text;
    }),
  ];
}

function workflowPlanLines(obsolete, language, dryRun) {
  if (obsolete.length === 0) return [];
  const remove = obsolete.filter(({ action }) => action === 'remove');
  const keep = obsolete.length - remove.length;
  return [
    translate(language, dryRun ? 'plan_obsolete_heading_dry' : 'plan_obsolete_heading', {
      remove: remove.length,
      keep,
    }).text,
    ...obsolete.map((operation) => operation.action === 'remove'
      ? translate(language, 'plan_obsolete_remove', {
          target: operation.target,
          state: obsoleteState(language, operation.obsolete.state),
        }).text
      : translate(language, 'plan_obsolete_keep', {
          target: operation.target,
          reason: translate(language, `obsolete_keep_${operation.obsolete.retained}`).text,
        }).text),
  ];
}

export function removedWorkflowLines(removed, language) {
  return removed.map(({ target, state, kind }) => kind === 'retired'
    ? translate(language, 'retired_removed', { target }).text
    : translate(language, 'obsolete_removed', {
        target,
        state: obsoleteState(language, state),
      }).text);
}

export function machinePlan(plan) {
  return summarizePlan(plan.operations);
}

export function printPlan(plan, language = 'en', { dryRun = false } = {}) {
  const heading = translate(language, 'plan_heading').text;
  const scope = translate(language, 'companion_plan_scope').text;
  const additions = plan.operations.filter(({ action, mode }) =>
    action === 'create' && mode !== 'external');
  const existing = plan.operations.filter(({ action, mode }) =>
    mode !== 'external' && ['merge', 'update', 'append', 'conflict'].includes(action));
  const unchanged = plan.operations.filter(({ action, mode }) =>
    mode !== 'external' && mode !== 'remove-obsolete' && action === 'noop');
  const project = plan.operations.filter(({ mode }) => mode === 'external');
  const representatives = boundedPaths([...additions, ...existing]);
  const lines = [
    translate(language, 'plan_compact', {
      add: additions.length,
      merge: existing.length,
      unchanged: unchanged.length,
      project: project.length,
      conflicts: plan.conflicts.length,
      projectState: plan.projectState ?? translate(language, 'project_state_off').text,
    }).text,
  ];
  if (representatives.length) {
    lines.push(translate(language, 'plan_examples', {
      paths: representatives.join(', '),
    }).text);
  }
  const seedUpdates = plan.operations.filter(({ seedUpdate }) => seedUpdate).map(({ target }) => target);
  if (seedUpdates.length) {
    lines.push(translate(language, 'plan_seed_update', { paths: seedUpdates.join(', ') }).text);
  }
  lines.push(...obsoletePlanLines(plan, language, dryRun));
  if (plan.legacyLayerFiles?.length) {
    lines.push(translate(language, 'plan_legacy_layer_dir', {
      directory: `${LEGACY_LAYER_DIR}/`,
      paths: plan.legacyLayerFiles.join(', '),
    }).text);
  }
  lines.push(...prTemplateWarningLines(plan, language));
  if (dryRun) {
    lines.push(translate(language, 'plan_dry_run_short', {
      add: additions.length,
      merge: existing.length,
      unchanged: unchanged.length,
      project: project.length,
      conflicts: plan.conflicts.length,
    }).text);
  }
  const board = plan.config.extensions?.['board-sync'];
  if (board) {
    for (const operation of project) lines.push(projectActionText(operation, language));
    lines.push(translate(language, 'plan_manual_steps_follow').text);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
  if (board && dryRun) {
    const todo = manualTodo(plan, language, {
      preview: true,
      color: true,
      stream: process.stdout,
    });
    if (todo) process.stdout.write(`\n${todo}\n\n`);
  }
}
