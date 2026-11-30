# E2E-Test (`npm run e2e`)

## Zweck

`scripts/e2e-snake.mjs` spielt den [Testplan Snake](testplan-snake.md) gegen GitHub durch: privates Testrepo, Squad, Heroes-Installer, Project, Issue, Flows, PR, Merge, Sync und Statusprüfung. Es läuft nicht in `npm run check` und nicht in CI.

## Voraussetzungen

Node ≥ 20, git, gh, Squad CLI ≥ 2.0.0, optional tmux. Der aktive gh-Account ist `Frickeldave` (oder `--account`) mit den Scopes `repo`, `project`, `delete_repo`, `workflow`. Fehlende Scopes: `gh auth refresh -h github.com -s <scopes>`. Stage `real` braucht die Copilot CLI und das Modell `mai-code-2`.

## Schalter

| Schalter | Wirkung |
| --- | --- |
| `--stage stubs\|real\|all` | Stubs (Standard), echtes Modell oder beides nacheinander |
| `--preflight-only` | nur Voraussetzungen prüfen, nichts anlegen |
| `--keep` | Repo, Project und Arbeitsverzeichnis behalten |
| `--resume NAME`, `--only PHASE` | Lauf fortsetzen bzw. nur eine Phase ausführen |
| `--account`, `--switch-account` | erwarteter Account; Wechsel selbst ausführen |
| `--reviewer-account NAME` | zweiter Account für Review und Approve |
| `--admin` | Merge mit `gh pr merge --admin` |
| `--yes-manual` | manuelle Schritte und Rückfragen bejahen (Läufe ohne TTY) |
| `--timeout-minutes N` | Zeitlimit je Modell-Phase |
| `--name NAME` | Repo-Name |

## Ablauf

Der Preflight läuft zuerst und zeigt alle Befunde in einem Bericht; solange etwas rot ist, wird nichts angelegt. Phasen: repo, squad, plugin, companion, push, project-manual, issue, reqeng, approve, work, pr, review, merge, sync, statuses, verify. Nach jedem Schritt wird der Project-Status per GraphQL geprüft. Am Ende erscheint eine Tabelle (Phase, Status, Dauer).

## Manuelle Schritte

Das Script pausiert und erklärt den Schritt: die sechs Built-in-Project-Workflows deaktivieren, „Item added to project“ auf Status = Backlog setzen, ggf. Review und Merge durch einen Menschen. Ohne TTY braucht jede Rückfrage `--yes-manual`.

## Aufräumen, Logs, Exit-Codes

Repo, Project, Arbeitsverzeichnis, Worktrees und tmux-Sessions werden am Ende gelöscht, auch bei Abbruch oder Fehler (außer mit `--keep`). Logs: `./e2e-logs/`. Exit-Code: 0 ok, 1 Phase fehlgeschlagen, 2 Voraussetzung rot, 64 Aufruffehler.
