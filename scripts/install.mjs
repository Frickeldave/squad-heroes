#!/usr/bin/env node
import { resolve } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  applyPlan,
  buildInstallPlan,
  machinePlan,
  parseInstallArguments,
  parseRunnerLabels,
  printPlan,
  projectManualInstructions,
  manualTodo,
  describeSchemaChanges,
  POLICY_CHOICE,
  prTemplateWarningLines,
  removedWorkflowLines,
} from '../src/installer.mjs';
import { HeroesError, INCOMPATIBLE_SQUAD_EXIT } from '../src/errors.mjs';
import {
  assertGithubAuthentication,
  assertStartupChecks,
  ensureRepositoryLabels,
  assertReviewBaseline,
  discoverModels,
  resolveModelFamilies,
  detectBoardProjects,
  inspectBoardProjectSchema,
  schemaNeedsAdapt,
  pinGithubHost,
  preflightGithubAccess,
  resolveBoardProject,
} from '../src/preflight.mjs';
import { resolveLanguage, translate } from '../src/messages.mjs';
import {
  DEFAULT_RUNNER, PROFILE_ID, PROFILE_NAME, RUNNER_WORKFLOWS, validateRunners,
} from '../src/config.mjs';
import { emitKeypressEvents } from 'node:readline';
import {
  TerminalSession,
  activeTerminalSession,
  assertNotInterrupted,
  closeTerminalSession,
  createTerminalSession,
  interruptedMessage,
  isInterrupted,
  question,
  showInstallerWelcome,
  showInstallerSection,
} from '../src/terminal.mjs';

function existingOptions(target) {
  const configPath = resolve(target ?? process.cwd(), '.squad/heroes.json');
  if (!existsSync(configPath)) return null;
  return JSON.parse(readFileSync(configPath, 'utf8'));
}

function readRoster(repoRoot) {
  const roster = ['.squad/team.md', '.ai-team/team.md'].map((file) => resolve(repoRoot, file)).find(existsSync);
  return roster ? readFileSync(roster, 'utf8') : '';
}

function wizardText(language, id) {
  return translate(language, id).text;
}

// Informational only: flows resolve family:<prefix> again at every start.
export function printModelFamilies(config, repoRoot, { output = process.stdout, ...injected } = {}) {
  for (const entry of resolveModelFamilies(config.modelDefaults, { ...injected, cwd: repoRoot, language: config.language })) {
    const id = entry.error ? 'model_family_unresolved' : 'model_family_resolved';
    output.write(`${translate(config.language, id, { ...entry, source: entry.source ?? '' }).text}\n`);
  }
}

function localizedFailure(message) {
  const error = new Error(message);
  error.localized = true;
  return error;
}

