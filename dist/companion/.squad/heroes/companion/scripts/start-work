#!/usr/bin/env node
import {
  baseBranchOf, composeFlowPrompt, fetchIssueForPrompt, flowPreflight, launchFlow, loadConfig, parseFlowOptions, printHelp,
  requireSquad2, resolveModel, runFlow, verifyAuth,
} from './heroes-flow-shared.mjs';
import { currentLogin, defaultGh, ensureProjectWriteAccess, validateWorkStartGate, writeIssueStatus } from './heroes-flow-gates.mjs';
import * as workspace from './heroes-flow-workspace.mjs';
import { resolvePrompt } from './resolve-heroes-prompt.mjs';

await runFlow(async () => {
  const options = parseFlowOptions(process.argv.slice(2));
  if (options.help) return printHelp('Usage: npm run start-work IS<n> | PR<n>   (flags need "--": npm run start-work -- --model ID IS<n>)');
  requireSquad2();
  const config = loadConfig();
  flowPreflight(config, options);
  verifyAuth(config.repository);
  const base = baseBranchOf(config);
  const model = await resolveModel('work', options);
  const gh = defaultGh;
  const log = (line) => console.log(options.plan ? `[plan] ${line}` : line);

  let issue = options.refs.issue;
  let branch;
  let kind = 'issue';
  let number;
  if (options.refs.pr) {
    const pr = JSON.parse(gh(['pr', 'view', options.refs.pr, '--json', 'number,state,headRefName,isCrossRepository']).stdout || '{}');
    if (pr.state !== 'OPEN' || pr.isCrossRepository) throw new Error(`PR #${options.refs.pr} must be an open same-repository PR.`);
    branch = pr.headRefName;
    kind = 'pr';
    number = options.refs.pr;
    issue = branch.match(/^(?:squad\/|feat\/issue-)([1-9]\d*)-/u)?.[1] ?? null;
    if (!issue) throw new Error(`PR #${options.refs.pr} (branch ${branch}) is not linked to an issue; the work gate cannot run. Start from IS<n> instead.`);
  } else {
    number = issue;
  }
  if (!issue && kind === 'issue') throw new Error('start-work requires IS<n> or PR<n>.');

  const login = currentLogin(gh);
  const mainPath = workspace.mainCheckout(workspace.defaultRun);
  const existing = branch
    ? workspace.listWorktrees(workspace.defaultRun, mainPath).some((entry) => entry.branch === branch)
    : workspace.listWorktrees(workspace.defaultRun, mainPath).some((entry) => workspace.isIssueBranchName(issue, entry.branch ?? ''));
  const gate = validateWorkStartGate({ gh, config, issue, resume: existing, login });
  if (gate?.write) ensureProjectWriteAccess(gh);

  const data = issue ? fetchIssueForPrompt(config, issue) : null;
  if (kind === 'issue') {
    const resolved = options.plan
      ? { branch: workspace.buildIssueBranchName(issue, options.slug ?? workspace.extractBranchSlug(data.body) ?? workspace.proposeBranchSlug(data.title)), action: 'planned' }
      : workspace.resolveIssueBranch({ issue, slug: options.slug ?? workspace.extractBranchSlug(data.body) ?? workspace.proposeBranchSlug(data.title), base });
    branch = resolved.branch;
    log(`Branch ${branch} (${resolved.action}), base ${base}.`);
  }
  const session = workspace.tmuxSessionName(kind, number);
  workspace.ensureTmuxSessionAvailable(session, { notmux: options.notmux });
  if (options.plan) {
    log(`Worktree ${workspace.canonicalWorktreePath(mainPath, kind, number)}, tmux session ${session}${options.notmux ? ' (disabled)' : ''}.`);
    if (gate?.write) log(`Status ${gate.status} -> ${gate.write}.`);
    return 0;
  }

  const prepared = workspace.prepareWorktree({ kind, number, branch, base });
  workspace.syncWithBase({ path: prepared.path, base });
  if (kind === 'issue') {
    const draft = workspace.ensureDraftPr({ path: prepared.path, issue, title: data.title, branch, base });
    const reviewers = workspace.readTeamReviewers(mainPath);
    if (!reviewers.length) log('No reviewers requested: .squad/team.md has no "## Human Members" table with GitHub logins.');
    if (draft.number && reviewers.length) workspace.requestReviewers({ path: prepared.path, pr: draft.number, reviewers, author: login });
  }
  if (gate?.write) {
    writeIssueStatus(gh, gate.item, gate.write);
    log(`Status ${gate.status} -> ${gate.write}.`);
  }
  const prompt = composeFlowPrompt('work', resolvePrompt('work', config.language), options, config, { issue: data, branch, base, worktree: prepared.path });
  console.log(JSON.stringify({ flow: 'work', model, branch, worktree: prepared.path, session }));
  return launchFlow({ model, prompt, options, session, path: prepared.path, workspace, language: config.language });
});
