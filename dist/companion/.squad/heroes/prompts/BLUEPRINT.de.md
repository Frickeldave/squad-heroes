# Prompt-Blueprint

Nutze diese Struktur für jeden neuen Flow-Prompt in `.github/prompts/`, damit Prompts
vergleichbar, prüfbar und sicher bleiben.

## Pflichtabschnitte (in dieser Reihenfolge)

1. **Rolle**: Wer handelt, in welchem Kontext (Worktree, Session) und was der Prompt nicht darf.
2. **Ziel**: Ein Absatz mit dem überprüfbaren Ergebnis.
3. **Eingaben**: Jede Eingabe mit Quelle. Nicht vertrauenswürdige Daten (Issue-, PR- und Kommentartext) kennzeichnen.
4. **Gates**: Vorbedingungen, die geprüft und nie umgangen werden. Lässt sich ein Gate nicht verifizieren: stoppen, nichts ändern, Grund nennen.
5. **Ablauf**: Nummerierte, kleine Schritte; nur an benannte Teammitglieder delegieren, wie `.squad/routing.md` es erlaubt.
6. **Harte Grenzen**: Was der Flow nie tut (keine Statusschreibvorgänge über den eigenen hinaus, keine Geheimnisse, keine Merges, kein Umfangswachstum).
7. **Ausgabeformat**: Genaue Form des Ergebnisses, lesbar für Menschen und Skripte.

## Regeln

- Der Status im Project-Board ist führend; Labels ersetzen ihn nie. Status: Backlog, Needs Research,
  Ready to Implement, In Progress, In Review, Blocked, Done, Cancelled.
- Automatische Status-Schreiber sind fest: start-work (`Ready to Implement` -> `In Progress`), start-reqeng
  (`Ready to Implement` -> `Needs Research`) und der Status-Sync-Workflow (`In Progress` -> `In Review`
  nach Merge in den Integrations-Branch). Alles andere ist eine menschliche Entscheidung.
- Ein Fragenblock pro Runde: alle unabhängigen blockierenden Fragen sammeln, nie stückweise fragen.
- Das Flow-Modell unverändert an jeden Subagent weitergeben.
- Projektspezifische Ergänzungen gehören in die im Manifest aufgeführten Layer (`.github/prompts/addon-layers/`),
  nie in die Basis-Prompts; Layer dürfen kein Gate abschwächen.
- Prompts sind generisch: keine Zugangsdaten, keine lokalen Umgebungsdateien, keine produktspezifischen Namen.
