# Installation

## Voraussetzungen

- Node.js 20+, npm und `git` unter Linux oder macOS. Natives Windows (ohne WSL) ist für die Start-Flows unterstützt; sie laufen dort im Vordergrund (`--notmux`). Der Installer unter Windows ist best effort.
  - Windows-Grenzen der Start-Flows: Ein per npm installiertes `copilot.cmd`/`squad.cmd` startet als `node <Einstiegspunkt>` ohne `cmd.exe`; der Prompt behält seine Zeilenumbrüche und darf bis etwa 32.000 Zeichen lang sein (Windows-Prozessgrenze). Ein `.cmd`/`.bat`-Wrapper ohne erkennbaren Node-Einstiegspunkt muss über `cmd.exe` laufen: Zeilenumbrüche in Argumenten werden zu Leerzeichen, und würde die Befehlszeile 8.191 Zeichen überschreiten, bricht der Flow vor dem Start mit einer klaren Fehlermeldung ab. Abhilfe: CLI per npm oder als natives `.exe` installieren, WSL nutzen oder den Prompt (z. B. den Issue-Text) kürzen.
- Squad 2.0.0 oder höher, stabil.
- Authentifiziertes `gh` mit Repository-Lese-/Push-Recht. Bei GitHub Enterprise für diesen Host anmelden, siehe [GitHub-Host](#github-host-github-enterprise).
- Schreibfähiger Scope `project`, auch für den vollständigen Dry-run. `read:project` genügt nur für isolierte Leseabfragen.
- Genau ein stabiler `<!-- version: X.Y.Z -->`-Marker in `.github/agents/squad.agent.md`.

Der Companion prüft diese Gates vor Menüs und Writes. Er fragt niemals Token an.

Vor der ersten Frage (auch ohne TTY und mit `--dry-run`) läuft ein Start-Preflight: Node.js-Version, Zielverzeichnis, `gh` installiert und angemeldet, Squad-CLI und Repo-Marker. Alle Fehler werden gemeinsam angezeigt, es wird nichts geändert. Prüfungen, die Eingaben brauchen (z. B. Zugriff auf `--repository`), folgen, sobald der Wert bekannt ist.

Danach beginnt die TTY-Installation mit dem Pfeiltastenmenü „Projekttyp“. Derzeit ist genau `001 Typescript developer project` auswählbar. Non-TTY benötigt ausdrücklich `--project-type 001`; es gibt keinen impliziten Standard.

## GitHub-Host (GitHub Enterprise)

Heroes übergibt den GitHub-Host jedem `gh`-Aufruf explizit (Installer, Flows, Release-Gate und Workflow-Skripte), damit ein Token für einen Enterprise-Host nie an github.com geht. Der Host wird in dieser Reihenfolge ermittelt:

1. `GITHUB_SERVER_URL` (z. B. `https://acme.ghe.com`; GitHub Actions setzt sie),
2. `GH_HOST` (nur Hostname, z. B. `ghes.example.com`),
3. Host des `origin`-Remotes des Repositorys (https, `git@host:owner/repo` oder `ssh://`),
4. sonst `github.com`.

Ein gesetztes, aber ungültiges `GITHUB_SERVER_URL` oder `GH_HOST` stoppt den Lauf vor jedem `gh`-Aufruf. Ein SSH-Host-Alias aus `~/.ssh/config` (Remote-Host ohne Punkt, etwa `git@github-work:owner/repo`) ist kein Host und wird ignoriert; dann `GH_HOST` setzen. Einmal je Host anmelden:

```bash
gh auth login --hostname acme.ghe.com --web
gh auth status --hostname acme.ghe.com
```

Ohne diese Quellen und mit github.com-Remote ändert sich nichts. Auf Enterprise-Hosts übergeben die Skripte `--repo host/owner/repo` und spiegeln ein Actions-`GH_TOKEN` für den `gh`-Kindprozess nach `GH_ENTERPRISE_TOKEN`.

## Installationssprache

Die exakte Priorität ist: explizites `--language de|en` > Sprache in vorhandener `.squad/heroes.json` > normalisiertes System-Locale (`LC_ALL`, danach `LC_MESSAGES`, danach `LANG`, danach `LANGUAGE`). Unterstützt werden nur `de` und `en`; Locale-Schreibweisen wie `de_DE.UTF-8` werden ausschließlich auf `de` normalisiert. Explizite und gespeicherte Werte müssen exakt `de` oder `en` sein. Das neutrale `C`/`POSIX`-Locale (auch `C.UTF-8`, Standard auf vielen CI-Runnern) und ein fehlendes Locale wählen Englisch. Andere nicht unterstützte oder mehrdeutige Werte brechen klar ab. Es gibt keinen stillen Sprachmix und keine Teilübersetzung. Bei nicht unterstütztem Locale den Aufruf mit `--language de` oder `--language en` wiederholen. Die Sprache externer Squad- oder GitHub-CLI-Ausgabe ist nicht Teil dieses Vertrags.

Dieselbe Sprache gilt für alle installierten Texte: Team- und Routing-Abschnitt, Prompts, Prompt-Layer, Skills, PR-Template, `PR_REQUIREMENTS.md`, Issue-Formular, Copilot-Instructions samt `copilot-instructions.custom.md`, Charters und Agent-Layer. Jede dieser Dateien gibt es genau einmal in der gewählten Sprache. Bewusst sprachunabhängig sind Skripte, Workflows (ihr Schließkommentar folgt der Sprache) und der Humanizer-Skill, der `de-DE.md` und `en-US.md` gemeinsam mitbringt. Weitere Sprachkopien (`.de.md`/`.en.md`) legt der Installer nicht an; beide Sprachfassungen liegen nur in der Plugin-Distribution unter `.squad/templates/squad-heroes/companion/`, aus der er liest. Bei einem Sprachwechsel mit `--language` fragt der Installer einmal für `.squad/heroes.json`; danach folgen Heroes-Abschnitte und unveränderte Heroes-Ganzdateien der neuen Sprache, lokal geänderte Ganzdateien kommen in den normalen Konfliktdialog. Seed-Dateien (`.github/prompts/*.custom.md`, `.github/copilot-instructions.custom.md`, `.github/PULL_REQUEST_TEMPLATE.custom.md`, Agent-Layer) gehören dem Projekt und behalten ihre Sprache; der Plan meldet die geänderte Vorlage. Wer sie neu in der anderen Sprache will, löscht sie und installiert erneut.

Für Maintainer: Welche Quelle wohin installiert wird, steht im Companion-Katalog `.squad/heroes/companion-targets.json`. Ein sprachabhängiger Eintrag trägt `{{language}}` im `source`-Pfad (z. B. `routing.{{language}}.md`); der Installer setzt `de` oder `en` ein. `scripts/validate-product.mjs` (Teil von `npm run check`) verlangt für jedes Ziel mit Endung `.md` und jedes Ziel unter `.github/ISSUE_TEMPLATE/` eine solche `{{language}}`-Quelle, deren de- und en-Datei sich unterscheiden. Ist ein Ziel bewusst sprachunabhängig, bekommt der Eintrag stattdessen `"languageIndependent": "<Begründung>"`, z. B. für den zweisprachigen Humanizer-Skill. Ziele mit Sprachendung `.de.*`/`.en.*` lehnt die Prüfung ab. Die Begründung ist Pflicht und darf nicht leer sein; `languageIndependent` zusammen mit `{{language}}` lehnt die Prüfung ab.

Hilfe ist kein Sonderfall: `--language de --help` und `--help --language de` liefern deutsche Companion-Hilfe; entsprechendes gilt für `en`. Die Companion-Hilfe übernimmt nie die Sprache einer externen `ls --help`-, `gh help`- oder ähnlichen Ausgabe.

## Plugin installieren

```bash
git clone https://github.com/Frickeldave/squad-heroes.git /pfad/zum/squad-heroes
squad plugin validate /pfad/zum/squad-heroes
squad plugin dry-run /pfad/zum/squad-heroes
squad plugin install /pfad/zum/squad-heroes
squad plugin enable squad-heroes
squad plugin verify
```

Dieser **Plugin-Distributionsplan** zielt ausschließlich auf `templates/squad-heroes/companion/`. Er enthält Installer, Laufzeit, Skripte, Workflows, Humanizer und Ressourcen, verändert aber keine aktiven Root-Skripte oder `.github/`-Dateien.

**Pflicht-Folgeschritt:** `squad plugin install` startet den Companion nicht, auch nicht bei einem Update. Solange der Companion nicht aktiviert wurde (nächster Abschnitt), gibt es keine `.squad/heroes.json`, und unter `.squad/agents/` sowie `.github/` ändert sich nichts. Die Charters in `.squad/templates/squad-heroes/companion/` verweisen zwar schon auf `.squad/agents/<name>/customizing.md`, die Datei entsteht aber erst beim Companion-Apply (siehe [Recovery](recovery.md#companion-nicht-aktiviert)).

## Companion aktivieren

```bash
node .squad/templates/squad-heroes/companion/scripts/install \
  --target "$PWD" \
  --dry-run
```

Der separate **Companion-Aktivierungsplan** ist eine kompakte Zusammenfassung statt eines rohen JSON-Dumps. Er gruppiert neue Dateien, vorhandene Dateien zum Zusammenführen, Project-Aktionen, unveränderte Dateien und Gesamtsummen:

```text
Plan: <N> neu, 2 zusammenführen, 0 unverändert, 0 Project-Aktionen, 0 Konflikte; Project-Status: aus.
Beispiele: scripts/start-work.mjs, .github/workflows/heroes-ci.yml, .github/prompts/startwork.prompt.md.
Dry-run: <N> neu, 2 zusammenführen, 0 unverändert, 0 Project-Aktionen, 0 Konflikte; keine Änderungen.
```

Die normale Ausgabe zeigt höchstens drei repräsentative Pfade und niemals die vollständige Ziel-Liste. `--plan-json plan.json` enthält weiterhin jeden technischen Eintrag; dieser Detailmodus muss ausdrücklich gewählt werden.

Der Plan listet auch `package.json`. Ohne Datei legt der Installer eine minimale an: `name` aus dem Repository-Teil von `owner/repo` (kleingeschrieben, npm-gültig), `version` `0.1.0`, `private: true` und die `npm run`-Skripte. Eine bestehende Datei bekommt nur ein fehlendes `name` und/oder `version` (vor den vorhandenen Schlüsseln) sowie die Skripte; vorhandene Werte werden nie überschrieben, die Schlüsselreihenfolge bleibt. Die Konfliktrichtlinie gilt wie gewohnt (`keep` lässt die Datei unverändert, `cancel` bricht ab). Das Release-Gate braucht diese Version, siehe [Workflows](workflows.md#version-und-release-label).

Prüfe ihn und führe denselben Befehl ohne `--dry-run` aus. Erst dieser Schritt schreibt. Unveränderte Wiederholung ist ein No-op. Mit `--plan-json plan.json` wird der maschinenlesbare Plan in eine Datei geschrieben; `--json-plan` gibt ausdrücklich JSON auf stdout aus.

TTY-Menüs verwenden Pfeile oder `j`/`k`, Enter, Escape und `q`. Ohne TTY sind Modell- und Project-Flags Pflicht:

Strg+C beendet Menüs, Bestätigungen und Readline-Fragen sofort mit Status 130 und `Abgebrochen mit Strg+C. Keine Änderung durchgeführt.` Raw-Modus und Cursor werden wiederhergestellt, Readline und Key-Listener geschlossen. Kein späterer Plan- oder Apply-Schritt wird fortgesetzt. Trifft Strg+C eine noch laufende synchrone `gh`-Operation, wartet der Installer ausschließlich auf deren Rückkehr und stoppt dann vor der nächsten externen Mutation oder Dateischreiboperation; war die laufende Operation selbst mutierend, gilt der angezeigte Recovery-Pfad. Ein zweites Strg+C erzwingt die Beendigung nach dem Cleanup.

Breite TTYs zeigen ein kleines lokales Squad Heroes Block-/ASCII-Zeichen neben einer sprachabhängigen Erklärung des aktuellen Abschnitts (Profil, Auth, Modelle, Project, Plan, Konflikt oder Apply) und der nächsten Aktion. Schmale Terminals erhalten umbrochenen Text ohne Zeichen; Pipe-/Non-TTY-Ausgabe erhält kein Banner. Das Banner erfasst niemals Host-, Betriebssystem-, CPU-, Disk-, Speicher- oder andere Systemdaten.

```bash
node .squad/templates/squad-heroes/companion/scripts/install \
  --target "$PWD" \
  --repository owner/repository \
  --project-type 001 \
  --language de \
  --deployment-branches 2 \
  --deployment-branch-1 main \
  --deployment-branch-2 int \
  --model-reqeng mai-code-2 \
  --model-work claude-sonnet-5.5 \
  --model-review gpt-6.1-terra \
  --dry-run
```

Konflikte stoppen vor Writes. Das TTY zeigt zuerst eine kurze Erklärung und die betroffenen Dateien (Pfad und Art des Konflikts, begrenzt auf zwölf Einträge), dann genau eine Frage für alle Konfliktdateien: `Zusammenführen (empfohlen)` (vorausgewählt; nur Heroes-Abschnitte ergänzen oder aktualisieren, Dateien, die Heroes komplett gehören, etwa Prompts und Skripte, lassen sich nicht zusammenführen und werden durch die Heroes-Fassung ersetzt; lokale Änderungen daran gehen verloren, ein Backup gibt es nicht), `Heroes-Fassung verwenden` (ersetzt Heroes-Abschnitte bzw. Heroes-eigene Ganzdateien, ohne Backup), `Meine Fassung behalten` oder `Abbrechen`. `history.md` wird immer nur ergänzt. `Details / Diff anzeigen` ist optional und begrenzt. Nicht interaktiv wendet `--conflict-policy` dieselbe Wahl auf alle Konflikte an, und `--decisions` pro Ziel gilt weiter. `.github/prompts/common.custom.md`, `.github/prompts/<flow>.custom.md`, `.github/copilot-instructions.custom.md`, `.github/PULL_REQUEST_TEMPLATE.custom.md` und `.squad/agents/<name>/customizing.md` sind Seed-Dateien: nur angelegt, wenn sie fehlen, nie ein Konflikt und von keiner Wahl überschrieben (siehe [Konfiguration](konfiguration.md#prompt-layer)).

CI übergibt dateiweise Entscheidungen mit `--decisions` (Werte: `use`, `keep`, `merge`, `abort`):

```json
{
  ".squad/team.md": "merge",
  ".squad/routing.md": "merge"
}
```

Der Installer liest Profil und Charters direkt aus dem Plugin-Bestand `.squad/templates/squad-heroes/companion/.squad/heroes/001/`; ins Projekt wird davon nichts kopiert. Je Agent entsteht genau eine Charter in der konfigurierten Sprache unter `.squad/agents/<name>/charter.md`, daneben einmalig der projekteigene Customizing-Layer `.squad/agents/<name>/customizing.md`. Gemeinsame ReqEng-/Work-/Review-Launcher, Prompts, Workflows und Skills (auch Humanizer unter `.github/skills/humanizer/`) bleiben einmalig im shared Bundle.

## Copilot-Ordnervertrauen (Worktrees)

Copilot würde im Worktree-Ordner `<repo>_IS_<n>` bzw. `<repo>_PR_<n>` (Geschwisterordner des Haupt-Checkouts) bei jedem Start `Do you trust the files in this folder?` fragen. Da Ralph die Flows künftig automatisch startet, darf keine manuelle Bestätigung nötig sein: die Flows starten Copilot daher mit `COPILOT_ALLOW_ALL=true` (im Vordergrund als Prozess-Umgebung, in tmux als `env COPILOT_ALLOW_ALL=true copilot …` im Kommando). Laut Copilot-Doku vertraut genau dieser Wert den Arbeitsordner ohne Abfrage; andere „wahre“ Schreibweisen (`1`, `yes`) genehmigen nur Tools. Praktisch geprüft (Copilot 1.0.119, frischer Ordner und frisches `COPILOT_HOME`, tmux): ohne die Variable erscheint „Confirm folder trust“ (auch mit `--yolo`), mit `COPILOT_ALLOW_ALL=true` nicht, mit `COPILOT_ALLOW_ALL=1` weiterhin.

- **Sicherheitsmodell:** Der Worktree wird nur für diese eine Copilot-Sitzung vertraut. Copilot lädt dadurch Hooks (auch Shell-Befehle), MCP-Server, Skills und Plugins des Worktrees, konsistent mit `--yolo` (alle Tools erlaubt). Verwende die Flows nur in Worktrees, die sie selbst für dein eigenes Repo angelegt haben, und prüfe Branches und Hooks fremder Autoren sowie Prompt-Injection über Issue-/PR-Text, bevor Ralph oder du sie startest.
- Es gibt **keine** globale Konfigurationsänderung: `~/.copilot/config.json` (`trustedFolders`) bleibt unberührt, es wird nichts gemerkt. Die Flows zeigen vor dem Start einen Sicherheitshinweis.
- Die Flows starten interaktiv (`-i`), nie mit `-p`; `--trust-folder` (nur Prompt-Modus) und `--add-dir` sind nicht beteiligt.
- Einmalige Terminal-Dialoge von Copilot (z. B. „Set up terminal for multi-line input“ in einem frischen `COPILOT_HOME`) sind unabhängig vom Ordnervertrauen und gehören zur Nutzer-Konfiguration.

## Flow-Preflight und Terminal-Einrichtung (optional)

Der Installer richtet keinen Preflight ein. Wer vor jedem Flow-Start einen Bericht über Copilot CLI, `gh`, `tmux` und erwartete Geschwister-Repositories oder Dateien sehen will, setzt `flowPreflight` in `.squad/heroes.json` (siehe [Konfiguration](konfiguration.md#flow-preflight)); ein Folgelauf des Installers behält den Wert. Die Terminal-Einrichtung (Umschalt+Enter in VS Code, Maus der Copilot-TUI) ist eigenes Opt-in und schreibt nur in die in [Sicherheit](sicherheit.md#schreibzugriffe-außerhalb-des-repositorys) genannten Nutzerdateien. Alternativ richtet `/terminal-setup` in Copilot die Umschalt+Enter-Belegung selbst ein.

## Vollautomatische Läufe (CI, ohne TTY)

Jede Wizard-Frage hat einen Schalter. Im Wizard überspringt ein Schalter seine Frage; ohne TTY stoppt ein fehlender Pflichtschalter den Lauf mit einer Fehlermeldung, die ihn nennt, bevor etwas geschrieben wird.

| Frage | Schalter |
| --- | --- |
| Sprache | `--language de` oder `en` |
| Projekttyp | `--project-type 001` (`--profile`) |
| Repository | `--repository owner/name` |
| Branches, in die fertige Arbeit gemergt wird | `--deployment-branches N`, `--deployment-branch-1 ..` |
| Modell je Workflow (ID oder `family:<prefix>`, siehe [Konfiguration](konfiguration.md#modellfamilien)) | `--model-reqeng`, `--model-work`, `--model-review` |
| Runner-Labels (optional, nur beim ersten Lauf gefragt; ohne Angabe `ubuntu-latest`) | `--runner LABEL[,LABEL...]`, je Workflow `--runner-workflow WORKFLOW=LABEL[,LABEL...]` (wiederholbar), siehe [Konfiguration](konfiguration.md#runner) |
| Board-Sync j/N | `--board-sync` / `--no-board-sync` (Aliase `--enable-board-sync`, `--disable-board-sync`) |
| Bestehendes Project verwenden | `--project-number N` |
| Project anlegen | `--create-project --project-title TITEL` |
| Status-Optionen des Projects anpassen | `--adapt-project` / `--no-adapt-project` |
| Konflikte (eine Entscheidung für alle Dateien) | `--conflict-policy merge`, `heroes`, `keep` oder `cancel` |
| Dateiweise Konfliktentscheidungen | `--decisions DATEI` (geht für die genannten Dateien vor `--conflict-policy`) |
| Heroes-Labels im Repository | werden standardmäßig angelegt; `--no-labels` überspringt das |
| Repository-Variable `HEROES_BOARD_SYNC=enabled` | wird mit Board-Sync gesetzt; `--no-board-sync-variable` überspringt sie (`--board-sync-variable` ist der Standard) |
| Repository-Variablen `HEROES_PROJECT_OWNER`, `HEROES_PROJECT_NUMBER` | werden mit Board-Sync auf das aufgelöste Project gesetzt (nach einer Anlage dessen reale Nummer); fehlende Rechte überspringen sie nur mit Hinweis; `--no-board-sync-variable` überspringt auch sie |
| Erwarteter GitHub-Account (optional) | `--expected-github-account NAME` |
| Abschließende Freigaben | `--yes` (`-y`, `--approve-apply`) |
| Zielverzeichnis | `--target DIR` |
| Plan-Ausgabe | `--dry-run` (schreibt nichts), `--plan-json DATEI`, `--json-plan` (JSON auf stdout) |
| Nur prüfen | `--verify` (plant und prüft Konflikte, schreibt nichts, legt keine Labels an) |

Ohne TTY bleibt Board-Sync aus, solange `--board-sync` fehlt, und Konflikte brauchen `--conflict-policy` oder `--decisions`. `--dry-run` schreibt nie, auch nicht mit allen Schaltern. `--verify` zeigt den Plan, löst Konflikte wie ein normaler Lauf (TTY-Frage oder `--conflict-policy`/`--decisions`) und meldet dann mit Exit-Code 0 „Prüfung abgeschlossen: Der Plan lässt sich ohne Konflikte anwenden; es wurde nichts geschrieben.“ bzw. nach gelösten Konflikten „… mit dem gewählten Umgang für <n> Konfliktdateien anwenden …“, auch zusammen mit `--dry-run`; ungelöste Konflikte und andere Fehler enden mit Exit-Code 1, ohne dass etwas geschrieben wurde. `--yes` überspringt nur die abschließenden Bestätigungen des Wizards; ein Project wird nur mit `--create-project` angelegt und ein bestehendes nur mit `--adapt-project` geändert.

Ohne TTY und ohne einen nötigen Schalter bricht der Installer mit einem Fehler ab, der den Schalter nennt. Die Wizard-Fragen zum Status-Feld und zur Review-Baseline gibt es nicht mehr: Das Feld heißt fest `Status` mit festen Optionen, und die Review-Baseline ergibt sich aus `--baseline SHA`, dann `reviewBaseline` in `.squad/heroes.json`, dann dem Basis-Commit des Pull Requests.

Der Installer enthält keine allgemeine Migrationslogik, mit zwei ausdrücklichen Ausnahmen: Er entfernt die veralteten Standard-Squad-Workflows, die Heroes ersetzt (exakte Dateinamen in `.github/workflows/`, keine Rückfrage je Datei; Plan, Dry-run und Apply listen jede Datei; siehe [Workflows](workflows.md)). `--conflict-policy keep` behält sie, `cancel` bricht ab. Außerdem entfernt er veraltete Heroes-Dateien aus früheren Layouts (Katalog `.squad/heroes/retired-files.json`: die alte Profilkopie `.squad/001/`, die Sprachkopien `.squad/agents/<name>/charter.de.md`/`charter.en.md` und `.github/prompts/start{reqeng,work,review}.de.md`/`.en.md`, die entfernten Prompts `.github/prompts/BLUEPRINT.md` und `.github/prompts/fixreviewcomments.prompt.md`, die alte Layer-Konfiguration `.github/prompts/addon.config.json` mit `.github/prompts/addon-layers/*.md` sowie `.github/instructions/customizing.instructions.md` und den früheren Workflow `.github/workflows/heroes-issue-defaults.yml`, jetzt Job `defaults` in `heroes-label-enforce.yml`) nur, wenn ihr Inhalt einem früheren Heroes-Standardstand entspricht; leer gewordene Ordner werden mit entfernt. Lokal geänderte Kopien bleiben und werden bei jedem Lauf als behalten gelistet, bei alten Layern mit der Zieldatei für ihren Inhalt (siehe [Konfiguration](konfiguration.md#prompt-layer)); bleibt eine geänderte Datei unter `.squad/001/`, bleibt auch dieser Ordner bestehen. Eine alte `.squad/heroes.json` aus früheren Ständen muss vor der Installation manuell gelöscht werden. Er pusht nie; Commit und Push der erzeugten Dateien bleiben beim Benutzer.

Mit Board-Sync setzt der Installer außerdem die Repository-Variable `HEROES_BOARD_SYNC=enabled` (Planzeile „Repository-Variable HEROES_BOARD_SYNC=enabled in owner/repo setzen“), die der Sync-Workflow braucht. Das erfordert Repository-Admin-Rechte; schlägt `gh variable set` fehl, stoppt der Lauf mit dem manuellen Befehl `gh variable set HEROES_BOARD_SYNC --body enabled --repo owner/repo`, und nichts sonst wird geändert. Mit `--no-board-sync-variable` setzt du sie selbst. Im selben Schritt setzt er `HEROES_PROJECT_OWNER` und `HEROES_PROJECT_NUMBER` auf das aufgelöste Project (Planzeile „Repository-Variablen HEROES_PROJECT_OWNER=… und HEROES_PROJECT_NUMBER=… setzen“; bei einem in diesem Lauf angelegten Project dessen reale Nummer), die `heroes-configure.yml` für `configure_project` braucht. Schlägt das fehl (etwa ohne Admin-Rechte), stoppt der Installer nicht: Er überspringt beide und gibt die zwei `gh variable set`-Befehle aus. `--dry-run` zeigt nur die Planzeile; `--no-board-sync-variable` überspringt auch diese Variablen.

Mit Board-Sync installiert der Companion zusätzlich `heroes-go-label-sync.yml` und `scripts/sync-go-labels.mjs` (kosmetischer Label-Sync `Backlog` → `go:no`, `Needs Research` → `go:needs-research`, ohne Wirkung auf Gates; siehe [Workflows](workflows.md)). Er braucht dieselbe Variable `HEROES_BOARD_SYNC=enabled` und dasselbe Secret `HEROES_PROJECT_TOKEN` (Scope `project`) wie der Status-Sync, damit er das Project lesen kann; ohne Secret endet der Lauf rot, ohne Variable wird der Job übersprungen. Da GitHub Actions keinen Trigger für Board-Änderungen kennt (User- wie Organisations-Project) und ein Kartenzug allein kein Ereignis erzeugt, läuft er immer, wenn ein Issue angefasst wird (`issues`- und `issue_comment`-Ereignisse, nur für dieses Issue; Issue-Ereignisse brauchen die Workflow-Datei auf dem Default-Branch), und fragt das Board zusätzlich per Zeitplan alle 15 Minuten als Rückfall für reine Kartenzüge ab (Zeitpläne laufen nur auf dem Default-Branch, also erst nach dem ersten Push). `HEROES_PROJECT_TOKEN` steht diesen Ereignissen zur Verfügung (gleiches Repository, keine Forks, nicht für Dependabot).

Nach dem Schreiben der Dateien gleicht der Installer die Heroes-Labels im Repository ab (`squad`, `squad:<member>` je Roster-Zeile in `.squad/team.md`, `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`): fehlende legt er an, bei vorhandenen setzt er abweichende Farbe oder Beschreibung auf die Heroes-Definition zurück (`gh label edit`; Farben ohne Beachtung von Groß-/Kleinschreibung verglichen). Labels, die Heroes nicht definiert (z. B. `type:*`, `priority:*`, `go:done`), fasst er nie an. Er meldet, wie viele er angelegt, angeglichen und unverändert gelassen hat. Dafür braucht es Triage- oder Schreibrecht; schlägt es fehl, warnt der Installer nur und nennt den Ausweg. `heroes-configure.yml` legt dieselben Labels an bzw. gleicht sie an, beim ersten Push, der `.squad/team.md` (oder die Workflow-Datei) enthält, sowie bei `gh workflow run heroes-configure.yml`; es braucht `issues: write` (im Workflow gesetzt) und einen ersten Push. `--dry-run` ändert keine Labels, liest sie aber und nennt, welche angelegt und welche angeglichen würden.

Am Ende gibt der Installer einen farbigen TODO-Block mit den noch offenen manuellen Schritten aus (siehe [Konfiguration](konfiguration.md#board-sync)).

## Project anlegen

Der Wizard vergleicht zuerst die vorhandenen Projects mit den Heroes-Statusoptionen und bietet einen exakten oder anpassbaren Treffer an; nur ohne Treffer bietet er Companion-Anlage, manuelle Anlage oder Abbruch. Den Owner leitet er aus `--repository` ab. CI benötigt `--create-project` und `--project-title`; der externe Write erfolgt nur ohne `--dry-run` nach Planfreigabe. Ein neu angelegtes Project erhält automatisch eine Standard-Board-Ansicht mit Gruppierung nach `Status`; Ansichten bestehender Projects werden durch dieses Create-Verhalten nicht verändert.

```bash
node .squad/templates/squad-heroes/companion/scripts/install \
  --target "$PWD" \
  --repository owner/repository \
  --enable-board-sync \
  --project-type 001 \
  --language de \
  --deployment-branches 1 \
  --deployment-branch-1 main \
  --model-reqeng mai-code-2 \
  --model-work claude-sonnet-5.5 \
  --model-review gpt-6.1-terra \
  --create-project \
  --project-title repository \
  --dry-run
```

Bei manueller Anlage `gh project create --help` prüfen, den Owner-Pfad bestätigen und nach dem Write den Companion mit `--project-number <number>` erneut starten. Bei Teilfehlern nicht blind erneut anlegen; siehe [Recovery](recovery.md).

## Aktualisieren

Es gibt kein `plugin update`. Installiere das neuere Plugin erneut:

```bash
squad plugin verify
squad plugin install /pfad/zum/neueren/squad-heroes
squad plugin verify
```

Das ersetzt nur die Plugin-Distribution unter `.squad/templates/squad-heroes/companion/`; die `*.custom.md`-Dateien, die Agent-Layer und andere aktive Ziele werden dabei nie geschrieben. Aktive Companion-Ziele aktualisieren sich erst durch einen getrennten Dry-run und Apply des neu installierten Companions ([Companion aktivieren](#companion-aktivieren)); ohne diesen Schritt entstehen auch neue Seed-Dateien wie `.squad/agents/<name>/customizing.md` nicht. Kommt das Projekt aus einem älteren Layout, räumt dieser Lauf zugleich Sprachkopien, `.squad/001/` und alte Layer-Dateien auf, soweit sie unverändert sind ([Vollautomatische Läufe](#vollautomatische-läufe-ci-ohne-tty)). `squad plugin uninstall squad-heroes` lässt aktive Ziele und `.squad/heroes.json` bestehen.

## Squad-Launcher reparieren

Der Installer nennt, was fehlt (`Squad-CLI: …; Repo-Marker: …`), und zeigt nur den nötigen Schritt:

| Erkannt | Schritt |
| --- | --- |
| Squad-CLI fehlt oder älter als 2.0.0 | `squad upgrade --self` (unten), Terminal neu starten |
| CLI ok, Repo-Marker fehlt oder älter als 2.0.0 (z. B. geleertes Repository) | `squad upgrade` im Ziel-Repository; kein `--self`, kein `sudo` |
| Beides | zuerst die CLI, dann das Repository |

Die CLI wird nur geprüft, wenn der Repo-Marker unbrauchbar ist. Für den CLI-Fall `squad upgrade --self` als normaler Benutzer ausführen. Bei `EACCES` oder `EPERM` eines root-eigenen globalen npm-Pakets:

```bash
sudo sh -c 'umask 022 && exec npm install -g --allow-scripts=@bradygaster/squad-cli,node-pty,koffi,protobufjs @bradygaster/squad-cli@latest'
```

```bash
command -v squad
ls -l "$(command -v squad)"
squad --version
```

Danach `squad upgrade` im Consumer ausführen. Squad nie mit `sudo` starten, kein rekursives `chmod` und kein `--dangerously-allow-all-scripts`.
