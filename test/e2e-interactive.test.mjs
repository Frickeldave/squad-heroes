import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { HELP, PHASES, UsageError, parseArgs } from '../scripts/e2e-helpers.mjs';
import {
  MESSAGE_KEYS, PAUSE_PLAN, PauseAborted, buildStep, flowCommand, humanPause, interactiveProblem, renderStep,
} from '../scripts/e2e-interactive.mjs';

const script = path.resolve(import.meta.dirname, '../scripts/e2e-snake.mjs');
const view = (extra = {}) => ({
  lang: 'de', stage: 'real', slug: 'me/demo', repo: 'demo', workdir: '/w/demo', repoDir: '/w/demo/demo', issue: 7, pr: 9,
  projectUrl: 'https://github.com/users/me/projects/3', reviewer: 'bob', admin: false, builtins: ['Item closed'], ...extra,
});
const fakeApi = (state = {}) => ({
  status: async () => ({ item: 'I1', status: state.status ?? 'Backlog' }),
  issue: async () => state.issue ?? { body: 'a', comments: 0 },
  labels: async () => state.labels ?? [],
  prLabels: async () => state.prLabels ?? [],
  prs: async () => state.prs ?? [],
  pr: async () => state.pr ?? { state: 'OPEN', isDraft: true },
  reviews: async () => state.reviews ?? [],
  permission: async () => state.permission ?? 'read',
  exists: (target) => (state.exists ?? []).includes(target),
});
// Scripted human: answers the prompts in order and records what was printed.
const session = (answers) => {
  const out = [];
  const next = async () => { const answer = answers.shift() ?? 'a'; return typeof answer === 'function' ? answer() : answer; };
  return { out, io: { say: (line) => out.push(line), ask: next, lang: 'de' } };
};

test('--interactive is opt-in, conflicts with --yes-manual and needs a TTY unless only preflighting', () => {
  assert.equal(parseArgs([]).interactive, false);
  assert.equal(parseArgs(['--interactive', '--keep']).interactive, true);
  assert.throws(() => parseArgs(['--interactive', '--yes-manual']), UsageError);
  assert.match(HELP, /--interactive/u);
  assert.match(interactiveProblem(parseArgs(['--interactive']), false), /TTY/u);
  assert.match(interactiveProblem({ ...parseArgs(['--interactive']), language: 'en' }, false), /needs a terminal/u);
  assert.equal(interactiveProblem(parseArgs(['--interactive']), true), null);
  assert.equal(interactiveProblem(parseArgs(['--interactive', '--preflight-only']), false), null);
  assert.equal(interactiveProblem(parseArgs(['--yes-manual']), false), null);
});

test('without a TTY the script refuses --interactive before touching gh', () => {
  const result = spawnSync(process.execPath, [script, '--interactive'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd: import.meta.dirname });
  assert.equal(result.status, 64);
  assert.match(result.stderr, /braucht ein Terminal/u);
});

test('pause plan names only known phases and every step is documented in both languages', () => {
  assert.deepEqual(MESSAGE_KEYS('de'), MESSAGE_KEYS('en'));
  for (const [phase, ids] of Object.entries(PAUSE_PLAN)) {
    assert.ok(PHASES.includes(phase), phase);
    for (const id of ids) {
      for (const lang of ['de', 'en']) {
        const step = buildStep(id, view({ lang }), fakeApi());
        for (const field of ['title', 'where', 'expected', 'why', 'verifies']) assert.ok(step[field], `${id}.${field}`);
        assert.ok(step.steps.length > 0, id);
      }
    }
  }
  assert.deepEqual(PAUSE_PLAN.statuses, ['board-done']);
});

test('flow commands are the exact npm scripts; stubs add the stub environment, review uses the reviewer token', () => {
  assert.equal(flowCommand(view(), 'reqeng'), 'npm run start-reqeng IS7');
  assert.equal(flowCommand(view(), 'work'), 'npm run start-work IS7');
  assert.equal(flowCommand(view(), 'review'), 'GH_TOKEN=$(gh auth token -u bob) npm run start-review IS7');
  const stub = flowCommand(view({ stage: 'stubs', reviewer: null }), 'work');
  assert.match(stub, /PATH="\/w\/demo\/stub-bin:\$PATH" E2E_STUB_FLOW=work E2E_STUB_ISSUE=7 E2E_STUB_PR=9 npm run start-work -- --notmux --noprompt IS7$/u);
});

