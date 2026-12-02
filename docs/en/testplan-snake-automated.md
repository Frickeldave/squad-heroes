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
| `--reviewer-account NAME` | second account for review and approve (without it: the gate refuses the PR author, which is expected; a review comment replaces the approval, plus a manual merge step) |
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
| `project-manual` | switch off the project workflows, check the board view (Labels visible, grouped by Status) | built-ins disabled (error if one is enabled), Labels visible and Status grouping (a pause only if needed) |
| `issue` | only if "Item added to project" does not fire: set status `Backlog` | board status `Backlog` |
| `reqeng` | board `Backlog` → `Needs Research`; then `npm run start-reqeng IS<n>` in the main checkout | status `Needs Research`, worktree `<repo>_IS_<n>`, issue text or comments changed |
| `approve` | only move the board to `Ready to Implement`; the script sets the label `go:yes` in the role of Tony (the Lead), not a human task | label `go:yes` and status `Ready to Implement` (dual approval) |
| `work` | `npm run start-work IS<n>`, let Copilot implement, exit (no `npm install` in the main checkout) | status `In Progress`, open PR `squad/<n>-…`, worktree; afterwards Snake files, `npm test`, and `npm run dev` serves the game page |
| `pr` | set the release label on the PR (`release:no` recommended, or `release:yes`); then mark the PR as "Ready for review" (`gh pr ready` or UI) | exactly one release label (`release:yes`/`release:no`), PR is no draft, issue is `In Progress`; afterwards the script waits for the run of "Heroes release label" restarted by the label and for all checks |
| `review` | precondition: issue `In Progress` and PR not a draft. With `--reviewer-account`: accept the invitation, `npm run start-review IS<n>` as the second account (`GH_TOKEN=$(gh auth token -u <reviewer>) …`), approve. Without: `start-review` as the PR author is refused by the gate (expected, "cannot review their own PR"), then a review comment | collaborator permission, review worktree `<repo>_PR_<n>`, review `APPROVED`; without a reviewer: refusal, no review worktree, at least one review comment; status stays `In Progress` |
| `merge` | merge the PR (squash) | PR `MERGED` |
| `sync` | only if the sync run fails: move the board to `In Review` | status `In Review` (automatic), still `In Review` after 20 s |
| `statuses` | move the board from `In Review` to `Done` (no flow and no workflow writes `Done`) | status `In Review`, then `Done` |

The phases `repo`, `squad`, `plugin`, `companion`, `push`, `verify` and the sync run stay automatic. In `approve` the label `go:yes` stays automatic (Tony); the human only sets the board status. Prerequisites: a TTY (otherwise exit 64; not needed with `--preflight-only`) and no `--yes-manual`. The command for the three flows is shown in each explanation block; in stage `stubs` it includes the stub environment (`PATH`, `E2E_STUB_*`, `--notmux --noprompt`), in stage `real` it is the plain `npm run start-…` command with the Copilot session. Cleanup is unchanged: at the end, also on abort or Ctrl+C, the test repo is deleted. Therefore the script recommends `--keep` and asks for it at the start (default: no); it then prints the delete commands at the end.

## Prerequisites

Preflight (`--preflight-only`): Node ≥ 20, git, gh, Squad CLI ≥ 2.0.0, optional tmux; the active gh account with the scopes `repo`, `project`, `workflow`, `delete_repo` (missing: `gh auth refresh -h github.com -s <scopes>`); stage `real` needs the Copilot CLI and the model `mai-code-2`. All findings are in one report; while anything is red, nothing is created (exit 2).

## Repository and Squad

Phase `repo`: create and clone a private test repo, set the active account's token as the secret `HEROES_PROJECT_TOKEN` after a question, create the labels `squad`, `squad:<member>`, `go:yes`, `go:no`, and `go:needs-research`. Phase `squad`: `squad init`, `squad upgrade`. Expected: repo exists, Squad marker ≥ 2.0.0.

## Install plugin and Companion

Phase `plugin`: `squad plugin validate`, `dry-run`, `install`, `enable`, `verify`. Phase `companion`: fully automatic installer with `--project-type 001`, `--board-sync --create-project`, `--conflict-policy merge --yes`; phase `push`: check that the installer created `package.json` with `name` and a strict `X.Y.Z` version (no baseline file and no lockfile are added by the script, so the first CI run on `main` also covers the lockfile-less `npm install` path), commit and push to `main`. Expected: Companion files and Project exist, repository variable `HEROES_BOARD_SYNC=enabled` is set. Labels: the installer creates the missing Heroes labels itself (`squad`, `squad:<member>`, `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`); the E2E creates **no** label itself but verifies with `gh label list` after the installer (phase `companion`) and after the push (phase `push`) that all of them exist, and that the run of `heroes-configure.yml` on the push succeeded (a missing label or a failed run stops the phase with the list of missing labels).

## Project and board sync

Phase `project-manual`: the script pauses and explains the manual steps (disable the six built-in workflows, "Item added to project" to Set Status → Backlog, hide the `Done`/`Cancelled` columns, Labels visible in the board view); without a TTY it needs `--yes-manual`. Afterwards the script checks via GraphQL that no built-in workflow is still enabled (otherwise an error, also with `--yes-manual`) and that the board view shows the field `Labels` and is grouped by `Status` (the installer sets this via the API; on a mismatch there is a `view-labels` pause). Not checkable via API: the target of "Item added to project" and "Pull request linked to issue".

## Create the Snake issue

