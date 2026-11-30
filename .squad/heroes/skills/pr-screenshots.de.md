---
name: pr-screenshots
description: Vorher-/Nachher-Screenshots für sichtbare Änderungen an einen Pull Request hängen, ohne Bilddateien ins Repository zu committen.
---

# PR-Screenshots

Für jeden Pull Request mit sichtbarer Änderung (UI, erzeugte Dokumente, Terminal-Ausgabe).

## Schritte

1. Erstelle ein „Vorher“- und ein „Nachher“-Bild derselben Ansicht; auf den relevanten Bereich zuschneiden; keine persönlichen oder geheimen Daten.
2. Committe die Bilder nicht ins Repository. Lade sie als PR-Anhang hoch (per Drag and Drop in Beschreibung
   oder Kommentar) oder mit dem Skill `github-pr-media`, falls vorhanden.
3. Binde sie im Abschnitt `Screenshots` des PR-Templates ein, je mit einer einzeiligen Bildunterschrift.
4. Bei nicht sichtbaren Änderungen schreibe „nicht zutreffend“ mit Begründung (zum Beispiel „keine UI-Änderung“).

## Regeln

- Prüfe jedes Bild vor dem Upload auf Tokens, E-Mail-Adressen, Kundendaten und interne URLs.
- Aktualisiere die Bilder, wenn sich das sichtbare Verhalten im Review ändert.
