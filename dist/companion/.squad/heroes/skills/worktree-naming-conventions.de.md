---
name: worktree-naming-conventions
description: Benennung von Issue-Branches, Worktrees und Slugs in Heroes (squad/<n>-<slug>, <repo>_IS_<n>).
---

# Worktree- und Branch-Benennung

| Gegenstand | Form | Beispiel |
| --- | --- | --- |
| Issue-Branch | `squad/<issue>-<slug>` | `squad/329-add-export` |
| Issue-Worktree | `<repo>_IS_<issue>` neben dem Haupt-Checkout | `app_IS_329` |
| Review-Worktree | `<repo>_PR_<pr>` | `app_PR_12` |
| tmux-Session | `IS<issue>` / `PR<pr>` | `IS329` |

## Slug-Regeln

- Lower-kebab-case, nur ASCII, höchstens 48 Zeichen, mindestens ein Buchstabe oder eine Ziffer.
- Quelle in dieser Reihenfolge: `--slug`, das Issue-Feld `Branch-Slug (EN): <slug>`, ein Vorschlag aus dem Titel.
- Generische Slugs wie `fix`, `update` oder `changes` werden abgelehnt.
- Der Slug steht fest, sobald der Branch existiert; spätere Flows nutzen den verknüpften Branch weiter.

## Regeln

- Der Branch wird mit `gh issue develop` angelegt und verknüpft; keine ähnlichen Branches von Hand anlegen.
- Die Flows erzwingen, resetten oder lösen Worktrees nie. Ist der kanonische Pfad belegt, löse das manuell.
- Der Haupt-Checkout bleibt auf dem Integrations-Branch und wird nicht für Issue-Arbeit genutzt.
