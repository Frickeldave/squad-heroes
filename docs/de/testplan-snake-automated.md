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
| `--account NAME`, `--switch-account` | erwarteter gh-Account (ohne Schalter: Umgebungsvariable `HEROES_E2E_ACCOUNT`; fehlt beides, bricht das Script mit Exit-Code 64 ab, einen eingebauten Standard gibt es nicht); mit `--switch-account` führt das Script bei falschem aktivem Account selbst `gh auth switch -u NAME` aus (ohne: Rückfrage im TTY, sonst ist der Preflight rot) |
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
| `project-manual` | Project-Workflows ausschalten, Board-Ansicht prüfen (Labels sichtbar, Gruppierung nach Status) | Built-ins deaktiviert (Fehler, wenn eines aktiv ist), Labels sichtbar und Status-Gruppierung (nur Pause, wenn nötig) |
| `issue` | nur falls „Item added to project“ nicht greift: Status `Backlog` setzen | Board-Status `Backlog` |
| `reqeng` | Board `Backlog` → `Needs Research`; danach prüft das Script den kosmetischen Label-Sync (es fasst das Issue real an wie ein Nutzer – ein kurzer Kommentar mit dem Token des E2E-Accounts startet den Trigger `issue_comment` von `heroes-go-label-sync.yml`; ein Kartenzug allein erzeugt kein Ereignis – und fällt auf `workflow_dispatch` zurück, wenn binnen 60 Sekunden kein Lauf erscheint; das Log nennt den Pfad, der funktioniert hat, und wartet auf `go:needs-research`; optional, nach Rückfrage `[j/N]`, auch der Rückweg `Needs Research` → `Backlog` → `go:no` und wieder zurück als zwei weitere Board-Züge); dann `npm run start-reqeng IS<n>` im Haupt-Checkout | Label `go:needs-research` durch den Sync (vor `start-reqeng`), Status `Needs Research`, Worktree `<repo>_IS_<n>`, Issue-Text oder Kommentare geändert |
| `approve` | nur das Board auf `Ready to Implement` setzen; das Label `go:yes` setzt das Script in der Rolle von Tony (Lead), keine Mensch-Aufgabe | Label `go:yes` und Status `Ready to Implement` (doppelte Freigabe) |
| `work` | `npm run start-work IS<n>`, Copilot setzen lassen, beenden (kein `npm install` im Haupt-Checkout) | Status `In Progress`, offener PR `squad/<n>-…`, Worktree; danach Snake-Dateien, `npm test` und `npm run dev` liefert die Spielseite |
| `pr` | Release-Label am PR setzen (`release:no` empfohlen, oder `release:yes`); dann PR als „Ready for review“ markieren (`gh pr ready` oder UI) | genau ein Release-Label (`release:yes`/`release:no`), PR ist kein Draft, Issue steht auf `In Progress`; danach wartet das Script auf den durch das Label neu gestarteten Lauf „Heroes release label“ und auf alle Checks |
| `review` | Voraussetzung: Issue `In Progress` und PR kein Draft. Mit `--reviewer-account`: Einladung annehmen, `npm run start-review IS<n>` als zweiter Account (`GH_TOKEN=$(gh auth token -u <reviewer>) …`), Approve. Ohne: `start-review` als PR-Autor wird vom Gate abgelehnt (erwartet, „cannot review their own PR“), danach ein Review-Kommentar | Collaborator-Recht, Review-Worktree `<repo>_PR_<n>`, Review `APPROVED`; ohne Reviewer: Ablehnung, kein Review-Worktree, mindestens ein Review-Kommentar; Status bleibt `In Progress` |
| `merge` | PR mergen (Squash) | PR `MERGED` |
| `sync` | nur falls der Sync-Lauf fehlschlägt: Board auf `In Review` setzen | Status `In Review` (automatisch), nach 20 s weiterhin `In Review` |
| `statuses` | Board von `In Review` auf `Done` setzen (kein Flow und kein Workflow schreibt `Done`) | Status `In Review`, danach `Done` |

