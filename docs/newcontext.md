# Übergabe für eine neue Session (intern)

Interne Übergabe, nicht in den READMEs verlinkt und nicht Teil der Paritätstests (nur deutsch). Stand: 2026-11-30.

## Ziel und Kontext

- Issue #329 in `adesso-dzadjhac/CRAFT-webshell`: Workflow überarbeiten, Skripte updaten, Add-ons ersetzen.
- Draft-PR #333 → `dev`, Branch `feat/issue-329-workflow-uberarbeiten-scripte-updaten-addons-ers`, Worktree `/home/dakoenig/CRAFT-webshell_IS_329`.
- Der Code liegt im separaten Repo `/home/dakoenig/squad-heroes` (Branch `main`). Nur lokale Commits, nicht gepusht; Push auf `Frickeldave/squad-heroes` ist nicht möglich (403).
- Issue-Kommentar bisher: https://github.com/adesso-dzadjhac/CRAFT-webshell/issues/329#issuecomment-7278717512

## Rollen und Regeln

- Der Squad-Coordinator dispatcht, er implementiert nie selbst. Nick (`squad:nick`) schreibt Code, Maria die Doku.
- Vor Abschluss einen Issue-Kommentar posten (Validierung und Ergebnis).
- Vorrangordnung: `no_sync/supplierpulse` > `no_sync/issue-973.md` > Session-Entscheidungen.

## Commits seit f47a285

24fda23 (Start-Flows: Gates, Worktree, tmux), ad0452a (Sync nur bei Merge in den Integrations-Branch, GraphQL-Closing-Refs), 88ce7eb (lange de/en-Prompts, fixreviewcomments, gettimes, BLUEPRINT), 131cd5d (PR-Template, PR_REQUIREMENTS, Governance, 4 Skills, pr-target-guard, label-enforce), 7d049f7 (Doku: Benutzerhandbuch), 31b1793 (Doku: generische Plan-Zahlen), 860656b (go:yes-Gate, PR-Work-Gate, Reviewer-Hinweis, Board-Sync-Variable), ea3ee9f (Doku: Flag-Tabelle, go:yes, Variable), c197f9c (E2E-Script `npm run e2e`), plus der Doku-Commit „Testpläne: manuell/automatisiert“ (diese Datei).

## Architektur-Eckdaten