Phase `issue`: create the issue from `docs/en/testplan-snake-issue.md`: the text is the markdown the form `standard.yaml` would produce (`### Goal`, `### Technical description`, … in template order, deliberately rough, containing only the minimal contract `npm run dev`/`npm test`; acceptance criteria and open questions stay empty so that Pepper has something to clarify). Labels `squad`, `squad:<member>` and `go:no`, assignee `@me`, add it to the Project. Expected: exactly the go label `go:no`, board status `Backlog` (if it is not set, the script sets it via API as a fallback). The script also creates a probe issue **without** any label and expects `heroes-issue-defaults.yml` to give it `go:no` (it is closed afterwards).

## Run the flows

- Phase `reqeng`: set status `Needs Research`, `start-reqeng IS<n>`; expected: status stays `Needs Research`, the label changes from `go:no` to `go:needs-research` (ReqEng is clarifying). Stage `stubs`: the stand-in for Pepper visibly refines the rough ticket as a comment (acceptance criteria, edge cases, open questions with recommendations); the script checks that it exists.
- Phase `approve`: dual approval. The script sets the label `go:yes` in the role of Tony (the Lead; replaces `go:needs-research`); the human sets the status `Ready to Implement` (in automated mode the script stands in for the human via the API). Expected: label `go:yes` and status `Ready to Implement`; `start-work` only starts with both.
- Phase `work`: `start-work IS<n>` (stage `stubs` with the deterministic substitute, `real` with `mai-code-2`); expected: status `In Progress`, open draft PR, `package.json` with the scripts `dev` and `test` in the worktree (the ticket does not prescribe file names), `npm test` green, `npm run dev` starts (in the background on a free port with `PORT` set) and serves `index.html` with all referenced scripts and styles, and the game is playable (a key press moves the snake, the loop runs); the server is stopped afterwards.
- Phase `pr`: the script sets `release:no` (`gh pr edit --add-label`; in interactive mode the human does it), `gh pr ready`, waits for the run of `heroes-release-label.yml` restarted by the label (not for the old failed one), then `gh pr checks --watch`; expected: checks green. The release gate requires exactly one of `release:yes`/`release:no`; `release:no` requires the same `package.json` version as the merge base.
- Phase `review`: the precondition is checked (issue `In Progress`, PR not a draft). With `--reviewer-account`: invitation, reviewer request, `start-review IS<n>`, and approve (stubs approve themselves, `real` a human or via the API); without an account the gate refuses the PR author (expected and logged), then a comment review replaces the approval. `start-review` writes no status; the status stays `In Progress`.
- Phase `merge`: `gh pr merge --squash` (`--admin`), otherwise a manual merge after a pause; expected: PR `MERGED`. Afterwards the script pulls `main` into the main checkout (`git pull --ff-only origin main`) if it is on `main` without changes to tracked files; otherwise it prints the exact commands (not an error). Background: the flows never update the main checkout; without the pull it lacks the `dev` script (`npm error Missing script: "dev"`).

## Board status and sync

Phase `sync`: waits for the run of `heroes-sync-project-board.yml` and watches it (`gh run watch`); expected: status `In Review` automatically, still `In Review` after 20 s (no built-in workflow overwrites it). If the run fails, the script offers to continue manually after a question. Phase `statuses`: expects `In Review`; a human then sets `Done` (in automated mode via the API as a stand-in) and the script checks it via GraphQL. No flow and no workflow writes `Done` or `Cancelled`.

## Verify Snake

Phase `verify`: fresh clone of `main` (`<workdir>/<name>_verify`), check `package.json` for the scripts `dev` and `test`, `npm ci` (`npm install` if the repo has no lockfile), `npm test`, PR `MERGED`, status `Done`, dev check on the merged `main` (`npm run dev` in the background, free port, page with assets, playability), stop the server. Then the same dev check in the **main checkout** (`<workdir>/<name>`, where the user runs `npm run dev`) after pulling `main`; if the pull is impossible (other branch, changes to tracked files, an untracked file such as a `package-lock.json` from a manual `npm install` in the way) the script prints the exact commands. Expected: everything green; the browser check of the manual plan does not apply. For a kept run (`--keep`) the script finally prints command and URL to play the game: `cd <name> && npm run dev` (main checkout; otherwise `<name>_verify`), then open the printed URL (default `http://localhost:5173`) in a browser.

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
| Approval `go:yes` (Tony), Ready to Implement (human) | label and board | phase `approve` (script sets `go:yes` as Tony, the human the board) |
| Work and draft PR | `start-work IS<n>` | phase `work` |
| PR ready, checks | `gh pr edit --add-label release:no`, `gh pr ready`, `gh pr checks --watch` | phase `pr` |
| Review | `start-review IS<n>` as the second account | phase `review` (precondition In Progress and not a draft; `--reviewer-account`, otherwise the author is refused and a comment replaces it; calls `start-review IS<n>`) |
| Merge | `gh pr merge --squash` | phase `merge` (`--admin`) |
| Sync to `In Review` (automatic) | `gh run list`, check the board | phase `sync` |
| Done | human in the board | phase `statuses` |
| Verify Snake | `npm test`, `npm run dev`, browser | phase `verify` (fresh clone, tests, dev check; playing in the browser by hand) |
| Cleanup | `gh repo delete` etc. | automatic at the end (unless `--keep`) |
| all human steps (board, flows, review, merge) | by hand | `--interactive`: pauses with explanation and verification |