export async function completeInteractiveOptions(options, existing, ask, choose, injected = {}) {
  const terminal = injected.terminalSession ?? activeTerminalSession();
  assertNotInterrupted(terminal);
  const resolved = resolveLanguage(options.language, existing?.language, process.env);
  const language = resolved.language;
  if (!choose) throw localizedFailure(wizardText(language, 'menu_required'));
  options.language = language;
  showInstallerSection(terminal, language, 'profile');
  const selectedProfile = options.profile ?? await choose(
    wizardText(language, 'project_type_prompt'),
    [PROFILE_NAME],
    PROFILE_NAME
  );
  assertNotInterrupted(terminal);
  options.profile = selectedProfile;
  if (![PROFILE_ID, PROFILE_NAME].includes(options.profile)) {
    throw localizedFailure(wizardText(language, 'profile_only'));
  }
  if (options.profile === PROFILE_NAME) options.profile = PROFILE_ID;
  showInstallerSection(terminal, language, 'auth');
  const authentication = assertGithubAuthentication({
    ...injected,
    language,
    repository: options.repository ?? existing?.repository,
    expectedAccount: options.expectedAccount ?? injected.expectedAccount,
  });
  assertNotInterrupted(terminal);
  options.repository ??= await ask(wizardText(language, 'repository_prompt'), existing?.repository ?? '');
  assertNotInterrupted(terminal);
  const repositoryAccess = preflightGithubAccess(options.repository, {
    ...injected,
    language,
    authentication,
    expectedAccount: options.expectedAccount ?? injected.expectedAccount,
  });
  assertNotInterrupted(terminal);
  options.githubPreflight = repositoryAccess;
  process.stdout.write(`${wizardText(language, 'github_access_verified')
    .replace('{account}', repositoryAccess.account)
    .replace('{owner}', repositoryAccess.owner)}\n`);

  if (!options.branches && !existing?.deploymentBranches) {
    const count = Number(await ask(wizardText(language, 'deployment_branch_count'), '1'));
    if (![1, 2, 3].includes(count)) throw localizedFailure(wizardText(language, 'deployment_branch_invalid'));
    options.branches = [];
    for (let index = 0; index < count; index += 1) {
      options.branches.push(await ask(
        translate(language, 'deployment_branch_prompt', { number: index + 1 }).text,
        index === 0 ? 'main' : ''
      ));
      assertNotInterrupted(terminal);
    }
  }

  showInstallerSection(terminal, language, 'models');
  const discovery = discoverModels(injected);
  assertNotInterrupted(terminal);
  if (discovery.fallback) process.stdout.write(`${wizardText(language, 'model_catalog_fallback')}\n`);
  for (const flow of ['reqeng', 'work', 'review']) {
    if (!options.explicitModels?.[flow]) {
      const fallback = existing?.modelDefaults?.[flow] ?? options.models[flow];
      const label = wizardText(language, `default_model_${flow}`);
      options.models[flow] = await choose(label, discovery.models, fallback);
      assertNotInterrupted(terminal);
      options.explicitModels[flow] = true;
    }
  }
  options.reviewBaseline = assertReviewBaseline(resolve(options.target ?? process.cwd()), options.reviewBaseline, injected);

  // Asked once: a stored runner mapping or any --runner switch skips the question.
  if (!options.runners && !existing?.runners) {
    showInstallerSection(terminal, language, 'runners');
    options.runners = await askRunners(language, ask, terminal);
  }

  if (!options.boardSync && !options.boardSyncExplicit) {
    const current = existing?.extensions?.['board-sync'];
    const enable = (await ask(wizardText(language, 'board_sync_prompt'), current ? wizardText(language, 'affirmative_default_token') : 'N')).toLowerCase();
    options.boardSync = ['y', 'yes', 'j', 'ja'].includes(enable);
    options.boardSyncExplicit = true;
    assertNotInterrupted(terminal);
  }
  if (options.boardSync) {
    showInstallerSection(terminal, language, 'project');
    const current = existing?.extensions?.['board-sync'];
    const configuredNumber = options.board.number ?? current?.number;
    const createByFlag = options.createProject && options.createProjectApproved;
    if (createByFlag) options.projectTitle ??= options.repository.split('/')[1];
    if (!createByFlag && (configuredNumber === undefined || configuredNumber === null || configuredNumber === '')) {
      const detected = detectBoardProjects(options.repository, options.board, {
        ...injected,
        language,
        account: repositoryAccess.account,
        projectCatalog: repositoryAccess.projects,
      });
      assertNotInterrupted(terminal);
      const pickProject = async (candidates, labelId) => {
        if (candidates.length === 1) return candidates[0];
        const labels = candidates.map((project) => `${project.number} — ${project.title}`);
        const selection = await choose(wizardText(language, labelId), labels, labels[0]);
        assertNotInterrupted(terminal);
        return candidates[labels.indexOf(selection)];
      };
      const affirmative = (answer) =>
        ['y', 'yes', 'j', 'ja'].includes(String(answer).trim().toLowerCase());
      const exact = detected.filter(({ kind }) => kind === 'exact');
      const adaptable = detected.filter(({ kind }) => kind === 'adaptable');
      let chosen = false;
      if (exact.length > 0) {
        const project = await pickProject(exact, 'project_detect_pick');
        const answer = await ask(
          translate(language, 'project_detect_exact', {
            number: project.number,
            title: project.title,
          }).text,
          wizardText(language, 'affirmative_default_token')
        );
        assertNotInterrupted(terminal);
        if (affirmative(answer)) {
          options.board.number = project.number;
          chosen = true;
        }
      }
      if (!chosen && adaptable.length > 0) {
        const project = await pickProject(adaptable, 'project_detect_pick');
        const answer = await ask(
          translate(language, 'project_detect_adapt', {
            number: project.number,
            title: project.title,
            missing: describeSchemaChanges(project, language),
          }).text,
          'N'
        );
        assertNotInterrupted(terminal);
        if (affirmative(answer)) {
          options.board.number = project.number;
          options.adaptProject = true;
          chosen = true;
        }
      }
      if (!chosen) {
        process.stdout.write(`${wizardText(language, 'project_detect_none')}\n`);
        const createLabel = wizardText(language, 'github_project_create');
        const manualLabel = wizardText(language, 'github_project_manual');
        const cancelLabel = wizardText(language, 'github_project_cancel');
        const defaultTitle = options.repository.split('/')[1];
        const manual = `${wizardText(language, 'github_project_cancelled')}\n\n` +
          projectManualInstructions(language, {
            owner: repositoryAccess.owner,
            title: options.projectTitle ?? defaultTitle,
            active: repositoryAccess.account,
          });
        let selection;
        try {
          selection = await choose(
            wizardText(language, 'github_project_missing'),
            [createLabel, manualLabel, cancelLabel],
            createLabel
          );
          assertNotInterrupted(terminal);
        } catch (error) {
          if (isInterrupted(error)) throw error;
          throw localizedFailure(error?.localized
            ? `${manual}\n\n${error.message}`
            : manual);
        }
        if (selection !== createLabel) {
          throw localizedFailure(manual);
        }
        options.projectTitle = await ask(
          wizardText(language, 'github_project_title_prompt'),
          options.projectTitle ?? defaultTitle
        );
        assertNotInterrupted(terminal);
        const ownerConfirmation = options.yes ? 'y' : await ask(
          wizardText(language, 'github_project_owner_prompt')
            .replace('{owner}', repositoryAccess.owner)
            .replace('{account}', repositoryAccess.account)
            .replace('{title}', options.projectTitle),
          'N'
        );
        if (!affirmative(ownerConfirmation)) {
          throw localizedFailure(wizardText(language, 'github_project_cancelled'));
        }
        options.createProject = true;
        options.createProjectApproved = false;
        options.renderedProjectApprovalRequired = true;
      }
    }
    if (!options.createProject) {
      const resolvedProject = resolveBoardProject(options.repository, options.board, {
        ...injected,
        configuredNumber: current?.number,
        language,
        account: repositoryAccess.account,
        projectCatalog: repositoryAccess.projects,
      });
      // A stored or explicit --project-number skips detection, so the adapt
      // approval has to be asked here before the plan would reject the project.
      if (!options.adaptProject) {
        const schema = inspectBoardProjectSchema(options.repository, { ...options.board, number: resolvedProject.number }, {
          ...injected,
          language,
          account: repositoryAccess.account,
        });
        if (schemaNeedsAdapt(schema) && options.adaptProjectExplicit) {
          // --no-adapt-project answers the question with "no".
          if (!options.dryRun) {
            throw localizedFailure(translate(language, 'project_adapt_declined', { number: resolvedProject.number }).text);
          }
        } else if (schemaNeedsAdapt(schema)) {
          const answer = await ask(
            translate(language, 'project_adapt_confirm', {
              number: resolvedProject.number,
              changes: describeSchemaChanges(schema, language),
            }).text,
            'N'
          );
          assertNotInterrupted(terminal);
          if (['y', 'yes', 'j', 'ja'].includes(String(answer).trim().toLowerCase())) {
            options.adaptProject = true;
          } else if (!options.dryRun) {
            throw localizedFailure(translate(language, 'project_adapt_declined', { number: resolvedProject.number }).text);
          }
        }
      }
    }
    // Project V2 is outside the repository-scoped GITHUB_TOKEN permission model.
    // A separately maintained Actions secret is wired by the workflow, not the
    // installer plan, so no token expression or value enters local state.
  }
  return options;
}

