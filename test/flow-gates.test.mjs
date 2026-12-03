import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { STATUS_OPTIONS as STATUS_CONSTANT } from '../src/config.mjs';

const STATUS_OPTIONS = Object.values(STATUS_CONSTANT);

const gates = await import(new URL('../.squad/heroes/companion/scripts/flow-gates.mjs', import.meta.url).href);
const workspace = await import(new URL('../.squad/heroes/companion/scripts/flow-workspace.mjs', import.meta.url).href);
const shared = await import(new URL('../.squad/heroes/companion/scripts/flow-shared.mjs', import.meta.url).href);

const config = { repository: 'o/r', extensions: { 'board-sync': { enabled: true, owner: 'o', number: 3 } } };
const ok = (value) => ({ status: 0, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '' });

function fakeGh({ state = 'OPEN', labels = ['squad:nick', 'go:yes'], assignees = ['me'], status = 'Ready to Implement', items = 1 } = {}) {
  const calls = [];
  const gh = (args) => {
    calls.push(args.join(' '));
    const text = args.join(' ');
    if (args[0] === 'issue' && args[1] === 'view') {
      return ok({ number: 5, title: 'T', body: '', state, labels: labels.map((name) => ({ name })), assignees: assignees.map((login) => ({ login })) });
    }
    if (text.includes('projectItems')) {
      const node = {
        id: 'I1',
        project: { id: 'P1', number: 3, owner: { login: 'o' }, field: { id: 'F1', options: STATUS_OPTIONS.map((name, i) => ({ id: `O${i}`, name })) } },
        fieldValueByName: status ? { name: status } : null,
      };
      return ok({ data: { repository: { issue: { projectItems: { nodes: Array(items).fill(node) } } } } });
    }
    if (args[0] === 'api' && args[1] === 'user') return ok('me\n');
    return ok({});
  };
  return { gh, calls };
}

test('gate status list equals the installer status constant', () => {
  assert.deepEqual(Object.values(gates.STATUS), STATUS_OPTIONS);
});

test('work gate writes only Ready to Implement -> In Progress and resumes In Progress', () => {
  const ready = gates.validateWorkStartGate({ ...fakeGh(), config, issue: 5, login: 'me' });
  assert.equal(ready.write, 'In Progress');
  const prepared = gates.validateWorkStartGate({ ...fakeGh(), config, issue: 5, login: 'me', resume: true });
  assert.equal(prepared.write, 'In Progress');
  const resumed = gates.validateWorkStartGate({ ...fakeGh({ status: 'In Progress' }), config, issue: 5, login: 'me', resume: true });
  assert.equal(resumed.write, null);
});

