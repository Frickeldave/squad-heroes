// Interactive mode of scripts/e2e-snake.mjs (`--interactive`): everything a human normally does (board moves,
// go:yes approval, starting the three flows, release label and PR ready, review, merge) is done by the human. The script pauses with an
// explanation block and verifies the outcome afterwards. Pure functions: all I/O goes through the injected `io`
// (say, ask) and `api` (gh and file lookups), so the pauses can be tested without GitHub.
import path from 'node:path';

export class PauseAborted extends Error {}

export const RELEASE_LABELS = ['release:yes', 'release:no'];

export const REVIEW_SCRIPT = { reqeng: 'start-reqeng', work: 'start-work', review: 'start-review' };

// Pause points per phase in order (conditional ones are marked in the phase code of e2e-snake.mjs).
export const PAUSE_PLAN = {
  'project-manual': ['project-settings'],
  issue: ['board-backlog'],
  reqeng: ['board-needs-research', 'run-reqeng'],
  approve: ['approve'],
  work: ['run-work'],
  pr: ['pr-release-label', 'pr-ready'],
  review: ['accept-invitation', 'run-review', 'approve-pr', 'review-comment'],
  merge: ['merge'],
  sync: ['board-in-review'],
  statuses: ['board-blocked', 'board-cancelled', 'board-done'],
};

const BOARD_FROM = { backlog: null, 'needs-research': 'Backlog', 'in-review': 'In Progress', blocked: 'In Review', cancelled: 'Blocked', done: 'Cancelled' };
const BOARD_NAME = { backlog: 'Backlog', 'needs-research': 'Needs Research', 'in-review': 'In Review', blocked: 'Blocked', cancelled: 'Cancelled', done: 'Done' };

