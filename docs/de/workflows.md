# Workflows und Automatisierung

Der Companion verteilt neun strikt getrennte Consumer-Vorlagen (Marker-Abschnitte in `.github/workflows/`):

- `heroes-ci.yml`: durch Branch-Strategie gerenderte CI. Der Job `pr-check` verlangt in der PR-Beschreibung eine Closing-Reference (`Closes #n`); `validate` installiert Abhängigkeiten (`npm ci`, wenn `package-lock.json` oder `npm-shrinkwrap.json` existiert, sonst `npm install` mit Hinweis), aktiviert den npm-Cache in `actions/setup-node` nur mit einem solchen Lockfile und führt dann optional `lint`, `format:check`, `typecheck`, dann `npm test` und optional `build` aus. `npm test` läuft nur, wenn `package.json` ein Script `test` definiert; sonst erscheint ein Hinweis statt des Fehlers `Missing script: "test"` (ein frisches Consumer-Repo hat vor dem ersten Code kein Test-Script). Sobald ein `test`-Script existiert, läuft `npm test` und lässt den Job wie bisher fehlschlagen.
- `heroes-pr-target-guard.yml`: ein PR in eine spätere Deployment-Stufe wird nur aus dem vorherigen Stufen-Branch akzeptiert, sonst wird er geschlossen und kommentiert. Bei einem einzigen Deployment-Branch gilt keine Einschränkung.
- `heroes-label-enforce.yml`: zwei Jobs, keiner schreibt einen Status. Job `defaults` (nur `issues: opened`, als einziger mit `issues: write`, Checkout nur des Default-Branchs): ein neues Issue ohne jedes `go:*`-Label bekommt `go:no`; danach werden die fehlenden `defaultIssueLabels` aus `.squad/heroes.json` ergänzt (ein Default mit Präfix entfällt, wenn das Issue schon ein Label mit diesem Präfix trägt, siehe [Konfiguration](konfiguration.md#standard-issue-labels)). Das `labels:` des Issue-Formulars wirkt nur für Issues, die über das Web-Formular entstehen; `gh issue create`, die API und Skripte setzen es nicht. Issues, die ein Workflow mit dem Repository-`GITHUB_TOKEN` anlegt, lösen keinen Workflow aus (GitHub-Regel gegen Endlosschleifen): solche Issues bekommen `--label go:no` direkt beim Anlegen. Danach prüft Job `exclusive` bei jedem Trigger (auch `pull_request_target`) höchstens ein Label je Familie (`go:`, `type:`, `priority:`) an Issue oder PR; er checkt nichts aus und führt keinen Repository-Code aus. Früher war `defaults` der eigene Workflow `heroes-issue-defaults.yml`: Der Installer entfernt eine unveränderte installierte Kopie, eine angepasste (auch eine mit eigenem Runner) bleibt mit Hinweis liegen und kann gelöscht werden.
- `heroes-configure.yml`: legt fehlende Labels an und setzt bei vorhandenen Heroes-Labels abweichende Farbe/Beschreibung auf die Heroes-Definition zurück; fremde Labels bleiben unberührt, mit `check_only` meldet er nur (`would create`/`would update`) (`squad:<member>` je Roster-Zeile, auch `squad:copilot` für `@copilot`, sowie `squad`, `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`) und prüft das optionale initiale Project-Schema (`configure_project`, braucht die Repository-Variablen `HEROES_PROJECT_OWNER` und `HEROES_PROJECT_NUMBER`, die der Installer mit Board-Sync setzt). Läuft bei einem Push, der `.squad/team.md` oder den Workflow ändert, und per `workflow_dispatch`; braucht `issues: write`. Ein einzelnes fehlschlagendes Label bricht den Lauf nicht mehr ab: alle anderen werden angelegt bzw. angeglichen, der Lauf endet danach rot mit der Liste (Label-Beschreibungen sind auf 100 Zeichen begrenzt, eine zu lange lässt GitHub mit 422 ablehnen). Der Installer legt dieselben Labels bei der Installation selbst an (siehe unten), der Workflow ist das Netz für Repositories ohne Installer-Rechte und für neue Roster-Mitglieder.
- `heroes-release-label.yml`: read-only Label-/Versions-Gate; `release:yes` braucht die Repository-Variable `HEROES_RELEASE_TAG_PREFIX` (siehe unten).
- `heroes-update-badges.yml`: einzelner README-Markerblock, Bot-/Skip-/Stale-Schutz.
- `heroes-sync-project-board.yml`: optional, nach vollständigem Opt-in. Einziger automatischer Board-Write der Workflows: Bei einem gemergten Pull Request in den **Integrations-Branch** (`deploymentBranches[0]`) wechselt jedes Issue, das GitHub als Closing-Reference (GraphQL `closingIssuesReferences`) auflöst, von `In Progress` nach `In Review` („In Review“ heißt: das Issue wird dem Team in einer Review-Runde vorgestellt; `Done` setzt danach ein Mensch). Andere Status, Labels, ohne Merge geschlossene PRs (der Status bleibt, ein Mensch entscheidet: `Blocked`, `Cancelled`, `Backlog` oder neuer PR) und Merges in andere Branches bleiben unberührt; `Done` und `Cancelled` schreibt der Workflow nie; `workflow_dispatch` bewertet einen gemergten PR erneut und ist standardmäßig Dry-run. Schreibfähiger `project`-Zugriff wird vor dem ersten Write geprüft.
- `heroes-go-label-sync.yml`: optional, gemeinsam mit `heroes-sync-project-board.yml` (Erweiterung `board-sync`, gleiche Variable `HEROES_BOARD_SYNC`, gleiches Secret `HEROES_PROJECT_TOKEN`). **Rein kosmetischer** Label-Sync: spiegelt den *aktuellen* Board-Status offener Issues in ein Label – `Backlog` → `go:no`, `Needs Research` → `go:needs-research` – und entfernt dabei das jeweils andere dieser beiden Labels (die Familie `go:` ist exklusiv). Beide Labels haben **keinerlei Wirkung**: kein Gate, kein Flow und kein Workflow liest sie (nur `go:yes` ist Teil der Freigabe). Der Workflow fasst nie an: Issues mit `go:yes` (Tonys Freigabe; protokolliert und unverändert gelassen), Issues mit anderen `go:*`-Labels, Issues in anderen Status, geschlossene Issues, Pull Requests und Issues anderer Repositories. Er setzt oder entfernt `go:yes` nie und schreibt nie einen Status (Labels steuern nie den Status; das Project wird nur gelesen). Idempotent; fehlt ein Label im Repository, legt er es aus dem Heroes-Katalog an. Rechte: `contents: read`, `issues: write`; Concurrency-Gruppe je Issue (`heroes-go-label-sync-<n>`; `heroes-go-label-sync-all` für Zeitplan, vollen Dispatch und Relay), Läufe werden nie während der Ausführung abgebrochen.
  - **Trigger:** GitHub Actions bietet **keinen Workflow-Trigger für Änderungen an Project-Items** – weder für User- noch für Organisations-Projects (`projects_v2_item` ist nur ein Webhook-Ereignis, kein `on:`-Trigger); ein Kartenzug im Board erzeugt deshalb **kein Ereignis**. Der Workflow läuft stattdessen **immer, wenn das Issue angefasst wird**, und zwar genau für dieses Issue: `issues` (`opened`, `edited`, `labeled`, `unlabeled`, `assigned`, `unassigned`, `reopened`, `milestoned`, `demilestoned`) und `issue_comment` (`created`; Kommentare an Pull Requests werden übersprungen). Als Rückfall läuft er zusätzlich per `schedule` (alle 15 Minuten, `4,19,34,49 * * * *`, alle offenen Backlog-/Needs-Research-Issues), per `workflow_dispatch` (Eingaben `issue` für ein einzelnes Issue und `dry_run`) und per `repository_dispatch` (Typ `heroes-project-status-changed`). Es gibt dafür keinen Unterschied zwischen User- und Organisations-Projects; die Abfrage läuft mit `HEROES_PROJECT_TOKEN` (Scope `project`), das für Ereignisse dieses Repositories verfügbar ist (Issues kommen nicht aus Forks), nicht aber für Dependabot-Akteure (diese Läufe werden übersprungen).
  - **Verbleibende Einschränkung (ehrlich):** Ein **reiner Kartenzug erzeugt weiterhin kein Ereignis**. Das Label folgt dann beim nächsten Anfassen des Issues (Kommentar, Label, Zuweisung, Bearbeitung, ...), beim nächsten Zeitplan-Lauf (bis ca. 15 Minuten, oft später: GitHub garantiert Schedule-Läufe nicht – Verzögerung oder Ausfall unter Last, besonders zur vollen Stunde, deshalb die versetzten Minuten; der Zeitplan läuft nur auf dem Default-Branch, und in öffentlichen Repositories deaktiviert GitHub Schedules nach 60 Tagen ohne Repository-Aktivität) oder sofort über Actions → „heroes-go-label-sync“ → „Run workflow“ (oder `gh workflow run heroes-go-label-sync.yml -f issue=<Nr>`). Der E2E-Test fasst das Issue real an (kurzer Kommentar mit dem Token des E2E-Accounts) und fällt auf `workflow_dispatch` zurück. Ereignisse, Workflow-Datei und Zeitplan wirken erst, wenn die Workflow-Datei auf dem Default-Branch liegt.
  - **Früher Ausstieg, Schleifen und Races:** Das `if` auf Job-Ebene beendet den Lauf vor Checkout und Node, wenn `HEROES_BOARD_SYNC` nicht `enabled` ist, der Akteur Dependabot ist oder – bei Issue-Ereignissen – das Objekt ein Pull Request ist, das Issue nicht offen ist oder schon `go:yes` trägt (das Script liest die Labels zusätzlich direkt vor dem Schreiben neu). Label-Änderungen des Syncs nutzen das Repository-`GITHUB_TOKEN` und lösen deshalb **keinen** Workflow aus (keine Schleife; nie auf ein persönliches Token umstellen). Das Script leitet das Label nur aus dem *aktuellen* Board-Status ab; wiederholte oder gleichzeitige Läufe (Ereignislauf und Zeitplan für dasselbe Issue) schreiben dasselbe Ergebnis und beim zweiten Mal nichts. **Der Board-Status ist führend:** setzt ein Mensch ein Label gegen das Board (etwa `go:needs-research` auf einer Karte in `Backlog`), spiegelt der nächste Sync das Board (`go:no`); es gibt kein Hin und Her. der Job `defaults` von `heroes-label-enforce` (`go:no` bei `opened`) und der Sync sind sich einig; ist das Item beim Öffnen noch nicht im Board oder hat es keinen `Status`, tut der Lauf nichts und protokolliert das (kein Fehler); das Label folgt beim nächsten Anfassen oder per Zeitplan. `heroes-label-enforce` reagiert ebenfalls auf ein menschliches `labeled`: bei zwei `go:*`-Labels ist es rot, bis der Sync die Labels korrigiert hat (die eigenen Änderungen des Syncs starten keinen neuen Lauf; Prüfung erneut ausführen oder das Label noch einmal anfassen). Ereignisläufe je Issue haben eine eigene Concurrency-Gruppe, damit wartende Läufe verschiedener Issues einander nie ersetzen; von mehreren wartenden Läufen desselben Issues bleibt nur der neueste (er liest ohnehin das aktuelle Board).
  - **Warum 15 Minuten (Rückfall):** Die Ereignis-Trigger decken jedes Anfassen des Issues ab, der Zeitplan fängt nur reine Kartenzüge auf; 15 statt 5 Minuten spart deshalb Kosten. GitHub erlaubt höchstens alle 5 Minuten. In privaten Repositories kostet jeder Lauf mindestens eine Actions-Minute: alle 5 Minuten wären ca. 8.640 Minuten/Monat, alle 15 Minuten ca. 2.880 (zum Vergleich: 2.000 freie Minuten im Free-Plan). Ohne `HEROES_BOARD_SYNC=enabled` wird der Job übersprungen und nicht abgerechnet. Wer es schneller oder seltener will, ändert die Cron-Zeile im verwalteten Abschnitt der Workflow-Datei (ein Upgrade überschreibt sie wieder; die Änderung gehört dann in die eigene Konfiguration).
  - **Nur Organisations-Projects, optional:** Ein Webhook-Relay (Organisations-Webhook oder GitHub App auf `projects_v2_item`, Aktion `edited`, mit `changes.field_value.from/to`) kann den Workflow per `repository_dispatch` (`event_type: heroes-project-status-changed`, Nutzdaten in `client_payload`) sofort anstoßen; das Script wertet dann nur das genannte Issue aus. Heroes liefert kein Relay mit, und dieser Weg ist nicht live getestet. Ohne Relay (und für User-Projects immer) gilt das Polling.
  - Der Status-Sync-Workflow `heroes-sync-project-board.yml` ist unverändert: Labels beeinflussen den Status nie, und der Label-Sync schreibt keinen Status; Label-Änderungen mit dem `GITHUB_TOKEN` lösen keinen Workflow aus (keine Schleife). `start-reqeng` setzt `go:needs-research` weiterhin selbst und idempotent; beide Wege führen zum gleichen Ergebnis. Beim Freigeben setzt Tony `go:yes` zuerst oder im selben Aufruf, in dem er `go:needs-research`/`go:no` entfernt (`gh issue edit --add-label go:yes --remove-label go:needs-research`); mit `go:yes` am Issue lässt der Sync das Issue ohnehin in Ruhe.

Alle Vorlagen laufen mit Minimalpermissions. Owner, Repository, Project,
Status, Branches, Badge-Quellen und Release-Linie sind keine Defaults.

### Runner

Die Vorlagen enthalten kein festes `runs-on`, sondern je Job den Platzhalter `{{runner:<workflow>}}` (z. B. `{{runner:heroes-ci}}` für beide Jobs von `heroes-ci.yml`). Der Installer rendert ihn aus `runners` in `.squad/heroes.json` (siehe [Konfiguration](konfiguration.md#runner)): ein Override für den Workflow schlägt `runners.default`; ohne beides steht dort `ubuntu-latest`. Ein Label wird als einfacher Wert gerendert (`runs-on: ubuntu-latest`), mehrere als Flow-Array (`runs-on: [self-hosted, linux]`). Ohne `runners` sind die gerenderten Workflows byte-identisch zur Fassung mit festem `ubuntu-latest`. GitHub-Ausdrücke `${{ … }}` bleiben unverändert.

## Veraltete Squad-Workflows

`squad init` / `squad upgrade` installieren Standard-Workflows von Squad, die Heroes ersetzt. Der Installer entfernt genau diese Dateien aus `.github/workflows/` ohne Rückfrage je Datei:

| Entfernt | Warum in Heroes überflüssig |
| --- | --- |
| `sync-squad-labels.yml` | Der Installer und `heroes-configure.yml` legen `squad`, `squad:<member>` (auch `squad:copilot` bei einer `@copilot`-Zeile im Roster), `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no` aus `.squad/team.md` an. |
| `squad-ci.yml` | `heroes-ci.yml` ist die CI. |
| `squad-docs.yml` | Docs-Veröffentlichung gehört nicht zum Heroes-Flow. |
| `squad-preview.yml`, `squad-release.yml`, `squad-insider-release.yml` | Heroes released über das Gate `release:yes` / `release:no` (`heroes-release-label.yml`) und `npm run versionbump`; Tags und GitHub-Releases setzt das Team selbst. |
| `squad-promote.yml` | Heroes promotet per Pull Request, abgesichert durch `heroes-pr-target-guard.yml`. |
| `squad-label-enforce.yml` | `heroes-label-enforce.yml` ersetzt ihn. Die Standardversion setzte zusätzlich automatisch `release:backlog`, einen dritten Zustand, der mit dem Gate `release:yes|no` kollidiert. |
| `squad-triage.yml` | Keyword-Routing, das bei Label `squad` `squad:<member>` und `go:needs-research` setzt. In Heroes schlägt `start-reqeng` vor und ein Mensch setzt `squad:<member>`; „Needs Research“ trägt der Board-Status, nicht ein Label. |
| `squad-heartbeat.yml` | Führt `ralph-triage.js` für dasselbe automatische Routing aus; gleich ersetzt. |
| `squad-issue-assign.yml` | Bestätigungskommentar je `squad:<member>`-Label; `start-work` macht den Ausführenden zum alleinigen Assignee. **Bleibt**, wenn `.squad/team.md` `@copilot` / `🤖 Coding Agent` führt, weil die Übergabe an den Copilot Coding Agent (`COPILOT_ASSIGN_TOKEN`) in Heroes keinen Ersatz hat. |

Verhalten:

- Plan und Dry-run listen jede Datei („entfernen .github/workflows/squad-triage.yml (Standardinhalt)“); der Apply-Lauf protokolliert jede Entfernung. Weicht eine Datei vom bekannten Standardinhalt ab, wird sie trotzdem entfernt und als „geändert, entfernt“ protokolliert.
- Nur diese exakten Dateinamen direkt in `.github/workflows/` werden angefasst, sonst wird nichts gelöscht. Symlinks stoppen den Lauf. Eine bereits fehlende Datei erscheint nicht mehr im Plan (idempotent).
- `--conflict-policy keep` behält alle (als „behalten“ gelistet); `cancel` bricht ab, bevor etwas geschrieben wird; `--decisions` mit `keep` für ein Ziel behält genau diese Datei. `merge` und `heroes` entfernen.
- Bereits angelegte Labels (`release:backlog`, `type:*`, `priority:*`) bleiben im Repository; Heroes legt sie weder an noch löscht es sie. Die Labels `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`, `squad` und `squad:<member>` legen Installer und `heroes-configure.yml` an und halten Farbe und Beschreibung aktuell. Wer setzt welches `go:`-Label: Formular bzw. der Job `defaults` von `heroes-label-enforce.yml` setzen `go:no`; `start-reqeng` (Pepper, ReqEng) ersetzt `go:no`/`go:yes` durch `go:needs-research`; **Tony (Lead)** setzt `go:yes`, sobald die Anforderungen geklärt sind; `start-work` verlangt zusätzlich den Status `Ready to Implement` (Mensch). Zusätzlich spiegelt der kosmetische Label-Sync `heroes-go-label-sync.yml` die Board-Status `Backlog`/`Needs Research` in `go:no`/`go:needs-research` (ohne jede Wirkung, `go:yes` bleibt unberührt).

## README-Badges

`update-badges.mjs --check` meldet Drift ohne Write. Der Generator ersetzt nur
einen eindeutigen Markerblock und lässt alles außerhalb bytegenau. Gleiches
Ergebnis erzeugt weder Write noch Commit noch Push. Der Installer fügt den Block
nach der ersten `#`-Überschrift einer vorhandenen README ein und ersetzt nie den
Rest der Datei; ein vorhandener Badge-Block ohne Heroes-Marker wird übernommen,
nicht verdoppelt. Die inneren `squad-heroes:readme-badges`-Marker bleiben stehen,
damit ein späterer Installer-Lauf seinen Abschnitt wiederfindet; die Badges folgen
ihnen innerhalb des Blocks.

Badges in dieser Reihenfolge: Version (aus `package.json`), das Status-Badge jedes
gelisteten Workflows, der in `.github/workflows` existiert (Default
`heroes-ci.yml`), und auf github.com Issues, Pull Requests und letztes Release
(shields.io); danach eigene Badges. Das Repository kommt aus `GITHUB_REPOSITORY`,
dann `git remote get-url origin` (https-, `git@host:owner/repo`- und
`ssh://`-URLs), dann `repository` in `.squad/heroes.json`; der Host aus
`GITHUB_SERVER_URL`, `GH_HOST` oder dem Remote. Auf GitHub-Enterprise-Hosts
entstehen nur die hosteigenen Workflow-Badges, weil shields.io sie nicht lesen
kann. Ohne auflösbares Repository bleiben nur Version und eigene Badges.

Optional `badges` in `.squad/heroes.json` (der Installer behält den Schlüssel):

```json
"badges": {
  "workflows": ["heroes-ci.yml", "deploy.yml"],
  "pullRequests": false,
  "custom": [{ "label": "License", "image": "https://img.shields.io/badge/license-MIT-green", "link": "LICENSE" }]
}
```

`workflows` ersetzt die Default-Liste (bis zu 20 Dateinamen); `issues`,
`pullRequests` und `release` sind `true` oder `false`; eigene Badges brauchen
`label` und ein https-`image`, `link` ist eine https-URL oder ein relativer Pfad.

Modi: ohne Argument wird `README.md` geschrieben; `--check` schreibt nichts und
endet bei Drift mit 1; `--precommit` schreibt und staged `README.md` per `git add`
nur bei Änderung. Statt (oder zusätzlich zu) dem Workflow hält ein
Husky-Pre-commit-Hook die Badges lokal aktuell:

```sh
# .husky/pre-commit
node scripts/update-badges.mjs --precommit
```

## Version und Release-Label

`versionbump` akzeptiert nur striktes `X.Y.Z`, ändert konfigurierte
Package-Dateien, aber commitet, pusht oder deployed nicht. Das Release-Gate ist
read-only und verlangt genau ein positives oder negatives konfiguriertes Label.

Das Gate liest die Version der Root-`package.json` und braucht ein striktes
`X.Y.Z`. Der Installer liefert sie: Ohne `package.json` legt er eine an (`name`
aus dem Repository-Namen, `version` `0.1.0`, `private: true`, dazu die Skripte);
eine bestehende Datei bekommt nur ein fehlendes `name` oder `version`, vorhandene
Werte ändert er nie. Erstes Release in einem frischen Repository: `release:yes`
besteht mit `0.1.0`, solange noch kein Release mit dem konfigurierten Tag-Präfix
existiert (die Version muss nur bestehende Releases übertreffen). Das Tag-Präfix
kommt aus der Repository-Variable `HEROES_RELEASE_TAG_PREFIX` (Settings > Secrets and
variables > Actions > Variables; z. B. `v`); `release:yes` scheitert mit „positive
release gate requires repository and release tag prefix“, solange sie fehlt, der
Installer setzt sie nicht. Danach braucht
jedes `release:yes` eine höhere Version als das **höchste** vorhandene Release
mit diesem Tag-Präfix (`npm run versionbump`); `1.5.0` scheitert also, wenn
`v1.0.0` und `v2.0.0` existieren. `release:no` verlangt für die Root-`package.json`
und jede Workspace-`package.json` dieselbe Version wie im Merge-Base; ein im PR
neu hinzugefügter Workspace hat dort keine Version und wird nur gegen die Root
geprüft.

### npm-Workspaces

Gate und `versionbump` lösen die Workspaces aus der Root-`package.json` über das
gemeinsame Modul `scripts/heroes-workspaces.mjs` auf. `workspaces` darf ein Array
oder `{ "packages": [...] }` sein. Unterstützt werden explizite Pfade
(`tools/cli`) und `*` innerhalb eines Pfadsegments (`apps/*`, `packages/*`);
`*` überspringt versteckte Verzeichnisse und `node_modules`. Alle aufgelösten
Pakete müssen die Root-Version tragen; das Gate nennt jede abweichende Datei.
`versionbump` setzt die Version in Root und allen aufgelösten Paketen.

- Ein Muster ohne Treffer, ein Verzeichnis ohne `package.json` oder ein
  fehlender expliziter Pfad erzeugt eine Warnung (`warning: …`) und wird
  übersprungen.
- `**`, negierte Muster (`!…`) und andere Glob-Syntax (`?`, `[]`, `{}`) werden
  mit `error: workspace pattern "…"` abgelehnt; Pfade außerhalb des
  Repositorys ebenso. Solche Pakete als explizite Pfade eintragen.

## ReqEng und Ralph

Manuelles ReqEng erstellt keinen Issue-Kommentar. Der Ralph-Modus verwendet
genau einen Block zwischen `<!-- squad:reqeng-questions -->` und
`<!-- /squad:reqeng-questions -->`, wartet mit offenen Blocking-Fragen und
wertet gesammelte Antworten nur gegen aktuell angezeigte Optionen aus.

## Aktive Ergänzungen im Consumer

Neben Workflows und Skripten installiert der Companion `.github/PULL_REQUEST_TEMPLATE.md` und `.github/copilot-instructions.md` (je als Marker-Abschnitt), `.github/PR_REQUIREMENTS.md`, das Issue-Formular `.github/ISSUE_TEMPLATE/standard.yaml` („Heroes Ticket“, Ganzdatei), die Prompts `startreqeng`, `startwork`, `startreview` und `gettimes` unter `.github/prompts/`, die Prompt-Layer `.github/prompts/common.custom.md` und `.github/prompts/<flow>.custom.md` den projekteigenen Copilot-Layer `.github/copilot-instructions.custom.md` sowie den PR-Vorlagen-Layer `.github/PULL_REQUEST_TEMPLATE.custom.md` (Seed-Dateien), sechs gemeinsame Skills unter `.github/skills/` (`humanizer`, `tmux-session-management`, `worktree-naming-conventions`, `intent-extraction-grilling`, `issue-simplification`, `pr-screenshots`), `.husky/pre-push` und die `npm run`-Einträge in `package.json`. Das Issue-Formular setzt die Labels `go:no` und `squad` (beide legt der Installer an), danach die optionalen Projekt-Labels aus `defaultIssueLabels` (siehe [Konfiguration](konfiguration.md#standard-issue-labels); Heroes legt sie nicht an). Das gilt nur für das Web-Formular; für alle anderen Wege sorgt der Job `defaults` von `heroes-label-enforce.yml` für `go:no` und die fehlenden Default-Labels.

## Flows starten

```bash
npm run start-reqeng IS329
npm run start-work IS329
npm run start-review IS329     # sucht den offenen PR, der Issue 329 schließt
npm run start-review PR412     # Alternative: kein oder mehrere PRs bzw. keine Closing-Reference
```

Die Referenz ist positional: `IS329`, `IS_329` oder nur `329` (Issue) ist die Hauptform für alle drei Flows; `start-review IS329` sucht den offenen Pull Request, der das Issue per Closing-Reference (`Closes #329`) schließt. `PR412` / `PR_412` (Pull Request) ist für Review gedacht, als Alternative, wenn es keinen oder mehrere solche PRs gibt oder keine Closing-Reference existiert. `--issue N` und `--pr N` bleiben als Alternative; unbekannte, doppelte oder widersprüchliche Referenzen werden abgelehnt. `npm` verschluckt Flags, deshalb nach `--` angeben: `npm run start-work -- --model gpt-6.1-terra IS329`. `npm run start-work -- --help` zeigt alle Optionen. Gates, Status-Schreibvorgänge, Worktrees, Namen und Fehlermeldungen beschreibt das [Benutzerhandbuch](benutzerhandbuch.md). `start-work` verlangt das Label `go:yes` als Gate (ohne Board immer; mit Board nur beim neuen Start, ein Fortsetzen aus `In Progress` mit vorhandenem Worktree braucht es nicht erneut), und `start-work PR<n>` durchläuft dasselbe Work-Gate wie `IS<n>` (der PR muss ein Issue verlinken). Reviewer fragt der Flow nur aus der Tabelle `## Human Members` in `.squad/team.md` an; fehlt sie, meldet er „No reviewers requested“. Status-Schreibvorgänge der Flows: `start-work` setzt `Ready to Implement` → `In Progress`, `start-reqeng` setzt `Ready to Implement` → `Needs Research`; `start-review` schreibt nie.
