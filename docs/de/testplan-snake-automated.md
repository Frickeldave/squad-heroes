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
| `--interactive` | interaktiver Modus: der Mensch führt Board-Übergänge und die drei Flows selbst aus, das Script pausiert und prüft ([Abschnitt](#interaktiver-modus---interactive); braucht TTY, nicht mit `--yes-manual`) |
| `--yes-manual` | manuelle Schritte und Rückfragen bejahen (Läufe ohne TTY) |
| `--timeout-minutes N` | Zeitlimit je Modell-Phase im Stage `real` (Standard 20) |
| `--name NAME` | Repo-Name |

Phasen in dieser Reihenfolge: repo, squad, plugin, companion, push, project-manual, issue, reqeng, approve, work, pr, review, merge, sync, statuses, verify. Am Ende erscheint eine Tabelle (Phase, Status, Dauer). Exit-Code: 0 ok, 1 Phase fehlgeschlagen, 2 Voraussetzung rot, 64 Aufruffehler.

## Interaktiver Modus (`--interactive`)

```bash
npm run e2e -- --interactive --keep --stage real   # oder: npm run e2e:interactive -- --keep
```

Im interaktiven Modus macht der Mensch, was ein Mensch sonst macht; das Script legt Repo, Project und Issue an, **hält an jeder dieser Stellen an** und zeigt einen Erklärblock (Was tun, Wo, Befehl, Erwartet, Warum, was das Script danach prüft, Links). Mit Enter bestätigst du; danach prüft das Script das Ergebnis per `gh`/GraphQL. Bei Abweichung bietet es `Enter` (erneut prüfen), `w` (trotzdem weiter) und `a` (abbrechen). Die Erklärblöcke folgen `--language` (de|en); die übrigen Meldungen bleiben deutsch.

| Phase | Pause (Mensch) | Prüfung danach |
| --- | --- | --- |
| `project-manual` | Project-Workflows einstellen | keine API-Prüfung (Bestätigung) |
| `issue` | nur falls „Item added to project“ nicht greift: Status `Backlog` setzen | Board-Status `Backlog` |
| `reqeng` | Board `Backlog` → `Needs Research`; dann `npm run start-reqeng IS<n>` im Haupt-Checkout | Status `Needs Research`, Worktree `<repo>_IS_<n>`, Issue-Text oder Kommentare geändert |
| `approve` | Label `go:yes` setzen und Board auf `Ready to Implement` | Label und Status |
| `work` | `npm run start-work IS<n>`, Copilot setzen lassen, beenden | Status `In Progress`, offener PR `squad/<n>-…`, Worktree; danach Snake-Dateien, `npm test` und `npm run dev` liefert die Spielseite |
| `pr` | Release-Label am PR setzen (`release:no` empfohlen, oder `release:yes`); dann PR als „Ready for review“ markieren | genau ein Release-Label (`release:yes`/`release:no`), PR ist kein Draft; danach wartet das Script auf den durch das Label neu gestarteten Lauf „Heroes release label“ und auf alle Checks |
| `review` | mit `--reviewer-account`: Einladung annehmen, `npm run start-review IS<n>` als zweiter Account (`GH_TOKEN=$(gh auth token -u <reviewer>) …`), Approve; ohne: Review-Kommentar | Collaborator-Recht, Review-Worktree `<repo>_PR_<n>`, Review `APPROVED` bzw. mindestens ein Review |
| `merge` | PR mergen (Squash) | PR `MERGED` |
| `sync` | nur falls der Sync-Lauf fehlschlägt: Board auf `In Review` setzen | Status `In Review` |
| `statuses` | Board nacheinander auf `Blocked`, `Cancelled`, `Done` | jeweils Board-Status |

Die Phasen `repo`, `squad`, `plugin`, `companion`, `push`, `verify` und der Sync-Lauf bleiben automatisch. Voraussetzungen: ein TTY (sonst Abbruch mit Exit 64; mit `--preflight-only` nicht nötig) und kein `--yes-manual`. Der Befehl für die drei Flows steht jeweils im Erklärblock; im Stage `stubs` enthält er die Stub-Umgebung (`PATH`, `E2E_STUB_*`, `--notmux --noprompt`), im Stage `real` ist es der blanke `npm run start-…`-Befehl mit der Copilot-Sitzung. Aufräumen bleibt unverändert: am Ende, auch bei Abbruch oder Strg+C, wird das Testrepo gelöscht. Deshalb empfiehlt das Script `--keep` und fragt beim Start danach (Standard: nein); die Löschbefehle nennt es dann am Ende.

## Voraussetzungen

Preflight (`--preflight-only`): Node ≥ 20, git, gh, Squad CLI ≥ 2.0.0, optional tmux; aktiver gh-Account mit den Scopes `repo`, `project`, `workflow`, `delete_repo` (fehlend: `gh auth refresh -h github.com -s <scopes>`); Stage `real` braucht die Copilot CLI und das Modell `mai-code-2`. Alle Befunde stehen in einem Bericht; solange etwas rot ist, wird nichts angelegt (Exit 2).

## Repository und Squad

Phase `repo`: privates Testrepo anlegen und klonen, Token des aktiven Accounts nach Rückfrage als Secret `HEROES_PROJECT_TOKEN` setzen, Labels `squad`, `squad:<member>` und `go:yes` anlegen. Phase `squad`: `squad init`, `squad upgrade`. Erwartet: Repo existiert, Squad-Marker ≥ 2.0.0.

## Plugin und Companion installieren

Phase `plugin`: `squad plugin validate`, `dry-run`, `install`, `enable`, `verify`. Phase `companion`: Installer vollautomatisch mit `--project-type 001`, `--board-sync --create-project`, `--conflict-policy merge --yes`; Phase `push`: prüfen, dass der Installer `package.json` mit `name` und strikter Version `X.Y.Z` angelegt hat (das Script fügt weder eine Basisdatei noch ein Lockfile hinzu, daher deckt der erste CI-Lauf auf `main` auch den Pfad `npm install` ohne Lockfile ab), committen und nach `main` pushen. Erwartet: Companion-Dateien und Project existieren, Repository-Variable `HEROES_BOARD_SYNC=enabled` ist gesetzt.

## Project und Board-Sync

Phase `project-manual`: das Script pausiert und erklärt die manuellen Schritte (sechs Built-in-Workflows deaktivieren, „Item added to project“ auf Set Status → Backlog, Spalten `Done`/`Cancelled` ausblenden); ohne TTY braucht es `--yes-manual`. Erwartet: Bestätigung der Schritte.

## Issue anlegen

Phase `issue`: Issue aus `docs/de/testplan-snake-issue.md` mit den Labels `squad` und `squad:<member>` und dem Assignee `@me` anlegen, dem Project hinzufügen. Erwartet: Board-Status `Backlog` (wird er nicht gesetzt, setzt das Script ihn per API als Fallback).

## Flows durchlaufen

- Phase `reqeng`: Status `Needs Research` setzen, `start-reqeng IS<n>`; Erwartet: Status bleibt `Needs Research`.
- Phase `approve`: Label `go:yes` und Status `Ready to Implement` setzen (Mensch-Schritt); Erwartet: Status `Ready to Implement`.
- Phase `work`: `start-work IS<n>` (Stage `stubs` mit deterministischem Ersatz, `real` mit `mai-code-2`); Erwartet: Status `In Progress`, offener Draft-PR, Snake-Dateien im Worktree, `npm test` grün, `npm run dev` startet (im Hintergrund auf freiem Port, `PORT` gesetzt) und liefert `index.html`; der Server wird danach beendet.
- Phase `pr`: das Script setzt `release:no` (`gh pr edit --add-label`; im interaktiven Modus tut das der Mensch), `gh pr ready`, wartet auf den durch das Label neu gestarteten Lauf von `heroes-release-label.yml` (nicht auf den alten, fehlgeschlagenen) und dann `gh pr checks --watch`; Erwartet: Checks grün. Das Release-Gate verlangt genau eines von `release:yes`/`release:no`; `release:no` verlangt dieselbe `package.json`-Version wie der Merge-Base.
- Phase `review`: mit `--reviewer-account` Einladung, Reviewer-Anfrage, `start-review IS<n>` und Approve; ohne Account ein Kommentar-Review und `start-review` entfällt (Meldung).
- Phase `merge`: `gh pr merge --squash` (`--admin`), sonst manueller Merge nach Pause; Erwartet: PR `MERGED`.

## Board-Status und Sync

Phase `sync`: wartet auf den Lauf von `heroes-sync-project-board.yml` und beobachtet ihn (`gh run watch`); Erwartet: Status `In Review`. Schlägt der Lauf fehl, bietet das Script nach Rückfrage das manuelle Weitermachen an. Phase `statuses`: setzt nacheinander `Blocked`, `Cancelled`, `Done` und prüft jeden per GraphQL.

## Snake prüfen

Phase `verify`: `main` aktualisieren, `src/snake.mjs` und `src/snake.test.mjs` prüfen, `npm ci` (`npm install`, falls das Repo kein Lockfile hat), `npm test`, PR `MERGED`, Status `Done`, `npm run dev` auf `main` starten (im Hintergrund, freier Port) und `index.html` abrufen, Server beenden. Erwartet: alles grün; die Browser-Sichtprüfung des manuellen Plans entfällt. Bei einem behaltenen Lauf (`--keep`) nennt das Script am Ende, wie du das Spiel spielst: `cd <Repo> && npm run dev`, dann `http://localhost:5173` im Browser öffnen.

## Aufräumen

Repo, Project, Arbeitsverzeichnis, Worktrees und tmux-Sitzungen dieses Laufs werden am Ende gelöscht, auch bei Abbruch oder Fehler (außer mit `--keep`, dann nennt das Script die Löschbefehle).

Fortsetzen eines behaltenen Laufs: `npm run e2e -- --resume NAME --stage real --interactive --keep` (NAME steht im Log und in `e2e-logs/state-NAME.json`; bereits erledigte Phasen werden übersprungen). Schreibzugriffe auf das Project (`item-add`, `item-edit`) wiederholt das Script bei vorübergehenden GitHub-Fehlern („temporary conflict … Please try again“, 5xx, Secondary Rate Limit) bis zu 5-mal mit Backoff und fügt ein Issue, das schon im Project ist, nicht erneut hinzu. Die Phase `issue` legt bei `--resume` kein zweites Issue an, sondern verwendet das gespeicherte.

### Alte Versuche aufräumen (`npm run e2e:cleanup`)

Fehlversuche, `--keep`-Läufe und abgebrochene Läufe hinterlassen Repos, Projects, Arbeitsverzeichnisse und Logs. `scripts/e2e-cleanup.mjs` findet sie selbst und entfernt sie lokal und remote:

```bash
npm run e2e:cleanup -- --dry-run                     # nur auflisten
npm run e2e:cleanup                                  # Plan zeigen, Rückfrage [j/N] (Standard Nein), dann löschen
npm run e2e:cleanup -- --yes --older-than 1d         # ohne Rückfrage, nur Versuche älter als 1 Tag
npm run e2e:cleanup -- --only squad-heroes-e2e-20261201112732 --switch-account --yes
```

Quellen: `e2e-logs/` (Log, State, Lock), `e2e-work/<Name>`, Repos und Projects des E2E-Accounts (`Frickeldave`; Project-Titel = Repo-Name), tmux-Sessions und Worktrees, die in `e2e-work/<Name>` liegen. Der Repo-Secret verschwindet mit dem Repo.

Sicherheit: Angefasst werden nur Namen, die **exakt** auf `squad-heroes-e2e-<YYYYMMDDHHMMSS>` passen, nur beim E2E-Account und nur private Repos; `squad-heroes`, `squad-heroes-snake`, andere Accounts oder Organisationen bleiben unberührt. Ein laufender Versuch (`e2e-logs/lock-NAME.json` mit lebendem Prozess; das E2E-Script legt die Datei an) wird übersprungen. Ist das Listen der Remote-Spuren nicht möglich, wird nichts gelöscht. Einzelne Fehler stoppen den Lauf nicht; Logs und State eines nicht vollständig entfernten Versuchs bleiben liegen.

| Schalter | Wirkung |
| --- | --- |
| `--dry-run` | nur auflisten, nichts löschen |
| `--yes` | Rückfrage überspringen (ohne TTY Pflicht) |
| `--only NAME` | nur diesen Versuch (mehrfach oder kommagetrennt) |
| `--older-than DAUER` | nur Versuche älter als `30m`, `12h`, `2d`, `1w` (Alter laut Zeitstempel im Namen) |
| `--local-only`, `--remote-only` | nur lokale bzw. nur Remote-Spuren |
| `--account NAME`, `--switch-account` | E2E-Account (Standard `Frickeldave`); bei falschem aktivem Account selbst `gh auth switch -u NAME` ausführen und danach den vorherigen Account wiederherstellen |

Der Account braucht die Scopes `repo`, `project` und `delete_repo`; fehlen sie, nennt das Script nur den Befehl (`gh auth refresh` führt es nie aus) und löscht nichts. Exit-Code: 0 ok, 1 etwas blieb übrig (Aufruf wiederholen, das Script ist idempotent), 2 Voraussetzung rot, 64 Aufruffehler.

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
| PR bereit, Checks | `gh pr edit --add-label release:no`, `gh pr ready`, `gh pr checks --watch` | Phase `pr` |
| Review | `start-review IS<n>` als zweiter Account | Phase `review` (`--reviewer-account`, sonst Kommentar; ruft `start-review IS<n>` auf) |
| Merge | `gh pr merge --squash` | Phase `merge` (`--admin`) |
| Sync auf `In Review` | `gh run list`, Board prüfen | Phase `sync` |
| Blocked, Cancelled, Done | Mensch im Board | Phase `statuses` |
| Snake prüfen | `npm test`, `npm run dev`, Browser | Phase `verify` (Tests, Dev-Server liefert die Seite; Spielen im Browser von Hand) |
| Aufräumen | `gh repo delete` usw. | automatisch am Ende (außer `--keep`) |
| alle Mensch-Schritte (Board, Flows, Review, Merge) | von Hand | `--interactive`: Pausen mit Erklärung und Prüfung |
