# End-to-End-Testplan: `squad-heroes-snake`

Ein Golden-Path-Durchlauf in einer Sitzung. Platzhalter: `{heroes-dir}` (dieses Repository), `{owner}` (freigegebener GitHub-Owner), `{snake-dir}` (leerer Consumer-Checkout). Tokens nie in Commands oder Protokolle schreiben. Sprach-, Abbruch-, Idempotenz- und Update-Fälle deckt `npm run check` ab.

## Voraussetzungen

- Linux, Node.js 20+, npm, `git`, `gh`, `tmux`, Squad 2.0.0+ (stabil).
- Authentifiziertes `gh` mit Repository-Push und schreibfähigem Scope `project`.

```bash
gh auth status --hostname github.com
squad --version
cd {heroes-dir} && npm ci && npm run check
```

Erwartet: Auth gelingt (Scope `project` vorhanden), Squad ≥ 2.0.0, Produktstand grün.

## Consumer erstellen

```bash
gh repo create {owner}/squad-heroes-snake --private --clone
cd squad-heroes-snake   # = {snake-dir}
squad init
squad upgrade
grep '<!-- version:' .github/agents/squad.agent.md
```

Erwartet: genau ein `<!-- version: X.Y.Z -->`-Marker mit stabilem SemVer ab 2.0.0. Bei `Permission denied` am Launcher siehe [Installation](installation.md#squad-launcher-reparieren).

## Plugin installieren

```bash
squad plugin validate {heroes-dir}
squad plugin dry-run {heroes-dir}
squad plugin install {heroes-dir}
squad plugin enable squad-heroes
squad plugin verify
```

Erwartet: Dry-run und Verify gelingen; Dateien erscheinen nur unter `.squad/templates/squad-heroes/companion/`.

## Companion installieren

Wizard (TTY): `node .squad/templates/squad-heroes/companion/scripts/install --target "$PWD"`; das erste Menü bietet `001 Typescript developer project`. Oder vollautomatisch; alle Schalter stehen in `install --help`:

```bash
node .squad/templates/squad-heroes/companion/scripts/install --target "$PWD" \
  --repository {owner}/squad-heroes-snake --project-type 001 --language de \
  --deployment-branches 1 --deployment-branch-1 main \
  --model-reqeng mai-code-2 --model-work claude-sonnet-5.5 --model-review gpt-6.1-terra \
  --board-sync --create-project --project-title squad-heroes-snake \
  --conflict-policy merge --yes --dry-run
```

Erwartet: kompakter Plan ohne Konflikte (u. a. `scripts/start-work.mjs`, `.github/workflows/heroes-ci.yml`, `.squad/001/profile.json`), nichts geschrieben. Danach ohne `--dry-run` wiederholen (bei einem bestehenden Project `--project-number N` statt `--create-project`, gegebenenfalls `--adapt-project`).

Erwartet: Dateien unter `scripts/`, `.github/` und `.squad/` sind angelegt, das Project existiert; am Ende steht ein cyan TODO-Block. Dessen Schritte abarbeiten: im Project unter Settings > Workflows die sechs Built-in-Workflows „Item closed“, „Item reopened“, „Pull request merged“, „Code review approved“, „Code changes requested“ und „Auto-close issue“ deaktivieren, „Item added to project“ aktiviert lassen und als Ziel Set Status → Backlog setzen (sonst schlägt er fehl) und die Spalten `Done` und `Cancelled` in der Board-Ansicht ausblenden. Repository-Secret `HEROES_PROJECT_TOKEN` setzen (die Variable `HEROES_BOARD_SYNC=enabled` setzt der Installer; ohne Admin-Recht stoppt er mit dem manuellen Befehl), dann committen und pushen:

```bash
git add -A && git commit -m "Install squad-heroes" && git push
```

## Snake-Issue anlegen

```bash
gh issue create --repo {owner}/squad-heroes-snake \
  --title "Build browser-based Snake game" \
  --body-file {heroes-dir}/docs/de/testplan-snake-issue.md
```

Erwartet: ein offenes Issue; Nummer als `{snake-issue}` merken. Board-Status: `Backlog` (setzt „Item added to project“, sobald dessen Ziel Set Status → Backlog eingestellt ist).

## Flows durchlaufen

```bash
npm run start-reqeng IS{snake-issue}
npm run start-work IS{snake-issue}
```

Gates: Issue hat ein `squad:<member>`-Label, du bist alleinige:r Assignee, Status `Ready to Implement` (nach ReqEng), im Issue steht ein `Branch-Slug (EN)`-Feld und ein Mensch hat `go:yes` gesetzt. Für Review: Der PR ist nicht mehr Draft, und ein zweiter Account (nicht der Autor, als Reviewer angefragt über die Tabelle „## Human Members“ in `.squad/team.md`) startet `start-review`.

Erwartet: ReqEng-Fragen sind beantwortet und `go:yes` ist gesetzt; Work legt Branch und Worktree an. Issue auf `In Progress` ziehen, implementieren und PR mit `Closes #{snake-issue}` erstellen, dann:

```bash
gh pr checks {snake-pr} --watch --fail-fast
npm run start-review IS{snake-issue}
gh pr merge {snake-pr} --squash
```

Erwartet: Checks grün; `start-review IS…` findet die PR über `Closes #{snake-issue}` (Alternative: `PR{snake-pr}`), Review ohne offene Findings, Merge gelingt.

## Board-Status prüfen

```bash
gh project item-list {project-number} --owner {owner} --format json
```

Erwartet: Das Issue steht nach dem Merge auf `In Review` (Sync-Workflow, `In Progress` → `In Review`). Labels steuern den Status nicht, und kein Built-in-Workflow ändert ihn. `Done`, `Blocked` und `Cancelled` setzt ein Mensch: Issue jetzt auf `Done` ziehen.

## Snake prüfen

```bash
npm ci && npm test && npm run build
```

Erwartet: Tests grün (seed-deterministisch, nur achsenparallele Bewegung, Umkehr blockiert, Wachstum und Score, Wand- und Selbstkollision, Restart ohne zweite Schleife). Kurz im Browser (Desktop und schmales Fenster) spielen: Steuerung, Score, Game Over, Restart, keine Konsolenfehler.

## Cleanup

```bash
git worktree remove {worktree-path}
tmux kill-session -t {session-name}
gh repo delete {owner}/squad-heroes-snake --yes
```

Erwartet: nur eigene Worktrees und Sitzungen entfernt; Testrepo und Project nur nach ausdrücklicher Freigabe löschen.
