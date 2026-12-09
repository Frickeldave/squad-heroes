# Konfiguration

## State

`.squad/heroes.json` ist die einzige Companion-Metadaten-Datei. Schema v1 enthält den unveränderlichen Profilwert `001`, Repository, Branches, Sprache, Flow-Modelle, optionale Runner, optionalen Flow-Preflight, Ownership, Extensions und Recovery. Unbekannte Schlüssel, Werte oder Typfehler stoppen fail-closed.

`reviewBaseline` ist optional und wird nie abgefragt: Neuinstallationen haben keinen Wert, ein gespeicherter Wert bleibt bei Updates erhalten, und die versteckte Option `--review-baseline SHA` setzt ihn (vollständige lokale Commit-ID, ersetzt den Startpunkt von Reviews). Ohne ihn umfasst ein Review nur, was der Pull Request gegenüber seinem Ziel-Branch ändert. `start-review --baseline SHA` überschreibt ihn für einen einzelnen Lauf.

`recovery.targets` speichert SHA-256-Baselines und bestätigte Entscheidungen der aktiven Ziele. Diese Daten ersetzen nie `.squad/plugins/*`. Der Installer liest den State im Consumer; bei Updates erscheinen Bestandswerte sichtbar als Vorgaben.

## Profile

Die Menüanzeige für Profil 001 ist exakt `001 Typescript developer project`. Die Quelle liegt im installierten Plugin unter `.squad/templates/squad-heroes/companion/.squad/heroes/001/`; aktive Agenten liegen unter `.squad/agents/`.

| Rolle | Agent |
| --- | --- |
| Lead Architekt | Tony |
| Requirement Engineer | Pepper |
| Backend Engineer | Bruce |
| Tester | Clint |
| Dokumentation | Maria |
| Frontend Engineer | Natasha |
| DevOps Specialist | Nick |

Agenten und typabhängige Overrides kommen aus 001. Skills (auch Humanizer) gelten projekttypübergreifend: Sie liegen in `.squad/heroes/skills/` und werden über den Companion-Katalog unter `.github/skills/` installiert. Auch die drei Flows bleiben gemeinsam und werden nicht pro Projekttyp dupliziert.

## Modelle

Installation und Defaults nutzen `--model-reqeng`, `--model-work` und `--model-review`. Interaktive Auswahl akzeptiert Pfeile oder `j`/`k`; Enter bestätigt, Escape/`q` bricht ab. Ziffern wählen nicht.

Jeder Wert in `modelDefaults` (und `--model`) ist entweder eine explizite Modell-ID oder eine Familie `family:<prefix>`. `auto` wird immer abgelehnt. Eine explizite ID wird unverändert übergeben; der Flow prüft mit `copilot config model ID`, dass das Konto sie nutzen darf. `--model` überschreibt nur den aktuellen Launcher-Lauf. Discovery nutzt `copilot help config`; bei Fehler zeigt der Installer eine gekennzeichnete, verifizierte Ersatzliste an.

### Modellfamilien

`family:<prefix>` wird bei jedem Flow-Start auf die höchste numerische Version des Präfixes in der Live-Modellliste von `copilot help config` aufgelöst. Neue Modellversionen erfordern so keine Änderung an `.squad/heroes.json`:

```json
"modelDefaults": { "reqeng": "family:claude-opus", "work": "family:gpt-5", "review": "claude-sonnet-5.5" }
```

