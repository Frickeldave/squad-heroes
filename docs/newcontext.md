# Übergabe für eine neue Session (intern)

Interne Übergabe, nicht in den READMEs verlinkt und nicht Teil der Paritätstests (nur deutsch). Sie beschreibt ausschließlich den **aktuellen Stand** (Stand: 2026-12-03, Basis: Commit `117153c` plus Doku-Audit); der Code ist die Quelle der Wahrheit, die Nutzerdoku liegt unter `docs/de` und `docs/en`.

## Ziel und Kontext

- Issue #329 in `adesso-dzadjhac/CRAFT-webshell`: Workflow überarbeiten, Skripte updaten, Add-ons ersetzen.
- Draft-PR #333 → `dev`, Branch `feat/issue-329-workflow-uberarbeiten-scripte-updaten-addons-ers`, Worktree `/home/dakoenig/CRAFT-webshell_IS_329`.
- Der Code liegt im separaten Repo `/home/dakoenig/squad-heroes` (Branch `main`). Nur lokale Commits, nichts gepusht; ein Push auf `Frickeldave/squad-heroes` ist nicht möglich (403).
- Vor Abschluss: PR-Beschreibung #333 und Issue-Kommentar mit Validierung und Ergebnis aktualisieren, dann Abschluss melden.

## Rollen und Regeln

- Der Squad-Coordinator dispatcht, er implementiert nie selbst. Nick (`squad:nick`) schreibt Code, Maria die Doku.
- Vorrangordnung: `no_sync/supplierpulse` > `no_sync/issue-973.md` > Session-Entscheidungen.
- Doku beschreibt nur den aktuellen Zustand (keine Historienabschnitte); Produktdoku DE und EN synchron, Code, CLI und Commit-Messages englisch.

## Produktverhalten (Quelle: Code)

### Status, Freigaben, Flows

- 8 feste Status im Feld `Status`: Backlog, Needs Research, Ready to Implement, In Progress, In Review, Blocked, Done, Cancelled. Der Board-Status ist führend, Labels treiben ihn nie.
- **Doppelte Freigabe:** `go:yes` setzt **Tony** (Lead, sobald die Anforderungen geklärt sind), `Ready to Implement` setzt der **Mensch** im Board. Der erste Start von `start-work` braucht beides. Die Fehlermeldung endet immer mit „Both approvals are required“ und nennt den Board-Status zusätzlich, wenn er nicht `Ready to Implement` ist. Fortsetzen (Status `In Progress` plus vorhandener Worktree) braucht mit Board kein `go:yes`; ohne Board ist `go:yes` immer Pflicht. `Blocked` wird abgelehnt.
- `start-reqeng` (Gate: `Needs Research` oder `Ready to Implement`, schreibt `Ready` → `Needs Research`) setzt zu Beginn `go:needs-research` und ersetzt dabei `go:no` **und** `go:yes` (eine erteilte Freigabe wird zurückgenommen, wenn ReqEng erneut läuft). Tony darf `go:yes` am Ende der ReqEng-Sitzung selbst setzen (Schritt 5 des Prompts `startreqeng`); Sync und Scripts fassen `go:yes` nie an.
- `start-work` (schreibt `Ready` → `In Progress`; legt Branch `squad/<n>-<slug>`, Worktree und Draft-PR mit `Closes #n` an; Reviewer nur aus der Tabelle `## Human Members`). `start-work PR<n>` durchläuft dasselbe Work-Gate. Branch-Slug: `--slug`, sonst optionale Zeile/Überschrift `Branch-Slug (EN): …` im Issue (das Formular hat kein Feld; Pepper ergänzt sie im ReqEng-Lauf), sonst Vorschlag aus dem Titel; Fehler „needs a branch slug“ nur, wenn der Vorschlag ungültig ist.
- `start-review IS<n>`/`PR<n>` (Gate: PR offen, kein Draft, kein Fork, genau eine Closing-Reference passend zum Branch, Ausführender weder Autor noch fremder Reviewer, Issue `In Progress`) schreibt **keinen** Status.
- **Nach dem Merge** in den Integrations-Branch (`deploymentBranches[0]`) setzt `heroes-sync-project-board.yml` automatisch `In Progress` → `In Review`. `Done`, `Blocked` und `Cancelled` setzt nur der Mensch. Ein ohne Merge geschlossener PR ändert nichts.
- Exit-Codes der Flows 0/1/2/64. Flows starten Copilot interaktiv (`copilot --agent Squad --yolo --model … -i <prompt>`, nie `-p`) mit `COPILOT_ALLOW_ALL=true` (`COPILOT_ENV`; im Vordergrund als Prozess-Env, in tmux als `env COPILOT_ALLOW_ALL=true copilot …`). Dadurch erscheint im Worktree keine Ordnervertrauen-Abfrage, damit Ralph die Flows automatisch starten kann (empirisch mit Copilot 1.0.119 geprüft; `=1` genügt nicht). Der Worktree ist für genau diese Sitzung vertraut und lädt Hooks, MCP-Server, Skills und Plugins (konsistent mit `--yolo`); keine globale Konfigänderung, `--trust-folder` und `--add-dir` werden nicht benutzt. `launchFlow` gibt dazu einen Sicherheitshinweis (DE/EN, stderr, nicht bei `--plan`) aus; E2E-Pausentexte und Doku sagen dasselbe. Diese Fassung (a6c0ba4) ersetzt den früheren Hinweis „Option 1/2 wählen“ (711a349) vollständig.
- Flows aktualisieren den Haupt-Checkout des Nutzers nie: das Spiel liegt nach `start-work` nur im Worktree und auf dem Branch, nach dem Merge auf `origin/main`. Für `npm run dev` im Haupt-Checkout ist ein `git pull --ff-only origin main` nötig (nur auf `main` ohne Änderungen an versionierten Dateien; ein untracked `package-lock.json` blockiert den Pull).