async function askRunners(language, ask, terminal) {
  const labels = async (label, fallback) => {
    const answer = await ask(label, fallback.join(','));
    assertNotInterrupted(terminal);
    try {
      return parseRunnerLabels(answer || fallback.join(','));
    } catch {
      throw localizedFailure(translate(language, 'runner_invalid', { value: answer }).text);
    }
  };
  const runners = { default: await labels(wizardText(language, 'runner_default_prompt'), [DEFAULT_RUNNER]) };
  const override = (await ask(wizardText(language, 'runner_override_prompt'), 'N')).toLowerCase();
  assertNotInterrupted(terminal);
  if (['y', 'yes', 'j', 'ja'].includes(override)) {
    const workflows = {};
    for (const workflow of RUNNER_WORKFLOWS) {
      const selected = await labels(translate(language, 'runner_workflow_prompt', { workflow }).text, runners.default);
      if (selected.join(',') !== runners.default.join(',')) workflows[workflow] = selected;
    }
    if (Object.keys(workflows).length > 0) runners.workflows = workflows;
  }
  try {
    return validateRunners(runners);
  } catch (error) {
    throw localizedFailure(translate(language, 'runner_invalid', { value: error.message }).text);
  }
}

export function supportsArrowKeyPicker({ input = process.stdin, output = process.stdout } = {}) {
  return Boolean(
    input.isTTY &&
    output.isTTY &&
    typeof input.setRawMode === 'function'
  );
}