Die Phasen `repo`, `squad`, `plugin`, `companion`, `push`, `verify` und der Sync-Lauf bleiben automatisch. Im `approve` bleibt das Label `go:yes` automatisch (Tony); der Mensch setzt nur den Board-Status. Voraussetzungen: ein TTY (sonst Abbruch mit Exit 64; mit `--preflight-only` nicht nötig) und kein `--yes-manual`. Der Befehl für die drei Flows steht jeweils im Erklärblock; im Stage `stubs` enthält er die Stub-Umgebung (`PATH`, `E2E_STUB_*`, `--notmux --noprompt`), im Stage `real` ist es der blanke `npm run start-…`-Befehl mit der Copilot-Sitzung. Aufräumen bleibt unverändert: am Ende, auch bei Abbruch oder Strg+C, wird das Testrepo gelöscht. Deshalb empfiehlt das Script `--keep` und fragt beim Start danach (Standard: nein); die Löschbefehle nennt es dann am Ende.

## Voraussetzungen

Preflight (`--preflight-only`): Node ≥ 20, git, gh, Squad CLI ≥ 2.0.0, optional tmux; aktiver gh-Account mit den Scopes `repo`, `project`, `workflow`, `delete_repo` (fehlend: `gh auth refresh -h github.com -s <scopes>`); Stage `real` braucht die Copilot CLI und das Modell `mai-code-2`. Alle Befunde stehen in einem Bericht; solange etwas rot ist, wird nichts angelegt (Exit 2).

## Repository und Squad

Phase `repo`: privates Testrepo anlegen und klonen und die Copilot-Stubs ins Arbeitsverzeichnis legen (die Labels legt der Installer an, das Secret wird in Phase `push` gesetzt). Phase `squad`: `squad init`, `squad upgrade`. Erwartet: Repo existiert, Squad-Marker ≥ 2.0.0.

## Plugin und Companion installieren

Phase `plugin`: `squad plugin validate`, `dry-run`, `install`, `enable`, `verify`. Phase `companion`: Installer vollautomatisch mit `--project-type 001`, `--board-sync --create-project`, `--conflict-policy merge --yes`; Phase `push`: prüfen, dass der Installer `package.json` mit `name` und strikter Version `X.Y.Z` angelegt hat (das Script fügt weder eine Basisdatei noch ein Lockfile hinzu, daher deckt der erste CI-Lauf auf `main` auch den Pfad `npm install` ohne Lockfile ab), committen und nach `main` pushen, danach (nach Rückfrage) das Token des aktiven Accounts als Repository-Secret `HEROES_PROJECT_TOKEN` setzen. Erwartet: Companion-Dateien (u. a. `heroes-go-label-sync.yml` und `scripts/sync-go-labels.mjs`) und Project existieren, Repository-Variable `HEROES_BOARD_SYNC=enabled` ist gesetzt. Labels: Der Installer legt die fehlenden Heroes-Labels selbst an (`squad`, `squad:<member>`, `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`); das E2E legt **kein** Label selbst an, sondern prüft nach dem Installer (Phase `companion`) und nach dem Push (Phase `push`) per `gh label list`, dass alle existieren, und dass der Lauf von `heroes-configure.yml` auf dem Push erfolgreich war (fehlt ein Label oder schlägt der Lauf fehl, bricht die Phase mit der Liste der fehlenden Labels ab).

## Project und Board-Sync

Phase `project-manual`: das Script pausiert und erklärt die manuellen Schritte (sechs Built-in-Workflows deaktivieren, „Item added to project“ auf Set Status → Backlog, Spalten `Done`/`Cancelled` ausblenden, Labels in der Board-Ansicht sichtbar); ohne TTY braucht es `--yes-manual`. Danach prüft das Script per GraphQL, dass kein Built-in-Workflow mehr aktiv ist (sonst Fehler, auch mit `--yes-manual`), dass die Board-Ansicht das Feld `Labels` zeigt und nach `Status` gruppiert (der Installer setzt das per API; weicht es ab, gibt es eine Pause `view-labels`). Nicht per API prüfbar: das Ziel von „Item added to project“ und „Pull request linked to issue“.

## Issue anlegen

Phase `issue`: Issue aus `docs/de/testplan-snake-issue.md` anlegen: der Text ist das Markdown, das das Formular `standard.yaml` erzeugen würde (`### Ziel`, `### Technische Beschreibung`, … in der Reihenfolge der Vorlage, bewusst grob, nur der Mindestvertrag `npm run dev`/`npm test` steht darin; Akzeptanzkriterien und offene Fragen bleiben leer, damit Pepper etwas zu klären hat). Labels `squad`, `squad:<member>` und `go:no`, Assignee `@me`, dem Project hinzufügen. Erwartet: genau das go-Label `go:no`, Board-Status `Backlog` (wird er nicht gesetzt, setzt das Script ihn per API als Fallback). Zusätzlich legt das Script ein Prüf-Issue **ohne** Label an und erwartet, dass der Job `defaults` von `heroes-label-enforce.yml` ihm `go:no` gibt (danach wird es geschlossen).

