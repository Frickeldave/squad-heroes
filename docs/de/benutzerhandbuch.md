# Benutzerhandbuch

Für Entwickler:innen, die Squad Heroes in einem Projekt nutzen. Die Installation beschreibt [Installation](installation.md), Details zu Einstellungen [Konfiguration](konfiguration.md).

## Überblick und Konzepte

Heroes führt ein Issue in drei Flows von der Idee bis zum Merge. Jeder Flow ist ein Befehl, der Gates prüft, einen eigenen Worktree und (wenn verfügbar) eine tmux-Sitzung anlegt und dort Copilot mit dem Squad-Agenten startet.

| Flow | Befehl | Ergebnis |
| --- | --- | --- |
| ReqEng | `npm run start-reqeng IS<n>` | geklärtes, testbares Issue mit Branch-Slug und Empfehlung zur Freigabe |
| Work | `npm run start-work IS<n>` | Umsetzung auf `squad/<n>-<slug>` mit Draft-PR |
| Review | `npm run start-review IS<n>` | Review-Befunde zu genau einem PR |

Rollen (Profil 001): Tony (Lead Architekt), Pepper (Requirement Engineer), Bruce (Backend), Clint (Tester), Maria (Dokumentation), Natasha (Frontend), Nick (DevOps). Das Routing steht in `.squad/routing.md`.

**Der Status im Project-Board ist führend.** Die Umsetzung braucht eine **doppelte Freigabe**: das Label `go:yes` setzt **Tony** (der Lead, sobald die Anforderungen geklärt sind), den Status `Ready to Implement` setzt der **Mensch** im Board. Erst beides zusammen erlaubt `start-work`. Labels steuern den Status nie. Das Feld heißt `Status` und hat acht feste Optionen:

| Status | Wer setzt ihn |
| --- | --- |
| `Backlog` | Built-in-Workflow „Item added to project“ |
| `Needs Research` | Mensch; `start-reqeng` setzt `Ready to Implement` hierauf zurück |
| `Ready to Implement` | Mensch (zweite Freigabe; die erste ist `go:yes` von Tony) |
| `In Progress` | `start-work` (von `Ready to Implement`) |
| `In Review` | Sync-Workflow automatisch, sobald der PR gemergt ist (von `In Progress`). Bedeutet: das Issue wird dem Team in einer Review-Runde vorgestellt |
| `Blocked`, `Done`, `Cancelled` | nur Menschen; `Done` setzt der Mensch nach der Review-Runde, nie ein Flow oder Workflow |

Ist Board-Sync bei der Installation aus, entfallen alle Status-Gates und Status-Schreibvorgänge; die übrigen Gates gelten weiter, auch `go:yes` (ohne Board verlangt `start-work` es immer, auch beim Fortsetzen; die Freigabe „Ready to Implement“ entfällt, weil es dort keinen Status gibt).

## Voraussetzungen und Schnellstart

- Heroes ist installiert (`.squad/heroes.json` und `scripts/start-*.mjs` existieren); die `npm run start-*`-Skripte stehen in `package.json`. Der Installer ergänzt dort auch ein fehlendes `name` und `version` (`0.1.0`), die das Release-Gate braucht.
- Squad 2.0.0+ im Repository (`.github/agents/squad.agent.md`) und authentifiziertes `gh` mit Push-Recht. Für Status-Schreibvorgänge zusätzlich der Scope `project`: `gh auth refresh -s project`.
- `copilot` CLI mit Zugriff auf die in `.squad/heroes.json` gesetzten Modelle.
- `tmux` ist optional. Ohne tmux (oder mit `--notmux`, oder innerhalb von tmux) läuft Copilot im Vordergrund.
- Natives Windows (ohne WSL): die Flows laufen immer im Vordergrund (`--notmux` gilt automatisch). `copilot`, `npm` und `squad` sind dort `.cmd`-Shims; Heroes startet sie über `cmd.exe` und zitiert und maskiert jedes Argument, sodass Zeichen wie `& | < > ^ % ! "` wörtlich bleiben. Zeilenumbrüche können `cmd.exe` nicht passieren und werden zu einem Leerzeichen, ein mehrzeiliges `--prompt` kommt also einzeilig an.
- Einmalig nach der Installation: die manuellen Project-Einstellungen aus dem TODO-Block des Installers (siehe unten).

