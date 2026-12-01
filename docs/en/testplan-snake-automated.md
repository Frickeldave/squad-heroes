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
| `--interactive` | interactive mode: the human performs the board transitions and the three flows, the script pauses and verifies ([section](#interactive-mode---interactive); needs a TTY, not with `--yes-manual`) |
| `--yes-manual` | accept manual steps and questions (runs without a TTY) |
| `--timeout-minutes N` | time limit per model phase in stage `real` (default 20) |
| `--name NAME` | repo name |

Phases in this order: repo, squad, plugin, companion, push, project-manual, issue, reqeng, approve, work, pr, review, merge, sync, statuses, verify. A table (phase, status, duration) closes the run. Exit code: 0 ok, 1 phase failed, 2 prerequisite red, 64 usage error.

## Interactive mode (`--interactive`)

```bash
npm run e2e -- --interactive --keep --stage real   # or: npm run e2e:interactive -- --keep
```

In interactive mode the human does what a human normally does; the script creates repo, project, and issue, **pauses at each of these points**, and shows an explanation block (what to do, where, command, expected, why, what the script verifies afterwards, links). You confirm with Enter; the script then verifies the result through `gh`/GraphQL. On a mismatch it offers `Enter` (check again), `w` (continue anyway), and `a` (abort). The explanation blocks follow `--language` (de|en); the other messages stay German.

| Phase | Pause (human) | Verified afterwards |
| --- | --- | --- |
| `project-manual` | configure the project workflows | no API check (confirmation) |
| `issue` | only if "Item added to project" does not fire: set status `Backlog` | board status `Backlog` |
| `reqeng` | board `Backlog` → `Needs Research`; then `npm run start-reqeng IS<n>` in the main checkout | status `Needs Research`, worktree `<repo>_IS_<n>`, issue text or comments changed |
| `approve` | set label `go:yes` and move the board to `Ready to Implement` | label and status |
| `work` | `npm run start-work IS<n>`, let Copilot implement, exit | status `In Progress`, open PR `squad/<n>-…`, worktree; afterwards Snake files, `npm test`, and `npm run dev` serves the game page |
| `pr` | set the release label on the PR (`release:no` recommended, or `release:yes`); then mark the PR as "Ready for review" | exactly one release label (`release:yes`/`release:no`), PR is no draft; afterwards the script waits for the run of "Heroes release label" restarted by the label and for all checks |
| `review` | with `--reviewer-account`: accept the invitation, `npm run start-review IS<n>` as the second account (`GH_TOKEN=$(gh auth token -u <reviewer>) …`), approve; without: review comment | collaborator permission, review worktree `<repo>_PR_<n>`, review `APPROVED` or at least one review |
| `merge` | merge the PR (squash) | PR `MERGED` |
| `sync` | only if the sync run fails: move the board to `In Review` | status `In Review` |
| `statuses` | move the board to `Blocked`, `Cancelled`, `Done` in turn | board status each time |

The phases `repo`, `squad`, `plugin`, `companion`, `push`, `verify` and the sync run stay automatic. Prerequisites: a TTY (otherwise exit 64; not needed with `--preflight-only`) and no `--yes-manual`. The command for the three flows is shown in each explanation block; in stage `stubs` it includes the stub environment (`PATH`, `E2E_STUB_*`, `--notmux --noprompt`), in stage `real` it is the plain `npm run start-…` command with the Copilot session. Cleanup is unchanged: at the end, also on abort or Ctrl+C, the test repo is deleted. Therefore the script recommends `--keep` and asks for it at the start (default: no); it then prints the delete commands at the end.

## Prerequisites

Preflight (`--preflight-only`): Node ≥ 20, git, gh, Squad CLI ≥ 2.0.0, optional tmux; the active gh account with the scopes `repo`, `project`, `workflow`, `delete_repo` (missing: `gh auth refresh -h github.com -s <scopes>`); stage `real` needs the Copilot CLI and the model `mai-code-2`. All findings are in one report; while anything is red, nothing is created (exit 2).

## Repository and Squad

Phase `repo`: create and clone a private test repo, set the active account's token as the secret `HEROES_PROJECT_TOKEN` after a question, create the labels `squad`, `squad:<member>`, and `go:yes`. Phase `squad`: `squad init`, `squad upgrade`. Expected: repo exists, Squad marker ≥ 2.0.0.

## Install plugin and Companion

Phase `plugin`: `squad plugin validate`, `dry-run`, `install`, `enable`, `verify`. Phase `companion`: fully automatic installer with `--project-type 001`, `--board-sync --create-project`, `--conflict-policy merge --yes`; phase `push`: check that the installer created `package.json` with `name` and a strict `X.Y.Z` version (no baseline file and no lockfile are added by the script, so the first CI run on `main` also covers the lockfile-less `npm install` path), commit and push to `main`. Expected: Companion files and Project exist, repository variable `HEROES_BOARD_SYNC=enabled` is set.

## Project and board sync

Phase `project-manual`: the script pauses and explains the manual steps (disable the six built-in workflows, "Item added to project" to Set Status → Backlog, hide the `Done`/`Cancelled` columns); without a TTY it needs `--yes-manual`. Expected: the steps are confirmed.

## Create the Snake issue

Phase `issue`: create the issue from `docs/de/testplan-snake-issue.md` with the labels `squad` and `squad:<member>` and the assignee `@me`, and add it to the Project. Expected: board status `Backlog` (if it is not set, the script sets it via API as a fallback).

## Run the flows

- Phase `reqeng`: set status `Needs Research`, `start-reqeng IS<n>`; expected: status stays `Needs Research`.
- Phase `approve`: set the label `go:yes` and status `Ready to Implement` (the human step); expected: status `Ready to Implement`.
- Phase `work`: `start-work IS<n>` (stage `stubs` with the deterministic substitute, `real` with `mai-code-2`); expected: status `In Progress`, open draft PR, Snake files in the worktree, `npm test` green, `npm run dev` starts (in the background on a free port with `PORT` set) and serves `index.html`; the server is stopped afterwards.
- Phase `pr`: the script sets `release:no` (`gh pr edit --add-label`; in interactive mode the human does it), `gh pr ready`, waits for the run of `heroes-release-label.yml` restarted by the label (not for the old failed one), then `gh pr checks --watch`; expected: checks green. The release gate requires exactly one of `release:yes`/`release:no`; `release:no` requires the same `package.json` version as the merge base.
- Phase `review`: with `--reviewer-account` invitation, reviewer request, `start-review IS<n>`, and approve; without an account a comment review, and `start-review` is skipped (message).
- Phase `merge`: `gh pr merge --squash` (`--admin`), otherwise a manual merge after a pause; expected: PR `MERGED`.

## Board status and sync

Phase `sync`: waits for the run of `heroes-sync-project-board.yml` and watches it (`gh run watch`); expected: status `In Review`. If the run fails, the script offers to continue manually after a question. Phase `statuses`: sets `Blocked`, `Cancelled`, `Done` one after another and checks each via GraphQL.

## Verify Snake

Phase `verify`: update `main`, check `src/snake.mjs` and `src/snake.test.mjs`, `npm ci` (`npm install` if the repo has no lockfile), `npm test`, PR `MERGED`, status `Done`, start `npm run dev` on `main` (in the background, free port), fetch `index.html`, stop the server. Expected: everything green; the browser check of the manual plan does not apply. For a kept run (`--keep`) the script finally prints how to play the game: `cd <repo> && npm run dev`, then open `http://localhost:5173` in a browser.

## Cleanup

Repo, Project, working directory, worktrees, and tmux sessions of this run are deleted at the end, also after an abort or failure (except with `--keep`, where the script prints the delete commands).

Resuming a kept run: `npm run e2e -- --resume NAME --stage real --interactive --keep` (NAME is in the log and in `e2e-logs/state-NAME.json`; finished phases are skipped). Project writes (`item-add`, `item-edit`) are retried up to 5 times with backoff on transient GitHub errors ("temporary conflict … Please try again", 5xx, secondary rate limit), and an issue that is already on the Project is not added again. On `--resume` the `issue` phase reuses the stored issue instead of creating a second one.

### Clean up old attempts (`npm run e2e:cleanup`)

Failed attempts, `--keep` runs, and aborted runs leave repos, Projects, working directories, and logs behind. `scripts/e2e-cleanup.mjs` finds them on its own and removes them locally and remotely:

```bash
npm run e2e:cleanup -- --dry-run                     # only list
npm run e2e:cleanup                                  # show the plan, ask [y/N] (default No), then delete
npm run e2e:cleanup -- --yes --older-than 1d         # no prompt, only attempts older than 1 day
npm run e2e:cleanup -- --only squad-heroes-e2e-20261201112732 --switch-account --yes
```

Sources: `e2e-logs/` (log, state, lock), `e2e-work/<name>`, repos and Projects of the E2E account (`Frickeldave`; Project title = repo name), tmux sessions and worktrees located in `e2e-work/<name>`. The repo secret disappears with the repo.

Safety: only names matching **exactly** `squad-heroes-e2e-<YYYYMMDDHHMMSS>` are touched, only on the E2E account, and only private repos; `squad-heroes`, `squad-heroes-snake`, other accounts, or organizations stay untouched. A running attempt (`e2e-logs/lock-NAME.json` with a live process; the E2E script creates the file) is skipped. If the remote traces cannot be listed, nothing is deleted. Single failures do not stop the run; logs and state of an attempt that was not fully removed stay in place.

| Switch | Effect |
| --- | --- |
| `--dry-run` | only list, delete nothing |
| `--yes` | skip the prompt (required without a TTY) |
| `--only NAME` | only this attempt (repeatable or comma-separated) |
| `--older-than DURATION` | only attempts older than `30m`, `12h`, `2d`, `1w` (age from the timestamp in the name) |
| `--local-only`, `--remote-only` | local traces only or remote traces only |
| `--account NAME`, `--switch-account` | E2E account (default `Frickeldave`); run `gh auth switch -u NAME` itself when the active account is wrong and restore the previous account afterwards |

The account needs the scopes `repo`, `project`, and `delete_repo`; if they are missing, the script only prints the command (it never runs `gh auth refresh`) and deletes nothing. Exit code: 0 ok, 1 something remained (repeat the call, the script is idempotent), 2 prerequisite red, 64 usage error.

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
| PR ready, checks | `gh pr edit --add-label release:no`, `gh pr ready`, `gh pr checks --watch` | phase `pr` |
| Review | `start-review IS<n>` as the second account | phase `review` (`--reviewer-account`, otherwise a comment; calls `start-review IS<n>`) |
| Merge | `gh pr merge --squash` | phase `merge` (`--admin`) |
| Sync to `In Review` | `gh run list`, check the board | phase `sync` |
| Blocked, Cancelled, Done | human in the board | phase `statuses` |
| Verify Snake | `npm test`, `npm run dev`, browser | phase `verify` (tests, dev server serves the page; playing in the browser by hand) |
| Cleanup | `gh repo delete` etc. | automatic at the end (unless `--keep`) |
| all human steps (board, flows, review, merge) | by hand | `--interactive`: pauses with explanation and verification |
