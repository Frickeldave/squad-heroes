# Nicht-Ziele

- Produktgesteuerte oder automatische Installation, Upgrade oder Downgrade von
  Squad; Anweisungen für manuell ausgeführtes `squad upgrade` sind Diagnosehilfe.
- Proprietäre Squad-/Plugin-/Overlay-CLI oder globaler Installer.
- Ausführbare Plugin-Hooks oder Plugin-Writes außerhalb `.squad/`.
- Automatische Copilot-, MCP-, Provider- oder Paketmanager-Installation.
- Projektspezifische Owner, Boards, Branches, Secrets, Runner, Produkte,
  Datenbanken oder Deployments als Defaults (Runner-Labels konfiguriert der
  Consumer in `.squad/heroes.json`; Default bleibt `ubuntu-latest`).
- Runner-Zuordnung für Workflows außerhalb von `heroes-*` (etwa `squad-*`) oder
  Bereitstellung bzw. Registrierung von Self-hosted Runnern.
- Blinde 1:1-Kopie oder Runtime-Abhängigkeit vom Referenzbaum.
- README-Ganzdatei-Generierung oder automatische Labelwahl.
- Commit/Push/Deploy durch `versionbump`.
- Stilles Overwrite, Profilwechsel, History-Umsortierung oder globales Rollback.
- Zusätzliche Betriebssysteme oder Paketmanager über Linux/macOS/Windows mit
  Node.js/npm hinaus. Natives Windows (ohne WSL) ist für die Start-Flows
  unterstützt, die dort immer im Vordergrund laufen (`--notmux`, kein tmux);
  Installer und Workflow-Skripte unter Windows sind best effort.
- Prompts jenseits der Windows-Befehlszeilengrenzen: etwa 32.000 Zeichen für
  npm-Shims, die direkt über Node starten, 8.191 Zeichen (Zeilenumbrüche als
  Leerzeichen) für andere `.cmd`/`.bat`-Wrapper, die `cmd.exe` brauchen; der
  Flow bricht dann mit Fehler ab statt zu kürzen.
- Automatisches Setzen von `Done`, `Blocked` oder `Cancelled`; Labels als Statusquelle.
- Status-Sync für Fork-PRs, Cross-Repo-Issues oder Merges außerhalb des Integrations-Branches.
- Push, Merge oder Approval durch Installer und Flows (`start-review` schreibt nichts).