/**
 * Select one value with terminal keypresses. This intentionally has no
 * numeric-entry fallback: non-TTY automation must provide CLI flags.
 */
export function selectWithArrowKeys(label, choices, current = '', options = {}) {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const language = options.language ?? 'en';
  const emitKeypressEventsFn = options.emitKeypressEventsFn ?? emitKeypressEvents;
  const suppliedSession = options.terminalSession;
  const terminal = suppliedSession ?? new TerminalSession({
    input,
    output,
    emitKeypressEventsFn,
    registerSignals: false,
    language,
  });
  terminal.setLanguage(language);
  const values = [...new Set(choices.filter(Boolean))];
  if (current && !values.includes(current)) values.unshift(current);
  if (values.length === 0) throw localizedFailure(translate(language, 'picker_no_choices', { label }).text);
  if (!supportsArrowKeyPicker({ input, output })) {
    throw localizedFailure(wizardText(language, 'picker_tty_required'));
  }

  const currentIndex = values.indexOf(current);
  let selectedIndex = currentIndex >= 0 ? currentIndex : 0;
  let cleanedUp = false;
  let renderedLines = 0;
  const rawModeBefore = Boolean(input.isRaw);
  const help = wizardText(language, 'picker_help');
  const currentSuffix = wizardText(language, 'picker_current');

  return new Promise((resolvePromise, rejectPromise) => {
    let release = () => {};
    let settled = false;
    const render = () => {
      const lines = [
        label,
        help,
        ...values.map((value, index) => {
          const selected = index === selectedIndex;
          const marker = selected ? '>' : ' ';
          const currentText = value === current ? ` ${currentSuffix}` : '';
          const line = `${marker} ${value}${currentText}`;
          return selected ? `\x1B[7m${line}\x1B[0m` : line;
        }),
      ];
      if (renderedLines > 0) {
        output.write(`\r\x1B[${renderedLines}A\x1B[0J`);
      }
      output.write(`${lines.join('\n')}\n`);
      renderedLines = lines.length;
    };

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      input.off('keypress', handleKeypress);
      if (renderedLines > 0) output.write(`\r\x1B[${renderedLines}A\x1B[0J`);
      input.setRawMode(rawModeBefore);
      output.write('\x1B[?25h');
      if (terminal.interrupted) output.write('\n');
      input.pause();
    };

    const finish = (value, error) => {
      if (settled) return;
      settled = true;
      release();
      if (!suppliedSession) terminal.close();
      if (error) rejectPromise(error);
      else {
        output.write(`${label}: ${value}\n`);
        resolvePromise(value);
      }
    };

    const handleKeypress = (value, key = {}) => {
      const name = String(key.name ?? '').toLowerCase();
      const character = String(value ?? '').toLowerCase();
      if (name === 'escape' || name === 'q' || character === 'q') {
        finish(null, localizedFailure(wizardText(language, 'picker_cancelled')));
      } else if (name === 'up' || name === 'k' || character === 'k') {
        selectedIndex = (selectedIndex - 1 + values.length) % values.length;
        render();
      } else if (name === 'down' || name === 'j' || character === 'j') {
        selectedIndex = (selectedIndex + 1) % values.length;
        render();
      } else if (name === 'return' || name === 'enter') {
        finish(values[selectedIndex]);
      } else if ((key.ctrl && name === 'c') || value === '\x03') {
        terminal.interrupt();
      }
      // Digits and other printable characters are deliberately ignored.
    };

    try {
      release = terminal.register({
        cleanup,
        interrupt: (error) => {
          if (!settled) {
            settled = true;
            release();
            if (!suppliedSession) terminal.close();
            rejectPromise(error);
          }
        },
      });
      terminal.ensureKeypressEvents();
      input.on('keypress', handleKeypress);
      input.setRawMode(true);
      input.resume();
      output.write('\x1B[?25l');
      render();
    } catch (error) {
      release?.();
      if (!suppliedSession) terminal.close();
      rejectPromise(error);
    }
  });
}