## Flows durchlaufen

- Phase `reqeng`: Status `Needs Research` setzen. **Kosmetischer Label-Sync:** das Script fasst das Issue selbst mit einem kurzen Kommentar an (das Token des E2E-Accounts startet den Trigger `issue_comment` von `heroes-go-label-sync.yml` für dieses Issue; GitHub kennt keinen Trigger für Board-Änderungen, ein Kartenzug allein erzeugt kein Ereignis; Kommentare mit dem Repository-`GITHUB_TOKEN` würden keine Workflows starten) und fällt auf `gh workflow run … -f issue=<n>` (`workflow_dispatch`) zurück, wenn binnen 60 Sekunden kein Lauf erscheint; es protokolliert, welcher Pfad funktioniert hat, wartet auf den frischen Lauf und fragt die Labels ab (Zeitlimit 5 Minuten; Fehlerbild: Lauf rot, Dispatch nicht möglich, `go:yes` am Issue) und erwartet genau `go:needs-research`. Automatisch folgt der Rückweg (`Backlog` → `go:no`, danach wieder `Needs Research` → `go:needs-research`); interaktiv ist er optional (Rückfrage). `go:no`/`go:needs-research` haben keine Wirkung; die Prüfung stützt sich auf die Labels, nicht auf ein Gate. Die Label-Prüfung gilt nur, solange der Board-Status wirklich dem Label entspricht (`Backlog` ↔ `go:no`, `Needs Research` ↔ `go:needs-research`): wurde die Board-Prüfung mit `w` übersprungen oder steht die Karte anders, meldet das Script „Board-Status nicht … → Label-Prüfung übersprungen (nicht aussagekräftig)“, wertet das als übersprungen (Phase `ok (übersp.)`) und nicht als Fehler. Dann `start-reqeng IS<n>`; Erwartet: Status bleibt `Needs Research`, das Label ist genau `go:needs-research` (ReqEng klärt; ersetzt `go:no`) **oder** genau `go:yes` (Tony hat die Anforderungen in der Sitzung abgeschlossen, wie es der Prompt von `start-reqeng` in Schritt 5 vorsieht; Sync und Script fassen `go:yes` nie an); alles andere (`go:no`, beide Labels, keins) ist ein Fehler. Stage `stubs`: der Stellvertreter von Pepper verfeinert das grobe Ticket sichtbar als Kommentar (Akzeptanzkriterien, Randfälle, offene Fragen mit Empfehlung); das Script prüft, dass er existiert.
- Phase `approve`: doppelte Freigabe. Das Script setzt in der Rolle von Tony (Lead) das Label `go:yes` in **einem** `gh issue edit` zusammen mit dem Entfernen von `go:no`/`go:needs-research` (getrennte Aufrufe könnten vom Label-Sync dazwischen gestört werden); steht `go:yes` schon (Tony hat es in der `reqeng`-Sitzung gesetzt), ändert das Script am Label nichts (idempotent) und es fehlt nur noch der Status; der Mensch setzt den Status `Ready to Implement` (im automatischen Modus ersetzt das Script den Menschen per API). Erwartet: Label `go:yes` und Status `Ready to Implement`; `start-work` startet nur mit beidem.
- Phase `work`: `start-work IS<n>` (Stage `stubs` mit deterministischem Ersatz, `real` mit `mai-code-2`); Erwartet: Status `In Progress`, offener Draft-PR, `package.json` mit den Scripts `dev` und `test` im Worktree (Dateinamen gibt das Ticket nicht vor), `npm test` grün, `npm run dev` startet (im Hintergrund auf freiem Port, `PORT` gesetzt), liefert `index.html` samt aller referenzierten Skripte und Styles und das Spiel ist spielbar (Tastendruck bewegt die Schlange, Schleife läuft); der Server wird danach beendet.
- Phase `pr`: das Script setzt `release:no` (`gh pr edit --add-label`; im interaktiven Modus tut das der Mensch), `gh pr ready`, wartet auf den durch das Label neu gestarteten Lauf von `heroes-release-label.yml` (nicht auf den alten, fehlgeschlagenen) und dann `gh pr checks --watch`; Erwartet: Checks grün. Das Release-Gate verlangt genau eines von `release:yes`/`release:no`; `release:no` verlangt dieselbe `package.json`-Version wie der Merge-Base.
- Phase `review`: Voraussetzung wird geprüft (Issue `In Progress`, PR kein Draft). Mit `--reviewer-account` Einladung, Reviewer-Anfrage, `start-review IS<n>` und Approve (Stubs approven selbst, `real` ein Mensch oder per API); ohne Account lehnt das Gate den PR-Autor ab (wird erwartet und geloggt), danach ein Kommentar-Review als Ersatz. `start-review` schreibt keinen Status; der Status bleibt `In Progress`.
- Phase `merge`: `gh pr merge --squash` (`--admin`), sonst manueller Merge nach Pause; Erwartet: PR `MERGED`. Danach holt das Script `main` in den Haupt-Checkout (`git pull --ff-only origin main`), wenn dieser auf `main` steht und keine versionierten Änderungen hat; sonst druckt es die genauen Befehle (kein Fehler). Hintergrund: Die Flows aktualisieren den Haupt-Checkout nie, ohne Pull fehlt dort das Script `dev` (`npm error Missing script: "dev"`).

