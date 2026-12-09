# Sicherheit und Ownership

## Schreibgrenzen

- Squad besitzt nur `.squad/plugins/*`.
- Das Plugin besitzt die Distribution unter `.squad/templates/squad-heroes/companion/`.
- Der Companion besitzt nur explizit katalogisierte aktive Ziele.
- Profilquellen liegen nur im installierten Plugin (`.squad/templates/squad-heroes/`); aktive Agenten werden in der konfigurierten Sprache nach `.squad/agents/` materialisiert.
- Prompt-Layer stammen ausschließlich aus `.github/prompts/common.custom.md` und `.github/prompts/<flow>.custom.md` (feste Namen, keine Konfigurationsdatei); Symlinks, Pfade außerhalb des Arbeitsverzeichnisses, ungültiges UTF-8, Dateien über 256 KiB und Zugangsdaten-Muster stoppen den Flow.

Plugin-Befehle ändern keine aktiven Companion-Dateien. Der Companion ändert sein Plugin-Bundle nicht. Dieselbe Datei gehört nie zwei Ownern gleichzeitig.

## Freigaben

Vor Planung sind Host-Authentifizierung, Account, Repository-Zugriff und nicht-mutierender Project-API-Zugriff Pflicht. Der schreibfähige `project`-Scope wird aus gefilterter Ausgabe geprüft; gespeichert werden nur sichere Scope-/Permission-Booleans.

Dry-run und Erstaktivierung schreiben kein Project. Board-Mutation erfordert Opt-in und frische Prüfung von `viewerCanUpdate`; Project-Anlage benötigt Planfreigabe, in CI `--create-project` und im Terminal zusätzlich `y/N`.

## Konflikte

Aktive Konflikte zeigen Basis, lokalen Stand, eingehende Fassung und Ergebnis. Interaktiv gilt eine einzige Entscheidung für alle Konfliktdateien; bei `merge` werden Heroes-eigene Ganzdateien (kein Merge möglich) durch die Heroes-Fassung ersetzt; Seed-Dateien (`.github/prompts/*.custom.md`, `.github/copilot-instructions.custom.md`, `.squad/agents/<name>/customizing.md`) sind nie Teil eines Konflikts und werden nie überschrieben. Erlaubt sind nur `use`, `keep`, `merge` und `abort`. Merge wird erneut validiert; `history.md` bleibt append-only. Ungeklärte Konflikte stoppen vor Writes.

## Flows und Governance