- 8 feste Status: Backlog, Needs Research, Ready to Implement, In Progress, In Review, Blocked, Done, Cancelled. Das Feld heißt immer `Status`.
- Board-Status ist führend, Labels treiben ihn nie. `go:yes` ist die menschliche Freigabe und ein Gate (`start-work` prüft es immer, auch ohne Board; `heroes-configure` legt das Label an).
- Automatisch schreibt nur: `start-reqeng` (→ Needs Research), `start-work` (→ In Progress) und der Sync (In Progress → In Review bei Merge in den Integrations-Branch). Done, Blocked und Cancelled sind menschlich.
- Neu angelegte Projects erhalten nach dem Status-Schema automatisch eine Standard-Board-Ansicht mit Status-Gruppierung; bestehende Projects bleiben unverändert. GitHub GraphQL bietet `createProjectV2View`/`updateProjectV2View` und `BOARD_LAYOUT`, aber kein schreibbares Gruppierungsfeld: geprüft werden deshalb implizite Status-Standardgruppierung oder explizite Status-Rückgabe. Manuell bleiben sechs Built-in-Workflows, „Item added to project“ → Set Status → Backlog sowie das Ausblenden von Done/Cancelled.
- Installer führend: keine allgemeine Legacy-Migration, einzige Ausnahme ist die explizite Entfernung veralteter Standard-Squad-Workflows (siehe nächster Punkt); jeder Prompt hat einen Schalter, ein globaler Konfliktentscheid (merge/heroes/keep/cancel), Preflight vor der ersten Frage, kein Push.
- Veraltete Squad-Workflows: Der Installer entfernt ohne Rückfrage je Datei genau die Standarddateien aus `.github/workflows/` (Katalog `.squad/heroes/obsolete-workflows.json`, `src/obsolete.mjs`): sync-squad-labels, squad-ci, squad-docs, squad-preview, squad-release, squad-insider-release, squad-promote, squad-label-enforce, squad-triage, squad-heartbeat, squad-issue-assign. Ausnahme: squad-issue-assign bleibt, wenn `.squad/team.md` `@copilot`/`🤖 Coding Agent` führt (Copilot-Zuweisung hat in Heroes keinen Ersatz). Plan, Dry-run und Apply listen jede Datei; abweichender Inhalt wird trotzdem entfernt und als „geändert, entfernt“ geloggt. `--conflict-policy keep` (bzw. Picker-Wahl) behält alle, `cancel`/`abort` bricht ab, `--decisions` mit `keep` behält eine Datei. Nichts außerhalb der bekannten Namen wird gelöscht, Symlinks stoppen. Nach der Entfernung vergibt niemand mehr automatisch `squad:<member>`/`go:needs-research`; `heroes-configure` legt jetzt auch `squad:copilot` für `@copilot` an.
- Issue-Formular: Der Companion installiert `.github/ISSUE_TEMPLATE/standard.yaml` („Heroes Ticket“, aus der CRAFT-Vorlage abgeleitet, CRAFT-Bezüge neutralisiert) als Ganzdatei (Katalog-Id `issue-template-standard`, Quelle `.squad/heroes/companion/issue-template-standard.yaml`, nur englisch). `labels:` ist jetzt `['go:no','squad']` (beide legen Installer und `heroes-configure` an); `priority:p1`/`type:feature` wurden entfernt (siehe Abschnitt „Stand nach dem Nutzerfeedback Runde 5“).
- `deploymentBranches[0]` ist der Integrations-Branch. Der Installer setzt die Repo-Variable `HEROES_BOARD_SYNC=enabled` (Admin-Recht nötig, `--no-board-sync-variable` überspringt).
- Flows: `npm run start-reqeng|start-work|start-review IS<n>` (PR<n> nur als Alternative bei Review). Exit-Codes 0/1/2/64.
- Squad-Version: der Repo-Marker in `.github/agents/squad.agent.md` zählt zuerst, die CLI wird nur bei Fehlen geprüft.

## Build-Hygiene

- `npm run check` (Manifest, validate-product, Tests, Manifest-Diff), `node scripts/validate-product.mjs`, `npm run manifest` bei Änderungen am Companion.
- Bekannte umgebungsabhängige Tests: „non-TTY startup performs repository preflight before model flag validation“ und „release gate enforces exactly one label…“. Sie schlagen auch ohne eigene Änderungen fehl (gh-Umgebung).

## gh-Accounts

- `frickeldave-test`, `david-koenig_adessose`, `Frickeldave`. Wechsel: `gh auth switch -u NAME`.
- Scopes `repo`, `project`, `workflow`, `delete_repo`; fehlend: `gh auth refresh -h github.com -s delete_repo`.

## E2E-Stand