const TEXT = {
  de: {
    header: (title) => `▶ DU BIST DRAN: ${title}`,
    where: 'Wo', command: 'Befehl', todo: 'Was tun', expected: 'Erwartet', why: 'Warum', verifies: 'Danach prüft das Script', links: 'Links',
    ask: '  [Enter] erledigt   [a] abbrechen > ',
    askRetry: '  [Enter] erneut prüfen   [w] trotzdem weiter   [a] abbrechen > ',
    checking: 'Prüfe …', passed: 'Prüfung bestanden.', failed: (problem) => `Prüfung fehlgeschlagen: ${problem}`, skipped: 'Prüfung übersprungen (trotzdem weiter).',
    noCheck: 'Keine automatische Prüfung möglich – bitte selbst sicherstellen, dass der Schritt erledigt ist.',
    aborted: (title) => `Abgebrochen im manuellen Schritt: ${title}`,
    nonTty: 'Der interaktive Modus (--interactive) braucht ein Terminal (TTY). Ohne TTY bitte --yes-manual verwenden (automatisiert).',
    intro: (v) => [
      `INTERAKTIVER MODUS – du übernimmst die Schritte, die ein Mensch normalerweise macht: ${v.pauses}.`,
      'Das Script legt Repo, Project und Issue an, hält an jeder Stelle an, erklärt den Schritt und prüft danach das Ergebnis.',
      `Wichtig: Am Ende wird das Testrepo gelöscht (auch bei Strg+C), außer mit --keep. Vorhandene Arbeit bleibt nur mit --keep erhalten.`,
    ],
    keepOffer: 'Empfehlung: Testrepo, Project und Worktrees am Ende behalten (--keep), damit du in Ruhe nachsehen kannst. Jetzt --keep aktivieren?',
    wrongStatus: (found, wanted) => `Board-Status ist „${found ?? 'leer'}“, erwartet „${wanted}“.`,
    noItem: 'Das Issue ist nicht im Project.',
    stages: { stubs: 'Stage stubs: der Befehl enthält die Stub-Umgebung (deterministischer Copilot-Ersatz).', real: 'Stage real: du arbeitest in der echten Copilot-Sitzung (Modell laut .squad/heroes.json).' },
    'project-settings': {
      title: 'Project-Workflows einstellen',
      where: (v) => `Im Browser: ${v.projectUrl ?? 'Project des Testrepos'} → Einstellungen (…) → Workflows`,
      steps: (v) => [
        `Deaktiviere: ${v.builtins.map((name) => `"${name}"`).join(', ')}.`,
        '"Item added to project": aktiviert lassen, Ziel „Set Status → Backlog“ einstellen.',
        'Spalten „Done“ und „Cancelled“ in der Board-Ansicht ausblenden (optional).',
      ],
      expected: 'Nur der Workflow „Item added to project“ ist aktiv und setzt Backlog.',
      why: 'Built-in-Workflows würden den Board-Status hinter dem Rücken der Flows ändern; der Status gehört den Flows und dem Menschen.',
      verifies: 'Keine API-Prüfung möglich; du bestätigst den Schritt.',
    },
    'board-status': {
      title: (v) => `Board: Issue #${v.issue} auf „${v.to}“ setzen`,
      steps: (v) => [
        `Öffne das Project-Board: ${v.projectUrl ?? '(Project des Testrepos)'}`,
        `Setze Issue #${v.issue}${v.from ? ` von „${v.from}“` : ''} auf „${v.to}“ (Karte ziehen oder in der Karte das Feld Status ändern).`,
      ],
      expected: (v) => `Das Issue steht im Board auf „${v.to}“.`,
      verifies: (v) => `Das Script liest den Board-Status per GraphQL und erwartet „${v.to}“.`,
      why: {
        backlog: 'Neue Issues starten im Backlog. „Item added to project“ setzt das normalerweise; hat es nicht gegriffen, setzt du den Status von Hand.',
        'needs-research': 'Der Board-Status ist führend. start-reqeng startet nur ab „Needs Research“ (oder „Ready to Implement“); die Freigabe zur Anforderungsarbeit ist ein menschlicher Übergang.',
        'in-review': 'Der Sync-Workflow hat In Progress → In Review nicht gesetzt; ersatzweise setzt du den Status.',
        blocked: 'Blocked, Cancelled und Done setzt ausschließlich ein Mensch; kein Flow und kein Workflow schreibt sie.',
        cancelled: 'Blocked, Cancelled und Done setzt ausschließlich ein Mensch; kein Flow und kein Workflow schreibt sie.',
        done: 'Done ist der menschliche Abschluss nach Merge und Abnahme; kein Flow und kein Workflow schreibt ihn.',
      },
    },
    'run-reqeng': {
      title: 'Workflow 1/3 starten: npm run start-reqeng',
      steps: (v) => [
        'Führe den Befehl aus. Es öffnet sich eine Copilot-Sitzung (Pepper, Requirements Engineering).',
        'Beantworte die Fragen der Sitzung (Pepper gibt zu jeder Frage eine Empfehlung); die Spezifikation wird ins Issue geschrieben.',
        'Beende die Sitzung (/exit oder Strg+C), dann hier Enter drücken.',
      ],
      expected: (v) => `Worktree ${v.worktree}; Issue #${v.issue} enthält Fragenblock bzw. Spezifikation; Status bleibt „Needs Research“.`,
      why: 'start-reqeng prüft die Gates, richtet den Worktree ein und startet die Anforderungsarbeit. Das Starten des Flows ist ein Mensch-Schritt.',
      verifies: 'Board-Status „Needs Research“, Worktree vorhanden, Issue-Text oder Kommentare gegenüber vorher geändert.',
      problems: {
        worktree: (v) => `Worktree ${v.worktree} fehlt – wurde start-reqeng wirklich gestartet (siehe Fehlermeldung des Befehls)?`,
        unchanged: 'Weder Issue-Text noch Kommentare haben sich geändert – hat die Sitzung Fragen oder Spezifikation ins Issue geschrieben?',
      },
    },
    approve: {
      title: 'Spezifikation freigeben (go:yes + Ready to Implement)',
      steps: (v) => [
        `Lies die Spezifikation im Issue: ${v.issueUrl}`,
        `Setze das Label go:yes (Issue-Seite → Labels, oder: gh issue edit ${v.issue} --repo ${v.slug} --add-label go:yes).`,
        `Setze Issue #${v.issue} im Board von „Needs Research“ auf „Ready to Implement“: ${v.projectUrl ?? '(Project des Testrepos)'}`,
      ],
      expected: 'Label go:yes gesetzt und Board-Status „Ready to Implement“.',
      why: 'go:yes und „Ready to Implement“ sind die menschliche Freigabe; start-work verweigert den Start ohne beides (Gate).',
      verifies: 'Label go:yes am Issue und Board-Status „Ready to Implement“.',
      problems: { label: 'Das Label go:yes fehlt am Issue.' },
    },
    'run-work': {
      title: 'Workflow 2/3 starten: npm run start-work',
      steps: () => [
        'Führe den Befehl aus. Das Script legt Branch, Worktree und Draft-PR an und setzt den Status auf „In Progress“.',
        'Lass Copilot die Aufgabe in der Sitzung umsetzen (Snake inkl. Tests), committen und pushen.',
        'Beende die Sitzung (/exit oder Strg+C), dann hier Enter drücken.',
      ],
      expected: (v) => `Branch squad/${v.issue}-<slug>, Worktree ${v.worktree}, offener Draft-PR mit „Closes #${v.issue}“, Status „In Progress“.`,
      why: 'start-work prüft die Gates (go:yes, Ready to Implement, alleiniger Assignee), setzt In Progress und startet die Umsetzung. Das Starten ist ein Mensch-Schritt.',
      verifies: 'Board-Status „In Progress“, offener PR auf squad/<n>-…, Worktree vorhanden (danach: Snake-Dateien, npm test und npm run dev liefert die Spielseite).',
      problems: {
        pr: (v) => `Kein offener PR auf einem Branch squad/${v.issue}-… gefunden.`,
        worktree: (v) => `Worktree ${v.worktree} fehlt.`,
      },
    },
    'pr-release-label': {
      title: 'Release-Label am PR setzen (release:no oder release:yes)',
      steps: (v) => [
        `Öffne den PR ${v.prUrl} und setze rechts unter „Labels“ genau eines der beiden Labels: release:no (Empfehlung für den Snake-Test, keine Versionsänderung) oder release:yes.`,
        `Oder: gh pr edit ${v.pr} --repo ${v.slug} --add-label release:no`,
        'release:no verlangt dieselbe package.json-Version wie der Merge-Base (der Snake-PR ändert sie nicht); release:yes verlangt eine höhere Version als alle Releases und die Repository-Variable HEROES_RELEASE_TAG_PREFIX.',
      ],
      expected: 'Am PR hängt genau eines der Labels release:yes und release:no; der Check „Heroes release label“ startet dadurch neu.',
      why: 'Das Release-Gate (Check „Heroes release label“, scripts/check-release-label.mjs) verlangt an jedem PR genau eines von release:yes und release:no und schlägt sonst fehl. Ob der PR eine neue Version ausliefert, entscheidet ein Mensch; start-work legt den PR ohne Label an.',
      verifies: 'Genau ein Release-Label am PR. Danach wartet das Script auf den durch das Label neu gestarteten Lauf des Checks (nicht auf den alten, fehlgeschlagenen) und auf alle Checks.',
      problems: {
        none: 'Am PR hängt weder release:yes noch release:no.',
        both: 'Am PR hängen release:yes und release:no gleichzeitig – entferne eines der beiden.',
      },
    },
    'pr-ready': {
      title: 'Draft-PR als bereit markieren',
      steps: (v) => [`Markiere PR #${v.pr} als „Ready for review“: ${v.prUrl} (oder: gh pr ready ${v.pr} --repo ${v.slug}).`],
      expected: 'Der PR ist kein Draft mehr.',
      why: 'start-review akzeptiert nur bereite PRs; das Freigeben zum Review ist ein Mensch-Schritt. Danach wartet das Script auf die Checks.',
      verifies: 'PR ist nicht mehr Draft (danach: auf frischen Lauf des Release-Checks warten, dann gh pr checks --watch).',
      problems: { draft: 'Der PR ist noch ein Draft.' },
    },
    'accept-invitation': {
      title: (v) => `Einladung für ${v.reviewer} annehmen`,
      steps: (v) => [`Als ${v.reviewer} im Browser anmelden und die Einladung zu ${v.slug} annehmen: https://github.com/${v.slug}/invitations`],
      expected: (v) => `${v.reviewer} hat Schreibrechte im Testrepo.`,
      why: 'Ein Reviewer braucht Zugriff; der PR-Autor darf den eigenen PR nicht reviewen.',
      verifies: (v) => `Die Collaborator-Berechtigung von ${v.reviewer} ist write oder admin.`,
      problems: { pending: 'Die Einladung ist noch nicht angenommen.' },
    },
    'run-review': {
      title: 'Workflow 3/3 starten: npm run start-review',
      steps: (v) => [
        `Führe den Befehl als zweiter Account (${v.reviewer}) aus; der Präfix GH_TOKEN=… nutzt dessen Anmeldung, ohne den aktiven gh-Account zu wechseln.`,
        'Lass Copilot den PR in der Sitzung prüfen; die Findings werden dort ausgegeben (Empfehlung, kein Approve).',
        'Beende die Sitzung (/exit oder Strg+C), dann hier Enter drücken.',
      ],
      expected: (v) => `Review-Worktree ${v.reviewWorktree} am PR-Head; Findings im Terminal.`,
      why: 'start-review prüft die Gates (Reviewer ≠ Autor, angefragter Reviewer, PR bereit, Status „In Progress“) und startet die Prüfung. Das Starten ist ein Mensch-Schritt.',
      verifies: 'Review-Worktree vorhanden.',
      problems: { worktree: (v) => `Review-Worktree ${v.reviewWorktree} fehlt – wurde start-review wirklich gestartet?` },
    },
    'approve-pr': {
      title: (v) => `PR als ${v.reviewer} freigeben (Approve)`,
      steps: (v) => [
        `Prüfe die Findings aus der Review-Sitzung. Sind keine offen, gib den PR frei: ${v.prUrl} → Review → Approve.`,
        `Oder: GH_TOKEN=$(gh auth token -u ${v.reviewer}) gh pr review ${v.pr} --repo ${v.slug} --approve`,
      ],
      expected: 'Der PR hat ein Review im Status APPROVED.',
      why: 'Das Review-Flow gibt nur eine Empfehlung ab; Approve ist eine menschliche Entscheidung.',
      verifies: (v) => `Ein Review von ${v.reviewer} mit Status APPROVED.`,
      problems: { none: (v) => `Kein APPROVED-Review von ${v.reviewer} gefunden.` },
    },
    'review-comment': {
      title: 'Review als Kommentar hinterlassen (kein zweiter Account)',
      steps: (v) => [
        'Ohne --reviewer-account darf der PR-Autor start-review nicht ausführen (eigenes PR). Wer einen zweiten Account hat, startet den Test mit --reviewer-account NAME.',
        `Hinterlasse ein Review-Kommentar: ${v.prUrl} → Review → Comment (oder: gh pr review ${v.pr} --repo ${v.slug} --comment --body "E2E-Review: keine Findings").`,
      ],
      expected: 'Der PR hat mindestens ein Review.',
      why: 'Ersatz für den Review-Schritt, damit der Merge danach fachlich begründet ist.',
      verifies: 'Mindestens ein Review am PR.',
      problems: { none: 'Am PR gibt es noch kein Review.' },
    },
    merge: {
      title: 'PR mergen (Squash)',
      steps: (v) => [
        `Merge (Squash) im Browser: ${v.prUrl} → „Squash and merge“.`,
        `Oder: gh pr merge ${v.pr} --repo ${v.slug} --squash${v.admin ? ' --admin' : ' (bei Branch-Schutz zusätzlich --admin)'}`,
      ],
      expected: 'Der PR ist gemergt (MERGED), der Branch liegt in main.',
      why: 'Der Merge ist die menschliche Abnahme. Er löst den Sync-Workflow aus, der In Progress → In Review setzt.',
      verifies: 'PR-Status MERGED (danach wartet das Script auf den Lauf von heroes-sync-project-board.yml).',
      problems: { open: (v) => `Der PR ist ${v.state || 'nicht lesbar'}, erwartet MERGED.` },
    },
  },
  en: {
    header: (title) => `▶ YOUR TURN: ${title}`,
    where: 'Where', command: 'Command', todo: 'What to do', expected: 'Expected', why: 'Why', verifies: 'The script then verifies', links: 'Links',
    ask: '  [Enter] done   [a] abort > ',
    askRetry: '  [Enter] check again   [w] continue anyway   [a] abort > ',
    checking: 'Checking …', passed: 'Check passed.', failed: (problem) => `Check failed: ${problem}`, skipped: 'Check skipped (continuing anyway).',
    noCheck: 'No automatic check possible – please make sure yourself that the step is done.',
    aborted: (title) => `Aborted in the manual step: ${title}`,
    nonTty: 'Interactive mode (--interactive) needs a terminal (TTY). Without a TTY use --yes-manual (automated).',
    intro: (v) => [
      `INTERACTIVE MODE – you take over the steps a human normally does: ${v.pauses}.`,
      'The script creates repo, project, and issue, pauses at every such step, explains it, and verifies the result afterwards.',
      'Important: the test repo is deleted at the end (also on Ctrl+C) unless you use --keep. Existing work survives only with --keep.',
    ],
    keepOffer: 'Recommendation: keep test repo, project, and worktrees at the end (--keep) so you can inspect them. Enable --keep now?',
    wrongStatus: (found, wanted) => `Board status is "${found ?? 'empty'}", expected "${wanted}".`,
    noItem: 'The issue is not in the project.',
    stages: { stubs: 'Stage stubs: the command includes the stub environment (deterministic Copilot substitute).', real: 'Stage real: you work in the real Copilot session (model per .squad/heroes.json).' },
    'project-settings': {
      title: 'Configure the project workflows',
      where: (v) => `In the browser: ${v.projectUrl ?? 'project of the test repo'} → Settings (…) → Workflows`,
      steps: (v) => [
        `Disable: ${v.builtins.map((name) => `"${name}"`).join(', ')}.`,
        'Keep "Item added to project" enabled and set its target to "Set Status → Backlog".',
        'Hide the "Done" and "Cancelled" columns in the board view (optional).',
      ],
      expected: 'Only the workflow "Item added to project" is active and sets Backlog.',
      why: 'Built-in workflows would change the board status behind the back of the flows; the status belongs to the flows and the human.',
      verifies: 'No API check possible; you confirm the step.',
    },
    'board-status': {
      title: (v) => `Board: set issue #${v.issue} to "${v.to}"`,
      steps: (v) => [
        `Open the project board: ${v.projectUrl ?? '(project of the test repo)'}`,
        `Set issue #${v.issue}${v.from ? ` from "${v.from}"` : ''} to "${v.to}" (drag the card or change the Status field in the card).`,
      ],
      expected: (v) => `The issue is on "${v.to}" in the board.`,
      verifies: (v) => `The script reads the board status via GraphQL and expects "${v.to}".`,
      why: {
        backlog: 'New issues start in Backlog. "Item added to project" normally sets it; if it did not, you set the status by hand.',
        'needs-research': 'The board status is leading. start-reqeng only starts from "Needs Research" (or "Ready to Implement"); releasing requirements work is a human transition.',
        'in-review': 'The sync workflow did not set In Progress → In Review; as a substitute you set the status.',
        blocked: 'Blocked, Cancelled, and Done are set by a human only; no flow and no workflow writes them.',
        cancelled: 'Blocked, Cancelled, and Done are set by a human only; no flow and no workflow writes them.',
        done: 'Done is the human closing step after merge and acceptance; no flow and no workflow writes it.',
      },
    },
    'run-reqeng': {
      title: 'Start workflow 1/3: npm run start-reqeng',
      steps: () => [
        'Run the command. A Copilot session opens (Pepper, requirements engineering).',
        'Answer the questions of the session (Pepper gives a recommendation for every question); the specification is written into the issue.',
        'End the session (/exit or Ctrl+C), then press Enter here.',
      ],
      expected: (v) => `Worktree ${v.worktree}; issue #${v.issue} contains the question block or specification; status stays "Needs Research".`,
      why: 'start-reqeng checks the gates, sets up the worktree, and starts the requirements work. Starting the flow is a human step.',
      verifies: 'Board status "Needs Research", worktree present, issue text or comments changed compared with before.',
      problems: {
        worktree: (v) => `Worktree ${v.worktree} is missing – was start-reqeng really started (see the command's error message)?`,
        unchanged: 'Neither the issue text nor the comments changed – did the session write questions or the specification into the issue?',
      },
    },
    approve: {
      title: 'Approve the specification (go:yes + Ready to Implement)',
      steps: (v) => [
        `Read the specification in the issue: ${v.issueUrl}`,
        `Set the label go:yes (issue page → Labels, or: gh issue edit ${v.issue} --repo ${v.slug} --add-label go:yes).`,
        `Move issue #${v.issue} in the board from "Needs Research" to "Ready to Implement": ${v.projectUrl ?? '(project of the test repo)'}`,
      ],
      expected: 'Label go:yes set and board status "Ready to Implement".',
      why: 'go:yes and "Ready to Implement" are the human approval; start-work refuses to start without both (gate).',
      verifies: 'Label go:yes on the issue and board status "Ready to Implement".',
      problems: { label: 'The label go:yes is missing on the issue.' },
    },
    'run-work': {
      title: 'Start workflow 2/3: npm run start-work',
      steps: () => [
        'Run the command. The script creates branch, worktree, and draft PR and sets the status to "In Progress".',
        'Let Copilot implement the task in the session (Snake incl. tests), then commit and push.',
        'End the session (/exit or Ctrl+C), then press Enter here.',
      ],
      expected: (v) => `Branch squad/${v.issue}-<slug>, worktree ${v.worktree}, open draft PR with "Closes #${v.issue}", status "In Progress".`,
      why: 'start-work checks the gates (go:yes, Ready to Implement, sole assignee), sets In Progress, and starts the implementation. Starting it is a human step.',
      verifies: 'Board status "In Progress", open PR on squad/<n>-…, worktree present (afterwards: Snake files, npm test, and npm run dev serves the game page).',
      problems: {
        pr: (v) => `No open PR on a branch squad/${v.issue}-… found.`,
        worktree: (v) => `Worktree ${v.worktree} is missing.`,
      },
    },
    'pr-release-label': {
      title: 'Set the release label on the PR (release:no or release:yes)',
      steps: (v) => [
        `Open the PR ${v.prUrl} and set exactly one of the two labels under "Labels" on the right: release:no (recommended for the Snake test, no version change) or release:yes.`,
        `Or: gh pr edit ${v.pr} --repo ${v.slug} --add-label release:no`,
        'release:no requires the same package.json version as the merge base (the Snake PR does not change it); release:yes requires a version above every release and the repository variable HEROES_RELEASE_TAG_PREFIX.',
      ],
      expected: 'The PR carries exactly one of the labels release:yes and release:no; this restarts the check "Heroes release label".',
      why: 'The release gate (check "Heroes release label", scripts/check-release-label.mjs) requires exactly one of release:yes and release:no on every PR and fails otherwise. A human decides whether the PR ships a new version; start-work creates the PR without a label.',
      verifies: 'Exactly one release label on the PR. Afterwards the script waits for the check run restarted by the label (not for the old failed one) and for all checks.',
      problems: {
        none: 'The PR carries neither release:yes nor release:no.',
        both: 'The PR carries release:yes and release:no at the same time – remove one of them.',
      },
    },
    'pr-ready': {
      title: 'Mark the draft PR as ready',
      steps: (v) => [`Mark PR #${v.pr} as "Ready for review": ${v.prUrl} (or: gh pr ready ${v.pr} --repo ${v.slug}).`],
      expected: 'The PR is no longer a draft.',
      why: 'start-review only accepts ready PRs; releasing for review is a human step. The script then waits for the checks.',
      verifies: 'The PR is no longer a draft (afterwards: wait for the fresh release check run, then gh pr checks --watch).',
      problems: { draft: 'The PR is still a draft.' },
    },
    'accept-invitation': {
      title: (v) => `Accept the invitation for ${v.reviewer}`,
      steps: (v) => [`Sign in as ${v.reviewer} in the browser and accept the invitation to ${v.slug}: https://github.com/${v.slug}/invitations`],
      expected: (v) => `${v.reviewer} has write access to the test repo.`,
      why: 'A reviewer needs access; the PR author must not review their own PR.',
      verifies: (v) => `The collaborator permission of ${v.reviewer} is write or admin.`,
      problems: { pending: 'The invitation has not been accepted yet.' },
    },
    'run-review': {
      title: 'Start workflow 3/3: npm run start-review',
      steps: (v) => [
        `Run the command as the second account (${v.reviewer}); the GH_TOKEN=… prefix uses its login without switching the active gh account.`,
        'Let Copilot review the PR in the session; the findings are printed there (recommendation, no approve).',
        'End the session (/exit or Ctrl+C), then press Enter here.',
      ],
      expected: (v) => `Review worktree ${v.reviewWorktree} at the PR head; findings in the terminal.`,
      why: 'start-review checks the gates (reviewer ≠ author, requested reviewer, PR ready, status "In Progress") and starts the review. Starting it is a human step.',
      verifies: 'Review worktree present.',
      problems: { worktree: (v) => `Review worktree ${v.reviewWorktree} is missing – was start-review really started?` },
    },
    'approve-pr': {
      title: (v) => `Approve the PR as ${v.reviewer}`,
      steps: (v) => [
        `Check the findings of the review session. If none are open, approve the PR: ${v.prUrl} → Review → Approve.`,
        `Or: GH_TOKEN=$(gh auth token -u ${v.reviewer}) gh pr review ${v.pr} --repo ${v.slug} --approve`,
      ],
      expected: 'The PR has a review with state APPROVED.',
      why: 'The review flow only gives a recommendation; approving is a human decision.',
      verifies: (v) => `A review by ${v.reviewer} with state APPROVED.`,
      problems: { none: (v) => `No APPROVED review by ${v.reviewer} found.` },
    },
    'review-comment': {
      title: 'Leave a review comment (no second account)',
      steps: (v) => [
        'Without --reviewer-account the PR author must not run start-review (own PR). If you have a second account, start the test with --reviewer-account NAME.',
        `Leave a review comment: ${v.prUrl} → Review → Comment (or: gh pr review ${v.pr} --repo ${v.slug} --comment --body "E2E review: no findings").`,
      ],
      expected: 'The PR has at least one review.',
      why: 'Substitute for the review step so that the merge afterwards has a reason.',
      verifies: 'At least one review on the PR.',
      problems: { none: 'The PR has no review yet.' },
    },
    merge: {
      title: 'Merge the PR (squash)',
      steps: (v) => [
        `Merge (squash) in the browser: ${v.prUrl} → "Squash and merge".`,
        `Or: gh pr merge ${v.pr} --repo ${v.slug} --squash${v.admin ? ' --admin' : ' (with branch protection add --admin)'}`,
      ],
      expected: 'The PR is merged (MERGED), the branch is in main.',
      why: 'The merge is the human acceptance. It triggers the sync workflow, which sets In Progress → In Review.',
      verifies: 'PR state MERGED (afterwards the script waits for the run of heroes-sync-project-board.yml).',
      problems: { open: (v) => `The PR is ${v.state || 'unreadable'}, expected MERGED.` },
    },
  },
};

