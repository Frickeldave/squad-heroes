#!/usr/bin/env node
import {
  baseBranchOf, composeFlowPrompt, fetchIssueForPrompt, flowPreflight, launchFlow, loadConfig, parseFlowOptions, printHelp,
  requireSquad2, resolveModel, runFlow, verifyAuth,
} from './heroes-flow-shared.mjs';
import { currentLogin, defaultGh, ensureProjectWriteAccess, setSoleAssignee, swapGoYesForNeedsResearch, validateReqEngStartGate, writeIssueStatus } from './heroes-flow-gates.mjs';
import * as workspace from './heroes-flow-workspace.mjs';
import { resolvePrompt } from './resolve-heroes-prompt.mjs';

await runFlow(async () => {
  const options = parseFlowOptions(process.argv.slice(2));
  if (options.help) return printHelp('Usage: npm run start-reqeng IS<n>   (flags need "--": npm run start-reqeng -- --model ID IS<n>)');
  const issue = options.refs.issue;
  if (!issue) throw new Error('start-reqeng requires IS<n>.');
  requireSquad2();
  const config = loadConfig();
  flowPreflight(config, options);
  verifyAuth(config.repository);
  const base = baseBranchOf(config);
  const model = await resolveModel('reqeng', options);
  const gh = defaultGh;
  const log = (line) => console.log(options.plan ? `[plan] ${line}` : line);

  const gate = validateReqEngStartGate({ gh, config, issue });
  if (gate.write) ensureProjectWriteAccess(gh);
  const data = fetchIssueForPrompt(config, issue);
  const mainPath = workspace.mainCheckout(workspace.defaultRun);
  const session = workspace.tmuxSessionName('issue', issue);
  workspace.ensureTmuxSessionAvailable(session, { notmux: options.notmux });
  const slug = options.slug ?? workspace.extractBranchSlug(data.body) ?? workspace.proposeBranchSlug(data.title);
  if (options.plan) {
    log(`Requirements worktree ${workspace.canonicalWorktreePath(mainPath, 'issue', issue)}, tmux session ${session}${options.notmux ? ' (disabled)' : ''}.`);
    if (!gate.issue.labelNames.includes('go:needs-research')) log('Labels go:no/go:yes -> go:needs-research (requirements are being clarified; a given approval is withdrawn).');
    if (gate.write) log(`Status ${gate.status} -> ${gate.write}.`);
    return 0;
  }

  const login = currentLogin(gh);
  setSoleAssignee(gh, issue, login, gate.issue.assigneeLogins);
  const resolved = workspace.resolveIssueBranch({ issue, slug, base });
  const prepared = workspace.prepareWorktree({ kind: 'issue', number: issue, branch: resolved.branch, base });
  workspace.syncWithBase({ path: prepared.path, base });
  // ReqEng owns go:needs-research: go:no (new ticket) or go:yes (approval withdrawn after Ready to Implement) is replaced.
  if (!gate.issue.labelNames.includes('go:needs-research') || gate.issue.labelNames.some((name) => name === 'go:yes' || name === 'go:no')) {
    swapGoYesForNeedsResearch(gh, issue, gate.issue.labelNames);
    log('Labels go:no/go:yes -> go:needs-research (requirements are being clarified; a given approval is withdrawn).');
  }
  if (gate.write) {
    writeIssueStatus(gh, gate.item, gate.write);
    log(`Status ${gate.status} -> ${gate.write}.`);
  }
  const prompt = composeFlowPrompt('reqeng', resolvePrompt('reqeng', config.language), options, config, { issue: data, branch: resolved.branch, base, worktree: prepared.path });
  console.log(JSON.stringify({ flow: 'reqeng', model, branch: resolved.branch, worktree: prepared.path, session }));
  return launchFlow({ model, prompt, options, session, path: prepared.path, workspace, language: config.language });
});