- Das Script (c197f9c) ist noch nie live gelaufen. Ungetestet: Repo-/Project-/Issue-Anlage, Status-Assertions, Sync-Watch, echtes Aufräumen, Stage mit `mai-code-2`, Reviewer-/Einladungspfad, TTY-Pausen, Account-Wechsel.
- Interaktiver Modus: `npm run e2e -- --interactive --keep` (auch `npm run e2e:interactive`). Der Mensch macht Board-Übergänge (`go:yes` setzt das Script als Tony), die drei Flows (`start-reqeng`, `start-work`, `start-review`), PR bereit, Review und Merge; das Script pausiert mit Erklärblock und prüft danach (`scripts/e2e-interactive.mjs`, Tests in `test/e2e-interactive.test.mjs`). Braucht TTY, nicht mit `--yes-manual`; Standard- und `--yes-manual`-Läufe sind unverändert. Live noch nie gelaufen.
- Plan: erst `npm run e2e -- --preflight-only`, dann `--stage stubs`, Fehler gemeinsam beheben, dann real mit `mai-code-2`.
- Erster interaktiver Stubs-Lauf (2026-12-01, `…20261201143845`, Frickeldave, danach per `e2e:cleanup` entfernt): Phasen repo bis work grün, Phase `pr` rot, weil der Check „Heroes release label“ genau ein Label `release:yes`/`release:no` verlangt und `start-work` den PR ohne Label anlegt (erwartetes Produktverhalten). Behoben im E2E: interaktiv pausiert `pr-release-label` (Mensch setzt das Label, Script prüft genau eines) vor „Ready for review“; automatisch setzt das Script `release:no` selbst (vorher fehlte das auch dort). Danach wartet das Script auf den durch das Label neu gestarteten Lauf (`waitForFreshReleaseRun`), nicht auf den alten roten. Das Basis-`package.json`/Lockfile-Workaround in Phase `push` ist inzwischen entfernt (siehe Abschnitt „Installer: package.json und Consumer-CI“). Die Pausentexte für `approve` und `pr-ready` zeigten „undefined“ statt der Links (behoben).
- Snake-Issue und Stub verlangen/liefern `npm run dev` (Standardport 5173, `PORT` optional, nur Node); Phasen `work` und `verify` starten es im Hintergrund auf freiem Port, rufen `index.html` ab und beenden es (`scripts/e2e-devcheck.mjs`); bei `--keep` nennt `verify` Befehl und URL zum Spielen.
- Project-Schreibzugriffe und Resume (Stand 2026-12-01): Der erste Live-Lauf (`real`, Frickeldave) scheiterte in Phase `issue` an `gh project item-add` mit „GraphQL: Your attempt to move this item created a temporary conflict. Please try again.“ (Issue #1 war angelegt, aber nicht im Project). Jetzt gilt: `retryTransient` (`flow-gates.mjs`, bis 5 Versuche, Backoff 1/2/4/8 s, injizierbares `sleep`, nur bei „temporary conflict“/„try again“/5xx/Secondary Rate Limit) umhüllt `item-add` (E2E, zusätzlich Mitgliedschaftsprüfung per `item-list` vor jedem Versuch: bereits vorhandenes Item wird nicht erneut hinzugefügt), `item-edit` (E2E) und `writeIssueStatus` (start-reqeng/start-work). Der Sync (`sync-project-board.mjs`) wiederholte schon vorher 3-mal. Phase `issue` verwendet bei `--resume` das in `state-NAME.json` gespeicherte Issue weiter. Fortsetzen eines behaltenen Laufs: `npm run e2e -- --resume NAME --stage real --interactive --keep`.
- Aufräumen alter Versuche: `npm run e2e:cleanup` (`scripts/e2e-cleanup.mjs`, Tests `test/e2e-cleanup.test.mjs`). Findet Versuche aus `e2e-logs/`, `e2e-work/`, Repos/Projects des Accounts `Frickeldave` (nur exakt `squad-heroes-e2e-<14 Ziffern>`, Repo privat, Project-Titel = Name), tmux-Sessions/Worktrees unter `e2e-work/<Name>`. Plan, Rückfrage [j/N] (Standard Nein), `--yes`, `--dry-run`, `--only NAME`, `--older-than`, `--local-only`/`--remote-only`, `--switch-account` (stellt den vorherigen gh-Account wieder her). Der E2E legt `e2e-logs/lock-NAME.json` (PID) an; ein lebender Lock schützt den Versuch. Löscht nichts, wenn die Remote-Liste fehlschlägt; Logs/State bleiben bei Teilfehlern liegen. Voraussetzung: Scopes `repo`, `project`, `delete_repo`.
- Self-Review ist nicht möglich (nur ein Account `Frickeldave`): das Gate von `start-review` lehnt den PR-Autor ab („cannot review their own PR“); das E2E erwartet und loggt das und ersetzt das Approve durch einen Review-Kommentar. Merge manuell oder mit `--admin`.
- Testpläne: [manuell](de/testplan-snake-manuell.md), [automatisiert](de/testplan-snake-automated.md), gemeinsame [Issue-Vorlage](de/testplan-snake-issue.md).

## Stand nach Lauf `…20261201170307` (Issue #329, Nick)

- **Doppelte Freigabe:** `start-work` (Erststart) verlangt `go:yes` (setzt Tony, der Lead, nach geklärten Anforderungen) UND Board-Status `Ready to Implement` (setzt der Mensch). Fehlermeldung nennt die fehlende Freigabe. Resume (Status `In Progress`, vorhandener Worktree) braucht kein `go:yes`; ohne Board bleibt `go:yes` Pflicht. `start-reqeng` aus `Ready to Implement` tauscht `go:yes`/`go:no` gegen `go:needs-research` (`swapGoYesForNeedsResearch`); `heroes-configure` legt `go:no`/`go:needs-research`/`go:yes` an (`heroes-label-enforce` erlaubt nur ein `go:*`).
- **In Review / Done:** Der Sync setzt nach Merge automatisch `In Progress` → `In Review` („dem Team in einer Review-Runde vorgestellt“). Ein ohne Merge geschlossener PR ändert nichts (Mensch entscheidet). Kein Flow/Workflow schreibt `Done` oder `Cancelled`; das „Cancelled“ im letzten Lauf stammte aus der alten E2E-Phase `statuses` (Mensch sollte Blocked → Cancelled → Done durchklicken). `statuses` erwartet jetzt `In Review`, dann setzt der Mensch `Done`. Built-in-Workflows „Item closed“, „Pull request merged“, „Auto-close issue“ in Project #14 sind deaktiviert; `project-manual` prüft das per GraphQL und schlägt fehl, wenn eines aktiv ist. Nicht lesbar: Ziele von „Item added to project“ und „Pull request linked to issue“.
- **Labels in der Board-Ansicht:** `configureDefaultBoardView` (`src/preflight.mjs`) setzt `configuration.visibleFieldIds` inkl. `Labels` (bestehende Felder bleiben) und prüft die Antwort. Die Discovery-Abfrage holte `fields`/`visibleFields` nicht (Fake-gh verdeckte das), jetzt korrigiert und read-only gegen Project #14 geprüft. Die Mutation selbst ist live ungetestet (keine neuen Projects). Fallback manuell: „Fields“ in der Ansicht. Die Gruppierung nach `Status` ist implizit (`groupByFields` leer).
- **E2E-Review:** Phase `review` prüft die Voraussetzung (PR kein Draft, Issue `In Progress`), ruft `start-review IS<n>` auf (Stubs approven selbst; `real`: Mensch/API), ohne `--reviewer-account` wird die Ablehnung des Autors erwartet, dann Review-Kommentar. `start-review` schreibt keinen Status. `approve`: Script setzt `go:yes` als Tony, Mensch das Board.
- **verify (überholt, siehe Runde 5):** frischer Klon `<workdir>/<name>_verify`; der Haupt-Checkout wird jetzt nach dem Merge gepullt und selbst geprüft. Ursache des Abbruchs: ein untracked `package-lock.json` (wohl von einem `npm install` des Menschen im Haupt-Checkout während der Pause `review`) plus lokaler Branch `master`; `push` benennt jetzt per `git branch -M main` um, `run-work`-Pause warnt vor `npm install` im Haupt-Checkout.
- **`npm run dev`:** Der Stub (`scripts/e2e-snake-stub.mjs`) liefert jetzt ein spielbares Spiel plus `scripts/dev-server.mjs` mit Port-Fallback; `scripts/e2e-devcheck.mjs` prüft Seite, alle Assets (Crawl), Spielbarkeit und läuft in `work` (Worktree) und `verify` (frischer Klon); Tests in `test/e2e-devcheck.test.mjs`. Issue-Vorlage (DE/EN) für `real` verschärft.
- Nichts davon wurde live im E2E gelaufen.

## Stand nach dem Nutzerfeedback Runde 5 (Issue #329, Nick)

Hinweis: Der Lauf `…20261202060633` war NICHT „kept“ (Cleanup hatte Repo, Project und Work-Dir entfernt); `gh label list` und die Reproduktion dort waren nicht möglich. Reproduziert wurde am erhaltenen Lauf `…20261201170307` (Kopie, danach gelöscht).

- **`npm run dev` – echte Ursache:** Die Flows aktualisieren den Haupt-Checkout des Nutzers nie. `start-work` arbeitet im Worktree auf `squad/<n>-…`, der Merge passiert auf GitHub; der Haupt-Checkout steht auf dem Commit „Install squad-heroes“ (`package.json` nur mit Installer-Skripten, „behind origin/main by 1“) → `npm error Missing script: "dev"`. `verify` klonte frisch und ließ den Haupt-Checkout unberührt; die Aussage der letzten Runde („geht auf gemergtem main/frischem Klon“) stimmte nur dafür. Ein manuelles `npm install` im Haupt-Checkout hinterlässt zusätzlich ein untracked `package-lock.json`, das den späteren `git pull` blockiert. Fix: `updateMainCheckout` (`scripts/e2e-helpers.mjs`) macht nach `merge` und `verify` `git pull --ff-only origin main`, aber nur auf `main` ohne Änderungen an versionierten Dateien; sonst druckt es die exakten Befehle. `verify` prüft `scripts.dev`/`scripts.test` und den Dev-Server im echten Haupt-Checkout; `playHint` nennt dessen Pfad. Regressionstests mit echten Git-Repos in `test/e2e-helpers.test.mjs`.
- **Labels – echte Ursache (hohe Sicherheit, live nicht verifizierbar):** Der Installer legte nie Labels an. Nur `heroes-configure` (Push auf `.squad/team.md`/`workflow_dispatch`) tat es, und die Beschreibung von `go:yes` war 111 Zeichen (Limit 100 → 422); das Skript brach vor `release:yes`/`release:no` ab. Das E2E kaschierte das, indem es `squad`, `squad:<member>`, `go:yes` selbst anlegte. Fix: neuer Katalog `.squad/heroes/companion/scripts/heroes-labels.mjs` (eine Quelle, Beschreibungen ≤100), `heroes-configure` macht bei Einzelfehlern weiter und bricht erst am Ende mit Liste ab, der Installer legt die fehlenden Labels nach dem Schreiben selbst an (`ensureRepositoryLabels` in `src/preflight.mjs`, `--no-labels`, nicht fatal), das E2E legt keine Labels mehr an, sondern prüft (`verifyLabels` nach `companion` und `push`, `verifyConfigureRun`).
- **Entscheidung Template-Labels:** `priority:p1` und `type:feature` entfernt (nicht im Labelset, würden pro Ticket pauschal falsch gesetzt); `labels: ['go:no','squad']`. `heroes-label-enforce` (je Familie max. ein Label) bleibt.
- **go:no-Default:** Neuer Workflow `heroes-issue-defaults.yml` (+ Skript `heroes-issue-defaults.mjs`, Marker `workflow:heroes-issue-defaults`) setzt bei `issues: opened` `go:no`, wenn kein `go:*`-Label da ist. Grenze: Mit dem Repo-`GITHUB_TOKEN` angelegte Issues lösen keinen Workflow aus → dort `--label go:no` mitgeben (E2E tut das). `verifyIssueDefaults` im E2E legt ein Wegwerf-Issue ohne Label an und erwartet `go:no`.
- **Wer setzt welches go-Label:** Formular/Workflow `go:no`; `start-reqeng` (Pepper/ReqEng) setzt IMMER `go:needs-research` (ersetzt `go:no`/`go:yes`); Tony `go:yes`; `start-work` braucht zusätzlich Status `Ready to Implement` (Mensch).
- **Snake-Ticket:** `docs/de|en/testplan-snake-issue.md` ist jetzt das Markdown, das `standard.yaml` als Formular erzeugt (`### <Feldlabel>` in Vorlagenreihenfolge), bewusst grob; Akzeptanzkriterien und Offene Fragen leer (`_No response_`). Nur der Minimalvertrag steht in „Technische Beschreibung“ (`npm run dev` Port 5173/`PORT`, `npm test`, nur Browser). Issue-Phase: `go:no` + `squad` + `squad:<member>`. Stub-ReqEng postet `STUB_REQENG_COMMENT` (Akzeptanzkriterien, Randfälle, offene Fragen); `reqeng` prüft `go:needs-research` und diesen Kommentar. Branch-Slug kommt aus dem Titel (kein Feld mehr).
- **Offen/ungetestet live:** `heroes-issue-defaults`, `verifyIssueDefaults`, `verifyLabels`, `verifyConfigureRun`, Greifen des `paths`-Filters beim ersten Push eines neuen Branches (Workflow-Datei selbst ist deshalb in `paths`), Board-View-Mutation. Das Issue-Formular ist nur englisch.

## Installer: package.json und Consumer-CI

- `package.json`: Der Installer (Operation `package-scripts`, `src/installer.mjs`/`src/plan.mjs`, `packageDefaults`) legt ohne Datei eine minimale an (`name` = Repository-Teil von `owner/repo`, kleingeschrieben und npm-gültig, `version` `0.1.0`, `private: true`, dazu die `npm run`-Skripte). Eine bestehende Datei bekommt nur ein fehlendes `name`/`version` (vor den vorhandenen Schlüsseln), nie überschriebene Werte, Reihenfolge bleibt, idempotent; `private` wird bei bestehenden Dateien nicht ergänzt. Konfliktrichtlinie wie bei den Skripten (`keep` → unverändert, `cancel` → Abbruch); Plan/Dry-run zeigen `package.json` als `create`/`merge`.
- Release-Gate unverändert: `release:yes` besteht im ersten Release mit `0.1.0`, solange kein Release mit dem Tag-Präfix existiert; danach ist ein Bump nötig. `release:no` verlangt Versionsgleichheit mit dem Merge-Base (der Installer-Commit auf `main` enthält die `package.json`).
- `heroes-ci.yml`: `cache` in `actions/setup-node` ist nur mit `package-lock.json`/`npm-shrinkwrap.json` gesetzt (`hashFiles(...) != '' && 'npm' || ''`), Installation per `npm ci` mit Lockfile, sonst `npm install` plus `::notice::`.
- E2E (Phase `push`): kein Basis-`package.json` und kein Lockfile mehr; das Script prüft nur noch per `packageProblem`, dass der Installer `name` und strikte Version angelegt hat. Das Lockfile des Snake-Stubs (`npm install --package-lock-only` im Stub) bleibt Teil der Stub-Ausgabe; Phase `verify` nutzt `npm ci` nur mit Lockfile, sonst `npm install`. Live nicht getestet (kein E2E-Lauf).

## Offene Punkte

- `HEROES_BOARD_SYNC` wird evtl. auch bei `deferred`/noch nicht existierendem Project gesetzt – prüfen.
- Das Issue-Formular `standard.yaml` ist nur englisch; die DE-Testpläne verwenden übersetzte Überschriften.
- Companion-Meldungen nur englisch. Start-Skripte nur über Gates/Helper getestet, TTY-Wizard ungetestet.
- PR-Beschreibung #333 und Issue-Kommentar nach den letzten Commits aktualisieren.

## Nächste Schritte

- [ ] `npm run check` und `validate-product` prüfen, Umgebungsfehler von echten unterscheiden.
- [ ] `npm run e2e -- --preflight-only`, dann `--stage stubs`; Fehler beheben (Nick).
- [ ] Danach `--stage real` mit `mai-code-2`.
- [ ] HEROES_BOARD_SYNC bei deferred-Project prüfen.
- [ ] PR-Beschreibung #333 und Issue-Kommentar aktualisieren, dann Abschluss melden.