- Der Präfix muss an einer `-`-Grenze enden, auf die direkt eine numerische Version folgt: `family:claude-opus` trifft `claude-opus-5.5` und `claude-opus-6`. Ein Präfix darf den Anfang der Version enthalten: `family:gpt-5` trifft `gpt-5` und `gpt-5.4`, aber nie `gpt-55`.
- IDs mit Suffix nach der Version (`-mini`, `-codex`, `-fast`, …) gehören nicht zur Familie; `family:gpt` trifft weder `gpt-5-mini` noch `gpt-5.3-codex`.
- Versionen werden je Komponente numerisch verglichen (`4.10` ist neuer als `4.9`).
- Reihenfolge: Live-Modellliste → Cache `.squad/.heroes-cache/models.json` → explizites Modell aus `modelDefaults` (nur wenn `--model family:…` es überschreibt) → klarer Fehler. Es gibt kein stilles `auto`, und die verifizierte Ersatzliste des Installers löst nie eine Familie auf.
- Der Flow schreibt den Cache nach jedem erfolgreichen Lesen der Modellliste. Das Verzeichnis enthält eine eigene `.gitignore` (`*`); der Cache wird daher nie committet.
- Der Flow nennt das Ergebnis auf stderr, z. B. `Model for work: family:claude-opus -> claude-opus-6 (Copilot model list)`, und prüft die aufgelöste ID wie eine explizite. Auch der Installer meldet die aktuelle Auflösung konfigurierter Familien.

## Deployment-Branches

Deployment-Branches sind die Branches, in die fertige Arbeit gemergt wird (z. B. nur `main`, oder `dev` und `main`). CI, Badge-Updates und der optionale Board-Sync laufen genau für diese Branches, und ein gemergter Pull Request in den Integrations-Branch setzt das Issue von `In Progress` auf `In Review`. Der **erste** Name ist der Integrations-Branch: Basis neuer Issue-Branches und Ziel der Draft-PRs der Flows sowie einziges Merge-Ziel, das den Status-Sync auslöst (`HEROES_SYNC_BASE_BRANCH`); jede weitere Stufe nimmt per PR-Target-Guard nur PRs aus der vorherigen Stufe an. Erlaubt sind exakt ein bis drei Namen. Nicht-interaktiv gehören `--deployment-branches 1|2|3` und passend viele `--deployment-branch-N`-Argumente zusammen. Namen werden weder normalisiert noch geraten und erscheinen in State und vier Workflows (CI, PR-Target-Guard, Board-Sync, Badges).

## Runner

`runners` legt fest, auf welchem Runner die `heroes-*`-Workflows laufen. Der Schlüssel ist optional; ohne ihn laufen alle Workflows auf `ubuntu-latest`.

```json
"runners": {
  "default": ["self-hosted", "linux"],
  "workflows": { "heroes-ci": ["self-hosted", "large"] }
}
```

- `default`: Labels für alle Heroes-Workflows.
- `workflows`: Labels je Workflow (Dateiname ohne `.yml`); schlägt `default`. Erlaubt sind `heroes-ci`, `heroes-configure`, `heroes-go-label-sync`, `heroes-issue-defaults`, `heroes-label-enforce`, `heroes-pr-target-guard`, `heroes-release-label`, `heroes-sync-project-board`, `heroes-update-badges`.
- Jeder Wert ist ein Array aus 1 bis 10 eindeutigen Labels aus Buchstaben, Ziffern, `.`, `_` und `-` (höchstens 100 Zeichen). Ein Job braucht einen Runner mit allen Labels. Ungültige Werte stoppen Installer und State-Prüfung mit einer Meldung, die Schlüssel und Wert nennt.

