# Konfiguration

## State

`.squad/heroes.json` ist die einzige Companion-Metadaten-Datei. Schema v1 enthält den unveränderlichen Profilwert `001`, Repository, Branches, Sprache, Flow-Modelle, Ownership, Extensions und Recovery. Unbekannte Schlüssel, Werte oder Typfehler stoppen fail-closed. Ein vorhandener Wert `typescript-development` wird beim nächsten Plan einmalig zu `001` migriert.

`reviewBaseline` ist optional und wird nie abgefragt: Neuinstallationen haben keinen Wert, ein gespeicherter Wert bleibt bei Updates erhalten, und die versteckte Option `--review-baseline SHA` setzt ihn (vollständige lokale Commit-ID, ersetzt den Startpunkt von Reviews). Ohne ihn umfasst ein Review nur, was der Pull Request gegenüber seinem Ziel-Branch ändert. `start-review --baseline SHA` überschreibt ihn für einen einzelnen Lauf.

`recovery.targets` speichert SHA-256-Baselines und bestätigte Entscheidungen der aktiven Ziele. Diese Daten ersetzen nie `.squad/plugins/*`. Der Installer liest den State im Consumer; bei Updates erscheinen Bestandswerte sichtbar als Vorgaben.

## Profile

Die Menüanzeige für Profil 001 ist exakt `001 Typescript developer project`. Die versionierte lokale Quelle liegt unter `.squad/001/`; aktive Agenten liegen unter `.squad/agents/`.

| Rolle | Agent |
| --- | --- |
| Lead Architekt | Tony |
| Requirement Engineer | Pepper |
| Backend Engineer | Bruce |
| Tester | Clint |
| Dokumentation | Maria |
| Frontend Engineer | Natasha |
| DevOps Specialist | Nick |

Agenten, Skills und typabhängige Overrides kommen aus 001. Die drei Flows bleiben gemeinsam und werden nicht unter `.squad/001/` dupliziert.

## Modelle

Installation und Defaults nutzen `--model-reqeng`, `--model-work` und `--model-review`. Interaktive Auswahl akzeptiert Pfeile oder `j`/`k`; Enter bestätigt, Escape/`q` bricht ab. Ziffern wählen nicht.

Der Companion löst jedes Modell gegen den autorisierten Katalog auf und übergibt die ID unverändert. Es gibt keinen Cache-, Family-, Team-, Prompt- oder Cross-Flow-Fallback. `--model ID` überschreibt nur den aktuellen Launcher-Lauf. Discovery nutzt `copilot help config`; bei Fehler wird eine gekennzeichnete, verifizierte Ersatzliste angezeigt.

## Deployment-Branches

Erlaubt sind exakt ein bis drei Namen. Nicht-interaktiv gehören `--deployment-branches 1|2|3` und passend viele `--deployment-branch-N`-Argumente zusammen. Namen werden weder normalisiert noch geraten und erscheinen in State und fünf Workflows.

## Prompt-Layer

Nur Pfade aus `.github/prompts/addon.config.json` werden geladen. Ihre Reihenfolge und additive Kombination sind bindend; Basis-Gates dürfen nicht abgeschwächt werden. Symlinks, Traversal, Globs, ungültiges UTF-8 und Dateien über 256 KiB werden abgelehnt.

## Board-Sync

Board-Sync ist Opt-in und benötigt das vollständige geschlossene Schema `extensions.board-sync` (Extension-`schemaVersion` 4): ausschließlich `owner` und `number`. Der Project-Board-Status ist führend, zusammen mit `go:yes` als Spezifikationsfreigabe; Menschen verschieben Issues an den Human Gates, Labels steuern den Status nie. Alles Weitere entscheidet der Installer und fragt es nie ab: Das Single-Select-Feld heißt immer `Status` und hat die sieben festen Optionen `Backlog`, `Needs research`, `Ready to Implement`, `In Progress`, `In Review`, `Blocked`, `Done` (eine Konstante in `src/config.mjs`, auch von Sync- und Configure-Workflow genutzt). Die früheren Schlüssel `statusMap` (Label-zu-Status), `statusField` und `statusOptions` sowie die Flags `--project-status-map` / `--project-status-options` sind entfernt: Solche Schlüssel in `.squad/heroes.json` stoppen fail-closed (`extension_status_map_removed`, `extension_status_field_removed`, `extension_status_options_removed`); früherer Board-Sync-Stand des Installers selbst (Schema 1-3, auch mit diesen Schlüsseln) wird automatisch migriert: Veraltete Schlüssel entfallen, `owner` und `number` bleiben erhalten und werden erneut am Board geprüft, ein Hinweis wird angezeigt, und ein Dry-run schreibt nichts. Unbekannte Schlüssel und neuere Schemas sowie die entfernten CLI-Flags stoppen weiterhin fail-closed.

Der Owner wird aus dem Repository abgeleitet. Nach der `project`-Scope-Prüfung listet der interaktive Installer die Projects des Owners (`gh project list`, `gh project field-list`) und sucht ein Single-Select-Feld mit dem festen Namen `Status` (wird nie abgefragt) mit den festen Heroes-Optionen. Ein exakter Treffer (alle Optionen vorhanden; zusätzliche Optionen werden nur gemeldet) wird zur Verwendung angeboten. Ein Project, dem das Feld `Status` oder einzelne Optionen fehlen, wird zur Änderung angeboten; dabei werden das Feld und/oder die fehlenden Optionen ergänzt. Ohne Treffer gibt es Companion-Anlage, manuelle Anlage oder Abbruch. Ohne ausdrückliche Bestätigung wird nichts geschrieben, und `--dry-run` meldet nur den Plan. Nicht interaktiv braucht eine explizite `--project-number`, der Feld oder Optionen fehlen, `--adapt-project` (ohne `--dry-run`). Das Project wird vor Planung und vor Mutation mit `viewerCanUpdate` geprüft. Explizite `--project-number`-Overrides bestehen dieselben Gates.

Die integrierten GitHub-Project-Workflows lassen sich nicht per API deaktivieren. Der Installer gibt daher einen manuellen Hinweis aus: „Item closed“, „Item reopened“, „Pull request merged“, „Code review approved“, „Code changes requested“ und „Auto-close issue“ deaktivieren; „Item added to project“ (Backlog) bleibt aktiv.

`--create-project` ist ein Freigabeflag ohne Boolean und benötigt in CI einen konkreten `--project-title`. Dry-run nutzt `PLANNED_CREATE` mit `{{PROJECT_NUMBER}}`; Apply erstellt einmal, löst die reale Nummer auf, konfiguriert Schema und Link idempotent und speichert sie.

Project-Workflows verwenden fest `HEROES_PROJECT_TOKEN`. Für Project v2 reicht ein klassischer PAT mit nur `project` oder ein fein abgestufter PAT mit Projects-Lese-/Schreibrecht. Repository-Issue-/PR-Zugriffe bleiben bei `${{ github.token }}`. Der Installer rendert nur den festen Secret-Ausdruck und speichert oder protokolliert keinen Tokenwert.