function linesAndBytes(value) {
  const text = String(value ?? '');
  return {
    lines: text === '' ? 0 : text.split(/\r?\n/u).length - (text.endsWith('\n') ? 1 : 0),
    bytes: Buffer.byteLength(text, 'utf8'),
  };
}

function managedBlock(source, section) {
  if (!section || !source) return '';
  const start = source.search(new RegExp(`<!--\\s*squad-heroes:${section}:begin(?:\\s+[^>]*)?\\s*-->`, 'u'));
  const endMarker = `<!-- squad-heroes:${section}:end -->`;
  const end = source.indexOf(endMarker, start);
  return start >= 0 && end >= start ? source.slice(start, end + endMarker.length) : '';
}

function printConflictDetails(conflict, language, output) {
  const base = linesAndBytes(conflict.base);
  const local = linesAndBytes(conflict.before);
  const incoming = linesAndBytes(conflict.incoming);
  output.write(`${translate(language, 'conflict_details_heading').text}\n`);
  output.write(`${translate(language, 'conflict_details_three_way', {
    baseLines: base.lines,
    baseBytes: base.bytes,
    localLines: local.lines,
    localBytes: local.bytes,
    incomingLines: incoming.lines,
    incomingBytes: incoming.bytes,
  }).text}\n`);
  const block = managedBlock(conflict.incoming, conflict.section);
  if (!block) return;
  const size = linesAndBytes(block);
  output.write(`${translate(language, 'conflict_details_section', {
    lines: size.lines,
    bytes: size.bytes,
  }).text}\n`);
  const preview = block.split(/\r?\n/u).slice(0, 12).map((line) =>
    line.length > 240 ? `${line.slice(0, 237)}...` : line
  );
  output.write(`${translate(language, 'conflict_details_preview', { lines: preview.length }).text}\n`);
  output.write(preview.map((line) => `  ${line}`).join('\n') + '\n');
}

const CONFLICT_LIST_LIMIT = 12;
const GLOBAL_CHOICES = ['merge', 'use', 'keep', 'abort'];

function conflictKind(conflict, language) {
  const id = conflict.mode === 'package-json' ? 'conflict_kind_package'
    : conflict.mode === 'whole-file' ? 'conflict_kind_whole'
      : managedBlock(conflict.before, conflict.section) ? 'conflict_kind_section_changed'
        : 'conflict_kind_section_missing';
  return translate(language, id).text;
}

// Whole files are Heroes-owned and cannot be merged; a global "merge" replaces
// them so the target never keeps stale Heroes files.
function decisionFor(conflict, choice) {
  return choice === 'merge' && !conflict.options.includes('merge') ? 'use' : choice;
}