test('real-stage start pauses state the automatic worktree trust (COPILOT_ALLOW_ALL=true, no prompt, no option 1/2); stubs do not', () => {
  for (const id of ['run-reqeng', 'run-work', 'run-review']) {
    const german = renderStep('de', buildStep(id, view(), fakeApi()));
    assert.match(german, /Sicherheitshinweis: Der Flow vertraut den Worktree[\s\S]*COPILOT_ALLOW_ALL=true[\s\S]*keine Ordnervertrauen-Abfrage[\s\S]*Hooks, MCP-Server[\s\S]*unberührt/u, id);
    assert.doesNotMatch(german, /wähle 1|Option 1|Do you trust/iu, id);
    const english = renderStep('en', buildStep(id, view({ lang: 'en' }), fakeApi()));
    assert.match(english, /Security note: the flow trusts the worktree[\s\S]*COPILOT_ALLOW_ALL=true[\s\S]*no folder-trust prompt[\s\S]*hooks, MCP servers[\s\S]*untouched/u, id);
    assert.doesNotMatch(english, /choose 1|option 1|Do you trust/iu, id);
    assert.doesNotMatch(renderStep('de', buildStep(id, view({ stage: 'stubs' }), fakeApi())), /COPILOT_ALLOW_ALL/u, id);
  }
});