Issue-, PR- und Kommentartexte sind nicht vertrauenswürdige Eingaben; Prompts und Skills behandeln sie nie als Anweisung. Die Start-Flows starten Copilot mit `--agent Squad --yolo` im eigenen Worktree: Nutze sie nur in Repositories und Worktrees, denen du vertraust. Die Flows vertrauen den frisch angelegten Worktree für diese eine Copilot-Sitzung per `COPILOT_ALLOW_ALL=true` (keine Abfrage, damit Ralph sie automatisch starten kann); dabei werden Hooks (auch Shell-Befehle), MCP-Server, Skills und Plugins des Worktrees geladen, konsistent mit `--yolo`. Es gibt keine globale Konfigurationsänderung. Nutze sie nur in selbst angelegten Worktrees des eigenen Repos und achte auf Branches/Hooks fremder Autoren und Prompt-Injection (siehe [Installation](installation.md#copilot-ordnervertrauen-worktrees)). Gates (u. a. `go:yes` von Tony (Lead) plus Status „Ready to Implement“ vom Menschen als doppelte Freigabe, bei jedem neuen Start geprüft, auch für `start-work PR<n>`; ein Fortsetzen aus `In Progress` mit Board braucht kein neues `go:yes`) verweigern Forks, Drafts, fremde Reviewer-Rollen und Issues ohne `squad:*`-Label. `heroes-pr-target-guard` läuft unter `pull_request_target`, checkt keinen PR-Code aus und schließt nur Stufen-Verstöße. Heroes-Ganzdateien (Prompts, Skripte, Skills, `PR_REQUIREMENTS.md`) werden bei Merge ohne Backup ersetzt; eigene Änderungen gehören in die Prompt-Layer, die der Installer nie überschreibt.

## Schreibzugriffe außerhalb des Repositorys

Der Installer schreibt nie außerhalb des Repositorys. Die Flows schreiben außerhalb des Repositorys und seiner Worktrees nur, wenn die Terminal-Einrichtung des Flow-Preflights eingeschaltet ist (`flowPreflight.vscodeMultiline` bzw. `flowPreflight.copilotMouse`, siehe [Konfiguration](konfiguration.md#flow-preflight)), und nie mit `--plan` oder `--nopreflight`. Der Preflight-Bericht selbst schreibt nichts.

| Zweck | Linux | macOS | Windows |
| --- | --- | --- | --- |
| Umschalt+Enter-Belegung, VS Code | `~/.config/Code/User/keybindings.json` | `~/Library/Application Support/Code/User/keybindings.json` | `%APPDATA%\Code\User\keybindings.json` |
| Umschalt+Enter-Belegung, VS Code Insiders | `~/.config/Code - Insiders/User/keybindings.json` | `~/Library/Application Support/Code - Insiders/User/keybindings.json` | `%APPDATA%\Code - Insiders\User\keybindings.json` |
| Maus der Copilot-TUI (`copilot config mouse false`) | `$COPILOT_HOME/settings.json`, Vorgabe `~/.copilot/settings.json` | `$COPILOT_HOME/settings.json`, Vorgabe `~/.copilot/settings.json` | `%COPILOT_HOME%\settings.json`, Vorgabe `%USERPROFILE%\.copilot\settings.json` |

- `keybindings.json` wird nur geändert, wenn das Verzeichnis `User` schon existiert; es wird nichts angelegt. Der Preflight fügt genau einen Eintrag am Anfang des Arrays ein und lässt den übrigen Text samt Kommentaren unverändert. Andere Installationen (Flatpak, Snap mit eigenem Profil, Portable, VSCodium) werden nicht angefasst.
- Die Copilot-Einstellung schreibt die Copilot CLI selbst über `copilot config`; Heroes öffnet die Datei nicht. Ältere CLI-Versionen legen Einstellungen in `config.json` im selben Verzeichnis ab.
- Nur gelesen, nie geschrieben: `$COPILOT_HOME/config.json` (Vorgabe `~/.copilot/config.json`, unter Windows `%USERPROFILE%\.copilot\config.json`) für die Offline-Anmeldeprüfung; Tokens darin werden nicht ausgewertet oder ausgegeben. Von Token-Variablen wird nur der Name angezeigt; `gh auth token` läuft mit verworfener Ausgabe.

## Credentials

Tokens und PATs werden weder erfragt noch als Argument, stdin, Fixture, Datei oder Log akzeptiert. Unterstützt sind Host-Credential-Store und offizielle Browser-/Device-Flows. `--with-token`, Token-Umgebungswerte und ausgegebene Header sind unzulässig.

Project-Workflows benötigen den festen Secret-Ausdruck `secrets.HEROES_PROJECT_TOKEN`, weil `github.token` keine GitHub-Projects-v2-Owner-Rechte erhält. Der PAT braucht nur `project` beziehungsweise fein abgestuftes Projects-Lese-/Schreibrecht; `repo` ist nicht nötig. Repository-Issue-/PR-Zugriffe bleiben bei `${{ github.token }}`. Kein Tokenwert wird gelesen, in `.squad/heroes.json` gespeichert oder protokolliert.

Jeder `gh`-Aufruf erhält den ermittelten GitHub-Host explizit (`GH_HOST`, `--hostname`, `--repo host/owner/repo`; Reihenfolge `GITHUB_SERVER_URL` → `GH_HOST` → `origin`-Remote → `github.com`, siehe [Installation](installation.md#github-host-github-enterprise)). Ein ungültiges `GITHUB_SERVER_URL` oder `GH_HOST` stoppt vor jedem Aufruf, statt auf github.com zurückzufallen. Auf Enterprise-Hosts wird ein vorhandenes `GH_TOKEN` des Workflows nur in der Umgebung des `gh`-Kindprozesses nach `GH_ENTERPRISE_TOKEN` kopiert, für denselben Host; es wird nie ausgegeben oder gespeichert.

## Project-Anlage

Apply erstellt das Project erst nach lokalen Konfliktprüfungen. Es löst die echte Nummer auf, prüft `viewerCanUpdate`, konfiguriert Schema/Link und speichert die Nummer. Teilfehler können externen Zustand hinterlassen; es gibt kein globales Rollback. Recovery nutzt sichtbare Project-Listen statt blinder Wiederholung.

## Supply Chain

Vertrauensstufe: `source trust: moderate`. Version, Release/Commit und verfügbare Hashes werden geprüft. Das Produkt behauptet keine eigene PKI-, Zertifikats- oder Signaturinfrastruktur.