### Labels und Workflows

- Label-Katalog: `.squad/heroes/companion/scripts/heroes-labels.mjs` (eine Quelle, Beschreibungen ≤ 100 Zeichen): `squad`, `squad:<member>` (je Roster-Zeile, `squad:copilot` für `@copilot`), `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`. Der Installer legt fehlende Labels nach dem Schreiben selbst an (`ensureRepositoryLabels`, `src/preflight.mjs`; `--no-labels` überspringt; nicht fatal), `heroes-configure.yml` ebenfalls (macht bei Einzelfehlern weiter und endet erst am Ende rot mit der Liste). `heroes-label-enforce.yml` erlaubt je Familie (`go:`, `type:`, `priority:`) höchstens ein Label.
- Issue-Formular `.github/ISSUE_TEMPLATE/standard.yaml` („Heroes Ticket“, nur englisch, Ganzdatei, Katalog-Id `issue-template-standard`, Quelle `.squad/heroes/companion/issue-template-standard.yaml`) mit `labels: ['go:no','squad']`; `priority:p1`/`type:feature` sind bewusst entfernt.
- `heroes-issue-defaults.yml` (+ `heroes-issue-defaults.mjs`): `issues: opened` ohne `go:*`-Label → `go:no`. Grenze: mit dem Repo-`GITHUB_TOKEN` angelegte Issues lösen keinen Workflow aus (dort `--label go:no` mitgeben).
- **Kosmetischer go-Label-Sync** `heroes-go-label-sync.yml` + `scripts/sync-go-labels.mjs` (nur mit Board-Sync; Variable `HEROES_BOARD_SYNC=enabled`, Secret `HEROES_PROJECT_TOKEN` mit Scope `project`): spiegelt den **aktuellen** Board-Status offener Issues: `Backlog` → `go:no`, `Needs Research` → `go:needs-research`. Beide Labels haben keine Wirkung (kein Gate, kein Flow). `go:yes` und fremde `go:*` werden nie angefasst; das Board ist führend. Trigger: `issues` (`opened`, `edited`, `labeled`, `unlabeled`, `assigned`, `unassigned`, `reopened`, `milestoned`, `demilestoned`) und `issue_comment` (`created`) für das berührte Issue, Zeitplan `4,19,34,49 * * * *` (15 Minuten, Rückfall), `workflow_dispatch` (`issue`, `dry_run`), `repository_dispatch` (`heroes-project-status-changed`, nur Org-Webhook-Relay, nicht mitgeliefert). GitHub hat keinen Trigger für Project-Änderungen (weder User- noch Org-Projects): ein reiner Kartenzug erzeugt kein Ereignis, das Label folgt beim nächsten Anfassen, spätestens per Zeitplan. Früher Ausstieg per Job-`if`: Variable aus, Dependabot, PR-Kommentar, Issue nicht offen, `go:yes`; Concurrency je Issue (`heroes-go-label-sync-<n>`, sonst `-all`); Labels werden direkt vor dem Schreiben neu gelesen; fehlendes Label wird aus dem Katalog angelegt. Label-Edits mit `GITHUB_TOKEN` starten keine Workflows (keine Schleife).
- `heroes-sync-project-board.yml`: der einzige automatische Board-Write (`In Progress` → `In Review` bei Merge, GraphQL `closingIssuesReferences`); Variable `HEROES_BOARD_SYNC`, Secret `HEROES_PROJECT_TOKEN`. Der Installer setzt die Variable (Admin-Recht nötig, `--no-board-sync-variable` überspringt).
- `heroes-ci.yml`: `npm ci` nur mit `package-lock.json`/`npm-shrinkwrap.json`, sonst `npm install` plus `::notice::`; `cache` in `actions/setup-node` nur mit Lockfile; `npm test` nur, wenn `package.json` ein `test`-Script hat.
- **Release-Gate** (`heroes-release-label.yml`, `check-release-label.mjs`): genau ein `release:yes`/`release:no`. `release:yes` braucht eine Version über allen Releases mit dem Tag-Präfix aus der Repository-Variable `HEROES_RELEASE_TAG_PREFIX` (fehlt sie, schlägt das Gate mit „positive release gate requires repository and release tag prefix“ fehl; der Installer setzt sie **nicht**); im ersten Release genügt `0.1.0`. `release:no` verlangt dieselbe Version wie der Merge-Base. `start-work` legt den PR ohne Release-Label an.
- `package.json`: Der Installer legt ohne Datei eine minimale an (`name` aus dem Repository-Namen, `version` `0.1.0`, `private: true`, Skripte); eine bestehende Datei bekommt nur ein fehlendes `name`/`version` (Werte werden nie überschrieben, `private` wird nicht ergänzt).
- Veraltete Standard-Squad-Workflows entfernt der Installer ohne Rückfrage je Datei (Katalog `.squad/heroes/obsolete-workflows.json`, `src/obsolete.mjs`): sync-squad-labels, squad-ci, squad-docs, squad-preview, squad-release, squad-insider-release, squad-promote, squad-label-enforce, squad-triage, squad-heartbeat, squad-issue-assign (Ausnahme: squad-issue-assign bleibt bei `@copilot` im Roster). Plan, Dry-run und Apply listen jede Datei; `--conflict-policy keep` behält alle, `cancel` bricht ab; nichts außerhalb der bekannten Namen wird gelöscht, Symlinks stoppen.

