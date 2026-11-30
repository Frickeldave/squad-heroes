# E2E test (`npm run e2e`)

## Purpose

`scripts/e2e-snake.mjs` plays the [Snake test plan](testplan-snake.md) against GitHub: private test repo, Squad, Heroes installer, Project, issue, flows, PR, merge, sync and status checks. It does not run in `npm run check` or CI. The script output is in German.

## Prerequisites

Node ≥ 20, git, gh, Squad CLI ≥ 2.0.0, optional tmux. The active gh account is `Frickeldave` (or `--account`) with the scopes `repo`, `project`, `delete_repo`, `workflow`. Missing scopes: `gh auth refresh -h github.com -s <scopes>`. Stage `real` needs the Copilot CLI and the model `mai-code-2`.

## Switches

| Switch | Effect |
| --- | --- |
| `--stage stubs\|real\|all` | stubs (default), real model, or both in sequence |
| `--preflight-only` | only check prerequisites, create nothing |
| `--keep` | keep repo, Project and working directory |
| `--resume NAME`, `--only PHASE` | resume a run or run a single phase |
| `--account`, `--switch-account` | expected account; perform the switch itself |
| `--reviewer-account NAME` | second account for review and approve |
| `--admin` | merge with `gh pr merge --admin` |
| `--yes-manual` | accept manual steps and questions (runs without a TTY) |
| `--timeout-minutes N` | time limit per model phase |
| `--name NAME` | repo name |

## Flow

The preflight runs first and shows all findings in one report; nothing is created while any check is red. Phases: repo, squad, plugin, companion, push, project-manual, issue, reqeng, approve, work, pr, review, merge, sync, statuses, verify. After each step the Project status is asserted via GraphQL. A table (phase, status, duration) is printed at the end.

## Manual steps

The script pauses and explains the step: disable the six built-in Project workflows, set "Item added to project" to Status = Backlog, and, if needed, review and merge by a human. Without a TTY every question needs `--yes-manual`.

## Cleanup, logs, exit codes

Repo, Project, working directory, worktrees and tmux sessions are deleted at the end, also on abort or error (unless `--keep`). Logs: `./e2e-logs/`. Exit code: 0 ok, 1 phase failed, 2 prerequisite red, 64 usage error.
