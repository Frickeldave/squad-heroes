---
name: tmux-session-management
description: How Heroes flows name and use tmux sessions and worktrees so that session, issue and worktree always match.
---

# tmux session management

## Naming

- Issue flows (`start-reqeng`, `start-work`): session `IS<n>`, worktree `<repo>_IS_<n>` next to the main checkout.
- Review flow (`start-review`): session `PR<n>`, worktree `<repo>_PR_<n>`.
- One session per issue or PR. The session name is the source of the number when a prompt gets no id.

## Rules

1. Read the number with `tmux display-message -p '#S'` and check that it matches the issue in the branch name `squad/<n>-<slug>` and the worktree path.
2. If session, branch and worktree do not match, stop and tell the user; do not guess.
3. An existing session of the same name is never replaced: attach with `tmux attach -t IS<n>` or start the flow with `--notmux`.
4. Never work in the main checkout; use `git worktree list` to find the right directory.
5. Leaving a session running is fine; kill it only after the PR is merged and the worktree is removed.
