# squad-heroes

Marketplace-fähiges Squad-Overlay und separat versionierter, lokal ausgeführter Companion für TypeScript-Projekte.

## Funktionsumfang

Der Squad-Plugin-Lifecycle verwaltet die statische Distribution unter `.squad/templates/squad-heroes/companion/`. `squad plugin install` kopiert sie, startet den Companion aber nicht. Ein späterer, ausdrücklicher Aufruf des kopierten Installers materialisiert die aktiven Ziele wie `scripts/`, Prompts, Workflows und Agent-Charters.

Die Distribution enthält Installer, Laufzeitquellen, Skripte, Workflows, Ressourcen, Humanizer-Dateien und Agenten. JavaScript-Module liegen im statischen Bundle absichtlich ohne Endung, weil Squad 2.0 ausführbare Endungen ablehnt. Beim Companion-Lauf werden aktive Consumer-Skripte als `.mjs` erzeugt.

## Schnellstart

Voraussetzungen: Node.js 20+, npm, Squad 2.0.0+ (stabil), `git` und authentifiziertes `gh`.

```bash
git clone https://github.com/Frickeldave/squad-heroes.git /pfad/zum/squad-heroes
squad plugin validate /pfad/zum/squad-heroes
squad plugin dry-run /pfad/zum/squad-heroes
squad plugin install /pfad/zum/squad-heroes
squad plugin enable squad-heroes
squad plugin verify
```

Der **Plugin-Distributionsplan** zeigt nur versionierte Dateien unter `templates/squad-heroes/companion/`. Danach planst und aktivierst du den installierten Companion separat:

Am Anfang jeder TTY-Installation erscheint die Projekttyp-Auswahl mit genau einem Eintrag: `001 Typescript developer project`. Nicht-interaktive Läufe müssen ausdrücklich `--project-type 001` übergeben; ein impliziter Default ersetzt das Menü nicht.

Die interaktive TTY-Begrüßung zeigt einmal eine kompakte Terminalgrafik. Alle späteren Schritte sind nur Text; CI, `--help` und andere Nicht-TTY-Läufe zeigen die Grafik nie.

```bash
node .squad/templates/squad-heroes/companion/scripts/install \
  --target "$PWD" \
  --dry-run
node .squad/templates/squad-heroes/companion/scripts/install \
  --target "$PWD"
```

Der zweite Befehl schreibt erst nach Freigabe des **Companion-Aktivierungsplans**. Wiederholte Ausführung mit unveränderten Eingaben ist ein No-op.

Für CI und andere nicht-interaktive Läufe müssen alle Modell- und Branchwerte explizit sein:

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

  Profil 001 (Profil und Agenten) liegt nur in der installierten Plugin-Quelle `.squad/templates/squad-heroes/companion/.squad/heroes/001/` und wird nicht ins Projekt kopiert, ein Projektordner `.squad/001/` entsteht nicht. Der Installer schreibt daraus je Agent genau eine Charter in der konfigurierten Sprache nach `.squad/agents/<name>/charter.md`; projektspezifische Anpassungen gehören in den einmalig angelegten Layer `.squad/agents/<name>/customizing.md`, projektweite Copilot-Anweisungen in `.github/copilot-instructions.custom.md`, Ergänzungen der Start-Prompts in `.github/prompts/common.custom.md` und `.github/prompts/<flow>.custom.md`. ReqEng, Work und Review bleiben eine gemeinsame Flow-Basis und werden nicht pro Typ dupliziert.

## Verhalten

- **Installationssprache:** `--language de|en` hat Vorrang vor einer vorhandenen `.squad/heroes.json`; danach gilt das normalisierte System-Locale (`LC_ALL`, dann `LC_MESSAGES`, dann `LANG`, dann `LANGUAGE`). Unterstützt werden ausschließlich Deutsch und American English. Werte werden nur auf `de` beziehungsweise `en` normalisiert. Das neutrale `C`/`POSIX`-Locale (auch `C.UTF-8`) und ein fehlendes Locale wählen Englisch. Andere nicht unterstützte oder mehrdeutige Werte führen zu einem Fehler; es gibt keinen stillen Mix. Bei nicht unterstütztem Locale erneut mit `--language de` oder `--language en` starten. Externe Squad-/GitHub-CLI-Ausgaben können englisch sein; sämtliche Companion-Eigenmeldungen folgen diesem Vertrag.
- `--help` wird ebenfalls nach derselben Vertragsregel lokalisiert. Sowohl `--language de --help` als auch `--help --language de` werden unterstützt. Die Installer-Hilfe leitet ihre Sprache nie aus der Hilfe anderer CLI-Tools ab.
- Der Companion verlangt genau einen stabilen `<!-- version: X.Y.Z -->`-Marker in `.github/agents/squad.agent.md`, mindestens 2.0.0.
- Vor Menüs prüft er `gh`, Host-Authentifizierung, Account, Repository-Rechte und den lesenden Project-API-Zugriff. Der schreibfähige Scope `project` ist auch im Dry-run Pflicht, selbst ohne Board-Sync.
- Profil, Sprache, Modelle und Branches bleiben explizit. Ein Review umfasst nur, was der Pull Request gegenüber seinem Ziel-Branch ändert; der Installer fragt keinen Startcommit ab. Ein gespeichertes `reviewBaseline` bleibt erhalten, und die versteckte Option `--review-baseline SHA` (lokaler Commit) kann es setzen.
- TTY-Auswahl funktioniert mit Pfeilen oder `j`/`k`, Enter, Escape und `q`; Zifferneingabe ist kein Auswahlmechanismus.
- Pläne sind kompakt: Ergänzungen, Zusammenführungen, Project-Aktionen, No-ops und Summen. Rohes JSON ist mit `--plan-json` oder `--json-plan` ausdrücklich wählbar.
- Lokale Konflikte stoppen vor Writes. Das TTY listet die betroffenen Dateien, erklärt die Optionen einfach und stellt eine einzige Frage für alle (Zusammenführen vorausgewählt). Details sind optional und begrenzt; CI übergibt interne Entscheidungen mit `--decisions`.
- `--model ID` überschreibt ein Flow-Modell nur für den jeweiligen Launcher-Aufruf. Statt einer ID wählt `family:<prefix>` (z. B. `family:claude-opus`) bei jedem Start die neueste Version einer Modellfamilie, sowohl in `--model` als auch in `modelDefaults`.
- Tokens werden nie erfragt, gespeichert oder in Logs ausgegeben.

