# Workflows und Automatisierung

Der Companion verteilt sieben strikt getrennte Consumer-Vorlagen (Marker-Abschnitte in `.github/workflows/`):

- `heroes-ci.yml`: durch Branch-Strategie gerenderte CI. Der Job `pr-check` verlangt in der PR-Beschreibung eine Closing-Reference (`Closes #n`); `validate` installiert Abhängigkeiten (`npm ci`, wenn `package-lock.json` oder `npm-shrinkwrap.json` existiert, sonst `npm install` mit Hinweis), aktiviert den npm-Cache in `actions/setup-node` nur mit einem solchen Lockfile und führt dann optional `lint`, `format:check`, `typecheck`, dann `npm test` und optional `build` aus.
- `heroes-pr-target-guard.yml`: ein PR in eine spätere Deployment-Stufe wird nur aus dem vorherigen Stufen-Branch akzeptiert, sonst wird er geschlossen und kommentiert. Bei einem einzigen Deployment-Branch gilt keine Einschränkung.
- `heroes-label-enforce.yml`: höchstens ein Label je Familie (`go:`, `type:`, `priority:`) an Issue oder PR; schreibt nie einen Status.
- `heroes-configure.yml`: legt fehlende Labels an (`squad:<member>` je Roster-Zeile, auch `squad:copilot` für `@copilot`, sowie `squad`, `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`) und prüft das optionale initiale Project-Schema. Läuft bei einem Push, der `.squad/team.md` oder den Workflow ändert, und per `workflow_dispatch`; braucht `issues: write`. Ein einzelnes fehlschlagendes Label bricht den Lauf nicht mehr ab: alle anderen werden angelegt, der Lauf endet danach rot mit der Liste (Label-Beschreibungen sind auf 100 Zeichen begrenzt, eine zu lange lässt GitHub mit 422 ablehnen). Der Installer legt dieselben Labels bei der Installation selbst an (siehe unten), der Workflow ist das Netz für Repositories ohne Installer-Rechte und für neue Roster-Mitglieder.
- `heroes-issue-defaults.yml`: ein neues Issue ohne jedes `go:*`-Label bekommt `go:no` (`issues: opened`, `issues: write`). Das `labels:` des Issue-Formulars wirkt nur für Issues, die über das Web-Formular entstehen; `gh issue create`, die API und Skripte setzen es nicht. Issues, die ein Workflow mit dem Repository-`GITHUB_TOKEN` anlegt, lösen keinen Workflow aus (GitHub-Regel gegen Endlosschleifen): solche Issues bekommen `--label go:no` direkt beim Anlegen.
- `heroes-release-label.yml`: read-only Label-/Versions-Gate.
- `heroes-update-badges.yml`: einzelner README-Markerblock, Bot-/Skip-/Stale-Schutz.
- `heroes-sync-project-board.yml`: optional, nach vollständigem Opt-in. Einziger automatischer Board-Write der Workflows: Bei einem gemergten Pull Request in den **Integrations-Branch** (`deploymentBranches[0]`) wechselt jedes Issue, das GitHub als Closing-Reference (GraphQL `closingIssuesReferences`) auflöst, von `In Progress` nach `In Review` („In Review“ heißt: das Issue wird dem Team in einer Review-Runde vorgestellt; `Done` setzt danach ein Mensch). Andere Status, Labels, ohne Merge geschlossene PRs (der Status bleibt, ein Mensch entscheidet: `Blocked`, `Cancelled`, `Backlog` oder neuer PR) und Merges in andere Branches bleiben unberührt; `Done` und `Cancelled` schreibt der Workflow nie; `workflow_dispatch` bewertet einen gemergten PR erneut und ist standardmäßig Dry-run. Schreibfähiger `project`-Zugriff wird vor dem ersten Write geprüft.

Alle Vorlagen laufen auf `ubuntu-latest` mit Minimalpermissions. Owner,
Repository, Project, Runner, Status, Branches, Badge-Quellen und Release-Linie
sind keine Defaults.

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
- Bereits angelegte Labels (`release:backlog`, `type:*`, `priority:*`) bleiben im Repository; Heroes legt sie weder an noch löscht es sie. Die Labels `go:*`, `release:*`, `squad` und `squad:<member>` legen Installer und `heroes-configure.yml` an. Wer setzt welches `go:`-Label: Formular bzw. `heroes-issue-defaults.yml` setzen `go:no`; `start-reqeng` (Pepper, ReqEng) ersetzt `go:no`/`go:yes` durch `go:needs-research`; **Tony (Lead)** setzt `go:yes`, sobald die Anforderungen geklärt sind; `start-work` verlangt zusätzlich den Status `Ready to Implement` (Mensch).

