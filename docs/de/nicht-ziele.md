# Nicht-Ziele

- Produktgesteuerte oder automatische Installation, Upgrade oder Downgrade von
  Squad; Anweisungen für manuell ausgeführtes `squad upgrade` sind Diagnosehilfe.
- Proprietäre Squad-/Plugin-/Overlay-CLI oder globaler Installer.
- Ausführbare Plugin-Hooks oder Plugin-Writes außerhalb `.squad/`.
- Automatische Copilot-, MCP-, Provider- oder Paketmanager-Installation.
- Projektspezifische Owner, Boards, Branches, Secrets, Runner, Produkte,
  Datenbanken oder Deployments als Defaults.
- Blinde 1:1-Kopie oder Runtime-Abhängigkeit vom Referenzbaum.
- README-Ganzdatei-Generierung oder automatische Labelwahl.
- Label-gesteuerter Board-Status (`statusMap`); der Project-Board-Status ist führend.
- Commit/Push/Deploy durch `versionbump`.
- Stilles Overwrite, Profilwechsel, History-Umsortierung oder globales Rollback.
- Zusätzliche Betriebssysteme oder Paketmanager über Linux/Node.js/npm hinaus.
