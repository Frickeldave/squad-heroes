# Workflows und Automatisierung

Der Companion verteilt fünf strikt getrennte Consumer-Vorlagen:

- `heroes-ci.yml`: durch Branch-Strategie gerenderte CI.
- `heroes-configure.yml`: Roster-Labels und optionales initiales Project-Schema.
- `heroes-release-label.yml`: read-only Label-/Versions-Gate.
- `heroes-update-badges.yml`: einzelner README-Markerblock, Bot-/Skip-/Stale-Schutz.
- `heroes-sync-project-board.yml`: optional, nach vollständigem Opt-in. Einziger automatischer Board-Write bei einem gemergten Pull Request in einen Deployment-Branch: Jedes Issue mit schließender Referenz (`Closes`/`Fixes`/`Resolves #n`) wechselt von `In Progress` nach `In Review`. Andere Status, Labels und nicht gemergte Pull Requests bleiben unberührt; `workflow_dispatch` bewertet einen gemergten Pull Request erneut und ist standardmäßig Dry-run. Schreibfähiger `project`-Zugriff wird vor dem ersten Write geprüft.

Alle Vorlagen laufen auf `ubuntu-latest` mit Minimalpermissions. Owner,
Repository, Project, Runner, Status, Branches, Badge-Quellen und Release-Linie
sind keine Defaults.

## README-Badges

`update-badges.mjs --check` meldet Drift ohne Write. Der Generator ersetzt nur
einen eindeutigen Markerblock und lässt alles außerhalb bytegenau. Gleiches
Ergebnis erzeugt weder Write noch Commit noch Push.

## Version und Release-Label

`versionbump` akzeptiert nur striktes `X.Y.Z`, ändert konfigurierte
Package-Dateien, aber commitet, pusht oder deployed nicht. Das Release-Gate ist
read-only und verlangt genau ein positives oder negatives konfiguriertes Label.

## ReqEng und Ralph

Manuelles ReqEng erstellt keinen Issue-Kommentar. Der Ralph-Modus verwendet
genau einen Block zwischen `<!-- squad:reqeng-questions -->` und
`<!-- /squad:reqeng-questions -->`, wartet mit offenen Blocking-Fragen und
wertet gesammelte Antworten nur gegen aktuell angezeigte Optionen aus.

## Flows starten

```bash
npm run start-reqeng IS329
npm run start-work IS329
npm run start-review IS329     # sucht den offenen PR, der Issue 329 schließt
npm run start-review PR412     # Alternative: kein oder mehrere PRs bzw. keine Closing-Reference
```

Die Referenz ist positional: `IS329`, `IS_329` oder nur `329` (Issue) ist die Hauptform für alle drei Flows; `start-review IS329` sucht den offenen Pull Request, der das Issue per Closing-Reference (`Closes #329`) schließt. `PR412` / `PR_412` (Pull Request) gibt es nur für Review, als Alternative, wenn es keinen oder mehrere solche PRs gibt oder keine Closing-Reference existiert. `--issue N` und `--pr N` bleiben als Alternative; unbekannte, doppelte oder widersprüchliche Referenzen werden abgelehnt. `npm` verschluckt Flags, deshalb nach `--` angeben: `npm run start-work -- --model gpt-6.1-terra IS329`. `npm run start-work -- --help` zeigt alle Optionen.
