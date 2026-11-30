# Automated test plan: `npm run e2e`

`scripts/e2e-snake.mjs` plays the same scenario as the [manual test plan](testplan-snake-manual.md) against GitHub: private test repo, Squad, Heroes installer, Project, issue according to [testplan-snake-issue.md](testplan-snake-issue.md), flows, PR, merge, sync, and status checks. Chapters, steps, and expectations follow the same order as there; each step names the script phase (`--only PHASE`). The script does not run in `npm run check` or CI; its output is German. Logs: `./e2e-logs/`, working directory: `./e2e-work/`.

## Invocation and switches

```bash
npm run e2e -- --preflight-only        # first: only check the prerequisites
npm run e2e -- --stage stubs           # flows with a deterministic Copilot substitute (default)
npm run e2e -- --stage real            # real model mai-code-2
```

| Switch | Effect |
| --- | --- |
| `--stage stubs\|real\|all` | stubs (default), real model, or both one after another |
| `--preflight-only` | only check the prerequisites, create nothing |
| `--keep` | keep the repo, Project, and working directory |
| `--resume NAME`, `--only PHASE` | resume a run or run a single phase (`--only` needs `--resume`) |
| `--account NAME`, `--switch-account` | expected gh account (default `Frickeldave`); run the switch with `gh auth switch -u` yourself |
| `--language de\|en` | language of the Companion and the issue template (default `de`) |
| `--reviewer-account NAME` | second account for review and approve (without it: comment review and a manual merge step) |
| `--admin` | merge with `gh pr merge --admin` |
| `--yes-manual` | accept manual steps and questions (runs without a TTY) |
| `--timeout-minutes N` | time limit per model phase in stage `real` (default 20) |
| `--name NAME` | repo name |

Phases in this order: repo, squad, plugin, companion, push, project-manual, issue, reqeng, approve, work, pr, review, merge, sync, statuses, verify. A table (phase, status, duration) closes the run. Exit code: 0 ok, 1 phase failed, 2 prerequisite red, 64 usage error.

## Prerequisites

Preflight (`--preflight-only`): Node ≥ 20, git, gh, Squad CLI ≥ 2.0.0, optional tmux; the active gh account with the scopes `repo`, `project`, `workflow`, `delete_repo` (missing: `gh auth refresh -h github.com -s <scopes>`); stage `real` needs the Copilot CLI and the model `mai-code-2`. All findings are in one report; while anything is red, nothing is created (exit 2).

## Repository and Squad

Phase `repo`: create and clone a private test repo, set the active account's token as the secret `HEROES_PROJECT_TOKEN` after a question, create the labels `squad`, `squad:<member>`, and `go:yes`. Phase `squad`: `squad init`, `squad upgrade`. Expected: repo exists, Squad marker ≥ 2.0.0.

## Install plugin and Companion

Phase `plugin`: `squad plugin validate`, `dry-run`, `install`, `enable`, `verify`. Phase `companion`: fully automatic installer with `--project-type 001`, `--board-sync --create-project`, `--conflict-policy merge --yes`; phase `push`: commit and push to `main`. Expected: Companion files and Project exist, repository variable `HEROES_BOARD_SYNC=enabled` is set.

## Project and board sync

Phase `project-manual`: the script pauses and explains the manual steps (disable the six built-in workflows, "Item added to project" to Set Status → Backlog, hide the `Done`/`Cancelled` columns); without a TTY it needs `--yes-manual`. Expected: the steps are confirmed.

## Create the Snake issue

Phase `issue`: create the issue from `docs/de/testplan-snake-issue.md` with the labels `squad` and `squad:<member>` and the assignee `@me`, and add it to the Project. Expected: board status `Backlog` (if it is not set, the script sets it via API as a fallback).

## Run the flows

- Phase `reqeng`: set status `Needs Research`, `start-reqeng IS<n>`; expected: status stays `Needs Research`.
- Phase `approve`: set the label `go:yes` and status `Ready to Implement` (the human step); expected: status `Ready to Implement`.
- Phase `work`: `start-work IS<n>` (stage `stubs` with the deterministic substitute, `real` with `mai-code-2`); expected: status `In Progress`, open draft PR, Snake files in the worktree, `npm test` green.
- Phase `pr`: `gh pr ready`, `gh pr checks --watch`; expected: checks green.
- Phase `review`: with `--reviewer-account` invitation, reviewer request, `start-review IS<n>`, and approve; without an account a comment review, and `start-review` is skipped (message).
- Phase `merge`: `gh pr merge --squash` (`--admin`), otherwise a manual merge after a pause; expected: PR `MERGED`.

## Board status and sync

Phase `sync`: waits for the run of `heroes-sync-project-board.yml` and watches it (`gh run watch`); expected: status `In Review`. If the run fails, the script offers to continue manually after a question. Phase `statuses`: sets `Blocked`, `Cancelled`, `Done` one after another and checks each via GraphQL.

## Verify Snake

Phase `verify`: update `main`, check `src/snake.mjs` and `src/snake.test.mjs`, `npm ci`, `npm test`, PR `MERGED`, status `Done`. Expected: everything green; the browser check of the manual plan does not apply.

## Cleanup

Repo, Project, working directory, worktrees, and tmux sessions of this run are deleted at the end, also after an abort or failure (except with `--keep`, where the script prints the delete commands).

## Comparison

| Step | manual | automated (`npm run e2e`) |
| --- | --- | --- |
| Prerequisites | `gh auth status`, `squad --version`, `npm run check` | preflight (`--preflight-only`) |
| Repository, secret, labels | `gh repo create`, `gh secret set` | phase `repo` |
| Squad | `squad init`, `squad upgrade` | phase `squad` |
| Plugin | `squad plugin validate` … `verify` | phase `plugin` |
| Companion | `install --…` | phases `companion`, `push` |
| Project settings | Settings > Workflows (clicks) | phase `project-manual` (instructions, pause; `--yes-manual`) |
| Issue | `gh issue create`, `gh project item-add` | phase `issue` |
| ReqEng | `start-reqeng IS<n>` | phase `reqeng` |
| Approval `go:yes`, Ready to Implement | human | phase `approve` |
| Work and draft PR | `start-work IS<n>` | phase `work` |
| PR ready, checks | `gh pr ready`, `gh pr checks --watch` | phase `pr` |
| Review | `start-review IS<n>` as the second account | phase `review` (`--reviewer-account`, otherwise a comment; calls `start-review IS<n>`) |
| Merge | `gh pr merge --squash` | phase `merge` (`--admin`) |
| Sync to `In Review` | `gh run list`, check the board | phase `sync` |
| Blocked, Cancelled, Done | human in the board | phase `statuses` |
| Verify Snake | `npm test`, browser | phase `verify` (tests, no browser) |
| Cleanup | `gh repo delete` etc. | automatic at the end (unless `--keep`) |