Board-Sync leitet den Project-Owner aus `owner/repository` ab. Der Installer sucht ein Single-Select-Feld `Status` (fester Name) mit den Heroes-Statusoptionen, bietet einen exakten Treffer zur Verwendung an, andere Projects zur Änderung (Feld und/oder fehlende Optionen ergänzen) und sonst Companion-Anlage, manuelle Anlage oder Abbruch. Jeder externe Write braucht ausdrückliche Bestätigung, geschieht nur im Apply und nie bei `--dry-run`. Der Board-Status ist führend; Labels steuern ihn nie. Zusätzlich gibt der Installer nach „Installation abgeschlossen“ eine abgesetzte TODO-Checkliste aus (Project-Nummer und Link, manuelles Deaktivieren der integrierten Project-Workflows); der Plan nennt nur, dass manuelle Schritte folgen. Details und Recovery stehen in [Konfiguration](docs/de/konfiguration.md) und [Recovery](docs/de/recovery.md).

## Aktualisierung und Entfernung

Squad 2.0 besitzt keinen `plugin update`-Befehl. Installiere die neue Distribution erneut:

```bash
squad plugin verify
squad plugin install /pfad/zum/neueren/squad-heroes
squad plugin verify
```

Aktive Companion-Ziele ändern sich dabei nicht. Prüfe und aktiviere sie anschließend mit dem neu installierten lokalen Installer (`node .squad/templates/squad-heroes/companion/scripts/install --target "$PWD" --dry-run`, danach ohne `--dry-run`); erst dieser Lauf legt auch neue Seed-Dateien wie `.squad/agents/<name>/customizing.md` an. `squad plugin uninstall squad-heroes` entfernt nur die Plugin-Distribution, nicht aktive Companion-Dateien oder `.squad/heroes.json`.

Bei einer nachweislich veralteten Consumer-Kopie:

```bash
git -C /pfad/zum/squad-heroes pull --ff-only
squad plugin install /pfad/zum/squad-heroes
squad plugin verify
sha256sum /pfad/zum/squad-heroes/dist/companion/scripts/install
sha256sum .squad/templates/squad-heroes/companion/scripts/install
cmp /pfad/zum/squad-heroes/dist/companion/scripts/install \
  .squad/templates/squad-heroes/companion/scripts/install
```

`cmp` muss mit Exitcode 0 enden. Folgefehler und manuelle Project-Wiederherstellung sind in [Recovery](docs/de/recovery.md) beschrieben.

## Dokumentation

- [Installation](docs/de/installation.md): Lifecycle, Installation, Upgrade und Project-Anlage
- [Konfiguration](docs/de/konfiguration.md): State, Modelle, Prompt-Layer und Branches
- [Sicherheit](docs/de/sicherheit.md): Ownership, Berechtigungen und Credentials
- [Recovery](docs/de/recovery.md): Konflikte, typische Fehler und Wiederaufnahme
- [Benutzerhandbuch](docs/de/benutzerhandbuch.md): Tagesablauf mit `start-reqeng`, `start-work`, `start-review`, Gates und FAQ
- [Workflows](docs/de/workflows.md): CI, Release, Badges, ReqEng und Board-Sync
- [Nicht-Ziele](docs/de/nicht-ziele.md)
- [Manueller Testplan](docs/de/testplan-snake-manuell.md), [automatisierter Testplan](docs/de/testplan-snake-automated.md) (`npm run e2e`) und [Issue-Vorlage](docs/de/testplan-snake-issue.md)

## Entwicklung

```bash
npm ci
npm run check
npm run smoke
squad plugin validate .
git diff --check
```

Weitere Referenz: [American English](README-en.md).
