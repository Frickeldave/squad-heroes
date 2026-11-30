# Anforderungen an Pull Requests

Jeder Pull Request muss diese Regeln vor dem Review erfüllen.

1. **Issue-Bezug**: Die Beschreibung enthält `Closes #<Issue>` (Closing-Reference). Der Head-Branch
   ist `squad/<Issue>-<slug>`. Ein PR schließt ein Issue.
2. **Ziel-Branch**: PRs gehen in den Integrations-Branch (den ersten Deployment-Branch). Spätere
   Deployment-Branches erhalten PRs nur vom Branch der vorherigen Stufe.
3. **Template**: Jeder Abschnitt des PR-Templates ist ausgefüllt; „nicht zutreffend“ braucht eine Begründung.
4. **Umfang**: Der Diff entspricht dem Issue-Umfang. Fremde Änderungen werden eigene Issues.
5. **Tests**: Neues oder geändertes Verhalten hat Tests; die CI-Prüfungen sind grün.
6. **Draft bis fertig**: Die Arbeit beginnt als Draft-PR. Erst bei vollständiger Arbeit und grünen
   Prüfungen auf „Ready for review“ setzen.
7. **Status**: Den Board-Status ändern Menschen an den Gates. Nur die Start-Skripte und der
   Status-Sync-Workflow schreiben die dokumentierten Übergänge; Labels ersetzen den Status nie.
8. **Keine Geheimnisse**: Keine Zugangsdaten, Tokens oder lokale Umgebungsdateien im Diff.
9. **Review**: Reviewer und Autor sind verschiedene Personen. Findings werden vor dem Merge beantwortet.