export const MESSAGE_KEYS = (lang) => Object.keys(TEXT[lang]);

const lookup = (lang, ...keys) => keys.reduce((node, key) => node?.[key], TEXT[lang] ?? TEXT.de);
const text = (lang, keys, vars) => {
  const value = lookup(lang, ...keys);
  return typeof value === 'function' ? value(vars) : value;
};

const stubPrefix = (v, flow) => [
  `PATH="${path.join(v.workdir, 'stub-bin')}:$PATH"`, `E2E_STUB_FLOW=${flow}`, `E2E_STUB_ISSUE=${v.issue ?? ''}`, `E2E_STUB_PR=${v.pr ?? ''}`,
];

// The exact command a human types for one of the three flows, including the stub environment in stage stubs.
export function flowCommand(v, flow, ref = `IS${v.issue}`) {
  const script = REVIEW_SCRIPT[flow];
  const prefix = [];
  if (flow === 'review' && v.reviewer) prefix.push(`GH_TOKEN=$(gh auth token -u ${v.reviewer})`);
  if (v.stage === 'stubs') return [...prefix, ...stubPrefix(v, flow), 'npm', 'run', script, '--', '--notmux', '--noprompt', ref].join(' ');
  return [...prefix, 'npm', 'run', script, ref].join(' ');
}

