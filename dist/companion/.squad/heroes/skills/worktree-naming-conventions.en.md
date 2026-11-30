---
name: worktree-naming-conventions
description: Naming of issue branches, worktrees and slugs in Heroes (squad/<n>-<slug>, <repo>_IS_<n>).
---

# Worktree and branch naming

| Item | Form | Example |
| --- | --- | --- |
| Issue branch | `squad/<issue>-<slug>` | `squad/329-add-export` |
| Issue worktree | `<repo>_IS_<issue>` beside the main checkout | `app_IS_329` |
| Review worktree | `<repo>_PR_<pr>` | `app_PR_12` |
| tmux session | `IS<issue>` / `PR<pr>` | `IS329` |

## Slug rules

- Lower-kebab-case, ASCII only, at most 48 characters, at least one letter or digit.
- Source in this order: `--slug`, the issue field `Branch-Slug (EN): <slug>`, a proposal from the title.
- Generic slugs such as `fix`, `update` or `changes` are refused.
- The slug is fixed once the branch exists; later flows reuse the linked branch.

## Rules

- The branch is created and linked with `gh issue develop`; never create look-alike branches by hand.
- Worktrees are never forced, reset or detached by the flows. If the canonical path is occupied, resolve it manually.
- The main checkout stays on the integration branch and is not used for issue work.