## Board-Status und Sync

Phase `sync`: wartet auf den Lauf von `heroes-sync-project-board.yml` und beobachtet ihn (`gh run watch`); Erwartet: Status `In Review` automatisch, nach 20 s weiterhin `In Review` (kein Built-in-Workflow überschreibt ihn). Schlägt der Lauf fehl, bietet das Script nach Rückfrage das manuelle Weitermachen an. Phase `statuses`: erwartet `In Review`; danach setzt ein Mensch `Done` (im automatischen Modus per API als Stellvertreter), das Script prüft es per GraphQL. Kein Flow und kein Workflow schreibt `Done` oder `Cancelled`.

## Snake prüfen

Phase `verify`: frischer Klon von `main` (`<Arbeitsverzeichnis>/<Name>_verify`), `package.json` auf Scripts `dev` und `test` prüfen, `npm ci` (`npm install`, falls das Repo kein Lockfile hat), `npm test`, PR `MERGED`, Status `Done`, Dev-Check auf dem gemergten `main` (`npm run dev` im Hintergrund, freier Port, Seite samt Assets, Spielbarkeit), Server beenden. Danach derselbe Dev-Check im **Haupt-Checkout** (`<Arbeitsverzeichnis>/<Name>`, dort führt der Nutzer `npm run dev` aus) nach dem Pull von `main`; ist der Pull nicht möglich (anderer Branch, versionierte Änderungen, unversionierte Datei wie ein `package-lock.json` aus einem manuellen `npm install` im Weg), nennt das Script die genauen Befehle. Erwartet: alles grün; die Browser-Sichtprüfung des manuellen Plans entfällt. Bei einem behaltenen Lauf (`--keep`) nennt das Script am Ende Befehl und URL zum Spielen: `cd <Name> && npm run dev` (Haupt-Checkout; sonst `<Name>_verify`), dann die ausgegebene URL (Standard `http://localhost:5173`) im Browser öffnen.

## Echter interaktiver Test mit Copilot (Schritt für Schritt)

Ziel: das ganze Szenario gegen GitHub mit der **echten Copilot CLI** durchspielen, wobei der Mensch alle Board-Übergänge und die drei Flows selbst ausführt. Alle Schalter unten stehen im Parser (`parseArgs` in `scripts/e2e-helpers.mjs`) und in `npm run e2e -- --help`.

**1. Voraussetzungen (einmalig)**