### Installer und Board

- Installer führend: keine allgemeine Legacy-Migration (einzige Ausnahme: die obsoleten Workflows), jeder Prompt hat einen Schalter, ein globaler Konfliktentscheid (`merge`/`heroes`/`keep`/`cancel`), Preflight vor der ersten Frage, kein Push. Der Repo-Marker in `.github/agents/squad.agent.md` zählt für die Squad-Version zuerst.
- Standard-Board-Ansicht: `configureDefaultBoardView` (`src/preflight.mjs`) setzt `visibleFieldIds` inkl. `Labels` per `updateProjectV2View` und prüft die Antwort (bestehende Felder bleiben); die Gruppierung nach `Status` ist implizit. Fallback manuell: „Fields“ in der Ansicht. Manuell bleiben: sechs Built-in-Workflows abschalten, „Item added to project“ → Set Status → Backlog, `Done`/`Cancelled` ausblenden.
- `--project-owner` ist ein versteckter, nicht in `--help` und Doku geführter Installer-Schalter.

## E2E (`npm run e2e`)

- Dateien: `scripts/e2e-snake.mjs`, `e2e-helpers.mjs` (`parseArgs`, `HELP`, `PHASES`, `updateMainCheckout`), `e2e-interactive.mjs` (Pausentexte), `e2e-cleanup.mjs`, `e2e-devcheck.mjs`, `e2e-snake-stub.mjs`, `e2e-stub-copilot.mjs`; Tests unter `test/e2e-*.test.mjs`. Läuft nicht in `npm run check` und nicht in CI; Ausgabe deutsch.
- Aufrufe: `npm run e2e -- --preflight-only`, `--stage stubs|real|all`, `npm run e2e:interactive` (= `--interactive --stage real --keep`), `npm run e2e:cleanup`. Schalter: `--keep`, `--resume NAME` (nicht mit `--stage all`), `--only PHASE` (braucht `--resume`), `--account`, `--switch-account` (Script führt `gh auth switch -u NAME` selbst aus), `--reviewer-account`, `--language de|en`, `--name`, `--timeout-minutes` (Standard 20), `--admin`, `--yes-manual` (Alias `--assume-manual-done`), `--interactive` (braucht TTY, nicht mit `--yes-manual`). Exit-Codes 0/1/2 (Voraussetzung rot)/64.
- Phasen: repo, squad, plugin, companion, push, project-manual, issue, reqeng, approve, work, pr, review, merge, sync, statuses, verify. `repo` legt nur Repo und Klon an und kopiert die Stubs; das Secret `HEROES_PROJECT_TOKEN` setzt `push` (nach Rückfrage). **Labels legt das E2E nie an**, es prüft sie (`verifyLabels` nach `companion` und `push`) plus den Lauf von `heroes-configure.yml` (`verifyConfigureRun`) und die Wirkung von `heroes-issue-defaults.yml` (`verifyIssueDefaults`, Wegwerf-Issue).
- `reqeng`: Board-Zug nach `Needs Research`, danach fasst das Script das Issue wie ein Nutzer an (Kommentar mit dem Token des E2E-Accounts startet `issue_comment`; Rückfall `workflow_dispatch` nach 60 s) und wartet bis 5 Minuten auf `go:needs-research`; Rückweg (`go:no`, dann wieder `go:needs-research`) automatisch, interaktiv optional. Die Label-Prüfung gilt nur, solange der Board-Status zum Label passt; sonst wird sie als übersprungen gezählt (Phase `ok (übersp.)`, kein Fehler). Nach `start-reqeng` muss genau `go:needs-research` **oder** genau `go:yes` (Tony in der Sitzung) stehen, Board-Status `Needs Research` (`reqengGoLabelProblem`).
- `approve` (idempotent): setzt `go:yes` in **einem** `gh issue edit` (entfernt `go:no`/`go:needs-research`) als Tony, außer es steht schon; der Mensch (bzw. dessen API-Ersatz) setzt `Ready to Implement`.
- `work`/`pr`/`review`/`merge`: `pr` setzt `release:no` (interaktiv pausiert der Mensch) und wartet auf den durch das Label neu gestarteten Release-Check (`waitForFreshReleaseRun`); `review` prüft PR kein Draft und Issue `In Progress`, ruft `start-review IS<n>` auf (mit `--reviewer-account`; ohne wird die Ablehnung des Autors erwartet und ein Review-Kommentar ersetzt das Approve: Phase `ok (Kommentar)`); `merge` squash (mit `--admin`), danach Pull des Haupt-Checkouts.
- `sync` wartet auf `heroes-sync-project-board.yml` (Status `In Review`, dann 20 s Stabilitätsprüfung), `statuses` erwartet `In Review` und der Mensch setzt `Done`, `verify` prüft frischen Klon, `npm ci`/`npm install`, `npm test`, Dev-Server (`e2e-devcheck.mjs`: Seite und alle Assets, Spielbarkeit; auch in `work`) und den gepullten Haupt-Checkout (`updateMainCheckout`); mit `--keep` nennt `verify` Pfad und Befehl zum Spielen. Der Snake-Vertrag ist `npm run dev` (Port 5173, `PORT`) und `npm test`.
- Project-Schreibzugriffe laufen mit `retryTransient` (`flow-gates.mjs`, bis 5 Versuche, Backoff) und prüfen vor `item-add` die Mitgliedschaft; `--resume` nutzt das in `e2e-logs/state-NAME.json` gespeicherte Issue.
- Cleanup: `npm run e2e:cleanup` (`--dry-run`, `--yes`, `--only`, `--older-than`, `--local-only`/`--remote-only`, `--account`, `--switch-account`); nur exakt `squad-heroes-e2e-<14 Ziffern>`, nur private Repos des Accounts `Frickeldave`; lebender Lock `e2e-logs/lock-NAME.json` schützt einen Versuch; löscht nichts, wenn die Remote-Liste fehlschlägt. Ohne `--keep` räumt das E2E am Ende auch nach Fehler oder Abbruch auf.
- Testpläne: [manuell](de/testplan-snake-manuell.md), [automatisiert](de/testplan-snake-automated.md), gemeinsame [Issue-Vorlage](de/testplan-snake-issue.md) (Markdown, das `standard.yaml` erzeugen würde; Akzeptanzkriterien und Offene Fragen bewusst leer).
- Live bestätigt (Lauf `squad-heroes-e2e-20261203141153`, Frickeldave): Label-Sync setzte `go:needs-research` und entfernte `go:no`; `go:yes` wurde danach von der echten Sitzung bzw. dem Account gesetzt und vom Sync nicht angefasst.