Der Wizard fragt beim ersten Lauf einmal nach den Labels für alle Workflows (Vorgabe `ubuntu-latest`) und optional nach abweichenden Labels je Workflow; die Antwort landet in `.squad/heroes.json`. Folgeläufe fragen nicht erneut; eine bestehende Installation ohne `runners` wird beim nächsten Wizard-Lauf einmal gefragt (die Vorgabe `ubuntu-latest` ändert keinen Workflow). Nicht-interaktiv setzen `--runner LABEL[,LABEL...]` (`default`) und wiederholbar `--runner-workflow WORKFLOW=LABEL[,LABEL...]` die Zuordnung; ein Folgelauf mit Schaltern ersetzt `default` und ergänzt bzw. ersetzt die genannten Workflows, andere gespeicherte Overrides bleiben. Zum Ändern `.squad/heroes.json` bearbeiten oder den Installer mit diesen Schaltern erneut ausführen. Siehe [Workflows](workflows.md#runner).

`badges` (optional) steuert die README-Badges: Workflow-Status, Issues, Pull Requests, Release und eigene Badges. Siehe [Workflows](workflows.md#readme-badges).

## Standard-Issue-Labels

`defaultIssueLabels` (optional) nennt Projekt-Labels, die jedes neue Issue zusätzlich zu `go:no` und `squad` bekommt, z. B. `["priority:p1", "type:feature"]`. Der Installer schreibt sie im Issue-Formular (`.github/ISSUE_TEMPLATE/standard.yaml`) hinter `go:no` und `squad` in `labels:`; `heroes-issue-defaults.yml` ergänzt sie bei `issues: opened` für Issues, die auf anderem Weg entstehen (CLI, API). Ein Default mit Präfix (`priority:p1`) entfällt, wenn das Issue schon ein Label mit demselben Präfix trägt (`priority:p2`), damit eine ausdrückliche Wahl beim Anlegen gewinnt; ein Default ohne Präfix wird nur ergänzt, wenn er fehlt. `go:no` wird immer zuerst und einzeln gesetzt, ein fehlendes Projekt-Label kostet also nie den Freigabe-Default.

Heroes legt diese Labels weder an noch löscht es sie: Lege sie selbst im Repository an. GitHub ignoriert ein fehlendes Label im Web-Formular still, `heroes-issue-defaults` schlägt dagegen sichtbar fehl. Erlaubt sind bis zu 10 eindeutige Namen mit 1 bis 50 Zeichen, ohne führende oder abschließende Leerzeichen, Kommas, Anführungszeichen, Backslashes oder Steuerzeichen; `go:*` und `squad` werden abgelehnt, weil Heroes sie verwaltet. Nicht-interaktiv setzt `--default-issue-labels LABEL[,LABEL...]` die Liste, `--no-default-issue-labels` entfernt sie; ein Lauf ohne einen der Schalter behält die gespeicherte Liste. Der Wizard fragt sie nicht ab.

## Flow-Preflight

`flowPreflight` (optional) steuert den Preflight-Bericht und die Terminal-Einrichtung der Start-Flows. Ohne den Schlüssel läuft kein Preflight, und es gibt keine projektbezogenen Annahmen.

```json
"flowPreflight": {
  "enabled": true,
  "siblingRepositories": ["shared-data"],
  "expectedFiles": [".env.local"],
  "vscodeMultiline": false,
  "copilotMouse": false
}
```

- `enabled` (`true`/`false`, Vorgabe `false`): Bericht vor jedem Flow-Start. `--preflight` zeigt ihn für einen Lauf auch ohne `enabled`, `--nopreflight` unterdrückt Bericht und Terminal-Einrichtung für einen Lauf.
- `siblingRepositories` (Vorgabe leer): Verzeichnisnamen neben dem Haupt-Checkout (ohne `/`, nicht `.` oder `..`), die geklonte Git-Repositories sein sollen.
- `expectedFiles` (Vorgabe leer): Pfade relativ zum Haupt-Checkout (ohne `..`, nicht absolut). Geprüft wird nur, ob die Datei existiert; sie wird nie gelesen.
- `vscodeMultiline` (Vorgabe `false`): trägt die Umschalt+Enter-Belegung für mehrzeilige Eingaben in die VS-Code-`keybindings.json` ein.
- `copilotMouse` (Vorgabe `false`): schaltet die Maus-Erfassung der Copilot-TUI ab (`copilot config mouse false`), nur wenn `copilot help config` die Einstellung `mouse` ausweist.

Je Liste sind höchstens 50 eindeutige Einträge erlaubt. Ungültige Werte stoppen Installer und State-Prüfung. Die Terminal-Einrichtung läuft nur zusammen mit dem Preflight und nie mit `--plan`. Ablauf und Ausgabe stehen im [Benutzerhandbuch](benutzerhandbuch.md#preflight-und-terminal-einrichtung), die geschriebenen Dateien in [Sicherheit](sicherheit.md#schreibzugriffe-außerhalb-des-repositorys).

## Prompt-Layer

Jeder Start-Flow hängt an seinen Basis-Prompt bis zu zwei projekteigene Dateien an, die er allein über ihren Namen findet: zuerst `.github/prompts/common.custom.md` (für alle Flows), danach `.github/prompts/<flow>.custom.md` (`startreqeng`, `startwork` oder `startreview`). Jeder angehängte Layer beginnt mit der Zeile `PROJECT_LAYER: <Pfad>`. Ein HTML-Kommentar (`<!-- ... -->`) ganz am Anfang einer Datei ist ein Hinweis für Menschen und wird nicht angehängt; Kommentare weiter unten bleiben erhalten. Eine fehlende Datei wird still übersprungen, ebenso eine leere Datei oder eine, die nur aus diesem einleitenden Kommentar besteht. Eine Konfigurationsdatei gibt es nicht; andere Dateinamen werden nie geladen. Der Flow bricht ab bei Symlinks, Dateien, die keine regulären Dateien sind, ungültigem UTF-8, Dateien über 256 KiB, Inhalten, die wie Zugangsdaten aussehen (GitHub-Tokens, private Schlüssel), und Pfaden, deren Realpath außerhalb des Arbeitsverzeichnisses liegt.

Die Basis-Prompts nennen beide Dateien selbst. Rufst du einen Prompt direkt in Copilot auf (ohne Start-Skript), liest Copilot die Layer deshalb ebenfalls. Hat das Start-Skript sie schon als `PROJECT_LAYER` angehängt, liest Copilot sie nicht erneut. Layer ergänzen die Basisregeln, schwächen aber nie ein Gate.

Die vier `*.custom.md`-Dateien sind Seed-Dateien: Der Installer legt sie in der konfigurierten Sprache an, wenn sie fehlen, und überschreibt sie danach nie, unabhängig von `--conflict-policy` oder `--decisions`. Eine gelöschte Datei legt der nächste Installer-Lauf neu an. Um einen Layer dauerhaft abzuschalten, leere die Datei, statt sie zu löschen: Der Start-Flow hängt dann keinen `PROJECT_LAYER`-Abschnitt für sie an. Ändert sich die Heroes-Vorlage einer Seed-Datei, zeigt der Plan nur einen Hinweis; mit `.squad/templates/squad-heroes/companion/.squad/heroes/companion/` vergleichen und Änderungen manuell übernehmen.

Jeder Agent hat zusätzlich einen Customizing-Layer `.squad/agents/<name>/customizing.md` mit denselben Seed-Regeln. Die Charter ist generisch und verweist darauf; projektspezifische Pfade, Werkzeuge, Zielwerte und zusätzliche Regeln stehen nur im Layer. Er ergänzt die Charter, schwächt aber nie ihre Gates.

Projektweite Copilot-Regeln (Kontext, Build/Test/Lint, Code-Konventionen, Doku-Sprache, zusätzliche Regeln) gehören in `.github/copilot-instructions.custom.md`, ebenfalls eine Seed-Datei. Copilot lädt sie nicht automatisch: Die erste Regel des Heroes-Abschnitts in `.github/copilot-instructions.md` weist Copilot an, sie vor jeder Aufgabe zu lesen. Bei einem Widerspruch gelten die Governance-, Sicherheits- und Gate-Regeln des Heroes-Abschnitts. Inhalt außerhalb des Heroes-Abschnitts in `.github/copilot-instructions.md` bleibt ebenfalls erhalten, die Custom-Datei ist aber der vorgesehene Ort.

| Dateien | Eigentümer | Bei Neuinstallation |
| --- | --- | --- |
| `.github/prompts/common.custom.md`, `.github/prompts/<flow>.custom.md`, `.github/copilot-instructions.custom.md`, `.github/PULL_REQUEST_TEMPLATE.custom.md`, `.squad/agents/<name>/customizing.md` | Projekt | einmal angelegt, dann beibehalten |
| `.squad/team.md`, `.squad/routing.md`, Agenten-Charters, `README.md`, `.github/copilot-instructions.md`, `.github/PULL_REQUEST_TEMPLATE.md`, Workflows | geteilt | nur der Heroes-Marker-Abschnitt wird verwaltet; außerhalb der Marker anpassen |
| Prompts (`*.prompt.md`), Skripte, Skills, `PR_REQUIREMENTS.md`, Issue-Formular, `.husky/pre-push` | Heroes | ersetzt; nicht lokal ändern |

Ältere Layouts nutzten `.github/prompts/addon.config.json`, `.github/prompts/addon-layers/*.md` und `.github/instructions/customizing.instructions.md`. Diese Dateien werden nicht mehr gelesen. Entsprechen sie dem Heroes-Standardinhalt, entfernt der Installer sie (leer gewordene Ordner mit). Lokal geänderte Dateien bleiben stehen, und der Plan nennt bei jedem Lauf, wohin ihr Inhalt gehört, bis du sie löschst:

| Alte Datei | Inhalt übernehmen in |
| --- | --- |
| `.github/prompts/addon-layers/common.md` | `.github/prompts/common.custom.md` |
| `.github/prompts/addon-layers/<flow>.md` | `.github/prompts/<flow>.custom.md` |
| `.github/prompts/addon.config.json` | `.github/prompts/common.custom.md` bzw. `<flow>.custom.md`: Inhalt eigener, dort gelisteter Layer-Dateien (die Liste selbst entfällt) |
| `.github/instructions/customizing.instructions.md` | `.github/copilot-instructions.custom.md` (ohne Front Matter) |

Eigene Layer-Dateien mit anderen Namen in `.github/prompts/addon-layers/` löscht der Installer nie; solange der Ordner nach der Bereinigung noch Dateien enthält, nennt der Plan sie mit einem Hinweis.

Inhalt übernehmen, dann die alte Datei löschen und den Installer erneut ausführen.

## Pull-Request-Dateien

| Datei | Zweck | Verwaltung |
| --- | --- | --- |
| `.github/PR_REQUIREMENTS.md` | Regeln, die jeder PR erfüllen muss (Issue-Bezug, Ziel-Branch, Umfang, Tests, Draft) | Ganzdatei, gehört Heroes, wird ersetzt |
| `.github/PULL_REQUEST_TEMPLATE.md` | Formular für die PR-Beschreibung; GitHub füllt es in jeden neuen PR ein | nur der Heroes-Marker-Abschnitt wird verwaltet |
| `.github/PULL_REQUEST_TEMPLATE.custom.md` | projektspezifische Abschnitte der PR-Vorlage (z. B. eine Release-Checkliste) | Seed-Datei, gehört dem Projekt, wird nie überschrieben |

GitHub liest nur `.github/PULL_REQUEST_TEMPLATE.md`. Deshalb übernimmt der Installer den Inhalt von `.github/PULL_REQUEST_TEMPLATE.custom.md` bei jedem Lauf an das Ende des Heroes-Abschnitts, direkt vor dessen End-Marker. Der führende HTML-Kommentar der Custom-Datei ist eine Anleitung und wird nicht übernommen; eine leere Datei oder eine mit nur diesem Kommentar ergänzt nichts. Bearbeite die Custom-Datei, nicht ihre Kopie zwischen den Markern, und führe den Installer erneut aus: Der nächste Lauf aktualisiert den Heroes-Abschnitt ohne Konflikt, solange niemand den Abschnitt lokal geändert hat. Squad-Heroes-Marker in der Custom-Datei, Symlinks, Dateien, die keine regulären Dateien sind, ungültiges UTF-8 und Dateien über 64 KiB stoppen den Installer. Inhalt außerhalb der Marker von `.github/PULL_REQUEST_TEMPLATE.md` bleibt wie bisher erhalten; vorgesehen für Projektabschnitte ist die Custom-Datei.

GitHub verwendet nur eine PR-Vorlage. Liegt neben `.github/PULL_REQUEST_TEMPLATE.md` eine weitere Schreibweise im Root, in `.github/` oder `docs/` (z. B. `pull_request_template.md` in Kleinschreibung oder ein Ordner `pull_request_template/`), warnt der Installer in Plan und Apply-Ausgabe. Er löscht nichts und bricht nicht ab. Eigene Ergänzungen in `.github/PULL_REQUEST_TEMPLATE.custom.md` übernehmen und das Duplikat im Projekt löschen. `.github/PULL_REQUEST_TEMPLATE.custom.md` selbst ist kein Duplikat: GitHub liest sie nicht.

## Board-Sync

Board-Sync ist Opt-in und benötigt das vollständige geschlossene Schema `extensions.board-sync` (Extension-`schemaVersion` 1): ausschließlich `owner` und `number`. Der Project-Board-Status ist führend, zusammen mit `go:yes` (von Tony, dem Lead) als doppelter Freigabe für `start-work`; Menschen verschieben Issues an den Human Gates, Labels steuern den Status nie. Alles Weitere entscheidet der Installer und fragt es nie ab: Das Single-Select-Feld heißt immer `Status` und hat die acht festen Optionen in dieser Reihenfolge: `Backlog`, `Needs Research`, `Ready to Implement`, `In Progress`, `In Review`, `Blocked`, `Done`, `Cancelled` (`Blocked`, `Done` und `Cancelled` setzen nur Menschen; eine Konstante in `src/config.mjs`, auch von Sync- und Configure-Workflow genutzt).

Der Owner wird aus dem Repository abgeleitet. Nach der `project`-Scope-Prüfung listet der interaktive Installer die Projects des Owners (`gh project list`, `gh project field-list`) und sucht ein Single-Select-Feld mit dem festen Namen `Status` (wird nie abgefragt) mit den festen Heroes-Optionen. Optionsnamen werden ohne Beachtung von Groß-/Kleinschreibung und Leerzeichen verglichen. Ein exakter Treffer (alle Namen, die Reihenfolge und keine Zusatzoptionen) wird zur Verwendung angeboten. Ein abweichendes Project wird nach Bestätigung zur Änderung angeboten: Der Plan nennt `„In progress“ -> „In Progress“ umbenennen` (Option-ID und zugeordnete Items bleiben erhalten; `Needs research` wird genauso zu `Needs Research`), `„Cancelled“ ergänzen`, `Option entfernen: Ready` und `Optionen neu ordnen: ...` (nur bei abweichender Reihenfolge); die Bestätigungsfrage wiederholt diese Liste. Zusätzliche Nicht-Heroes-Optionen wie GitHubs Standard-`Ready` werden nur entfernt, wenn kein Item sie verwendet; eine noch verwendete (oder nicht prüfbare) Option bleibt mit Warnung und TODO-Punkt zum manuellen Umhängen und Löschen erhalten. Ohne diese Bestätigung wird nichts gelöscht, und `--dry-run` schreibt nichts. Die API kann Optionen ordnen und eine View auf `BOARD_LAYOUT` setzen, aber keine explizite Board-Gruppierung konfigurieren und keine Board-Spalten ausblenden (eine View-Konfiguration steuert nur sichtbare Felder); die TODO-Liste bittet daher weiterhin, `Done` und `Cancelled` in der Board-Ansicht auszublenden. Bereits doppelte Varianten werden nur als Warnung mit Hinweis auf manuelles Aufräumen gemeldet. Ohne Treffer gibt es Companion-Anlage, manuelle Anlage oder Abbruch. Ohne ausdrückliche Bestätigung wird nichts geschrieben, und `--dry-run` meldet nur den Plan. Nicht interaktiv braucht eine explizite `--project-number`, der Feld oder Optionen fehlen, `--adapt-project` (ohne `--dry-run`). Das Project wird vor Planung und vor Mutation mit `viewerCanUpdate` geprüft. Explizite `--project-number`-Overrides bestehen dieselben Gates.

Die integrierten GitHub-Project-Workflows lassen sich nicht per API deaktivieren. Der Plan nennt nur „Manuelle Schritte folgen am Ende.“ (ein Dry-run zeigt die Liste als Vorschau). Nach „Installation abgeschlossen“ gibt der Installer einen abgesetzten, nummerierten Block `TODO – das musst du noch tun` aus (Überschrift cyan auf einem TTY ohne `NO_COLOR`): 1. Project öffnen (Link, Owner, Nummer); 2. in den Project-Einstellungen > Workflows „Item closed“, „Item reopened“, „Pull request merged“, „Code review approved“, „Code changes requested“ und „Auto-close issue“ (je eine Zeile) deaktivieren; 3. „Item added to project“ aktiviert lassen (bzw. aktivieren) und als Ziel Set Status → Backlog setzen, denn das Ziel ist per API weder les- noch setzbar und der Workflow schlägt ohne Ziel fehl; 4. „Auto-add to project“ für dieses Repository mit dem Filter `is:issue is:open` aktivieren (Heroes-Workflows aktualisieren nur Items, die schon auf dem Board sind, und fügen selbst keine Issues hinzu; ist ein aktiver „Auto-add to project“-Workflow vorhanden, bittet der Punkt nur, dessen per API nicht lesbaren Repository-Filter zu prüfen); 5. die Spalten `Done` und `Cancelled` in der Board-Ansicht ausblenden; 6. nur bei gefundenen doppelten Statusoptionen diese in den Einstellungen des Status-Felds löschen; 7. je ein Punkt für eine noch verwendete Zusatzoption (Items umhängen, dann löschen). Der Installer liest die Workflows des Projects (`ProjectV2.workflows`) und listet nur integrierte Workflows, die noch aktiv sind; sind alle schon deaktiviert, entfällt der Punkt, sind sie nicht lesbar, werden alle sechs genannt. Ob Board-Spalten ausgeblendet sind, ist per API weder les- noch setzbar, daher bleiben die Punkte 3 bis 5 immer. Der Wizard fragt (j/N), bevor ein bestehendes Project angepasst wird, auch bei gespeicherter oder expliziter Projektnummer und bei `--dry-run`, außer `--adapt-project` ist gesetzt.

`--create-project` ist ein Freigabeflag ohne Boolean und benötigt in CI einen konkreten `--project-title`. Dry-run nutzt `PLANNED_CREATE` mit `{{PROJECT_NUMBER}}`; Apply erstellt einmal, löst die reale Nummer auf, konfiguriert Schema und Link idempotent und speichert sie. Nur für ein tatsächlich neu angelegtes Project wird anschließend View 1 mit der unterstützten GraphQL-Mutation `updateProjectV2View` in ein `BOARD_LAYOUT` namens `Board` umgestellt. GitHub stellt bei dieser Operation die Standardgruppierung eines Boards über `Status` bereit; die API gibt zwar lesbare `groupByFields`, aber kein beschreibbares Gruppierungsfeld in `UpdateProjectV2ViewInput` aus. Im selben Aufruf setzt der Companion über `configuration.visibleFieldIds` auch das Feld `Labels` als sichtbares Kartenfeld (die bereits sichtbaren Felder bleiben erhalten) und prüft in der Antwort, dass es sichtbar ist; sonst bricht er mit einem Hinweis ab. Der Companion akzeptiert deshalb die implizite Standardgruppierung (leere `groupByFields`) oder eine ausdrücklich zurückgegebene Status-Gruppierung und bricht bei jeder anderen Antwort ab. Wird ein gleichnamiges bestehendes Project bei Apply als Recovery-Target erkannt, bleibt seine View unverändert.

Der Sync-Workflow läuft nur, wenn die Repository-Variable `HEROES_BOARD_SYNC` den Wert `enabled` hat (`gh variable set HEROES_BOARD_SYNC --body enabled`); der Installer setzt sie mit Board-Sync selbst (Plan-Zeile; `--no-board-sync-variable` überspringt das). Fehlen ihm die Admin-Rechte, stoppt er mit dem manuellen Befehl `gh variable set HEROES_BOARD_SYNC --body enabled --repo owner/repo`. Außerdem setzt er `HEROES_PROJECT_OWNER` und `HEROES_PROJECT_NUMBER` für `heroes-configure.yml` (`configure_project`); ohne Rechte überspringt er sie nur und nennt die manuellen Befehle.

Project-Workflows verwenden fest `HEROES_PROJECT_TOKEN`. Für Project v2 reicht ein klassischer PAT mit nur `project` oder ein fein abgestufter PAT mit Projects-Lese-/Schreibrecht. Repository-Issue-/PR-Zugriffe bleiben bei `${{ github.token }}`. Der Installer rendert nur den festen Secret-Ausdruck und speichert oder protokolliert keinen Tokenwert.