Schnellstart für ein neues Issue `#42`:

```bash
npm run start-reqeng IS42      # Anforderungen klären
# Tony (Lead): go:yes setzen, sobald die Anforderungen geklärt sind; Mensch: Status "Ready to Implement" setzen, squad:<member>-Label setzen
npm run start-work IS42        # umsetzen
npm run start-review IS42      # reviewen (durch eine andere Person)
```

## Tagesablauf Schritt für Schritt

1. **Issue anlegen.** Nach der Vorlage `.github/ISSUE_TEMPLATE/standard.yaml` („Heroes Ticket“: Ziel, Technische Beschreibung, Akzeptanzkriterien, Umfang, Betroffene Komponenten, Offene Fragen, Risiko); ein grobes Ticket genügt, Pepper klärt Akzeptanzkriterien und offene Fragen im ReqEng-Lauf. Das Ticket startet mit `go:no` (Formular; für `gh issue create`, API und Skripte setzt der Job `defaults` von `heroes-label-enforce.yml` es, wenn kein `go:*`-Label da ist; mit dem Repository-`GITHUB_TOKEN` aus einem Workflow angelegte Issues lösen den Workflow nicht aus, dort `--label go:no` mitgeben). Es landet per „Item added to project“ auf `Backlog`. Das Formular hat kein Branch-Slug-Feld; optional legt eine Zeile oder Überschrift `Branch-Slug (EN): export-button` (kleingeschrieben mit Bindestrichen; Pepper ergänzt sie im ReqEng-Lauf) den Branch-Namen fest. Ohne sie nutzt der Flow `--slug` oder einen Vorschlag aus dem Titel.
2. **Anforderungen klären.** Ein Mensch setzt den Status auf `Needs Research`, dann `npm run start-reqeng IS42`. Der Flow macht dich zur einzigen Assignee, legt den Worktree an und stellt einen vollständigen Fragenblock. Antworte im Issue.
3. **Doppelte Freigabe.** Sind die Anforderungen geklärt, setzt **Tony (Lead)** das Label `go:yes` (kein Mensch-Schritt; es ersetzt `go:needs-research`; `start-reqeng` setzt zu Beginn `go:needs-research` an Stelle von `go:no`; ist `go:yes` schon da, wird es ebenfalls ersetzt, eine erteilte Freigabe also zurückgenommen, wenn man ReqEng erneut startet, etwa nach dem Rückweg aus `Ready to Implement`. Tony darf `go:yes` am Ende der ReqEng-Sitzung selbst setzen). Der **Mensch** setzt den Status auf `Ready to Implement` und das Label `squad:<member>` für den Verantwortlichen. `start-work` startet nur mit beidem und nennt die fehlende Freigabe; beim Fortsetzen (Status schon `In Progress`, Worktree vorhanden) ist `go:yes` nicht erneut nötig.
4. **Umsetzen.** `npm run start-work IS42`. Der Flow prüft die Gates, legt Branch `squad/42-<slug>`, Worktree und Draft-PR mit `Closes #42` an, bittet die menschlichen Mitglieder aus `.squad/team.md` (Tabelle `## Human Members`, letzte Spalte GitHub-Login; fehlt sie, meldet der Flow „No reviewers requested“ und fragt niemanden an; die Tabelle ergänzt du selbst) um Review und setzt den Status auf `In Progress`. Ein erneuter Aufruf setzt die Arbeit am vorhandenen Branch fort (Status bleibt `In Progress`).
5. **PR fertigstellen.** Checks grün, Template (`.github/PULL_REQUEST_TEMPLATE.md`) und `.github/PR_REQUIREMENTS.md` erfüllt, PR von Draft auf „Ready for review“ setzen (Mensch; das Issue bleibt `In Progress`).
6. **Review.** Voraussetzung: Issue `In Progress`, PR offen und kein Draft. Eine andere Person (nicht die PR-Autorin), die als Reviewer angefragt ist oder schon reviewt hat, startet `npm run start-review IS42`. Das findet den einen offenen PR, der Issue 42 schließt. `PR<n>` als Alternative: `npm run start-review PR17`. `start-review` schreibt keinen Status; Approve bzw. Änderungswünsche gibt die Person am PR ab. Die PR-Autorin selbst wird vom Gate abgelehnt („cannot review their own PR“).
7. **Merge** in den Integrations-Branch (erster Deployment-Branch). Der Sync-Workflow setzt das Issue automatisch von `In Progress` auf `In Review`: es wird dem Team in einer Review-Runde vorgestellt. Wird ein PR ohne Merge geschlossen, ändert sich der Status **nicht**; ein Mensch entscheidet (`Blocked`, `Cancelled`, zurück auf `Backlog` oder ein neuer PR).
8. **Abschluss (Mensch).** Nach der Review-Runde setzt ein Mensch `Done` (oder `Blocked`/`Cancelled`). Kein Flow und kein Workflow schreibt diese Status.

