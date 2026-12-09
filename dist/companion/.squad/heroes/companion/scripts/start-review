#!/usr/bin/env node
import {
  baselineOverride, composeFlowPrompt, fetchIssueForPrompt, flowPreflight, launchFlow, loadConfig, parseFlowOptions, printHelp,
  requireSquad2, resolveModel, resolveReviewPr, runFlow, verifyAuth,
} from './heroes-flow-shared.mjs';
import { defaultGh, validateReviewStartGate } from './heroes-flow-gates.mjs';
import * as workspace from './heroes-flow-workspace.mjs';
import { resolvePrompt } from './resolve-heroes-prompt.mjs';

await runFlow(async () => {
  const options = parseFlowOptions(process.argv.slice(2));
  if (options.help) return printHelp('Usage: npm run start-review IS<n> | PR<n>   (flags need "--": npm run start-review -- --model ID IS<n>)');
  requireSquad2();
  const config = loadConfig();
  flowPreflight(config, options);
  verifyAuth(config.repository);
  const model = await resolveModel('review', options);
  const pr = resolveReviewPr(config, options.refs);
  const gate = validateReviewStartGate({ gh: defaultGh, config, pr });
  const mainPath = workspace.mainCheckout(workspace.defaultRun);
  const session = workspace.tmuxSessionName('pr', pr);
  workspace.ensureTmuxSessionAvailable(session, { notmux: options.notmux });
  if (options.plan) {
    console.log(`[plan] Review worktree ${workspace.canonicalWorktreePath(mainPath, 'pr', pr)} at ${gate.headRefOid}, tmux session ${session}${options.notmux ? ' (disabled)' : ''}.`);
    return 0;
  }
  const prepared = workspace.prepareReviewWorktree({ number: pr, branch: gate.headRefName, headOid: gate.headRefOid });
  const baseline = baselineOverride(config, options) ?? workspace.mergeBaseOf({ cwd: prepared.path, baseRef: gate.baseRefName, headOid: gate.headRefOid });
  const issue = fetchIssueForPrompt(config, gate.issue);
  const prompt = composeFlowPrompt('review', resolvePrompt('review', config.language), options, config, {
    issue, pr: gate.pr, head: gate.headRefOid, base: gate.baseRefName, baseline, worktree: prepared.path,
  });
  console.log(JSON.stringify({ flow: 'review', model, pr: gate.pr, baseline, worktree: prepared.path, session }));
  return launchFlow({ model, prompt, options, session, path: prepared.path, workspace, language: config.language });
});