// `record.choice` receives the one global choice so decisions outside the conflict list
// (obsolete workflow removal) honour keep/cancel as well.
export async function resolveConflictDecisions(plan, choose, { language = 'en', output = process.stdout, policy = null, record = {} } = {}) {
  const decisions = { ...(plan.config.recovery?.decisions ?? {}) };
  const conflicts = plan.conflicts;
  if (conflicts.length === 0) return decisions;
  output.write(`${translate(language, 'conflicts_overview_intro', { count: conflicts.length }).text}\n`);
  for (const conflict of conflicts.slice(0, CONFLICT_LIST_LIMIT)) {
    output.write(`${translate(language, 'conflict_list_item', {
      target: conflict.target,
      kind: conflictKind(conflict, language),
    }).text}\n`);
  }
  if (conflicts.length > CONFLICT_LIST_LIMIT) {
    output.write(`${translate(language, 'conflict_list_more', {
      count: conflicts.length - CONFLICT_LIST_LIMIT,
    }).text}\n`);
  }
  if (policy) {
    const chosen = POLICY_CHOICE[policy];
    record.choice = chosen;
    for (const conflict of conflicts) decisions[conflict.target] ??= decisionFor(conflict, chosen);
    output.write(`${translate(language, 'conflict_decided', {
      count: conflicts.length,
      decision: translate(language, `conflict_decision_${chosen}`).text,
      effect: translate(language, `conflict_effect_${chosen}`).text,
    }).text}\n`);
    return decisions;
  }
  output.write(`${translate(language, 'conflict_options_overview').text}\n`);
  const labels = new Map(GLOBAL_CHOICES.map((value) =>
    [value, translate(language, `conflict_choice_${value}`).text]));
  const details = translate(language, 'conflict_choice_details').text;
  let selected;
  while (true) {
    const selection = await choose(
      translate(language, 'conflict_picker_label', { count: conflicts.length }).text,
      [...labels.values(), details],
      labels.get('merge')
    );
    if (selection === details) {
      for (const conflict of conflicts.slice(0, CONFLICT_LIST_LIMIT)) {
        output.write(`${conflict.target}\n`);
        printConflictDetails(conflict, language, output);
      }
      continue;
    }
    selected = GLOBAL_CHOICES.find((value) => labels.get(value) === selection || value === selection);
    if (selected) break;
    throw localizedFailure(translate(language, 'conflict_invalid_selection', { selection }).text);
  }
  record.choice = selected;
  for (const conflict of conflicts) decisions[conflict.target] = decisionFor(conflict, selected);
  output.write(`${translate(language, 'conflict_decided', {
    count: conflicts.length,
    decision: translate(language, `conflict_decision_${selected}`).text,
    effect: translate(language, `conflict_effect_${selected}`).text,
  }).text}\n`);
  return decisions;
}

async function wizard(options) {
  const existing = existingOptions(options.target);
  const terminal = activeTerminalSession();
  const ask = async (label, fallback = '') => {
    const answer = await question(terminal, label, fallback);
    assertNotInterrupted(terminal);
    return answer;
  };
  const choose = async (label, choices, current = '') => {
    const language = resolveLanguage(options.language, existing?.language, process.env).language;
    const answer = await selectWithArrowKeys(label, choices, current, {
      language,
      terminalSession: terminal,
    });
    assertNotInterrupted(terminal);
    return answer;
  };
  return completeInteractiveOptions(options, existing, ask, choose, { terminalSession: terminal });
}

// Messages of these errors name the switch to fix, so they stay visible.
const FLAG_ERROR_CODES = new Set([
  'argument', 'branch_count', 'decisions', 'profile_missing', 'branches_missing', 'project_create_flags', 'project_ambiguous',
  'runners',
]);