export const worktreePath = (v, kind, number) => path.join(v.workdir, `${v.repo}_${kind}_${number}`);

// Builds the pause definition for one step id. `v` is the run view (see viewOf in e2e-snake.mjs), `api` the injected lookups.
export function buildStep(id, v, api) {
  const lang = v.lang === 'en' ? 'en' : 'de';
  const issueUrl = `https://github.com/${v.slug}/issues/${v.issue}`;
  const prUrl = `https://github.com/${v.slug}/pull/${v.pr}`;
  const view = { ...v, issueUrl, prUrl, reviewWorktree: worktreePath(v, 'PR', v.pr), worktree: worktreePath(v, 'IS', v.issue), builtins: v.builtins ?? [] };
  const t = (...keys) => text(lang, keys, view);
  const wrongStatus = (found, wanted) => TEXT[lang].wrongStatus(found, wanted);
  const statusProblem = async (wanted) => {
    const found = await api.status();
    if (!found.item) return TEXT[lang].noItem;
    return found.status === wanted ? null : wrongStatus(found.status, wanted);
  };
  const first = async (...checks) => {
    for (const check of checks) { const problem = await check(); if (problem) return problem; }
    return null;
  };
  const base = { id, links: [v.projectUrl, v.issue ? issueUrl : null, v.pr ? prUrl : null].filter(Boolean) };
  const stageNote = t('stages', v.stage);
  const flowStep = (flow, key, extra) => ({
    ...base,
    title: t(key, 'title'),
    where: `${v.repoDir} (${lang === 'de' ? 'Haupt-Checkout des Testrepos, eigenes Terminal' : 'main checkout of the test repo, separate terminal'})`,
    command: flowCommand(v, flow),
    steps: [...text(lang, [key, 'steps'], view), stageNote],
    expected: text(lang, [key, 'expected'], view),
    why: t(key, 'why'),
    verifies: t(key, 'verifies'),
    ...extra,
  });
  const p = (key, name) => text(lang, [key, 'problems', name], view);

  if (id.startsWith('board-')) {
    const slugId = id.slice('board-'.length);
    const to = BOARD_NAME[slugId];
    const from = BOARD_FROM[slugId];
    const bv = { ...view, to, from };
    return {
      ...base, title: text(lang, ['board-status', 'title'], bv), where: v.projectUrl ?? 'Project-Board',
      steps: text(lang, ['board-status', 'steps'], bv), expected: text(lang, ['board-status', 'expected'], bv),
      why: text(lang, ['board-status', 'why', slugId], bv), verifies: text(lang, ['board-status', 'verifies'], bv),
      check: () => statusProblem(to),
    };
  }
  switch (id) {
    case 'project-settings':
      return { ...base, title: t(id, 'title'), where: t(id, 'where'), steps: t(id, 'steps'), expected: t(id, 'expected'), why: t(id, 'why'), verifies: t(id, 'verifies'), check: null };
    case 'run-reqeng': {
      let baseline = null;
      return flowStep('reqeng', id, {
        prepare: async () => { baseline = await api.issue(); },
        check: () => first(
          () => statusProblem('Needs Research'),
          () => (api.exists(view.worktree) ? null : p(id, 'worktree')),
          async () => {
            const now = await api.issue();
            return baseline && now && now.body === baseline.body && now.comments === baseline.comments ? p(id, 'unchanged') : null;
          },
        ),
      });
    }
    case 'approve':
      return {
        ...base, title: t(id, 'title'), where: v.projectUrl ?? issueUrl, steps: t(id, 'steps'), expected: t(id, 'expected'), why: t(id, 'why'), verifies: t(id, 'verifies'),
        check: () => first(async () => ((await api.labels()).includes('go:yes') ? null : p(id, 'label')), () => statusProblem('Ready to Implement')),
      };
    case 'run-work':
      return flowStep('work', id, {
        check: () => first(
          () => statusProblem('In Progress'),
          async () => ((await api.prs()).some((pr) => pr.headRefName.startsWith(`squad/${v.issue}-`)) ? null : p(id, 'pr')),
          () => (api.exists(view.worktree) ? null : p(id, 'worktree')),
        ),
      });
    case 'pr-release-label':
      return {
        ...base, title: t(id, 'title'), where: prUrl, steps: t(id, 'steps'), expected: t(id, 'expected'), why: t(id, 'why'), verifies: t(id, 'verifies'),
        check: async () => {
          const found = (await api.prLabels()).filter((name) => RELEASE_LABELS.includes(name));
          return found.length === 1 ? null : p(id, found.length ? 'both' : 'none');
        },
      };
    case 'pr-ready':
      return {
        ...base, title: t(id, 'title'), where: prUrl, steps: t(id, 'steps'), expected: t(id, 'expected'), why: t(id, 'why'), verifies: t(id, 'verifies'),
        check: async () => ((await api.pr())?.isDraft === false ? null : p(id, 'draft')),
      };
    case 'accept-invitation':
      return {
        ...base, title: t(id, 'title'), where: `https://github.com/${v.slug}/invitations`, steps: t(id, 'steps'), expected: t(id, 'expected'), why: t(id, 'why'), verifies: t(id, 'verifies'),
        check: async () => (/write|admin/u.test(await api.permission(v.reviewer)) ? null : p(id, 'pending')),
      };
    case 'run-review':
      return flowStep('review', id, { check: () => (api.exists(view.reviewWorktree) ? null : p(id, 'worktree')) });
    case 'approve-pr':
      return {
        ...base, title: t(id, 'title'), where: prUrl, steps: t(id, 'steps'), expected: t(id, 'expected'), why: t(id, 'why'), verifies: t(id, 'verifies'),
        check: async () => ((await api.reviews()).some((review) => review.state === 'APPROVED' && review.author?.toLowerCase() === v.reviewer.toLowerCase()) ? null : p(id, 'none')),
      };
    case 'review-comment':
      return {
        ...base, title: t(id, 'title'), where: prUrl, steps: t(id, 'steps'), expected: t(id, 'expected'), why: t(id, 'why'), verifies: t(id, 'verifies'),
        check: async () => ((await api.reviews()).length ? null : p(id, 'none')),
      };
    case 'merge':
      return {
        ...base, title: t(id, 'title'), where: prUrl, steps: t(id, 'steps'), expected: t(id, 'expected'), why: t(id, 'why'), verifies: t(id, 'verifies'),
        check: async () => { const state = (await api.pr())?.state; return state === 'MERGED' ? null : text(lang, [id, 'problems', 'open'], { state }); },
      };
    default:
      throw new Error(`unknown interactive step: ${id}`);
  }
}

