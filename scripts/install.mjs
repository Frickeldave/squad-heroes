#!/usr/bin/env node
import { resolve } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  applyPlan,
  buildInstallPlan,
  machinePlan,
  parseInstallArguments,
  printPlan,
  projectManualInstructions,
} from '../src/installer.mjs';
import { HeroesError, INCOMPATIBLE_SQUAD_EXIT } from '../src/errors.mjs';
import {
  assertGithubAuthentication,
  assertSquadCompatibility,
  assertReviewBaseline,
  discoverModels,
  detectBoardProjects,
  preflightGithubAccess,
  resolveBoardProject,
} from '../src/preflight.mjs';
import { resolveLanguage, translate } from '../src/messages.mjs';
import { DEFAULT_STATUS_OPTIONS, PROFILE_ID, PROFILE_NAME, validateStatusOptions } from '../src/config.mjs';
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

function wizardText(language, id) {
  return translate(language, id).text;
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
  const selectedProfile = await choose(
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
  options.reviewBaseline ??= await ask(
    wizardText(language, 'review_baseline_prompt'),
    existing?.reviewBaseline ?? ''
  ) || undefined;
  assertNotInterrupted(terminal);
  options.reviewBaseline = assertReviewBaseline(resolve(options.target ?? process.cwd()), options.reviewBaseline, injected);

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
    options.board.statusField ??= await ask(
      wizardText(language, 'project_status_field_prompt'),
      current?.statusField ?? 'Status'
    );
    assertNotInterrupted(terminal);
    if (!options.board.statusOptions) {
      const answer = await ask(
        wizardText(language, 'project_status_options_prompt'),
        JSON.stringify(current?.statusOptions ?? DEFAULT_STATUS_OPTIONS)
      );
      try {
        options.board.statusOptions = JSON.parse(answer);
      } catch {
        throw localizedFailure(wizardText(language, 'project_status_options_invalid'));
      }
      validateStatusOptions(options.board.statusOptions);
    }
    assertNotInterrupted(terminal);
    if (configuredNumber === undefined || configuredNumber === null || configuredNumber === '') {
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
            missing: project.missingOptions.join(', '),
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
        const ownerConfirmation = await ask(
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
      resolveBoardProject(options.repository, options.board, {
        ...injected,
        configuredNumber: current?.number,
        language,
        account: repositoryAccess.account,
        projectCatalog: repositoryAccess.projects,
      });
    }
    // Project V2 is outside the repository-scoped GITHUB_TOKEN permission model.
    // A separately maintained Actions secret is wired by the workflow, not the
    // installer plan, so no token expression or value enters local state.
  }
  return options;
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

function naturalList(values, language) {
  if (values.length < 2) return values[0] ?? '';
  const conjunction = language === 'de' ? ' und ' : ' and ';
  return `${values.slice(0, -1).join(', ')}${conjunction}${values.at(-1)}`;
}

function managedBlock(source, section) {
  if (!section || !source) return '';
  const start = source.search(new RegExp(`<!--\\s*squad-heroes:${section}:begin(?:\\s+[^>]*)?\\s*-->`, 'u'));
  const endMarker = `<!-- squad-heroes:${section}:end -->`;
  const end = source.indexOf(endMarker, start);
  return start >= 0 && end >= start ? source.slice(start, end + endMarker.length) : '';
}

function incomingTableNames(source) {
  return String(source ?? '').split(/\r?\n/u)
    .map((line) => line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$/u))
    .filter((match) => match && !['Name', 'Domain', '---'].includes(match[1]))
    .map((match) => match[1]);
}

function conflictExplanation(conflict, language) {
  const missing = !managedBlock(conflict.before, conflict.section);
  const values = { target: conflict.target };
  if (conflict.target === '.squad/team.md' && missing) {
    const agents = incomingTableNames(managedBlock(conflict.incoming, conflict.section));
    return [
      translate(language, 'conflict_team_missing', values).text,
      translate(language, 'conflict_team_plan', {
        agents: naturalList(agents, language),
      }).text,
    ];
  }
  if (conflict.target === '.squad/routing.md' && missing) {
    const rows = incomingTableNames(managedBlock(conflict.incoming, conflict.section));
    return [
      translate(language, 'conflict_routing_missing', values).text,
      translate(language, 'conflict_routing_plan', { count: rows.length }).text,
    ];
  }
  if (conflict.mode === 'package-json') {
    return [
      translate(language, 'conflict_package', values).text,
      translate(language, 'conflict_package_plan').text,
    ];
  }
  if (conflict.mode === 'whole-file') {
    return [
      translate(language, 'conflict_whole_file', values).text,
      translate(language, 'conflict_whole_file_plan').text,
    ];
  }
  return missing
    ? [
        translate(language, 'conflict_managed_missing', values).text,
        translate(language, 'conflict_managed_plan').text,
      ]
    : [
        translate(language, 'conflict_managed_changed', values).text,
        translate(language, 'conflict_managed_changed_plan').text,
      ];
}

function choiceLabels(conflict, language) {
  const labels = new Map([
    ['merge', translate(language, 'conflict_choice_merge').text],
    ['use', translate(language, conflict.mode === 'whole-file'
      ? 'conflict_choice_use_file'
      : 'conflict_choice_use').text],
    ['keep', translate(language, 'conflict_choice_keep').text],
    ['abort', translate(language, 'conflict_choice_abort').text],
  ]);
  const order = ['merge', 'use', 'keep', 'abort'].filter((value) =>
    conflict.options.includes(value));
  return {
    order,
    labels,
    choices: order.map((value) => labels.get(value)),
  };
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

export async function resolveConflictDecisions(plan, choose, { language = 'en', output = process.stdout } = {}) {
  const decisions = { ...(plan.config.recovery?.decisions ?? {}) };
  for (const conflict of plan.conflicts) {
    output.write(`${conflictExplanation(conflict, language).join('\n')}\n`);
    const recommended = conflict.recommendation ?? 'merge';
    if (recommended === 'merge' && !managedBlock(conflict.before, conflict.section)) {
      // The recommendation is included in the concise explanation below.
    }
    const { order, labels, choices } = choiceLabels(conflict, language);
    const recommendation = labels.get(recommended);
    if (!recommendation) throw localizedFailure(wizardText(language, 'conflict_invalid_recommendation'));
    const details = translate(language, 'conflict_choice_details').text;
    let selected;
    while (true) {
      const available = [...choices, details];
      const current = labels.get(recommended) ?? choices[0];
      const selection = await choose(
        wizardText(language, 'conflict_picker_label').replace('{target}', conflict.target),
        available,
        current
      );
      if (selection === details) {
        printConflictDetails(conflict, language, output);
        continue;
      }
      selected = order.find((value) => labels.get(value) === selection || value === selection);
      if (selected) break;
      throw localizedFailure(translate(language, 'conflict_invalid_selection', {
        selection,
        target: conflict.target,
      }).text);
    }
    decisions[conflict.target] = selected;
    output.write(`${translate(language, 'conflict_decided', {
      target: conflict.target,
      decision: translate(language, `conflict_decision_${selected}`).text,
      effect: translate(language, `conflict_effect_${selected}`).text,
    }).text}\n`);
  }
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
    if (supportsArrowKeyPicker()) {
      const existing = existingOptions(options.target);
      const language = resolveLanguage(options.language, existing?.language, process.env).language;
      terminal.setLanguage(language);
      showInstallerWelcome(terminal, language);
      await wizard(options);
    } else {
      const existing = existingOptions(options.target);
      const language = resolveLanguage(options.language, existing?.language, process.env).language;
      options.language = language;
      const authentication = assertGithubAuthentication({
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
      assertSquadCompatibility(resolve(options.target ?? process.cwd()), { language });
      const missingModelFlags = !existing && ['reqeng', 'work', 'review']
        .some((flow) => !options.explicitModels[flow]);
      if (missingModelFlags) {
        throw localizedFailure(wizardText(language, 'picker_tty_required'));
      }
      if (!existing && options.profile !== PROFILE_ID) {
        throw localizedFailure(wizardText(language, 'project_type_required'));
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
    }
    if (options.planJsonPath) {
      assertNotInterrupted(terminal);
      writeFileSync(resolve(options.planJsonPath), `${JSON.stringify(machinePlan(plan), null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
    }
    if (options.jsonPlan) return;
    let resolvedConflicts = false;
    if (plan.conflicts.length > 0 && supportsArrowKeyPicker()) {
      showInstallerSection(terminal, plan.config.language, 'conflict');
      const decisions = await resolveConflictDecisions(plan, (label, choices, current) =>
        selectWithArrowKeys(label, choices, current, {
          language: plan.config.language,
          terminalSession: terminal,
        })
      );
      assertNotInterrupted(terminal);
      options.decisions = decisions;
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
    if (resolvedConflicts && !options.dryRun) {
      terminal.setLanguage(plan.config.language);
      const approval = (await question(
        terminal,
        wizardText(plan.config.language, 'resolved_apply_approval')
      )).toLowerCase();
      if (!['y', 'yes', 'j', 'ja'].includes(approval)) {
        throw localizedFailure(wizardText(plan.config.language, 'resolved_plan_not_approved'));
      }
    }
    if (plan.projectCreate && options.renderedProjectApprovalRequired && !options.dryRun) {
      terminal.setLanguage(plan.config.language);
      const approval = (await question(
        terminal,
        wizardText(plan.config.language, 'github_project_apply_approval')
          .replace('{owner}', plan.projectCreate.owner)
          .replace('{title}', plan.projectCreate.title)
      )).toLowerCase();
      if (!['y', 'yes', 'j', 'ja'].includes(approval)) {
        throw localizedFailure(wizardText(plan.config.language, 'github_project_cancelled'));
      }
      plan.projectCreate.approved = true;
    }
    assertNotInterrupted(terminal);
    if (!options.dryRun) showInstallerSection(terminal, plan.config.language, 'apply');
    const result = applyPlan(repoRoot, plan, options, { terminalSession: terminal });
    if (!options.jsonPlan && !options.dryRun) {
      const message = translate(plan.config.language, 'apply_complete_result', { count: result.changed }).text;
      process.stdout.write(`${message}\n`);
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
      !/^Unsupported installer language|^Ambiguous installer language|^Installer language/u.test(message)
    ) {
      message = translate(language, 'install_failed', {
        category: error instanceof HeroesError ? error.code : 'unerwartet',
      }).text;
    }
    process.stderr.write(`${message}\n`);
    process.exitCode = error instanceof HeroesError && error.code === 'squad_version'
      ? INCOMPATIBLE_SQUAD_EXIT
      : 1;
  } finally {
    closeTerminalSession(terminal);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
