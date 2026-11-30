---
name: tmux-session-management
description: Wie Heroes-Flows tmux-Sessions und Worktrees benennen und nutzen, damit Session, Issue und Worktree immer zusammenpassen.
---

# tmux-Session-Verwaltung

## Benennung

- Issue-Flows (`start-reqeng`, `start-work`): Session `IS<n>`, Worktree `<repo>_IS_<n>` neben dem Haupt-Checkout.
- Review-Flow (`start-review`): Session `PR<n>`, Worktree `<repo>_PR_<n>`.
- Eine Session pro Issue oder PR. Der Session-Name ist die Quelle der Nummer, wenn ein Prompt keine ID bekommt.

## Regeln

1. Lies die Nummer mit `tmux display-message -p '#S'` und prüfe, ob sie zum Issue im Branch-Namen `squad/<n>-<slug>` und zum Worktree-Pfad passt.
2. Passen Session, Branch und Worktree nicht zusammen, stoppe und sage es dem Nutzer; nicht raten.
3. Eine vorhandene Session gleichen Namens wird nie ersetzt: mit `tmux attach -t IS<n>` anhängen oder den Flow mit `--notmux` starten.
4. Nie im Haupt-Checkout arbeiten; den richtigen Ordner mit `git worktree list` finden.
5. Eine laufende Session darf bleiben; beende sie erst, wenn der PR gemergt und der Worktree entfernt ist.
