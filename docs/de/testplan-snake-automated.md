# Automatisierter Testplan: `npm run e2e`

`scripts/e2e-snake.mjs` spielt dasselbe Szenario wie der [manuelle Testplan](testplan-snake-manuell.md) gegen GitHub durch: privates Testrepo, Squad, Heroes-Installer, Project, Issue gemäß [testplan-snake-issue.md](testplan-snake-issue.md), Flows, PR, Merge, Sync und Statusprüfung. Kapitel, Schritte und Erwartungen folgen derselben Reihenfolge wie dort; je Schritt steht die Script-Phase (`--only PHASE`). Das Script läuft nicht in `npm run check` und nicht in CI; seine Ausgabe ist deutsch. Logs: `./e2e-logs/`, Arbeitsverzeichnis: `./e2e-work/`.

## Aufruf und Schalter

```bash
npm run e2e -- --preflight-only        # zuerst: nur Voraussetzungen prüfen
npm run e2e -- --stage stubs           # Flows mit deterministischem Copilot-Ersatz (Standard)
npm run e2e -- --stage real            # echtes Modell mai-code-2
```

| Schalter | Wirkung |
| --- | --- |
| `--stage stubs\|real\|all` | Stubs (Standard), echtes Modell oder beides nacheinander |
| `--preflight-only` | nur Voraussetzungen prüfen, nichts anlegen |
| `--keep` | Repo, Project und Arbeitsverzeichnis behalten |
| `--resume NAME`, `--only PHASE` | Lauf fortsetzen bzw. nur eine Phase ausführen (`--only` braucht `--resume`) |
| `--account NAME`, `--switch-account` | erwarteter gh-Account (Standard `Frickeldave`); Wechsel mit `gh auth switch -u` selbst ausführen |
| `--language de\|en` | Sprache von Companion und Issue-Vorlage (Standard `de`) |
| `--reviewer-account NAME` | zweiter Account für Review und Approve (ohne: Kommentar-Review und manueller Merge-Schritt) |
| `--admin` | Merge mit `gh pr merge --admin` |
| `--yes-manual` | manuelle Schritte und Rückfragen bejahen (Läufe ohne TTY) |
| `--timeout-minutes N` | Zeitlimit je Modell-Phase im Stage `real` (Standard 20) |
| `--name NAME` | Repo-Name |

Phasen in dieser Reihenfolge: repo, squad, plugin, companion, push, project-manual, issue, reqeng, approve, work, pr, review, merge, sync, statuses, verify. Am Ende erscheint eine Tabelle (Phase, Status, Dauer). Exit-Code: 0 ok, 1 Phase fehlgeschlagen, 2 Voraussetzung rot, 64 Aufruffehler.

## Voraussetzungen

Preflight (`--preflight-only`): Node ≥ 20, git, gh, Squad CLI ≥ 2.0.0, optional tmux; aktiver gh-Account mit den Scopes `repo`, `project`, `workflow`, `delete_repo` (fehlend: `gh auth refresh -h github.com -s <scopes>`); Stage `real` braucht die Copilot CLI und das Modell `mai-code-2`. Alle Befunde stehen in einem Bericht; solange etwas rot ist, wird nichts angelegt (Exit 2).

## Repository und Squad

Phase `repo`: privates Testrepo anlegen und klonen, Token des aktiven Accounts nach Rückfrage als Secret `HEROES_PROJECT_TOKEN` setzen, Labels `squad`, `squad:<member>` und `go:yes` anlegen. Phase `squad`: `squad init`, `squad upgrade`. Erwartet: Repo existiert, Squad-Marker ≥ 2.0.0.

## Plugin und Companion installieren

Phase `plugin`: `squad plugin validate`, `dry-run`, `install`, `enable`, `verify`. Phase `companion`: Installer vollautomatisch mit `--project-type 001`, `--board-sync --create-project`, `--conflict-policy merge --yes`; Phase `push`: committen und nach `main` pushen. Erwartet: Companion-Dateien und Project existieren, Repository-Variable `HEROES_BOARD_SYNC=enabled` ist gesetzt.

## Project und Board-Sync

Phase `project-manual`: das Script pausiert und erklärt die manuellen Schritte (sechs Built-in-Workflows deaktivieren, „Item added to project“ auf Set Status → Backlog, Spalten `Done`/`Cancelled` ausblenden); ohne TTY braucht es `--yes-manual`. Erwartet: Bestätigung der Schritte.