export function introLines(lang, phases = Object.keys(PAUSE_PLAN)) {
  const names = { de: 'Board-Übergänge, Freigabe go:yes, Start von start-reqeng/start-work/start-review, Release-Label und „Ready for review“ am PR, Review, Merge', en: 'board transitions, go:yes approval, starting start-reqeng/start-work/start-review, release label and "Ready for review" on the PR, review, merge' };
  return TEXT[lang === 'en' ? 'en' : 'de'].intro({ pauses: names[lang === 'en' ? 'en' : 'de'], phases });
}

export const keepOffer = (lang) => TEXT[lang === 'en' ? 'en' : 'de'].keepOffer;
export const nonTtyMessage = (lang) => TEXT[lang === 'en' ? 'en' : 'de'].nonTty;

// Problem message for an unusable interactive invocation (checked before anything is created), or null.
export function interactiveProblem(options, isTTY) {
  if (!options.interactive) return null;
  if (!options.preflightOnly && !isTTY) return nonTtyMessage(options.language);
  return null;
}

export function renderStep(lang, step) {
  const L = TEXT[lang === 'en' ? 'en' : 'de'];
  const bar = '═'.repeat(70);
  const lines = ['', bar, L.header(step.title), '─'.repeat(70)];
  if (step.where) lines.push(`${L.where}: ${step.where}`);
  if (step.command) lines.push(`${L.command}:`, `  ${step.command}`);
  lines.push(`${L.todo}:`);
  step.steps.forEach((entry, index) => lines.push(`  ${index + 1}. ${entry}`));
  if (step.expected) lines.push(`${L.expected}: ${step.expected}`);
  if (step.why) lines.push(`${L.why}: ${step.why}`);
  lines.push(`${L.verifies}: ${step.verifies ?? L.noCheck}`);
  if (step.links?.length) lines.push(`${L.links}: ${step.links.join('  ')}`);
  lines.push(bar);
  return lines.join('\n');
}

// Shows the step, waits for the human and verifies the outcome. Retry, continue anyway or abort after a failed check.
export async function humanPause({ say, ask, lang = 'de' }, step) {
  const L = TEXT[lang === 'en' ? 'en' : 'de'];
  await step.prepare?.();
  say(renderStep(lang, step));
  let answer = (await ask(L.ask)).trim().toLowerCase();
  let failed = false;
  for (;;) {
    if (answer === 'a') throw new PauseAborted(L.aborted(step.title));
    if (answer === 'w' && failed) { say(`  ! ${L.skipped}`); return; }
    if (!step.check) return;
    say(`  ${L.checking}`);
    const problem = await step.check();
    if (!problem) { say(`  ✔ ${L.passed}`); return; }
    say(`  ✘ ${L.failed(problem)}`);
    failed = true;
    answer = (await ask(L.askRetry)).trim().toLowerCase();
  }
}
