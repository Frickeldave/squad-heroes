import { spawnCommandSync } from './heroes-spawn.mjs';
import { currentGhHost, ghOptions } from './heroes-gh-host.mjs';

// Start gates and board-status writes for the Heroes flows. The Project board status is
// leading (together with the human spec approval); labels never drive or replace it.
// Automatic writers: start-work Ready to Implement -> In Progress, start-reqeng
// Ready to Implement -> Needs Research. Done, Cancelled and Blocked are human-only.

export const STATUS = Object.freeze({
  backlog: 'Backlog',
  needsResearch: 'Needs Research',
  ready: 'Ready to Implement',
  inProgress: 'In Progress',
  inReview: 'In Review',
  blocked: 'Blocked',
  done: 'Done',
  cancelled: 'Cancelled',
});
export const STATUS_FIELD = 'Status';

export function defaultGh(args) {
  const result = spawnCommandSync('gh', args, ghOptions(currentGhHost(), { encoding: 'utf8' }));
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

// GitHub answers concurrent Project writes with transient errors ("Your attempt to move this item created a temporary conflict.
// Please try again."), 5xx responses and secondary rate limits. Only these are retried; everything else fails at once.
const TRANSIENT_GH_ERROR = /temporary conflict|please try again|try again later|secondary rate limit|abuse detection|\b50[0234]\b|bad gateway|service unavailable|gateway time-?out|timed? ?out|ETIMEDOUT|ECONNRESET|EAI_AGAIN/iu;

export function isTransientGhError(text) {
  return TRANSIENT_GH_ERROR.test(String(text ?? ''));
}

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Runs `run` (returns { status, stdout, stderr }) up to `attempts` times with exponential backoff while it fails transiently.
// Returns the last result unchanged, so a permanent failure keeps its original error.
export function retryTransient(run, { attempts = 5, baseMs = 1000, maxMs = 8000, sleep = sleepSync, log = (line) => console.error(line), label = 'gh' } = {}) {
  let result;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    result = run(attempt);
    if (result.status === 0 || !isTransientGhError(`${result.stderr}\n${result.stdout}`)) return result;
    if (attempt === attempts) break;
    const delay = Math.min(maxMs, baseMs * 2 ** (attempt - 1));
    log(`${label}: transient error (attempt ${attempt}/${attempts}), retrying in ${delay} ms: ${redact(result.stderr || result.stdout).trim().split(/\r?\n/u)[0]}`);
    sleep(delay);
  }
  return result;
}

export function ghJson(gh, args, what) {
  const result = gh(args);
  if (result.status !== 0) throw new Error(`${what} failed. ${redact(result.stderr).trim()}`.trim());
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`${what} returned unreadable data.`);
  }
}