## Build-Hygiene und Accounts

- `npm run check` (Manifest, validate-product, Tests, Manifest-Diff), `node scripts/validate-product.mjs`, `npm run manifest` bei Änderungen unter `.squad/heroes/` (danach Manifest committen; Dist-Texte bei Änderungen an `resources/` neu erzeugen).
- Bekannte umgebungsabhängige Tests: „non-TTY startup performs repository preflight before model flag validation“ und „release gate enforces exactly one label…“ können in der gh-Umgebung fehlschlagen; echte Fehler davon trennen.
- gh-Accounts: `frickeldave-test`, `david-koenig_adessose`, `Frickeldave`; Wechsel mit `gh auth switch -u NAME`. Scopes `repo`, `project`, `workflow`, `delete_repo` (fehlend: `gh auth refresh -h github.com -s delete_repo`).

## Offen und live ungeprüft

- Der Installer setzt `HEROES_RELEASE_TAG_PREFIX` nicht; ohne die Variable scheitert `release:yes` (Code-Frage, ggf. Default oder Installer-Schritt).
- Echte Copilot-Sitzung im automatisierten `real`-Lauf ohne TTY (Flows laufen über Pipes; Zeitlimit und Stub-Rückfrage fangen es ab), `-i` mit tmux und eingeloggtem Copilot.
- Zeitplan-Lauf und Org-Relay (`repository_dispatch`) des Label-Syncs, Latenz im Betrieb; Greifen des `paths`-Filters bei `heroes-configure.yml` beim ersten Push eines neuen Branches.
- Board-View-Mutation (`configureDefaultBoardView`) nur read-only gegen ein bestehendes Project geprüft.
- `HEROES_BOARD_SYNC` bei einem noch nicht angelegten (deferred) Project: Zeitpunkt des Setzens prüfen.
- Companion-Meldungen nur englisch; TTY-Wizard ungetestet; das Issue-Formular ist nur englisch (DE-Testpläne verwenden übersetzte Überschriften).

## Nächste Schritte

- [ ] `npm run check` und `validate-product` ausführen, Umgebungsfehler von echten unterscheiden.
- [ ] Frischer E2E-Lauf (`--stage stubs`, dann `real` mit `mai-code-2`), Fehler beheben.
- [ ] PR-Beschreibung #333 und Issue-Kommentar aktualisieren, dann Abschluss melden.