test('work gate refuses wrong status, Blocked, labels, assignees, closed issues and missing items', () => {
  const run = (opts, extra = {}) => () => gates.validateWorkStartGate({ ...fakeGh(opts), config, issue: 5, login: 'me', ...extra });
  assert.throws(run({ status: 'Backlog' }), /requires "Ready to Implement"/u);
  assert.throws(run({ status: 'Needs Research' }), /start-reqeng/u);
  assert.throws(run({ status: 'In Progress' }), /requires "Ready to Implement"/u);
  assert.throws(run({ status: 'Blocked' }, { resume: true }), /Blocked/u);
  assert.throws(run({ labels: ['bug', 'go:yes'] }), /squad:<member>/u);
  assert.throws(run({ labels: ['squad:nick'] }), /go:yes is missing \(Tony/u);
  assert.throws(run({ labels: ['squad:nick'], status: 'Needs Research' }), /go:yes is missing.*board status is "Needs Research"/u);
  assert.throws(run({ status: 'Needs Research' }), /requires "Ready to Implement" \(the human approval\)/u);
  assert.throws(run({ assignees: ['me', 'you'] }), /sole assignee/u);
  assert.throws(run({ state: 'CLOSED' }), /not OPEN/u);
  assert.throws(run({ items: 0 }), /not on Project/u);
  assert.throws(run({ status: null }), /no readable Status/u);
});

test('initial start needs go:yes (Tony) AND Ready to Implement (human); resuming In Progress does not need go:yes again', () => {
  const run = (opts, extra = {}) => gates.validateWorkStartGate({ ...fakeGh(opts), config, issue: 5, login: 'me', ...extra });
  assert.throws(() => run({ labels: ['squad:nick', 'go:needs-research'] }, { resume: true }), /go:yes is missing/u);
  assert.equal(run({ labels: ['squad:nick', 'go:needs-research'], status: 'In Progress' }, { resume: true }).write, null);
  assert.throws(() => run({ labels: ['squad:nick', 'go:needs-research'], status: 'In Progress' }), /go:yes is missing/u);
  assert.throws(() => run({ labels: ['squad:nick'] }, { config: { repository: 'o/r' } }), /go:yes/u);
});

test('requirements gate accepts Needs Research and Ready to Implement only', () => {
  assert.equal(gates.validateReqEngStartGate({ ...fakeGh(), config, issue: 5 }).write, 'Needs Research');
  assert.equal(gates.validateReqEngStartGate({ ...fakeGh({ status: 'Needs Research' }), config, issue: 5 }).write, null);
  assert.throws(() => gates.validateReqEngStartGate({ ...fakeGh({ status: 'In Progress' }), config, issue: 5 }), /must be/u);
});

test('without a configured board the status gate is skipped', () => {
  const gate = gates.validateWorkStartGate({ ...fakeGh(), config: { repository: 'o/r' }, issue: 5, login: 'me' });
  assert.deepEqual([gate.board, gate.write], [false, null]);
});

test('status write sends the option id of the target status; scope check needs project', () => {
  const { gh, calls } = fakeGh();
  const found = gates.readIssueStatus(gh, config, 5);
  gates.writeIssueStatus(gh, found.item, 'In Progress');
  assert.match(calls.at(-1), /updateProjectV2ItemFieldValue/u);
  assert.match(calls.at(-1), /o=O3/u);
  const scoped = (scopes) => () => gates.ensureProjectWriteAccess(() => ({ status: 0, stdout: `  - Token scopes: ${scopes}\n`, stderr: '' }));
  assert.throws(scoped("'repo', 'read:org'"), /project/u);
  assert.doesNotThrow(scoped("'repo', 'project'"));
});

test('status write retries transient Project conflicts with backoff and keeps permanent errors', () => {
  const conflict = { status: 1, stdout: '', stderr: 'GraphQL: Your attempt to move this item created a temporary conflict. Please try again.' };
  const found = gates.readIssueStatus(fakeGh().gh, config, 5);
  const run = (answers) => {
    const delays = [];
    const logs = [];
    let writes = 0;
    const gh = (args) => (args.join(' ').includes('updateProjectV2ItemFieldValue') ? answers[Math.min(writes++, answers.length - 1)] : ok({}));
    const call = () => gates.writeIssueStatus(gh, found.item, 'In Progress', { sleep: (ms) => delays.push(ms), log: (line) => logs.push(line) });
    return { call, delays, logs, writes: () => writes };
  };
  const recovered = run([conflict, conflict, ok({})]);
  recovered.call();
  assert.deepEqual([recovered.writes(), recovered.delays], [3, [1000, 2000]]);
  assert.equal(recovered.logs.length, 2);
  const exhausted = run([conflict]);
  assert.throws(exhausted.call, /temporary conflict/u);
  assert.deepEqual([exhausted.writes(), exhausted.delays], [5, [1000, 2000, 4000, 8000]]);
  const permanent = run([{ status: 1, stdout: '', stderr: 'GraphQL: Could not resolve to a node' }]);
  assert.throws(permanent.call, /Could not resolve/u);
  assert.deepEqual([permanent.writes(), permanent.delays], [1, []]);
  for (const text of ['secondary rate limit', 'HTTP 502: Bad Gateway', 'HTTP 503']) assert.equal(gates.isTransientGhError(text), true, text);
  for (const text of ['Could not resolve to a node', 'HTTP 404: Not Found', 'HTTP 403: Forbidden']) assert.equal(gates.isTransientGhError(text), false, text);
});

test('branch slugs, branch names and canonical worktree and tmux names', () => {
  assert.equal(workspace.normalizeBranchSlug('Fix_Login'), 'fix-login');
  assert.equal(workspace.normalizeBranchSlug('Fix Login!'), null);
  assert.equal(workspace.proposeBranchSlug('[Bug] Fix Login!'), 'fix-login');
  assert.equal(workspace.buildIssueBranchName(329, 'fix-login'), 'squad/329-fix-login');
  assert.ok(workspace.isIssueBranchName(329, 'squad/329-fix-login'));
  assert.ok(!workspace.isIssueBranchName(329, 'squad/3290-x'));
  assert.equal(workspace.extractBranchSlug('Branch-Slug (EN): add-export'), 'add-export');
  assert.equal(workspace.tmuxSessionName('issue', 329), 'IS329');
  assert.equal(workspace.tmuxSessionName('pr', 12), 'PR12');
  assert.equal(workspace.canonicalWorktreePath('/w/repo', 'issue', 329), '/w/repo_IS_329');
});

test('going back to requirements work swaps go:yes/go:no for go:needs-research and creates the label on demand', () => {
  const calls = [];
  gates.swapGoYesForNeedsResearch((args) => { calls.push(args.join(' ')); return ok(''); }, 5, ['squad', 'go:yes']);
  assert.deepEqual(calls, ['issue edit 5 --remove-label go:yes --add-label go:needs-research']);

  const retried = [];
  let first = true;
  gates.swapGoYesForNeedsResearch((args) => {
    retried.push(args[0]);
    if (args[0] === 'issue' && first) { first = false; return { status: 1, stdout: '', stderr: "'go:needs-research' not found" }; }
    return ok('');
  }, 5, ['go:no']);
  assert.deepEqual(retried, ['issue', 'label', 'issue']);

  const untouched = [];
  gates.swapGoYesForNeedsResearch((args) => { untouched.push(args); return ok(''); }, 5, ['go:needs-research']);
  assert.deepEqual(untouched, []);
  assert.throws(() => gates.swapGoYesForNeedsResearch(() => ({ status: 1, stdout: '', stderr: 'boom' }), 5, ['go:yes']), /Failed to replace go:yes/u);
});

test('tmux session conflicts abort unless --notmux or already inside tmux', () => {
  const run = () => ({ status: 0, stdout: '', stderr: '' });
  assert.throws(() => workspace.ensureTmuxSessionAvailable('IS5', { available: true, env: {}, run }), /already exists/u);
  assert.doesNotThrow(() => workspace.ensureTmuxSessionAvailable('IS5', { notmux: true, available: true, env: {}, run }));
  assert.doesNotThrow(() => workspace.ensureTmuxSessionAvailable('IS5', { available: true, env: { TMUX: '1' }, run }));
});

test('flow options: --plan and --noprompt are distinct, --prompt excludes --noprompt, unknown flags exit 64', () => {
  const plan = shared.parseFlowOptions(['IS5', '--plan']);
  assert.deepEqual([plan.plan, plan.noprompt], [true, false]);
  const noprompt = shared.parseFlowOptions(['IS5', '--noprompt', '--notmux', '--slug', 'a-b']);
  assert.deepEqual([noprompt.plan, noprompt.noprompt, noprompt.notmux, noprompt.slug], [false, true, true, 'a-b']);
  for (const argv of [['IS5', '--prompt', 'x', '--noprompt'], ['IS5', '--bogus'], ['IS5', '--model']]) {
    assert.throws(() => shared.parseFlowOptions(argv), (error) => error.exitCode === 64, argv.join(' '));
  }
});

test('launch runs Copilot in the worktree and --plan launches nothing', () => {
  const calls = [];
  const spawn = (command, args, options) => { calls.push({ command, args, options }); return { status: 3 }; };
  assert.equal(shared.launchCopilot('m', 'p', { plan: false }, { cwd: '/w', spawn }).code, 3);
  assert.equal(calls[0].options.cwd, '/w');
  assert.equal(shared.launchCopilot('m', 'p', { plan: true }, { cwd: '/w', spawn }).planned, true);
  assert.equal(calls.length, 1);
});

test('launch trusts the worktree for the Copilot process via COPILOT_ALLOW_ALL=true in the foreground and tmux paths, interactive (-i), no -p, no config writes', () => {
  const calls = [];
  const spawn = (command, args, options) => { calls.push({ command, args, options }); return { status: 0 }; };
  const tmux = [];
  const workspace = { tmuxAvailable: () => true, shellQuote: (value) => `'${value}'`, launchInTmux: (session, path, command) => { tmux.push({ session, path, command }); return 0; } };
  const base = { model: 'm', prompt: 'p q', session: 'IS5', path: '/w/repo_IS_5', workspace, spawn, language: 'en', log: () => {} };
  const previous = process.env.COPILOT_ALLOW_ALL;
  process.env.COPILOT_ALLOW_ALL = '1';
  try {
    shared.launchFlow({ ...base, options: { notmux: true } });
    assert.equal(calls[0].command, 'copilot');
    assert.equal(calls[0].options.env.COPILOT_ALLOW_ALL, 'true');
    assert.equal(calls[0].options.cwd, '/w/repo_IS_5');
    const inherited = process.env.TMUX;
    delete process.env.TMUX;
    try { shared.launchFlow({ ...base, options: {} }); } finally { if (inherited !== undefined) process.env.TMUX = inherited; }
  } finally {
    if (previous === undefined) delete process.env.COPILOT_ALLOW_ALL; else process.env.COPILOT_ALLOW_ALL = previous;
  }
  assert.equal(calls.length, 1);
  assert.equal(tmux[0].command, "'env' 'COPILOT_ALLOW_ALL=true' 'copilot' '--agent' 'Squad' '--yolo' '--model' 'm' '-i' 'p q'");
  assert.deepEqual(shared.buildCopilotArgs('m', 'p').filter((arg) => ['-p', '--prompt', '--trust-folder'].includes(arg)), []);
  assert.deepEqual(shared.COPILOT_ENV, { COPILOT_ALLOW_ALL: 'true' });
});

test('launch prints a security note (de/en) about the one-session worktree trust and stays silent for --plan', () => {
  const spawn = () => ({ status: 0 });
  const workspace = { tmuxAvailable: () => false, shellQuote: String, launchInTmux: () => 0 };
  const run = (extra) => { const lines = []; shared.launchFlow({ model: 'm', prompt: 'p', options: { notmux: true }, session: 'IS5', path: '/w/repo_IS_5', workspace, spawn, log: (line) => lines.push(line), ...extra }); return lines.join('\n'); };
  const english = run({ language: 'en' });
  assert.match(english, /trusts the worktree \/w\/repo_IS_5 for this one Copilot session \(COPILOT_ALLOW_ALL=true[\s\S]*hooks, MCP servers[\s\S]*untouched/u);
  assert.doesNotMatch(english, /Choose 1|option 2/iu);
  const german = run({ language: 'de' });
  assert.match(german, /vertraut den Worktree \/w\/repo_IS_5 für diese eine Copilot-Sitzung[\s\S]*Hooks, MCP-Server[\s\S]*unberührt/u);
  assert.doesNotMatch(german, /Wähle 1/u);
  const planned = [];
  shared.launchFlow({ model: 'm', prompt: 'p', options: { plan: true }, session: 'IS5', path: '/w', workspace, spawn, log: (line) => planned.push(line) });
  assert.deepEqual(planned, []);
});

test('review gate demands matching branch, non-author reviewer, and In Progress linked issue', () => {
  const pr = { number: 9, state: 'OPEN', isDraft: false, isCrossRepository: false, headRefName: 'squad/5-x', headRefOid: 'a'.repeat(40), baseRefName: 'main', closingIssuesReferences: [{ number: 5 }], url: 'u', author: { login: 'dev' }, reviewRequests: [{ login: 'me' }], reviews: [] };
  const make = (overrides = {}, status = 'In Progress') => {
    const base = fakeGh({ status });
    const gh = (args) => (args[0] === 'pr' ? ok({ ...pr, ...overrides }) : base.gh(args));
    return { gh };
  };
  const gate = gates.validateReviewStartGate({ ...make(), config, pr: 9, login: 'me' });
  assert.deepEqual([gate.issue, gate.baseRefName], [5, 'main']);
  assert.throws(() => gates.validateReviewStartGate({ ...make({ isDraft: true }), config, pr: 9, login: 'me' }), /draft/u);
  assert.throws(() => gates.validateReviewStartGate({ ...make({ author: { login: 'me' } }), config, pr: 9, login: 'me' }), /author/u);
  assert.throws(() => gates.validateReviewStartGate({ ...make({ reviewRequests: [] }), config, pr: 9, login: 'me' }), /requested reviewer/u);
  assert.throws(() => gates.validateReviewStartGate({ ...make({ headRefName: 'other' }), config, pr: 9, login: 'me' }), /head branch/u);
  assert.throws(() => gates.validateReviewStartGate({ ...make({}, 'Backlog'), config, pr: 9, login: 'me' }), /In Progress/u);
});

test('flow prompts exist in de and en with the same structure and the fixed status names', () => {
  const dir = new URL('../.squad/heroes/prompts/', import.meta.url);
  const names = ['startreqeng', 'startwork', 'startreview', 'fixreviewcomments', 'gettimes', 'BLUEPRINT'];
  for (const name of names) {
    const headings = (language) => readFileSync(new URL(`${name}.${language}.md`, dir), 'utf8').split('\n').filter((line) => /^## /u.test(line)).length;
    assert.equal(headings('de'), headings('en'), name);
    assert.ok(headings('en') >= 2, name);
  }
  assert.deepEqual(readdirSync(dir).filter((file) => !names.some((name) => file.startsWith(`${name}.`))), []);
  for (const file of readdirSync(dir)) {
    const text = readFileSync(new URL(file, dir), 'utf8');
    assert.doesNotMatch(text, /Needs research|\.env\.local/u, file);
  }
  for (const name of ['startwork', 'startreqeng']) {
    const text = readFileSync(new URL(`${name}.en.md`, dir), 'utf8');
    assert.match(text, /labels? never replace/iu);
  }
});

test('ReqEng replaces a new ticket\'s go:no by go:needs-research in one call, whatever the entry state', () => {
  const calls = [];
  gates.swapGoYesForNeedsResearch((args) => { calls.push(args.join(' ')); return ok(''); }, 5, ['squad', 'go:no']);
  assert.deepEqual(calls, ['issue edit 5 --remove-label go:no --add-label go:needs-research']);
});