export async function main() {
  const terminal = createTerminalSession();
  try {
    const options = parseInstallArguments(process.argv.slice(2));
    if (options.help) {
      const existing = existingOptions(options.target);
      const language = resolveLanguage(options.language, existing?.language, process.env).language;
      process.stdout.write(`${translate(language, 'help_text').text}\n`);
      return;
    }
    pinGithubHost(resolve(options.target ?? process.cwd()));
    if (supportsArrowKeyPicker()) {
      const existing = existingOptions(options.target);
      const language = resolveLanguage(options.language, existing?.language, process.env).language;
      terminal.setLanguage(language);
      showInstallerWelcome(terminal, language);
      assertStartupChecks(resolve(options.target ?? process.cwd()), {
        language,
        repository: options.repository ?? existing?.repository,
        expectedAccount: options.expectedAccount,
      });
      await wizard(options);
    } else {
      const existing = existingOptions(options.target);
      const language = resolveLanguage(options.language, existing?.language, process.env).language;
      options.language = language;
      const { authentication } = assertStartupChecks(resolve(options.target ?? process.cwd()), {
        language,
        repository: options.repository ?? existing?.repository,
        expectedAccount: options.expectedAccount,
      });
      const accessRepository = options.repository ?? existing?.repository;
      if (!accessRepository) {
        throw localizedFailure(wizardText(language, 'repository_required'));
      }
      options.githubPreflight = preflightGithubAccess(accessRepository, {
        language,
        authentication,
        expectedAccount: options.expectedAccount,
      });
      if (!options.jsonPlan) {
        process.stdout.write(`${wizardText(language, 'github_access_verified')
          .replace('{account}', options.githubPreflight.account)
          .replace('{owner}', options.githubPreflight.owner)}\n`);
      }
      const missing = [];
      if (!existing && options.profile !== PROFILE_ID) missing.push('--project-type 001');
      if (!existing) {
        for (const flow of ['reqeng', 'work', 'review']) {
          if (!options.explicitModels[flow]) missing.push(`--model-${flow}`);
        }
      }
      if (!options.branches && !existing?.deploymentBranches) {
        missing.push('--deployment-branches N', '--deployment-branch-1 ...');
      }
      if (missing.length > 0) {
        throw localizedFailure(translate(language, 'noninteractive_missing_flags', { flags: missing.join(', ') }).text);
      }
    }
    const repoRoot = resolve(options.target ?? process.cwd());
    terminal.setLanguage(options.language ?? resolveLanguage(options.language, existingOptions(options.target)?.language, process.env).language);
    showInstallerSection(terminal, terminal.language, 'plan');
    assertNotInterrupted(terminal);
    let plan = buildInstallPlan(repoRoot, options, {
      githubPreflight: options.githubPreflight,
      terminalSession: terminal,
    });
    assertNotInterrupted(terminal);
    if (options.jsonPlan) {
      process.stdout.write(`${JSON.stringify(machinePlan(plan), null, 2)}\n`);
    } else {
      printPlan(plan, plan.config.language, { dryRun: options.dryRun });
      printModelFamilies(plan.config, repoRoot);
    }
    if (options.planJsonPath) {
      assertNotInterrupted(terminal);
      writeFileSync(resolve(options.planJsonPath), `${JSON.stringify(machinePlan(plan), null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
    }
    if (options.jsonPlan) return;
    const writes = !options.dryRun && !options.verify;
    let resolvedConflicts = false;
    const conflictCount = plan.conflicts.length;
    if (plan.conflicts.length > 0 && !options.conflictPolicy && !supportsArrowKeyPicker()) {
      throw localizedFailure(translate(plan.config.language, 'conflict_policy_required', {
        count: plan.conflicts.length,
        targets: plan.conflicts.map(({ target }) => `  - ${target}`).join('\n'),
      }).text);
    }
    if (plan.conflicts.length > 0) {
      showInstallerSection(terminal, plan.config.language, 'conflict', { readOnly: !writes });
      const record = {};
      const decisions = await resolveConflictDecisions(plan, (label, choices, current) =>
        selectWithArrowKeys(label, choices, current, {
          language: plan.config.language,
          terminalSession: terminal,
        }), { language: plan.config.language, policy: options.conflictPolicy, record });
      assertNotInterrupted(terminal);
      options.decisions = decisions;
      options.conflictChoice = record.choice;
      plan = buildInstallPlan(repoRoot, options, {
        githubPreflight: options.githubPreflight,
        terminalSession: terminal,
      });
      resolvedConflicts = true;
    }
    assertNotInterrupted(terminal);
    if (resolvedConflicts && plan.conflicts.length > 0) {
      throw localizedFailure(translate(plan.config.language, 'resolved_plan_conflicts', {
        count: plan.conflicts.length,
      }).text);
    }
    if (resolvedConflicts && writes && !options.yes && supportsArrowKeyPicker()) {
      terminal.setLanguage(plan.config.language);
      const approval = (await question(
        terminal,
        wizardText(plan.config.language, 'resolved_apply_approval')
      )).toLowerCase();
      if (!['y', 'yes', 'j', 'ja'].includes(approval)) {
        throw localizedFailure(wizardText(plan.config.language, 'resolved_plan_not_approved'));
      }
    }
    if (plan.projectCreate && options.renderedProjectApprovalRequired && writes) {
      terminal.setLanguage(plan.config.language);
      if (!options.yes) {
        const approval = (await question(
          terminal,
          wizardText(plan.config.language, 'github_project_apply_approval')
            .replace('{owner}', plan.projectCreate.owner)
            .replace('{title}', plan.projectCreate.title)
        )).toLowerCase();
        if (!['y', 'yes', 'j', 'ja'].includes(approval)) {
          throw localizedFailure(wizardText(plan.config.language, 'github_project_cancelled'));
        }
      }
      plan.projectCreate.approved = true;
    }
    assertNotInterrupted(terminal);
    if (writes) showInstallerSection(terminal, plan.config.language, 'apply');
    const result = applyPlan(repoRoot, plan, options, { terminalSession: terminal });
    if (options.verify) {
      const message = resolvedConflicts
        ? translate(plan.config.language, 'verify_complete_resolved', { count: conflictCount })
        : translate(plan.config.language, 'verify_complete');
      process.stdout.write(`${message.text}\n`);
    }
    if (!options.jsonPlan && options.dryRun && options.labels !== false && plan.config.repository) {
      // Preview only: unreadable labels stay silent here; the apply run reports them with the fallback.
      const labels = ensureRepositoryLabels(plan.config.repository, readRoster(repoRoot), { terminalSession: terminal, dryRun: true });
      if (!labels.error && (labels.created.length || labels.updated.length)) {
        const none = translate(plan.config.language, 'labels_dry_run_none').text;
        process.stdout.write(`${translate(plan.config.language, 'labels_dry_run', {
          repository: plan.config.repository,
          create: labels.created.join(', ') || none,
          update: labels.updated.join(', ') || none,
        }).text}\n`);
      }
    }
    if (!options.jsonPlan && writes) {
      const removedLines = [
        ...removedWorkflowLines(result.removed, plan.config.language),
        ...prTemplateWarningLines(plan, plan.config.language),
      ];
      if (removedLines.length) process.stdout.write(`${removedLines.join('\n')}\n`);
      const message = translate(plan.config.language, 'apply_complete_result', { count: result.changed }).text;
      process.stdout.write(`${message}\n`);
      if (options.labels !== false && plan.config.repository) {
        const labels = ensureRepositoryLabels(plan.config.repository, readRoster(repoRoot), { terminalSession: terminal });
        const language = plan.config.language;
        const values = { repository: plan.config.repository, created: labels.created.length, updated: labels.updated.length, existing: labels.existing.length, failed: labels.failed.join(', '), reason: labels.error ?? '' };
        const key = labels.error ? 'labels_unreadable' : labels.failed.length ? 'labels_partial' : 'labels_ready';
        process.stdout.write(`${translate(language, key, values).text}\n`);
      }
      if (result.projectVariables?.failed.length) {
        process.stdout.write(`${translate(plan.config.language, 'project_variables_failed', {
          repository: plan.config.repository,
          owner: result.projectVariables.owner,
          number: result.projectVariables.number,
          reason: result.projectVariables.reason,
        }).text}\n`);
      }
      const todo = manualTodo(plan, plan.config.language, {
        language: plan.config.language,
        color: true,
        stream: process.stdout,
      });
      if (todo) process.stdout.write(`\n${todo}\n\n`);
    }
  } catch (error) {
    let message = error instanceof Error ? error.message : String(error);
    let language = null;
    let parsed = null;
    try {
      parsed = parseInstallArguments(process.argv.slice(2));
    } catch {
      parsed = {
        language: process.argv.includes('--language')
          ? process.argv[process.argv.indexOf('--language') + 1]
          : null,
        target: process.argv.includes('--target')
          ? process.argv[process.argv.indexOf('--target') + 1]
          : undefined,
      };
    }
    try {
      let existing = null;
      try {
        existing = existingOptions(parsed.target);
      } catch {
        // Keep the raw parse failure out of the user-facing diagnostic.
      }
      language = resolveLanguage(parsed.language, existing?.language, process.env).language;
    } catch {
      // An invalid or missing language decision is itself the actionable error.
    }
    if (isInterrupted(error)) {
      const languageForInterrupt = language ?? 'en';
      process.stderr.write(`${interruptedMessage(languageForInterrupt)}\n`);
      process.exitCode = 130;
      return;
    }
    if (
      language &&
      !(error instanceof HeroesError && error.details?.localized === true) &&
      !error?.localized &&
      !(error instanceof HeroesError && FLAG_ERROR_CODES.has(error.code)) &&
      !/^Unsupported installer language|^Ambiguous installer language|^Installer language/u.test(message)
    ) {
      message = translate(language, 'install_failed', {
        category: error instanceof HeroesError ? error.code : translate(language, 'error_category_unexpected').text,
      }).text;
    }
    process.stderr.write(`${message}\n`);
    process.exitCode = error instanceof HeroesError && ['squad_version', 'preflight'].includes(error.code)
      ? error.details?.exitCode ?? INCOMPATIBLE_SQUAD_EXIT
      : 1;
  } finally {
    closeTerminalSession(terminal);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