test('an explanation block says what, where, why and what is verified afterwards', () => {
  const text = renderStep('de', buildStep('run-work', view(), fakeApi()));
  for (const part of ['DU BIST DRAN', 'Wo: /w/demo/demo', 'npm run start-work IS7', '/w/demo/demo_IS_7', 'Warum:', 'Danach prüft das Script:', 'https://github.com/me/demo/issues/7']) {
    assert.ok(text.includes(part), part);
  }
  assert.match(renderStep('en', buildStep('board-done', view({ lang: 'en' }), fakeApi())), /YOUR TURN: Board: set issue #7 to "Done"[\s\S]*only a human sets "Done"/u);
});

test('a board move waits for the human, then verifies the status and offers retry or abort', async () => {
  const state = { status: 'Backlog' };
  const aborted = session(['', '', 'a']);
  await assert.rejects(humanPause(aborted.io, buildStep('board-needs-research', view(), fakeApi(state))), PauseAborted);
  assert.match(aborted.out.join('\n'), /Prüfung fehlgeschlagen: Board-Status ist „Backlog“, erwartet „Needs Research“/u);

  const moved = session(['', () => { state.status = 'Needs Research'; return ''; }]);
  await humanPause(moved.io, buildStep('board-needs-research', view(), fakeApi(state)));
  assert.match(moved.out.join('\n'), /Prüfung fehlgeschlagen[\s\S]*Prüfung bestanden/u);
});

test('the optional reverse board moves of the cosmetic go-label sync explain the touch / workflow_dispatch and check the target status', async () => {
  const state = { status: 'Needs Research' };
  const back = buildStep('board-backlog-again', view(), fakeApi(state));
  assert.match(renderStep('de', back), /von „Needs Research“[\s\S]*auf „Backlog“[\s\S]*Kartenzug allein löst keinen Sync aus[\s\S]*Kommentar[\s\S]*workflow_dispatch/u);
  assert.match(await back.check(), /erwartet „Backlog“/u);
  state.status = 'Backlog';
  assert.equal(await back.check(), null);
  const again = renderStep('en', buildStep('board-needs-research-again', view({ lang: 'en' }), fakeApi(state)));
  assert.match(again, /from "Backlog"[\s\S]*to "Needs Research"[\s\S]*card move alone[\s\S]*comment[\s\S]*workflow_dispatch/u);
  assert.match(renderStep('en', buildStep('board-needs-research', view({ lang: 'en' }), fakeApi(state))), /card move alone does not start the sync[\s\S]*touches the issue[\s\S]*workflow_dispatch/u);
  assert.match(renderStep('de', buildStep('board-needs-research', view(), fakeApi(state))), /Kartenzug allein löst keinen Sync aus[\s\S]*fasst das Issue[\s\S]*Kommentar[\s\S]*workflow_dispatch/u);
});

test('"continue anyway" is only offered after a failed check and is logged', async () => {
  const { io, out } = session(['w', 'w']);
  assert.equal(await humanPause(io, buildStep('merge', view(), fakeApi({ pr: { state: 'OPEN', isDraft: false } }))), 'skipped');
  assert.match(out.join('\n'), /Prüfung fehlgeschlagen: Der PR ist OPEN[\s\S]*trotzdem weiter/u);
});

test('start-reqeng is verified by status, worktree and a changed issue', async () => {
  const state = { status: 'Needs Research', labels: ['squad', 'go:no'], exists: [], issue: { body: 'a', comments: 0 } };
  const api = fakeApi(state);
  const step = buildStep('run-reqeng', view(), api);
  await step.prepare();
  assert.match(await step.check(), /nicht genau eines der go-Labels go:needs-research/u);
  state.labels = ['squad', 'go:needs-research', 'go:yes'];
  assert.match(await step.check(), /nicht genau eines der go-Labels/u);
  state.labels = ['squad', 'go:needs-research'];
  assert.match(await step.check(), /Worktree \/w\/demo\/demo_IS_7 fehlt/u);
  state.exists = ['/w/demo/demo_IS_7'];
  assert.match(await step.check(), /Weder Issue-Text noch Kommentare/u);
  state.issue = { body: 'a', comments: 1 };
  assert.equal(await step.check(), null);
  state.labels = ['squad', 'go:yes'];
  assert.equal(await step.check(), null);
});

test('start-work, review and approve are verified through PR, worktree and reviews', async () => {
  const state = { status: 'Ready to Implement', labels: ['squad'], exists: [], prs: [] };
  const work = buildStep('run-work', view(), fakeApi(state));
  assert.match(await work.check(), /erwartet „In Progress“/u);
  Object.assign(state, { status: 'In Progress' });
  assert.match(await work.check(), /Kein offener PR/u);
  state.prs = [{ number: 9, headRefName: 'squad/7-snake' }];
  assert.match(await work.check(), /Worktree/u);
  state.exists = ['/w/demo/demo_IS_7', '/w/demo/demo_PR_9'];
  assert.equal(await work.check(), null);
  assert.equal(await buildStep('run-review', view(), fakeApi(state)).check(), null);

  const approve = buildStep('approve', view(), fakeApi(state));
  assert.match(await approve.check(), /go:yes/u);
  state.labels = ['squad', 'go:yes'];
  assert.match(await approve.check(), /erwartet „Ready to Implement“/u);
  state.status = 'Ready to Implement';
  assert.equal(await approve.check(), null);
  state.status = 'In Progress';
  assert.match(await buildStep('approve-pr', view(), fakeApi({ reviews: [{ author: 'bob', state: 'COMMENTED' }] })).check(), /Kein APPROVED-Review von bob/u);
  assert.equal(await buildStep('approve-pr', view(), fakeApi({ reviews: [{ author: 'Bob', state: 'APPROVED' }] })).check(), null);
});

test('the pr phase makes the human set exactly one release label before Ready for review', async () => {
  assert.deepEqual(PAUSE_PLAN.pr, ['pr-release-label', 'pr-ready']);
  const state = { prLabels: ['squad'] };
  const step = buildStep('pr-release-label', view(), fakeApi(state));
  assert.match(await step.check(), /weder release:yes noch release:no/u);
  state.prLabels = ['squad', 'release:yes', 'release:no'];
  assert.match(await step.check(), /gleichzeitig/u);
  state.prLabels = ['squad', 'release:no'];
  assert.equal(await step.check(), null);
  state.prLabels = ['release:yes'];
  assert.equal(await step.check(), null);
  const text = renderStep('en', buildStep('pr-release-label', view({ lang: 'en' }), fakeApi()));
  assert.match(text, /release:no/u);
  assert.match(text, /github\.com\/me\/demo\/pull\/9/u);
});

test('the approve pause is only the human half of the dual approval: go:yes is Tony\'s and set by the script', () => {
  const de = renderStep('de', buildStep('approve', view(), fakeApi()));
  assert.match(de, /hat Tony es schon am Ende der reqeng-Sitzung vergeben[\s\S]*Rolle von Tony \(Lead\) gesetzt – automatisiert, KEIN Mensch-Schritt[\s\S]*steht es schon, ändert das Script nichts/u);
  assert.match(de, /„Ready to Implement“/u);
  assert.doesNotMatch(de, /gh issue edit .*go:yes/u);
  assert.match(renderStep('en', buildStep('approve', view({ lang: 'en' }), fakeApi())), /Tony already set it[\s\S]*role of Tony \(the Lead\)[\s\S]*NOT a human step[\s\S]*changes nothing/u);
});

test('Ready for review needs a non-draft PR and an issue still In Progress; start-review leaves the status alone', async () => {
  const state = { status: 'In Progress', pr: { state: 'OPEN', isDraft: true } };
  const ready = buildStep('pr-ready', view(), fakeApi(state));
  assert.match(await ready.check(), /noch ein Draft/u);
  state.pr = { state: 'OPEN', isDraft: false };
  assert.equal(await ready.check(), null);
  state.status = 'Ready to Implement';
  assert.match(await ready.check(), /erwartet „In Progress“/u);

  state.status = 'In Progress';
  const run = buildStep('run-review', view({ stage: 'stubs' }), fakeApi({ ...state, exists: ['/w/demo/demo_PR_9'] }));
  assert.equal(await run.check(), null);
  assert.match(run.where + run.steps.join(' '), /Voraussetzung[\s\S]*kein Draft[\s\S]*Stage stubs/u);
  assert.match(await buildStep('run-review', view(), fakeApi({ ...state, exists: ['/w/demo/demo_PR_9'], status: 'In Review' })).check(), /erwartet „In Progress“/u);
});

test('without a reviewer account the author is refused by start-review: the check expects no review worktree', async () => {
  assert.deepEqual(PAUSE_PLAN.review.filter((id) => id.startsWith('run-review')), ['run-review', 'run-review-refused']);
  const solo = view({ reviewer: null, stage: 'stubs' });
  const state = { status: 'In Progress', exists: [] };
  const step = buildStep('run-review-refused', solo, fakeApi(state));
  assert.match(step.command, /npm run start-review -- --notmux --noprompt IS7$/u);
  assert.doesNotMatch(step.command, /GH_TOKEN/u);
  assert.match(renderStep('de', step), /cannot review their own PR/u);
  assert.equal(await step.check(), null);
  state.exists = ['/w/demo/demo_PR_9'];
  assert.match(await step.check(), /Gate hätte den Autor ablehnen müssen/u);
});

test('project settings are checked through the API: enabled built-ins fail project-settings, a hidden Labels field opens board-view', async () => {
  const settings = { workflows: ['Built-in-Workflows aktiv: Item closed – bitte deaktivieren.'], view: ['Das Feld „Labels“ ist in der Board-Ansicht nicht sichtbar.'] };
  const api = { ...fakeApi(), projectSettings: async () => settings };
  assert.match(await buildStep('project-settings', view(), api).check(), /Item closed/u);
  assert.match(await buildStep('view-labels', view(), api).check(), /Labels/u);
  settings.workflows = []; settings.view = [];
  assert.equal(await buildStep('project-settings', view(), api).check(), null);
  assert.equal(await buildStep('view-labels', view(), api).check(), null);
  assert.equal(buildStep('project-settings', view(), fakeApi()).check, null);
});

test('no pause text shows an unresolved link or value', () => {
  for (const [lang, ids] of ['de', 'en'].flatMap((l) => Object.values(PAUSE_PLAN).flat().map((id) => [l, [id]]))) {
    const text = renderStep(lang, buildStep(ids[0], view({ lang }), fakeApi()));
    assert.doesNotMatch(text, /undefined|\[object/u, `${lang}:${ids[0]}`);
  }
});