- Im Produkt-Repo arbeiten: `cd /pfad/zum/squad-heroes`. Node ≥ 20, git, gh, `squad --version` ≥ 2.0.0; tmux ist optional (ist es installiert, startet ein Flow eine tmux-Sitzung `IS<n>`; mit `npm run start-… -- --notmux IS<n>` läuft er im Vordergrund).
- gh-Accounts: der E2E-Account (`--account` oder dauerhaft `export HEROES_E2E_ACCOUNT=<E2E-Account>`, z. B. im Shell-Profil) legt Repo und Project an und braucht die Scopes `repo`, `project`, `workflow`, `delete_repo` (fehlen sie: `gh auth refresh -h github.com -s <scopes>` selbst ausführen; das Script tut es nie). Für Review und Approve ein **zweiter** Account (`--reviewer-account`, z. B. `<Reviewer-Account>`); er muss in gh angemeldet sein (`gh auth status`), weil das Script `gh auth token -u <Account>` nutzt, und er muss die Einladung ins Testrepo annehmen.
- Copilot CLI: `copilot --version` muss laufen und angemeldet sein (Copilot-Lizenz des Accounts; der Reviewer-Account braucht sie ebenfalls, weil `start-review` mit seinem Token läuft). Der Preflight prüft im Stage `real`, ob `copilot` existiert, **nicht** ob die Modelle verfügbar sind. Der Installer schreibt in `.squad/heroes.json`: ReqEng `mai-code-2`, Work `claude-sonnet-5.5`, Review `gpt-6.1-terra`; der Mensch startet die Flows ohne `--model`, also gelten diese Werte. Ist eines nicht verfügbar: den Flow mit `npm run start-<flow> -- --model <ID> IS<n>` selbst starten (Flags brauchen `--`).
- Ein echtes Terminal (TTY) mit Platz für zwei Fenster: eines für das Script, eines für die Flows im Haupt-Checkout des Testrepos.

**2. Preflight (legt nichts an)**

```bash
npm run e2e -- --preflight-only --stage real --account <E2E-Account> --reviewer-account <Reviewer-Account>
```

Alles muss grün sein (Exit 0; rot = Exit 2). Warnungen (z. B. tmux) sind erlaubt.

**3. Lauf starten**

```bash
npm run e2e -- --stage real --interactive --keep --account <E2E-Account> --switch-account --reviewer-account <Reviewer-Account> --language de
```

`--interactive` ist auch als `npm run e2e:interactive -- …` verfügbar. `--keep` ist Pflicht für alles, was danach „fortsetzen“ heißt: ohne `--keep` löscht das Script das Testrepo am Ende **auch bei einem Fehler oder Strg+C** (es fragt beim Start danach; hier gleich setzen). `--switch-account` wechselt den aktiven gh-Account selbst (`gh auth switch -u <E2E-Account>`); ohne den Schalter fragt das Script. `--yes-manual` ist im interaktiven Modus nicht erlaubt. Zeitlimit je Modell-Phase (`--timeout-minutes`, Standard 20) gilt nur für den automatischen Lauf, nicht für die Flows, die du selbst startest. In der Phase `push` fragt das Script `[j/N]`, ob das gh-Token des Accounts als Repository-Secret `HEROES_PROJECT_TOKEN` im (privaten, später gelöschten) Testrepo gesetzt werden darf: mit `j` bestätigen, sonst fehlt dem Sync-Workflow und dem Label-Sync der Zugriff aufs Project.

**4. Ablauf, Mensch-Schritte in Reihenfolge** (das Script zeigt je Pause Was, Wo, Befehl, Erwartet, Warum und Links; nach `Enter` prüft es das Ergebnis)

1. `project-manual`: im Browser das Project öffnen (Link im Erklärblock), Einstellungen → Workflows: die sechs Built-in-Workflows ausschalten, „Item added to project“ auf Status → `Backlog` setzen, Spalten `Done`/`Cancelled` ausblenden, Labels in der Board-Ansicht zeigen.
2. `issue`: automatisch (Pause nur, falls `Backlog` nicht von selbst gesetzt wurde).
3. `reqeng`: Karte `Backlog` → `Needs Research` ziehen, Enter. Das Script fasst das Issue an (kurzer Kommentar; ein Kartenzug allein löst nichts aus, der Kommentar startet den Trigger `issue_comment` von `heroes-go-label-sync.yml`) oder startet den Sync, wenn binnen 60 Sekunden kein Lauf erscheint, per `workflow_dispatch`, und wartet bis zu 5 Minuten auf `go:needs-research`. Optional `[j/N]`: Rückweg prüfen (`Needs Research` → `Backlog` → `go:no`, danach wieder `Needs Research`). Danach im Haupt-Checkout (`e2e-work/<Name>/<Name>`, zweites Fenster): `npm run start-reqeng IS<n>`; die Copilot-Sitzung (Pepper) beantworten, mit `/exit` beenden, Enter.
4. `approve`: das Script setzt `go:yes` (Rolle Tony), falls Tony es nicht schon in der `reqeng`-Sitzung gesetzt hat; du setzt nur die Karte auf `Ready to Implement`.
5. `work`: `npm run start-work IS<n>`; Copilot implementiert Snake und legt den Draft-PR an; beenden, Enter (kein `npm install` im Haupt-Checkout). Das Script prüft danach Dateien, `npm test` und `npm run dev`.