export function redact(value) {
  return String(value ?? '')
    .replace(/\bgithub[_]pat[_][A-Za-z0-9_]{20,}\b/giu, '[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/giu, '[REDACTED]')
    .replace(/\bBearer\s+[^\s,;]+/giu, 'Bearer [REDACTED]')
    .replace(/\b(token|password|secret|authorization|api[_ -]?key)\s*([:=])\s*[^\s,;]+/giu, '$1$2[REDACTED]');
}

export function boardOf(config) {
  const board = config?.extensions?.['board-sync'];
  if (!board || board.enabled !== true) return null;
  return { owner: String(board.owner), number: Number(board.number) };
}

export function splitRepository(repository) {
  const [owner, repo] = String(repository ?? '').split('/');
  if (!owner || !repo) throw new Error(`invalid repository: ${repository}`);
  return { owner, repo };
}

export function currentLogin(gh) {
  const result = gh(['api', 'user', '--jq', '.login']);
  const login = result.stdout.trim();
  if (result.status !== 0 || !login) throw new Error('GitHub login could not be resolved; run `gh auth login`.');
  return login;
}

// Project writes need the `project` scope. Checked before the first side effect of a status-writing flow.
export function ensureProjectWriteAccess(gh) {
  const status = gh(['auth', 'status']);
  const text = `${status.stdout}\n${status.stderr}`;
  if (status.status !== 0) throw new Error('GitHub CLI is not authenticated. Run `gh auth login`, then `gh auth refresh -s project`.');
  const line = text.split(/\r?\n/u).find((entry) => /Token scopes:/iu.test(entry)) ?? '';
  const scopes = [...line.matchAll(/'([^']+)'/gu)].map((match) => match[1]);
  if (!scopes.includes('project')) {
    throw new Error('GitHub Projects write access (the `project` scope) is missing; refusing to write the board status. Run `gh auth refresh -s project` and rerun the flow.');
  }
}

const ITEMS_QUERY = `query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){issue(number:$number){projectItems(first:50){nodes{id project{id number owner{... on User{login} ... on Organization{login}} field(name:"Status"){... on ProjectV2SingleSelectField{id options{id name}}}} fieldValueByName(name:"Status"){... on ProjectV2ItemFieldSingleSelectValue{name}}}}}}}`;

function sameOwner(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function loadItems(gh, config, issue) {
  const { owner, repo } = splitRepository(config.repository);
  const payload = ghJson(gh, [
    'api', 'graphql', '-f', `query=${ITEMS_QUERY}`,
    '-F', `owner=${owner}`, '-F', `repo=${repo}`, '-F', `number=${issue}`,
  ], `Project lookup for issue #${issue}`);
  if (Array.isArray(payload.errors) && payload.errors.length) {
    throw new Error(`Project lookup for issue #${issue} failed: ${redact(payload.errors.map((entry) => entry?.message).filter(Boolean).join('; '))}`);
  }
  const nodes = payload?.data?.repository?.issue?.projectItems?.nodes;
  if (!Array.isArray(nodes)) throw new Error(`Project lookup for issue #${issue} returned no readable project items.`);
  return nodes;
}

// Returns { kind: 'status'|'no-board'|'missing-item'|'missing-status', status, item }.
export function readIssueStatus(gh, config, issue) {
  const board = boardOf(config);
  if (!board) return { kind: 'no-board' };
  const items = loadItems(gh, config, issue).filter((node) =>
    Number(node?.project?.number) === board.number && sameOwner(node?.project?.owner?.login, board.owner));
  if (items.length === 0) return { kind: 'missing-item', board };
  if (items.length > 1) return { kind: 'ambiguous-item', board };
  const status = items[0].fieldValueByName?.name;
  if (typeof status !== 'string' || !status.trim()) return { kind: 'missing-status', board, item: items[0] };
  return { kind: 'status', status, item: items[0], board };
}

export function writeIssueStatus(gh, item, desired, retry = {}) {
  const field = item?.project?.field;
  const optionId = field?.options?.find((option) => option.name === desired)?.id;
  if (!field?.id || !optionId) throw new Error(`The Project is missing the Status option "${desired}".`);
  const mutation = 'mutation($p:ID!,$i:ID!,$f:ID!,$o:String!){updateProjectV2ItemFieldValue(input:{projectId:$p,itemId:$i,fieldId:$f,value:{singleSelectOptionId:$o}}){projectV2Item{id}}}';
  const result = retryTransient(() => gh([
    'api', 'graphql', '-f', `query=${mutation}`,
    '-F', `p=${item.project.id}`, '-F', `i=${item.id}`, '-F', `f=${field.id}`, '-F', `o=${optionId}`,
  ]), { label: 'Project status write', ...retry });
  if (result.status !== 0) throw new Error(`Failed to set the status to "${desired}". ${redact(result.stderr).trim()}`);
}

export function setSoleAssignee(gh, issue, login, current = []) {
  const args = ['issue', 'edit', String(issue), '--add-assignee', login];
  for (const other of new Set(current)) if (other && other !== login) args.push('--remove-assignee', other);
  const result = gh(args);
  if (result.status !== 0) throw new Error(`Failed to set ${login} as the sole assignee of #${issue}. ${redact(result.stderr).trim()}`);
}

// Going back from Ready to Implement to requirements work withdraws Tony's approval: go:yes (and go:no) are replaced by
// go:needs-research, so that the dual approval has to be given again after the requirements are clarified.
export function swapGoYesForNeedsResearch(gh, issue, labelNames = []) {
  const args = ['issue', 'edit', String(issue)];
  for (const name of ['go:yes', 'go:no']) if (labelNames.includes(name)) args.push('--remove-label', name);
  if (!labelNames.includes('go:needs-research')) args.push('--add-label', 'go:needs-research');
  if (args.length === 3) return;
  let result = gh(args);
  if (result.status !== 0 && /not found|could not add label/iu.test(`${result.stderr}${result.stdout}`)) {
    const created = gh(['label', 'create', 'go:needs-research', '--color', 'fbca04', '--description', 'Requirements are being clarified; Tony sets go:yes afterwards']);
    if (created.status === 0) result = gh(args);
  }
  if (result.status !== 0) throw new Error(`Failed to replace go:yes with go:needs-research on #${issue}. ${redact(result.stderr).trim()}`);
}

function statusFailure(issue, found, required) {
  const board = found.board ? `Project ${found.board.owner}#${found.board.number}` : 'the Project';
  const hint = {
    'missing-item': `Issue #${issue} is not on ${board}; add it and set the Status to "${required}" at the human gate.`,
    'ambiguous-item': `Issue #${issue} appears more than once on ${board}; remove the duplicate.`,
    'missing-status': `Issue #${issue} has no readable Status on ${board}; set it to "${required}" at the human gate.`,
  }[found.kind];
  return new Error(`${hint} Labels and manual confirmations cannot replace the board status gate.`);
}

function issueFacts(gh, issue) {
  const data = ghJson(gh, ['issue', 'view', String(issue), '--json', 'number,title,body,state,labels,assignees'], `Issue #${issue} lookup`);
  return {
    ...data,
    labelNames: (data.labels ?? []).map((label) => label?.name).filter(Boolean),
    assigneeLogins: (data.assignees ?? []).map((assignee) => assignee?.login).filter(Boolean),
  };
}

// Implementation gate: OPEN, a squad:* owner label, sole assignee = executor and the DUAL APPROVAL for the initial start:
// the label go:yes (set by Tony, the Lead, after the requirements are clarified) AND board status Ready to Implement
// (set by the human). A resume of the same issue (status In Progress, existing worktree) needs neither a fresh approval
// nor go:yes again. Returns what to write.
export function validateWorkStartGate({ gh = defaultGh, config, issue, resume = false, login }) {
  const facts = issueFacts(gh, issue);
  if (String(facts.state).toUpperCase() !== 'OPEN') throw new Error(`Issue #${issue} is not OPEN; refusing implementation setup.`);
  if (!facts.labelNames.some((name) => name.startsWith('squad:'))) {
    throw new Error(`Issue #${issue} is not ready: it needs a squad:<member> label that names the responsible member.`);
  }
  const me = login ?? currentLogin(gh);
  if (facts.assigneeLogins.length !== 1 || facts.assigneeLogins[0] !== me) {
    throw new Error(`Issue #${issue} is not ready: the executor (${me}) must be the sole assignee; current assignees: [${facts.assigneeLogins.join(', ') || 'none'}].`);
  }
  const allowed = resume ? [STATUS.ready, STATUS.inProgress] : [STATUS.ready];
  const required = resume ? `${STATUS.ready}" or "${STATUS.inProgress}` : STATUS.ready;
  const found = readIssueStatus(gh, config, issue);
  const hasGoYes = facts.labelNames.includes('go:yes');
  const goYesMissing = `the label go:yes is missing (Tony, the Lead, sets it after the requirements are clarified)`;
  if (found.kind === 'no-board') {
    if (!hasGoYes) throw new Error(`Issue #${issue} is not approved: ${goYesMissing}.`);
    return { issue: facts, status: null, write: null, board: false };
  }
  if (found.kind !== 'status') throw statusFailure(issue, found, required);
  if (found.status === STATUS.blocked) {
    throw new Error(`Issue #${issue} is "${STATUS.blocked}"; refusing setup. A human resolves the block and sets "${required}" before the flow is rerun.`);
  }
  const resuming = found.status === STATUS.inProgress && resume;
  const statusOk = allowed.includes(found.status);
  if (!hasGoYes && !resuming) {
    const both = statusOk ? '' : ` and the board status is "${found.status}" instead of "${STATUS.ready}" (the human sets it on the board)`;
    throw new Error(`Issue #${issue} is not approved for implementation: ${goYesMissing}${both}. Both approvals are required: go:yes from Tony and "${STATUS.ready}" from the human.`);
  }
  if (!statusOk) {
    throw new Error(`Issue #${issue} is not ready: board status is "${found.status}", but ${resume ? 'resuming' : 'starting'} requires "${required}" (the human approval). ${found.status === STATUS.needsResearch ? 'Use start-reqeng for requirements work. ' : ''}A human sets the status at the gate; labels cannot replace it.`);
  }
  return {
    issue: facts,
    status: found.status,
    item: found.item,
    board: true,
    write: found.status === STATUS.ready ? STATUS.inProgress : null,
  };
}

// Requirements gate: OPEN, status Needs Research or Ready to Implement. Ready to Implement is moved
// back to Needs Research; the executor becomes the sole assignee.
export function validateReqEngStartGate({ gh = defaultGh, config, issue }) {
  const facts = issueFacts(gh, issue);
  if (String(facts.state).toUpperCase() !== 'OPEN') throw new Error(`Issue #${issue} is not OPEN; refusing requirements setup.`);
  const found = readIssueStatus(gh, config, issue);
  if (found.kind === 'no-board') return { issue: facts, status: null, write: null, board: false };
  if (found.kind !== 'status') throw statusFailure(issue, found, STATUS.needsResearch);
  if (![STATUS.needsResearch, STATUS.ready].includes(found.status)) {
    throw new Error(`Issue #${issue} must be "${STATUS.needsResearch}" or "${STATUS.ready}" for requirements work; the board status is "${found.status}".`);
  }
  return {
    issue: facts,
    status: found.status,
    item: found.item,
    board: true,
    write: found.status === STATUS.ready ? STATUS.needsResearch : null,
  };
}

const BRANCH_ISSUE = /^(?:squad\/|feat\/issue-)([1-9]\d*)-[a-z0-9][a-z0-9-]*$/iu;

// Review gate: ready, OPEN, same-repository PR with exact head, one matching closing reference (or an issue
// comment as fallback), the executor is a requested/previous reviewer and not the author; the linked issue is
// only read and must be In Progress.
export function validateReviewStartGate({ gh = defaultGh, config, pr, login }) {
  const data = ghJson(gh, [
    'pr', 'view', String(pr), '--json',
    'number,state,isDraft,isCrossRepository,headRefName,headRefOid,baseRefName,closingIssuesReferences,url,author,reviewRequests,reviews',
  ], `PR #${pr} lookup`);
  if (Number(data.number) !== Number(pr) || String(data.state).toUpperCase() !== 'OPEN') throw new Error(`PR #${pr} is not an OPEN pull request.`);
  if (data.isDraft) throw new Error(`PR #${pr} is still a draft; start-review only works for ready PRs.`);
  if (data.isCrossRepository) throw new Error(`PR #${pr} is a fork PR; cross-repository reviews are unsupported.`);
  if (!/^[0-9a-f]{40,64}$/iu.test(data.headRefOid ?? '')) throw new Error(`PR #${pr}: the head commit could not be verified.`);
  const branchIssue = BRANCH_ISSUE.exec(data.headRefName ?? '')?.[1];
  const linked = [...new Set((data.closingIssuesReferences ?? []).map((ref) => Number(ref?.number)).filter((n) => n > 0))];
  if (!branchIssue || linked.length > 1 || (linked.length === 1 && linked[0] !== Number(branchIssue))) {
    throw new Error(`PR #${pr} must link exactly one issue that matches its head branch squad/<issue>-<slug>. Rename the branch or add "Closes #<issue>" to the PR.`);
  }
  const issue = Number(branchIssue);
  const facts = ghJson(gh, ['issue', 'view', String(issue), '--json', 'state,comments'], `Issue #${issue} lookup`);
  if (String(facts.state).toUpperCase() !== 'OPEN') throw new Error(`Linked issue #${issue} is not OPEN; refusing review setup.`);
  if (linked.length === 0) {
    const mention = new RegExp(`(?:^|[^\\w/])#${pr}(?!\\w)`, 'u');
    const mentioned = (facts.comments ?? []).some((comment) => mention.test(comment.body ?? '') || (data.url && String(comment.body ?? '').includes(data.url)));
    if (!mentioned) throw new Error(`PR #${pr}: add "Closes #${issue}" to the PR or mention #${pr} in a comment on issue #${issue}.`);
  }
  const me = login ?? currentLogin(gh);
  if (data.author?.login === me) throw new Error(`PR #${pr}: the executor (${me}) is the PR author and cannot review their own PR.`);
  const requested = (data.reviewRequests ?? []).map((entry) => entry?.login).filter(Boolean);
  const reviewed = (data.reviews ?? []).map((entry) => entry?.author?.login).filter(Boolean);
  if (!requested.includes(me) && !reviewed.includes(me)) {
    throw new Error(`PR #${pr}: the executor (${me}) is neither a requested reviewer nor an existing reviewer.`);
  }
  const found = readIssueStatus(gh, config, issue);
  if (found.kind !== 'no-board') {
    if (found.kind !== 'status') throw statusFailure(issue, found, STATUS.inProgress);
    if (found.status !== STATUS.inProgress) throw new Error(`Linked issue #${issue} must be "${STATUS.inProgress}" for a review; the board status is "${found.status}".`);
  }
  return { issue, pr: Number(pr), headRefName: data.headRefName, headRefOid: data.headRefOid, baseRefName: data.baseRefName };
}