## README-Badges

`update-badges.mjs --check` meldet Drift ohne Write. Der Generator ersetzt nur
einen eindeutigen Markerblock und lässt alles außerhalb bytegenau. Gleiches
Ergebnis erzeugt weder Write noch Commit noch Push.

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
existiert (die Version muss nur bestehende Releases übertreffen); danach braucht
jedes `release:yes` eine höhere Version (`npm run versionbump`). `release:no`
verlangt weiterhin dieselbe Version wie der Merge-Base. Das Gate selbst ist
unverändert.

## ReqEng und Ralph

Manuelles ReqEng erstellt keinen Issue-Kommentar. Der Ralph-Modus verwendet
genau einen Block zwischen `<!-- squad:reqeng-questions -->` und
`<!-- /squad:reqeng-questions -->`, wartet mit offenen Blocking-Fragen und
wertet gesammelte Antworten nur gegen aktuell angezeigte Optionen aus.

## Aktive Ergänzungen im Consumer

Neben Workflows und Skripten installiert der Companion `.github/PULL_REQUEST_TEMPLATE.md` und `.github/copilot-instructions.md` (je als Marker-Abschnitt), `.github/PR_REQUIREMENTS.md`, das Issue-Formular `.github/ISSUE_TEMPLATE/standard.yaml` („Heroes Ticket“, Ganzdatei), die Prompts `startreqeng`, `startwork`, `startreview`, `fixreviewcomments`, `gettimes` und `BLUEPRINT.md` unter `.github/prompts/`, die Prompt-Layer (`addon.config.json`, `addon-layers/`), vier Skills unter `.github/skills/` (`tmux-session-management`, `worktree-naming-conventions`, `intent-extraction-grilling`, `pr-screenshots`), `.husky/pre-push` und die `npm run`-Einträge in `package.json`. Das Issue-Formular setzt die Labels `squad` und `go:no` (beide legt der Installer an; `priority:p1` und `type:feature` stehen nicht mehr darin: Heroes legt sie nicht an, GitHub ignoriert nicht vorhandene Labels im Formular still, und p1/Feature an jedem Ticket wäre falsch). Das gilt nur für das Web-Formular; für alle anderen Wege sorgt `heroes-issue-defaults.yml` für `go:no`.

## Flows starten

```bash
npm run start-reqeng IS329
npm run start-work IS329
npm run start-review IS329     # sucht den offenen PR, der Issue 329 schließt
npm run start-review PR412     # Alternative: kein oder mehrere PRs bzw. keine Closing-Reference
```

Die Referenz ist positional: `IS329`, `IS_329` oder nur `329` (Issue) ist die Hauptform für alle drei Flows; `start-review IS329` sucht den offenen Pull Request, der das Issue per Closing-Reference (`Closes #329`) schließt. `PR412` / `PR_412` (Pull Request) ist für Review gedacht, als Alternative, wenn es keinen oder mehrere solche PRs gibt oder keine Closing-Reference existiert. `--issue N` und `--pr N` bleiben als Alternative; unbekannte, doppelte oder widersprüchliche Referenzen werden abgelehnt. `npm` verschluckt Flags, deshalb nach `--` angeben: `npm run start-work -- --model gpt-6.1-terra IS329`. `npm run start-work -- --help` zeigt alle Optionen. Gates, Status-Schreibvorgänge, Worktrees, Namen und Fehlermeldungen beschreibt das [Benutzerhandbuch](benutzerhandbuch.md). `start-work` prüft das Label `go:yes` immer als Gate (auch ohne Board), und `start-work PR<n>` durchläuft dasselbe Work-Gate wie `IS<n>` (der PR muss ein Issue verlinken). Reviewer fragt der Flow nur aus der Tabelle `## Human Members` in `.squad/team.md` an; fehlt sie, meldet er „No reviewers requested“. Status-Schreibvorgänge der Flows: `start-work` setzt `Ready to Implement` → `In Progress`, `start-reqeng` setzt `Ready to Implement` → `Needs Research`; `start-review` schreibt nie.