## Issue anlegen

Phase `issue`: Issue aus `docs/de/testplan-snake-issue.md` mit den Labels `squad` und `squad:<member>` und dem Assignee `@me` anlegen, dem Project hinzufügen. Erwartet: Board-Status `Backlog` (wird er nicht gesetzt, setzt das Script ihn per API als Fallback).

## Flows durchlaufen

- Phase `reqeng`: Status `Needs Research` setzen, `start-reqeng IS<n>`; Erwartet: Status bleibt `Needs Research`.
- Phase `approve`: Label `go:yes` und Status `Ready to Implement` setzen (Mensch-Schritt); Erwartet: Status `Ready to Implement`.
- Phase `work`: `start-work IS<n>` (Stage `stubs` mit deterministischem Ersatz, `real` mit `mai-code-2`); Erwartet: Status `In Progress`, offener Draft-PR, Snake-Dateien im Worktree, `npm test` grün.
- Phase `pr`: `gh pr ready`, `gh pr checks --watch`; Erwartet: Checks grün.
- Phase `review`: mit `--reviewer-account` Einladung, Reviewer-Anfrage, `start-review IS<n>` und Approve; ohne Account ein Kommentar-Review und `start-review` entfällt (Meldung).
- Phase `merge`: `gh pr merge --squash` (`--admin`), sonst manueller Merge nach Pause; Erwartet: PR `MERGED`.

## Board-Status und Sync

Phase `sync`: wartet auf den Lauf von `heroes-sync-project-board.yml` und beobachtet ihn (`gh run watch`); Erwartet: Status `In Review`. Schlägt der Lauf fehl, bietet das Script nach Rückfrage das manuelle Weitermachen an. Phase `statuses`: setzt nacheinander `Blocked`, `Cancelled`, `Done` und prüft jeden per GraphQL.

## Snake prüfen

Phase `verify`: `main` aktualisieren, `src/snake.mjs` und `src/snake.test.mjs` prüfen, `npm ci`, `npm test`, PR `MERGED`, Status `Done`. Erwartet: alles grün; die Browser-Sichtprüfung des manuellen Plans entfällt.

## Aufräumen

Repo, Project, Arbeitsverzeichnis, Worktrees und tmux-Sitzungen dieses Laufs werden am Ende gelöscht, auch bei Abbruch oder Fehler (außer mit `--keep`, dann nennt das Script die Löschbefehle).

## Gegenüberstellung

| Schritt | manuell | automatisiert (`npm run e2e`) |
| --- | --- | --- |
| Voraussetzungen | `gh auth status`, `squad --version`, `npm run check` | Preflight (`--preflight-only`) |
| Repository, Secret, Labels | `gh repo create`, `gh secret set` | Phase `repo` |
| Squad | `squad init`, `squad upgrade` | Phase `squad` |
| Plugin | `squad plugin validate` … `verify` | Phase `plugin` |
| Companion | `install --…` | Phasen `companion`, `push` |
| Project-Einstellungen | Settings > Workflows (Klicks) | Phase `project-manual` (Anleitung, Pause; `--yes-manual`) |
| Issue | `gh issue create`, `gh project item-add` | Phase `issue` |
| ReqEng | `start-reqeng IS<n>` | Phase `reqeng` |
| Freigabe `go:yes`, Ready to Implement | Mensch | Phase `approve` |
| Work und Draft-PR | `start-work IS<n>` | Phase `work` |
| PR bereit, Checks | `gh pr ready`, `gh pr checks --watch` | Phase `pr` |
| Review | `start-review IS<n>` als zweiter Account | Phase `review` (`--reviewer-account`, sonst Kommentar; ruft `start-review IS<n>` auf) |
| Merge | `gh pr merge --squash` | Phase `merge` (`--admin`) |
| Sync auf `In Review` | `gh run list`, Board prüfen | Phase `sync` |
| Blocked, Cancelled, Done | Mensch im Board | Phase `statuses` |
| Snake prüfen | `npm test`, Browser | Phase `verify` (Tests, ohne Browser) |
| Aufräumen | `gh repo delete` usw. | automatisch am Ende (außer `--keep`) |