Zeiten auswerten: Prompt `gettimes` unter `.github/prompts/` (im Copilot-Chat als `/gettimes`).

## Flags und Referenzen

Die Referenz ist positional: `IS42`, `IS_42` oder `42` (Issue; Hauptform für alle Flows), `PR17` / `PR_17` (Pull Request, vor allem für Review). `--issue N` und `--pr N` gehen ebenfalls. Flags stehen nach `--`, sonst schluckt sie npm:

```bash
npm run start-work -- --plan IS42
npm run start-review -- --baseline <sha> IS42
```

| Flag | Wirkung |
| --- | --- |
| `--plan` | Trockenlauf: nur lesende Gates und Plan; kein Status, Branch, Worktree, PR oder Start |
| `--noprompt` | ohne zusätzlichen Prompt (nicht mit `--prompt`) |
| `--prompt TEXT` | hängt Text an den Flow-Prompt an |
| `--model ID` | Modell für diesen Lauf: explizite ID oder `family:<prefix>` (neueste Version der Familie, siehe [Konfiguration](konfiguration.md#modellfamilien)); `auto` ist nicht erlaubt; Vorgabe: `modelDefaults` aus `.squad/heroes.json` |
| `--notmux` | kein tmux, Start im Vordergrund (unter Windows immer) |
| `--preflight` | Preflight-Bericht für diesen Lauf zeigen (Vorgabe: `flowPreflight.enabled`) |
| `--nopreflight` | Preflight-Bericht und Terminal-Einrichtung für diesen Lauf überspringen (nicht mit `--preflight`) |
| `--slug SLUG` | Branch-Slug für einen neuen Issue-Branch |
| `--baseline SHA` | nur Review: expliziter Startpunkt |
| `--help`, `-h` | Hilfe |

Exit-Codes: `0` ok, `1` Gate- oder Laufzeitfehler, `2` Squad-Versionsproblem, `64` Aufruffehler (unbekanntes Flag, leerer Wert, widersprüchliche Referenzen).

## Preflight und Terminal-Einrichtung

Optional zeigt jeder Flow vor den Gates einen Preflight-Bericht (`flowPreflight.enabled` in `.squad/heroes.json` oder `--preflight`, siehe [Konfiguration](konfiguration.md#flow-preflight)). Der Bericht ändert nichts und fragt nichts, deshalb blockiert er auch unbeaufsichtigte Läufe mit `--noprompt` nicht. Je Voraussetzung steht `yes`, `no` oder `error`:

- Copilot CLI installiert (`copilot --version`) und angemeldet. Die Anmeldung wird offline geprüft: eine gesetzte Variable `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` oder `GITHUB_TOKEN` (nur der Name wird angezeigt) oder das aktive Konto in `$COPILOT_HOME/config.json`. Gültigkeit des Tokens und Abonnement werden nicht geprüft.
- `gh` angemeldet für den ermittelten GitHub-Host (`gh auth token --hostname <host>`, offline; die Ausgabe wird verworfen).
- `tmux` installiert (unter Windows immer `no`, die Flows laufen dort im Vordergrund).
- Je Eintrag aus `siblingRepositories` und `expectedFiles` eine Zeile. Mit leeren Listen erscheinen keine solchen Zeilen.

Ein `no` stoppt den Flow nicht; die Gates danach entscheiden. Am Ende steht ein Hinweis zum Kopieren aus tmux und VS Code.

Ist `vscodeMultiline` oder `copilotMouse` gesetzt, richtet der Preflight danach das Terminal ein (nie mit `--plan`, dort steht `planned`):

- **Umschalt+Enter in VS Code:** trägt `{"key":"shift+enter","command":"workbench.action.terminal.sendSequence","args":{"text":"\u001b\r"},"when":"terminalFocus"}` am Anfang der Benutzer-`keybindings.json` ein (wie `/terminal-setup` von Copilot). Ist die Belegung schon da, wird nichts geschrieben. Belegt eine andere Terminal-Belegung bereits Umschalt+Enter, meldet der Preflight `conflict` und lässt die Datei unverändert. Kommentare und bestehende Einträge bleiben erhalten. Fehlt das VS-Code-Benutzerverzeichnis, wird nichts angelegt (`skipped`). In einer Remote-SSH-Sitzung gehört die Belegung in den lokalen VS-Code-Client.
- **Maus der Copilot-TUI:** nur wenn `copilot help config` die Einstellung `mouse` ausweist, setzt der Preflight `copilot config mouse false` (ist sie schon `false`, passiert nichts). Sonst bleibt alles unverändert. Die tmux-Maus schalten die Flows ohnehin für ihre Sitzung ab.

Die genauen Dateipfade je Plattform stehen in [Sicherheit](sicherheit.md#schreibzugriffe-außerhalb-des-repositorys).

## Gates und typische Fehler

| Meldung (Auszug) | Ursache und Lösung |
| --- | --- |
| `board status is "X", but starting requires "Ready to Implement"` | Status von Hand setzen; Labels ersetzen ihn nicht. Bei `Needs Research` zuerst `start-reqeng`. |
| `is "Blocked"; refusing setup` | Mensch löst die Blockade und setzt den Status neu. |
| `the label go:yes is missing (Tony, the Lead, sets it after the requirements are clarified)` | Die erste Freigabe fehlt: Tony (Lead) setzt `go:yes`, sobald die Anforderungen geklärt sind. Die Meldung endet immer mit „Both approvals are required“ und nennt zusätzlich den Board-Status, falls er nicht `Ready to Implement` ist. Ohne Board gilt das Gate immer; mit Board entfällt es beim Fortsetzen (Status `In Progress`, Worktree vorhanden). |
| `PR #n … is not linked to an issue; the work gate cannot run` | `start-work` mit `IS<n>` starten; auch `PR<n>` durchläuft dasselbe Work-Gate. |
| `needs a squad:<member> label` | Verantwortliche Person per `squad:<member>`-Label benennen. |
| `the executor (…) must be the sole assignee` | Dir allein zuweisen (`start-reqeng` macht das automatisch). |
| `is not on Project …` / `has no readable Status` | Issue zum Project hinzufügen und Status setzen. |
| `GitHub Projects write access (the project scope) is missing` | `gh auth refresh -s project`, Flow wiederholen. |
| `needs a branch slug` | Aus dem Titel ergibt sich kein gültiger Slug-Vorschlag: `Branch-Slug (EN): …` ins Issue schreiben oder `--slug` angeben. |
| `tmux session "IS42" already exists` | `tmux attach -t IS42` oder `--notmux`. |
| `Branch … is checked out in …, but the canonical path … is occupied` | Belegten Pfad prüfen und selbst auflösen; Heroes erzwingt nichts. |
| `PR #n is still a draft` / `is a fork PR` | Erst „Ready for review“ setzen; Fork-PRs sind nicht unterstützt. |
| `must link exactly one issue that matches its head branch` | Branch `squad/<n>-<slug>` und genau ein `Closes #<n>` im PR. |
| `the executor … is the PR author` / `neither a requested reviewer` | Review startet nur, wer nicht Autor ist und angefragt ist oder schon reviewt hat. |
| `must be "In Progress" for a review` | Das verknüpfte Issue steht nicht auf `In Progress`. |
| `issue n must have exactly one open PR that closes it` | `PR<n>` verwenden. |
| `no explicit valid model` / `model is not available` | Gültige Modell-ID oder `family:<prefix>` mit `--model` angeben; `copilot config model ID` muss funktionieren. |
| `no available model matches family:…` / `family:… cannot be resolved` | Der Präfix trifft keine versionierte Modell-ID, oder die Modellliste ist offline und kein Cache vorhanden: Präfix prüfen, online wiederholen oder explizite ID angeben. |
| `squad-heroes needs Squad 2.0.0 or newer` (Exit 2) | Siehe Troubleshooting. |

## Namenskonventionen

| Objekt | Form | Beispiel |
| --- | --- | --- |
| Branch | `squad/<n>-<slug>` | `squad/42-export-button` |
| Issue-Worktree | `<repo>_IS_<n>` neben dem Haupt-Checkout | `app_IS_42` |
| Review-Worktree | `<repo>_PR_<n>` | `app_PR_17` |
| tmux-Sitzung | `IS<n>` / `PR<n>` | `IS42` |

Die Worktrees stehen neben dem Haupt-Checkout, nie darin. Reviews prüfen den exakten PR-Head; ein lokal geänderter Review-Worktree wird nicht überschrieben.

**Ordnervertrauen:** Die Flows starten Copilot mit `COPILOT_ALLOW_ALL=true`; dadurch wird der neue Worktree für diese eine Sitzung ohne Abfrage vertraut (wichtig, damit Ralph sie automatisch starten kann). Das lädt Hooks, MCP-Server, Skills und Plugins des Worktrees (konsistent mit `--yolo`), ändert aber keine globale Konfiguration. Nur in von den Flows angelegten Worktrees des eigenen Repos verwenden. Details: [Installation](installation.md#copilot-ordnervertrauen-worktrees).

## Labels

- `squad:<member>`: verantwortliches Teammitglied (Pflicht für `start-work`); `squad`: Triage-Eingang. Nichts vergibt `squad:<member>` automatisch: die Standard-Triage-Workflows von Squad entfernt der Installer, ein Mensch setzt das Label (`start-reqeng` schlägt das Mitglied vor).
- `go:`-Labels (nur eines je Issue): `go:no` = noch nicht freigegeben, Standard für neue Tickets (Formular bzw. Job `defaults` in `heroes-label-enforce.yml`); `go:needs-research` = die Anforderungen werden geklärt (setzt `start-reqeng`, also Pepper/ReqEng); `go:yes` = Freigabe der Spezifikation durch **Tony (Lead)** nach geklärten Anforderungen; zusammen mit dem Status `Ready to Implement` (Mensch) die doppelte Freigabe für `start-work`.
  - **Kosmetischer Label-Sync (mit Board-Sync):** Verschiebt ein Mensch die Karte im Project von `Backlog` nach `Needs Research`, setzt der Workflow `heroes-go-label-sync.yml` automatisch `go:needs-research` (und entfernt `go:no`); von `Needs Research` zurück nach `Backlog` setzt er `go:no`. `go:no` und `go:needs-research` haben **keinerlei Wirkung** (kein Gate, kein Flow); sie sind nur eine Anzeige. `go:yes` fasst der Sync nie an: hat ein Issue `go:yes`, bleibt es unverändert. Latenz: GitHub hat keinen Trigger für Board-Änderungen (weder User- noch Organisations-Project), und ein Kartenzug allein erzeugt kein Ereignis. Der Workflow läuft immer, wenn das Issue angefasst wird (Kommentar, Label, Zuweisung, Bearbeitung, ...), nur für dieses Issue; nach einem reinen Kartenzug folgt das Label also beim nächsten Anfassen, spätestens mit dem Zeitplan als Rückfall (etwa alle 15 Minuten); sofort geht es mit „Run workflow“ in Actions. Das Board bleibt führend: ein gegen das Board gesetztes `go:`-Label spiegelt der nächste Sync wieder auf den Board-Status zurück. Details: [Workflows](workflows.md).
- `release:yes` / `release:no`: Release-Gate; genau eines je Release-PR.
- Anlage: Der Installer legt `squad`, `squad:<member>`, `go:*` und `release:*` direkt nach dem Schreiben der Dateien im Repository an (`--no-labels` überspringt das); beide setzen abweichende Farbe/Beschreibung dieser Labels auf die Heroes-Definition zurück, andere Labels bleiben unberührt; `heroes-configure.yml` holt Fehlendes bei einem Push von `.squad/team.md` oder per `gh workflow run heroes-configure.yml` nach (braucht `issues: write` und einen ersten Push).
- Pro Familie (`go:`, `type:`, `priority:`) ist höchstens ein Label erlaubt; der Workflow „Heroes label exclusivity“ prüft das.

## Review-Baseline

Ein Review umfasst nur, was der PR gegenüber seinem Ziel hinzufügt. Startpunkt in dieser Reihenfolge: `--baseline SHA`, dann `reviewBaseline` aus `.squad/heroes.json`, dann der Merge-Base von PR-Basis und Head. Jeder Wert muss ein lokaler Commit sein.

## Manuelle Project-Einstellungen

Für ein neu vom Companion angelegtes Project konfiguriert der Installer die Standardansicht automatisch als **Board mit Gruppierung nach `Status`**. Bestehende Projects und ihre Ansichten werden dadurch nicht verändert. Nach der Statusfeld-Konfiguration prüft der Installer die von GitHub zurückgegebene View und bricht bei einer unerwarteten Gruppierung ab; ein Teilzustand bleibt dann sichtbar und wird als Recovery-Fall gemeldet. Die folgenden Schritte erlaubt GitHub dagegen weiterhin nicht zuverlässig per API; der Installer listet sie als TODO-Block. Im Project unter Settings > Workflows:

1. Sechs Built-in-Workflows **deaktivieren**: „Item closed“, „Item reopened“, „Pull request merged“, „Code review approved“, „Code changes requested“, „Auto-close issue“. Sie würden den führenden Status überschreiben.
2. „Item added to project“ **aktiv lassen** und das Ziel auf `Set Status → Backlog` setzen; ohne Ziel schlägt der Workflow fehl.
3. „Auto-add to project“ für dieses Repository mit dem Filter `is:issue is:open` **aktivieren**. Heroes-Workflows aktualisieren nur Items, die schon auf dem Board sind, und fügen selbst keine Issues hinzu; bestehende Issues einmalig mit `gh project item-add` hinzufügen.
4. In der Board-Ansicht die Spalten `Done` und `Cancelled` ausblenden.
   Das Feld **Labels** blendet der Installer in der Standardansicht per API ein (`updateProjectV2View`, `visibleFieldIds`) und prüft die Antwort; so ist `go:yes` auf den Karten sichtbar. Fehlt es trotzdem (etwa in einem bestehenden Project), in der Ansicht über „Fields“ einschalten.
5. Das Repository-Secret `HEROES_PROJECT_TOKEN` setzen (PAT mit `project`); die Variablen `HEROES_BOARD_SYNC=enabled`, `HEROES_PROJECT_OWNER` und `HEROES_PROJECT_NUMBER` setzt der Installer (Admin-Recht nötig, sonst manuell `gh variable set` wie vom Installer ausgegeben).

## Troubleshooting

- **Squad-Version, CLI vs. Repo.** Der Flow prüft den Marker `<!-- version: X.Y.Z -->` in `.github/agents/squad.agent.md`. Ist er zu alt oder fehlt er, wird zusätzlich die CLI geprüft und der Fehler nennt beide Stände. Ist die CLI alt: `squad upgrade --self` als normaler Benutzer (nie `sudo squad`). Ist das Repository alt: `squad upgrade` im Repository.
- **Konflikte bei Neuinstallation.** Der Installer fragt einmal für alle Konfliktdateien. „Zusammenführen“ ersetzt nur Heroes-Abschnitte (Marker) in geteilten Dateien wie `.squad/team.md`, `README.md`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/copilot-instructions.md` und den Workflows; „Heroes-Fassung“ verhält sich bei diesen Dateien genauso. Fehlen die Marker, wird der Heroes-Block eingefügt (in `README.md` nach der ersten `#`-Überschrift, sonst am Ende); Inhalt außerhalb der Marker wird nie geändert oder entfernt. Heroes-eigene Ganzdateien (Prompts, Skripte, Skills, `PR_REQUIREMENTS.md`, `.github/ISSUE_TEMPLATE/standard.yaml`) werden durch die Heroes-Fassung ersetzt, ohne Backup. Die Seed-Dateien `.github/prompts/*.custom.md`, `.github/copilot-instructions.custom.md`, `.github/PULL_REQUEST_TEMPLATE.custom.md` und `.squad/agents/<name>/customizing.md` sind nie Teil eines Konflikts und werden nie überschrieben; eigene Anpassungen daher dort ablegen (siehe [Konfiguration](konfiguration.md#prompt-layer)).
- **Update/Neuinstallation.** `squad plugin install` neu ausführen, dann den Installer erneut starten (zuerst `--dry-run`). Eine alte `.squad/heroes.json` aus einem früheren Stand vorher löschen.
- Weitere Fehlerbilder: [Recovery](recovery.md).

## FAQ

- **Darf ich Labels statt Status nutzen?** Nein. Der Board-Status ist führend.
- **Wer setzt `In Progress`?** `start-work` (von `Ready to Implement`), nicht das Board.
- **Warum schlägt mein Review fehl, obwohl der PR fertig ist?** Meist fehlt die Reviewer-Anfrage, oder das Issue steht nicht auf `In Progress`.
- **Kann ich ohne tmux arbeiten?** Ja, mit `--notmux`; unter nativem Windows automatisch.
- **Was passiert bei einem Merge in einen späteren Deployment-Branch?** Nichts am Status; nur Merges in den Integrations-Branch lösen den Sync aus. Der Workflow „Heroes PR target guard“ schließt PRs, die nicht aus der vorherigen Stufe kommen.
- **Kann ich die Prompts anpassen?** Nur über `.github/prompts/common.custom.md` (alle Flows) und `.github/prompts/<flow>.custom.md` (`startreqeng`, `startwork`, `startreview`); die Start-Skripte hängen sie in dieser Reihenfolge an, und die Prompts lesen sie auch bei direktem Aufruf in Copilot. Basis-Gates bleiben bestehen. Der Installer legt diese Dateien einmal an und behält eigene Änderungen bei jeder Neuinstallation.
- **Kann ich die Agenten an mein Projekt anpassen?** Ja, in `.squad/agents/<name>/customizing.md` (Projektkontext, Pfade, Werkzeuge, Zielwerte, eigene Regeln). Die Charter bleibt generisch; der Layer wird einmal angelegt und nie überschrieben. Projektweite Copilot-Anweisungen gehören entsprechend in `.github/copilot-instructions.custom.md`; der Heroes-Abschnitt in `.github/copilot-instructions.md` weist Copilot an, sie zu lesen.