Stage `real`: die Flows starten Copilot mit `COPILOT_ALLOW_ALL=true`; im neuen Worktree erscheint keine Ordnervertrauen-Abfrage und es ist keine Bestätigung nötig (auch nicht für Ralph). Die Pausentexte enthalten einen Sicherheitshinweis (Worktree wird für diese Sitzung vertraut, lädt Hooks/MCP/Skills, keine globale Konfigänderung); siehe [Installation](installation.md#copilot-ordnervertrauen-worktrees). Im automatisierten `real`-Lauf ohne `--interactive` laufen die Flows über Pipes (kein TTY); ob Copilot dort überhaupt interaktiv arbeitet, ist nicht live geprüft (Zeitlimit und Stub-Rückfrage fangen es ab).
6. `pr`: genau ein Release-Label am PR setzen (`release:no`), PR „Ready for review“ markieren; das Script wartet auf „Heroes release label“ und die Checks.
7. `review`: Reviewer-Account nimmt die Einladung an (`https://github.com/<Account>/<Name>/invitations`); dann `GH_TOKEN=$(gh auth token -u <Reviewer-Account>) npm run start-review IS<n>`; danach den PR als Reviewer approven (UI oder `gh pr review <n> --approve` mit dem Reviewer-Token).
8. `merge`: PR squash-mergen (UI oder `gh pr merge <n> --squash`, bei Branch-Schutz mit `--admin`).
9. `sync`: automatisch (wartet auf `heroes-sync-project-board.yml`, Status `In Review`).
10. `statuses`: Karte auf `Done` setzen. `verify`: automatisch (frischer Klon, Tests, Dev-Check); am Ende nennt das Script den Befehl zum Spielen (`cd <Name> && npm run dev`).

Bei jeder Pause gilt: `Enter` = erneut prüfen, `w` = trotzdem weiter (nur nach fehlgeschlagener Prüfung), `a` = abbrechen.

**5. Dauer, Kosten, Risiken** (Schätzungen, nicht gemessen)

- Dauer: je nach Modell etwa 1,5–3 Stunden einschließlich Wartezeiten (die drei Copilot-Sitzungen und die CI-Läufe dominieren); der Label-Sync-Schritt kostet pro Board-Zug ein bis zwei Minuten.
- Kosten: Copilot-Anfragen der drei Sitzungen (ReqEng, Work, Review) laut Tarif des Accounts, dazu wenige Actions-Minuten im privaten Testrepo (CI, Release-Label, Sync, Label-Sync-Dispatches); Verbrauch in den Copilot-Nutzungseinstellungen nachsehen.
- Risiken: das echte Modell ist nicht deterministisch (Snake kann `npm test`/`npm run dev` verfehlen; dann `Enter` nach Nacharbeit oder `w`); die Copilot-Sitzungen laufen mit `--yolo` im Worktree (also nur im Testrepo starten); falscher aktiver gh-Account legt das Repo am falschen Account an (Preflight und `--account` schützen); das gh-Token liegt bis zum Löschen als Secret im Testrepo; `squad-heroes` selbst wird nie gepusht oder verändert.

**6. Wenn etwas fehlschlägt**

- Pause-Prüfung rot: Hinweis lesen, Ursache beheben, `Enter`. Label-Sync rot: im Testrepo unter Actions den Lauf „heroes-go-label-sync“ ansehen (Secret `HEROES_PROJECT_TOKEN`, Variable `HEROES_BOARD_SYNC=enabled`); `go:yes` am Issue lässt den Sync absichtlich in Ruhe.
- Phase abgebrochen (Exit 1): Log `e2e-logs/<Name>.log`; Fortsetzen mit `npm run e2e -- --stage real --interactive --keep --account <E2E-Account> --reviewer-account <Reviewer-Account> --resume <Name>` (der Name steht in `e2e-logs/state-<Name>.json`; erledigte Phasen werden übersprungen; nicht mit `--stage all`). Eine einzelne Phase: `--resume <Name> --only <Phase>`.
- Modell nicht verfügbar oder hängt: Sitzung beenden, Flow mit `-- --model <ID>` wiederholen.

**7. Aufräumen**

```bash
npm run e2e:cleanup -- --dry-run                                        # zeigt, was gelöscht würde
npm run e2e:cleanup -- --only <Name> --switch-account --yes             # genau diesen Versuch löschen
gh auth switch -u <eigener-Account>                                     # danach den gewohnten Account wieder aktivieren
```

`e2e:cleanup` fasst nur Namen `squad-heroes-e2e-<YYYYMMDDHHMMSS>` beim E2E-Account an (weitere Schalter: `--older-than`, `--local-only`, `--remote-only`, `--account`; siehe oben). Alternativ die Befehle, die das Script am Ende bei `--keep` ausgibt (`gh repo delete …`, `gh project delete …`, `rm -rf …`).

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

Quellen: `e2e-logs/` (Log, State, Lock), `e2e-work/<Name>`, Repos und Projects des E2E-Accounts (`--account`; Project-Titel = Repo-Name), tmux-Sessions und Worktrees, die in `e2e-work/<Name>` liegen. Der Repo-Secret verschwindet mit dem Repo.

Sicherheit: Angefasst werden nur Namen, die **exakt** auf `squad-heroes-e2e-<YYYYMMDDHHMMSS>` passen, nur beim E2E-Account und nur private Repos; `squad-heroes`, `squad-heroes-snake`, andere Accounts oder Organisationen bleiben unberührt. Ein laufender Versuch (`e2e-logs/lock-NAME.json` mit lebendem Prozess; das E2E-Script legt die Datei an) wird übersprungen. Ist das Listen der Remote-Spuren nicht möglich, wird nichts gelöscht. Einzelne Fehler stoppen den Lauf nicht; Logs und State eines nicht vollständig entfernten Versuchs bleiben liegen.

| Schalter | Wirkung |
| --- | --- |
| `--dry-run` | nur auflisten, nichts löschen |
| `--yes` | Rückfrage überspringen (ohne TTY Pflicht) |
| `--only NAME` | nur diesen Versuch (mehrfach oder kommagetrennt) |
| `--older-than DAUER` | nur Versuche älter als `30m`, `12h`, `2d`, `1w` (Alter laut Zeitstempel im Namen) |
| `--local-only`, `--remote-only` | nur lokale bzw. nur Remote-Spuren |
| `--account NAME`, `--switch-account` | E2E-Account (ohne Schalter: `HEROES_E2E_ACCOUNT`; fehlt beides, geht nur `--local-only`, sonst Exit-Code 64); bei falschem aktivem Account selbst `gh auth switch -u NAME` ausführen und danach den vorherigen Account wiederherstellen |

Der Account braucht die Scopes `repo`, `project` und `delete_repo`; fehlen sie, nennt das Script nur den Befehl (`gh auth refresh` führt es nie aus) und löscht nichts. Exit-Code: 0 ok, 1 etwas blieb übrig (Aufruf wiederholen, das Script ist idempotent), 2 Voraussetzung rot, 64 Aufruffehler.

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
| Freigabe `go:yes` (Tony), Ready to Implement (Mensch) | Label und Board | Phase `approve` (Script setzt `go:yes` als Tony, Mensch das Board) |
| Work und Draft-PR | `start-work IS<n>` | Phase `work` |
| PR bereit, Checks | `gh pr edit --add-label release:no`, `gh pr ready`, `gh pr checks --watch` | Phase `pr` |
| Review | `start-review IS<n>` als zweiter Account | Phase `review` (Voraussetzung In Progress und kein Draft; `--reviewer-account`, sonst Ablehnung des Autors und Kommentar; ruft `start-review IS<n>` auf) |
| Merge | `gh pr merge --squash` | Phase `merge` (`--admin`) |
| Sync auf `In Review` (automatisch) | `gh run list`, Board prüfen | Phase `sync` |
| Done | Mensch im Board | Phase `statuses` |
| Snake prüfen | `npm test`, `npm run dev`, Browser | Phase `verify` (frischer Klon, Tests, Dev-Check; Spielen im Browser von Hand) |
| Aufräumen | `gh repo delete` usw. | automatisch am Ende (außer `--keep`) |
| alle Mensch-Schritte (Board, Flows, Review, Merge) | von Hand | `--interactive`: Pausen mit Erklärung und Prüfung |
