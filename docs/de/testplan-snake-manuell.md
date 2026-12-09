# Manueller Testplan: `squad-heroes-snake`

Ein Golden-Path-Durchlauf in einer Sitzung, von Hand. Dasselbe Szenario läuft automatisiert nach dem [automatisierten Testplan](testplan-snake-automated.md) (`npm run e2e`); beide Pläne haben dieselben Kapitel, Schritte und Erwartungen in derselben Reihenfolge, die [Gegenüberstellung](#gegenüberstellung) ordnet sie zu. Die Issue-Vorlage ist [testplan-snake-issue.md](testplan-snake-issue.md). Platzhalter: `{heroes-dir}` (dieses Repository), `{owner}` (freigegebener GitHub-Owner), `{snake-dir}` (leerer Consumer-Checkout). Tokens nie in Commands oder Protokolle schreiben. Sprach-, Abbruch-, Idempotenz- und Update-Fälle deckt `npm run check` ab.

## Voraussetzungen

- Linux, Node.js 20+, npm, `git`, `gh`, `tmux` (optional), Squad 2.0.0+ (stabil).
- Authentifiziertes `gh` mit Repository-Push und den Scopes `repo`, `project`, `workflow`, `delete_repo`.
- Ein zweiter GitHub-Account für das Review (der PR-Autor darf nicht selbst reviewen).

```bash
gh auth status --hostname github.com
squad --version
cd {heroes-dir} && npm ci && npm run check
```

Erwartet: Auth gelingt (Scope `project` vorhanden), Squad ≥ 2.0.0, Produktstand grün.

## Repository und Squad

```bash
gh repo create {owner}/squad-heroes-snake --private --clone
cd squad-heroes-snake   # = {snake-dir}
squad init
squad upgrade
grep '<!-- version:' .github/agents/squad.agent.md
```

Erwartet: genau ein `<!-- version: X.Y.Z -->`-Marker mit stabilem SemVer ab 2.0.0. Bei `Permission denied` am Launcher siehe [Installation](installation.md#squad-launcher-reparieren). Setze außerdem das Repository-Secret `HEROES_PROJECT_TOKEN` (`gh secret set HEROES_PROJECT_TOKEN`, Token mit `project`).

## Plugin und Companion installieren

```bash
squad plugin validate {heroes-dir}
squad plugin dry-run {heroes-dir}
squad plugin install {heroes-dir}
squad plugin enable squad-heroes
squad plugin verify
```

Erwartet: Dry-run und Verify gelingen; Dateien erscheinen nur unter `.squad/templates/squad-heroes/companion/`.

Companion: Wizard (TTY) mit `node .squad/templates/squad-heroes/companion/scripts/install --target "$PWD"`; das erste Menü bietet `001 Typescript developer project`. Oder vollautomatisch (alle Schalter: `install --help`):

```bash
node .squad/templates/squad-heroes/companion/scripts/install --target "$PWD" \
  --repository {owner}/squad-heroes-snake --project-type 001 --language de \
  --deployment-branches 1 --deployment-branch-1 main \
  --model-reqeng mai-code-2 --model-work claude-sonnet-5.5 --model-review gpt-6.1-terra \
  --board-sync --create-project --project-title squad-heroes-snake \
  --conflict-policy merge --yes --dry-run
```

Erwartet: kompakter Plan ohne Konflikte (u. a. `scripts/start-work.mjs`, `.github/workflows/heroes-ci.yml`, `.github/prompts/startwork.prompt.md`), nichts geschrieben. Danach ohne `--dry-run` wiederholen (bei einem bestehenden Project `--project-number N` statt `--create-project`, gegebenenfalls `--adapt-project`). Dann Dateien unter `scripts/`, `.github/` und `.squad/` sind angelegt, das Project existiert, die Repository-Variable `HEROES_BOARD_SYNC=enabled` ist gesetzt (ohne Admin-Recht stoppt der Installer mit dem manuellen Befehl); der Installer legt außerdem die fehlenden Heroes-Labels an (`squad`, `squad:<member>`, `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`; `--no-labels` überspringt das); am Ende steht ein cyan TODO-Block. Prüfen: `gh label list --repo {owner}/squad-heroes-snake`. Committen und pushen:

```bash
git add -A && git commit -m "Install squad-heroes" && git push
gh run list --workflow heroes-configure.yml --repo {owner}/squad-heroes-snake
```

Erwartet: Der Lauf von `heroes-configure.yml` (läuft beim Push, der `.squad/team.md` oder den Workflow ändert) ist grün; er legt fehlende Labels nach, gleicht abweichende Farben/Beschreibungen an und prüft die Status-Optionen des Projects. Alle sieben Heroes-Labels existieren.

## Project und Board-Sync

Im Project unter Settings > Workflows (der TODO-Block nennt die Schritte):

1. Die sechs Built-in-Workflows „Item closed“, „Item reopened“, „Pull request merged“, „Code review approved“, „Code changes requested“ und „Auto-close issue“ deaktivieren.
2. „Item added to project“ aktiviert lassen und als Ziel Set Status → Backlog setzen (sonst schlägt er fehl).
3. Die Spalten `Done` und `Cancelled` in der Board-Ansicht ausblenden (optional; per API nicht möglich).
4. Prüfen, dass in der Board-Ansicht das Feld `Labels` sichtbar ist und nach `Status` gruppiert wird (der Installer setzt das per API; fehlt es, über „Fields“ in der Ansicht einschalten).
5. Im Repository `.squad/team.md` eine Tabelle `## Human Members` mit dem Login des Reviewers ergänzen und committen.

Erwartet: Das Project hat das Feld `Status` mit den acht Optionen Backlog, Needs Research, Ready to Implement, In Progress, In Review, Blocked, Done, Cancelled.

## Snake-Issue anlegen

```bash
gh issue create --repo {owner}/squad-heroes-snake \
  --title "[FEATURE] Browserbasiertes Snake-Spiel" \
  --body-file {heroes-dir}/docs/de/testplan-snake-issue.md \
  --label squad --label squad:<member> --label go:no --assignee @me
gh project item-add {project-number} --owner {owner} --url <issue-url>
```

Erwartet: ein offenes Issue, dessen Abschnitte (`### Ziel`, `### Technische Beschreibung`, …) der Vorlage `.github/ISSUE_TEMPLATE/standard.yaml` folgen, bewusst grob (Akzeptanzkriterien und offene Fragen leer; die klärt Pepper im ReqEng-Lauf), mit dem Label `go:no` (nicht freigegeben); Nummer als `{snake-issue}` merken. Ein Issue ohne jedes `go:*`-Label bekommt `go:no` vom Job `defaults` des Workflows `heroes-label-enforce.yml` (Probe: `gh issue create --title test --body test`, nach wenigen Sekunden `gh issue view <n> --json labels`). Board-Status `Backlog` (setzt „Item added to project“, sobald dessen Ziel eingestellt ist).

## Flows durchlaufen

```bash
npm run start-reqeng IS{snake-issue}
```

Erwartet: ReqEng-Fragen sind beantwortet, die Spezifikation steht im Issue, Status `Needs Research`, Label `go:needs-research` (`start-reqeng` ersetzt `go:no`). Danach folgt die doppelte Freigabe: Tony (der Lead) setzt das Label `go:yes`, sobald die Anforderungen geklärt sind (im Test von Hand: `gh issue edit {snake-issue} --remove-label go:needs-research --add-label go:yes`), und ein Mensch setzt den Status `Ready to Implement`. `start-work` startet nur mit beidem (ohne `go:yes` nennt es die fehlende Freigabe von Tony; ein Fortsetzen aus `In Progress` braucht kein neues `go:yes`). Ein erneuter `start-reqeng` ersetzt `go:yes` wieder durch `go:needs-research`; Tony darf `go:yes` auch am Ende der ReqEng-Sitzung selbst setzen.

```bash
npm run start-work IS{snake-issue}
```

Gates: Label `squad:<member>`, du bist alleinige:r Assignee, Status `Ready to Implement` (Mensch), `go:yes` (Tony); der Branch-Slug kommt aus einer optionalen Zeile `Branch-Slug (EN)` im Issue (das Formular hat kein solches Feld), sonst aus `--slug` oder einem Vorschlag aus dem Titel. Erwartet: Branch `squad/{snake-issue}-<slug>`, Worktree, Draft-PR mit `Closes #{snake-issue}`, Status `In Progress`. Implementieren und pushen. Dann setzt ein Mensch das Release-Label (das Release-Gate „Heroes release label“ verlangt genau eines von `release:yes`/`release:no`; `start-work` legt den PR ohne Label an; `release:no` verlangt dieselbe `package.json`-Version wie der Merge-Base) und markiert den PR als bereit (kein Draft mehr; das Issue bleibt `In Progress`):

```bash
gh pr edit {snake-pr} --add-label release:no
gh pr ready {snake-pr}
gh pr checks {snake-pr} --watch --fail-fast
npm run start-review IS{snake-issue}   # als zweiter Account (nicht Autor, angefragter Reviewer)
gh pr merge {snake-pr} --squash
```

Erwartet: Checks grün; `start-review IS…` (Voraussetzung: Issue `In Progress`, PR kein Draft) findet den PR über `Closes #{snake-issue}` (Alternative: `PR{snake-pr}`), Review ohne offene Findings, Merge in `main` gelingt. `start-review` schreibt keinen Status. Mit nur einem Account (PR-Autor) lehnt das Gate den Aufruf ab („cannot review their own PR“); dann bleibt nur ein Review-Kommentar als Ersatz.

## Board-Status und Sync

```bash
gh run list --workflow heroes-sync-project-board.yml
gh project item-list {project-number} --owner {owner} --format json
```

Erwartet: Das Issue steht nach dem Merge automatisch auf `In Review` (Sync-Workflow, `In Progress` → `In Review`, nur Merge in `main` als Integrations-Branch); „In Review“ heißt: das Issue wird dem Team in einer Review-Runde vorgestellt. Der Status bleibt stabil (Labels steuern ihn nicht, kein Built-in-Workflow ändert ihn). Danach setzt ein Mensch im Board `Done`; kein Flow und kein Workflow schreibt `Done` oder `Cancelled`. Wird ein PR ohne Merge geschlossen, bleibt der Status unverändert (ein Mensch entscheidet).

## Snake prüfen

```bash
git clone {repo-url} snake-verify && cd snake-verify   # frischer Klon: unabhängig vom lokalen Stand
npm ci && npm test
npm run dev   # lokaler Entwicklungsserver, Standardport 5173
cd {snake-dir} && git pull --ff-only origin main && npm run dev   # Haupt-Checkout
```

Wichtig: Die Flows aktualisieren den Haupt-Checkout nicht. Das Spiel liegt nach `start-work` nur im Worktree und auf dem Branch, nach dem Merge zusätzlich auf `origin/main`; ohne `git pull` zeigt der Haupt-Checkout noch den Installer-Commit und `npm run dev` bricht mit `Missing script: "dev"` ab. Der Pull setzt voraus, dass der Checkout auf `main` steht und keine versionierten Dateien geändert hat; ein dort nach einem manuellen `npm install` liegendes, nicht versioniertes `package-lock.json` bricht ihn ab (verschieben, dann pullen).

Erwartet: `package.json` auf `main` hat die Scripts `dev` und `test`, Tests grün (Umfang und Details legt die Spezifikation aus dem ReqEng-Lauf fest). `npm run dev` startet den Server; `http://localhost:5173` im Browser öffnen und kurz spielen (Desktop und schmales Fenster): Steuerung, Score, Game Over, Restart, keine Konsolenfehler.

## Aufräumen

```bash
git worktree remove {worktree-path}
tmux kill-session -t IS{snake-issue}
gh repo delete {owner}/squad-heroes-snake --yes
gh project delete {project-number} --owner {owner}
```

Erwartet: nur eigene Worktrees und Sitzungen entfernt; Testrepo und Project nur nach ausdrücklicher Freigabe löschen.

## Gegenüberstellung

| Schritt | manuell | automatisiert (`npm run e2e`) |
| --- | --- | --- |
| Voraussetzungen | `gh auth status`, `squad --version`, `npm run check` | Preflight (`--preflight-only`) |
| Repository, Secret, Labels | `gh repo create`, `gh secret set` | Phasen `repo`, `push` (Secret); Labels: Installer |
| Squad | `squad init`, `squad upgrade` | Phase `squad` |
| Plugin | `squad plugin validate` … `verify` | Phase `plugin` |
| Companion | `install --…` | Phasen `companion`, `push` |
| Project-Einstellungen | Settings > Workflows (Klicks) | Phase `project-manual` (Anleitung, Pause; `--yes-manual`) |
| Issue | `gh issue create`, `gh project item-add` | Phase `issue` |
| ReqEng | `start-reqeng IS<n>` | Phase `reqeng` |
| Freigabe `go:yes` (Tony), Ready to Implement (Mensch) | Label und Board | Phase `approve` (Script setzt `go:yes` in der Rolle von Tony; Mensch setzt das Board) |
| Work und Draft-PR | `start-work IS<n>` | Phase `work` |
| PR bereit, Checks | `gh pr edit --add-label release:no`, `gh pr ready`, `gh pr checks --watch` | Phase `pr` |
| Review | `start-review IS<n>` als zweiter Account | Phase `review` (Voraussetzung geprüft: In Progress, kein Draft; `--reviewer-account`, sonst wird der Autor vom Gate abgelehnt und ein Kommentar ersetzt das Approve; ruft `start-review IS<n>` auf) |
| Merge | `gh pr merge --squash` | Phase `merge` (`--admin`) |
| Sync auf `In Review` (automatisch) | `gh run list`, Board prüfen | Phase `sync` (inkl. Stabilitätsprüfung) |
| Done | Mensch im Board | Phase `statuses` |
| Snake prüfen | `npm test`, `npm run dev`, Browser | Phase `verify` (frischer Klon von `main`, Tests, Dev-Server liefert die Seite samt Skripten und Styles; Spielen im Browser von Hand) |
| Aufräumen | `gh repo delete` usw. | automatisch am Ende (außer `--keep`) |
