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
| `--account NAME`, `--switch-account` | expected gh account (without the switch: environment variable `HEROES_E2E_ACCOUNT`; if both are missing, the script stops with exit code 64, there is no built-in default); with `--switch-account` the script runs `gh auth switch -u NAME` itself when the active account is wrong (without it: a question on a TTY, otherwise the preflight is red) |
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
| `reqeng` | board `Backlog` → `Needs Research`; then the script checks the cosmetic label sync (it touches the issue like a real user would – a short comment made with the E2E account's token starts the `issue_comment` trigger of `heroes-go-label-sync.yml`; a card move alone creates no event – and falls back to `workflow_dispatch` if no run appears within 60 seconds; the log names the path that worked, and waits for `go:needs-research`; optionally, after a `[j/N]` question, also the reverse path `Needs Research` → `Backlog` → `go:no` and back as two more board moves); then `npm run start-reqeng IS<n>` in the main checkout | label `go:needs-research` from the sync (before `start-reqeng`), status `Needs Research`, worktree `<repo>_IS_<n>`, issue text or comments changed |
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

Phase `repo`: create and clone a private test repo and put the Copilot stubs into the work directory (the labels come from the installer, the secret is set in phase `push`). Phase `squad`: `squad init`, `squad upgrade`. Expected: repo exists, Squad marker ≥ 2.0.0.

## Install plugin and Companion

Phase `plugin`: `squad plugin validate`, `dry-run`, `install`, `enable`, `verify`. Phase `companion`: fully automatic installer with `--project-type 001`, `--board-sync --create-project`, `--conflict-policy merge --yes`; phase `push`: check that the installer created `package.json` with `name` and a strict `X.Y.Z` version (no baseline file and no lockfile are added by the script, so the first CI run on `main` also covers the lockfile-less `npm install` path), commit and push to `main`, then (after a question) set the active account's token as the repository secret `HEROES_PROJECT_TOKEN`. Expected: companion files (including `heroes-go-label-sync.yml` and `scripts/sync-go-labels.mjs`) and Project exist, repository variable `HEROES_BOARD_SYNC=enabled` is set. Labels: the installer creates the missing Heroes labels itself (`squad`, `squad:<member>`, `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`); the E2E creates **no** label itself but verifies with `gh label list` after the installer (phase `companion`) and after the push (phase `push`) that all of them exist, and that the run of `heroes-configure.yml` on the push succeeded (a missing label or a failed run stops the phase with the list of missing labels).

## Project and board sync

Phase `project-manual`: the script pauses and explains the manual steps (disable the six built-in workflows, "Item added to project" to Set Status → Backlog, hide the `Done`/`Cancelled` columns, Labels visible in the board view); without a TTY it needs `--yes-manual`. Afterwards the script checks via GraphQL that no built-in workflow is still enabled (otherwise an error, also with `--yes-manual`) and that the board view shows the field `Labels` and is grouped by `Status` (the installer sets this via the API; on a mismatch there is a `view-labels` pause). Not checkable via API: the target of "Item added to project" and "Pull request linked to issue".

## Create the Snake issue

Phase `issue`: create the issue from `docs/en/testplan-snake-issue.md`: the text is the markdown the form `standard.yaml` would produce (`### Goal`, `### Technical description`, … in template order, deliberately rough, containing only the minimal contract `npm run dev`/`npm test`; acceptance criteria and open questions stay empty so that Pepper has something to clarify). Labels `squad`, `squad:<member>` and `go:no`, assignee `@me`, add it to the Project. Expected: exactly the go label `go:no`, board status `Backlog` (if it is not set, the script sets it via API as a fallback). The script also creates a probe issue **without** any label and expects the `defaults` job of `heroes-label-enforce.yml` to give it `go:no` (it is closed afterwards).

## Run the flows

- Phase `reqeng`: set status `Needs Research`. **Cosmetic label sync:** the script touches the issue itself with a short comment (the E2E account's token starts the `issue_comment` trigger of `heroes-go-label-sync.yml` for this issue; GitHub has no trigger for board changes and a card move alone creates no event; comments made with the repository `GITHUB_TOKEN` would not start workflows) and falls back to `gh workflow run … -f issue=<n>` (`workflow_dispatch`) if no run appears within 60 seconds; it logs which path worked, waits for the fresh run and polls the labels (timeout 5 minutes; failure patterns: run red, dispatch impossible, `go:yes` on the issue) and expects exactly `go:needs-research`. The reverse path follows automatically (`Backlog` → `go:no`, then `Needs Research` → `go:needs-research` again); interactively it is optional (question). `go:no`/`go:needs-research` have no effect; the check relies on the labels, not on a gate. The label check only applies while the board status really matches the label (`Backlog` ↔ `go:no`, `Needs Research` ↔ `go:needs-research`): if the board check was skipped with `w` or the card stands elsewhere, the script reports "board status is not … → label check skipped (not meaningful)", counts it as skipped (phase `ok (übersp.)`) and not as a failure. Then `start-reqeng IS<n>`; expected: status stays `Needs Research`, the label is exactly `go:needs-research` (ReqEng is clarifying; replaces `go:no`) **or** exactly `go:yes` (Tony finished the requirements in the session, as step 5 of the `start-reqeng` prompt provides; neither the sync nor the script ever touches `go:yes`); anything else (`go:no`, both labels, none) is a failure. Stage `stubs`: the stand-in for Pepper visibly refines the rough ticket as a comment (acceptance criteria, edge cases, open questions with recommendations); the script checks that it exists.
- Phase `approve`: dual approval. The script sets the label `go:yes` in the role of Tony (the Lead) in **one** `gh issue edit` together with removing `go:no`/`go:needs-research` (separate calls could be disturbed by the label sync in between); if `go:yes` is already set (Tony set it in the `reqeng` session), the script leaves the label alone (idempotent) and only the status is missing; the human sets the status `Ready to Implement` (in automated mode the script stands in for the human via the API). Expected: label `go:yes` and status `Ready to Implement`; `start-work` only starts with both.
- Phase `work`: `start-work IS<n>` (stage `stubs` with the deterministic substitute, `real` with `mai-code-2`); expected: status `In Progress`, open draft PR, `package.json` with the scripts `dev` and `test` in the worktree (the ticket does not prescribe file names), `npm test` green, `npm run dev` starts (in the background on a free port with `PORT` set) and serves `index.html` with all referenced scripts and styles, and the game is playable (a key press moves the snake, the loop runs); the server is stopped afterwards.
- Phase `pr`: the script sets `release:no` (`gh pr edit --add-label`; in interactive mode the human does it), `gh pr ready`, waits for the run of `heroes-release-label.yml` restarted by the label (not for the old failed one), then `gh pr checks --watch`; expected: checks green. The release gate requires exactly one of `release:yes`/`release:no`; `release:no` requires the same `package.json` version as the merge base.
- Phase `review`: the precondition is checked (issue `In Progress`, PR not a draft). With `--reviewer-account`: invitation, reviewer request, `start-review IS<n>`, and approve (stubs approve themselves, `real` a human or via the API); without an account the gate refuses the PR author (expected and logged), then a comment review replaces the approval. `start-review` writes no status; the status stays `In Progress`.
- Phase `merge`: `gh pr merge --squash` (`--admin`), otherwise a manual merge after a pause; expected: PR `MERGED`. Afterwards the script pulls `main` into the main checkout (`git pull --ff-only origin main`) if it is on `main` without changes to tracked files; otherwise it prints the exact commands (not an error). Background: the flows never update the main checkout; without the pull it lacks the `dev` script (`npm error Missing script: "dev"`).

## Board status and sync

Phase `sync`: waits for the run of `heroes-sync-project-board.yml` and watches it (`gh run watch`); expected: status `In Review` automatically, still `In Review` after 20 s (no built-in workflow overwrites it). If the run fails, the script offers to continue manually after a question. Phase `statuses`: expects `In Review`; a human then sets `Done` (in automated mode via the API as a stand-in) and the script checks it via GraphQL. No flow and no workflow writes `Done` or `Cancelled`.

## Verify Snake

Phase `verify`: fresh clone of `main` (`<workdir>/<name>_verify`), check `package.json` for the scripts `dev` and `test`, `npm ci` (`npm install` if the repo has no lockfile), `npm test`, PR `MERGED`, status `Done`, dev check on the merged `main` (`npm run dev` in the background, free port, page with assets, playability), stop the server. Then the same dev check in the **main checkout** (`<workdir>/<name>`, where the user runs `npm run dev`) after pulling `main`; if the pull is impossible (other branch, changes to tracked files, an untracked file such as a `package-lock.json` from a manual `npm install` in the way) the script prints the exact commands. Expected: everything green; the browser check of the manual plan does not apply. For a kept run (`--keep`) the script finally prints command and URL to play the game: `cd <name> && npm run dev` (main checkout; otherwise `<name>_verify`), then open the printed URL (default `http://localhost:5173`) in a browser.

## Real interactive test with Copilot (step by step)

Goal: run the whole scenario against GitHub with the **real Copilot CLI**, with the human performing all board transitions and the three flows. All switches below are in the parser (`parseArgs` in `scripts/e2e-helpers.mjs`) and in `npm run e2e -- --help`.

**1. Prerequisites (once)**

- Work in the product repo: `cd /path/to/squad-heroes`. Node ≥ 20, git, gh, `squad --version` ≥ 2.0.0; tmux is optional (if installed, a flow starts a tmux session `IS<n>`; use `npm run start-… -- --notmux IS<n>` to run in the foreground).
- gh accounts: the E2E account (`--account` or permanently `export HEROES_E2E_ACCOUNT=<e2e-account>`, e.g. in your shell profile) creates repo and Project and needs the scopes `repo`, `project`, `workflow`, `delete_repo` (if missing run `gh auth refresh -h github.com -s <scopes>` yourself; the script never does). For review and approve a **second** account (`--reviewer-account`, e.g. `<reviewer-account>`); it must be logged in to gh (`gh auth status`) because the script uses `gh auth token -u <account>`, and it must accept the invitation to the test repo.
- Copilot CLI: `copilot --version` must work and be signed in (Copilot licence of the account; the reviewer account needs one too because `start-review` runs with its token). In stage `real` the preflight checks that `copilot` exists, **not** that the models are available. The installer writes into `.squad/heroes.json`: ReqEng `mai-code-2`, Work `claude-sonnet-5.5`, Review `gpt-6.1-terra`; the human starts the flows without `--model`, so these values apply. If one is unavailable, start the flow yourself with `npm run start-<flow> -- --model <ID> IS<n>` (flags need `--`).
- A real terminal (TTY) with room for two windows: one for the script, one for the flows in the main checkout of the test repo.

**2. Preflight (creates nothing)**

```bash
npm run e2e -- --preflight-only --stage real --account <e2e-account> --reviewer-account <reviewer-account>
```

Everything must be green (exit 0; red = exit 2). Warnings (e.g. tmux) are fine.

**3. Start the run**

```bash
npm run e2e -- --stage real --interactive --keep --account <e2e-account> --switch-account --reviewer-account <reviewer-account> --language en
```

`--interactive` is also available as `npm run e2e:interactive -- …`. `--keep` is mandatory for anything that means "resume": without `--keep` the script deletes the test repo at the end **even after an error or Ctrl+C** (it asks at the start; set it right away). `--switch-account` switches the active gh account itself (`gh auth switch -u <e2e-account>`); without it the script asks. `--yes-manual` is not allowed in interactive mode. The per-phase time limit (`--timeout-minutes`, default 20) only applies to the automated run, not to flows you start yourself. In phase `push` the script asks `[j/N]` (`j` = yes) whether the account's gh token may be set as repository secret `HEROES_PROJECT_TOKEN` in the (private, later deleted) test repo: answer `j`, otherwise the sync workflow and the label sync cannot read the Project. The script's own messages stay German; the explanation blocks follow `--language`.

**4. Sequence, human steps in order** (each pause shows what, where, command, expected, why and links; after `Enter` the script verifies the result)

1. `project-manual`: open the Project in the browser (link in the explanation block), Settings → Workflows: switch off the six built-in workflows, set "Item added to project" to Status → `Backlog`, hide the columns `Done`/`Cancelled`, show labels in the board view.
2. `issue`: automatic (pause only if `Backlog` was not set by itself).
3. `reqeng`: drag the card `Backlog` → `Needs Research`, Enter. The script touches the issue (short comment; a card move alone triggers nothing, the comment starts the `issue_comment` trigger of `heroes-go-label-sync.yml`) or, if no run appears within 60 seconds, starts the sync via `workflow_dispatch`, and waits up to 5 minutes for `go:needs-research`. Optional `[j/N]`: check the reverse path (`Needs Research` → `Backlog` → `go:no`, then back to `Needs Research`). Then in the main checkout (`e2e-work/<name>/<name>`, second window): `npm run start-reqeng IS<n>`; answer the Copilot session (Pepper), end with `/exit`, Enter.
4. `approve`: the script sets `go:yes` (role Tony) unless Tony already set it in the `reqeng` session; you only set the card to `Ready to Implement`.
5. `work`: `npm run start-work IS<n>`; Copilot implements Snake and opens the draft PR; end it, Enter (no `npm install` in the main checkout). The script then checks files, `npm test` and `npm run dev`.

Stage `real`: the flows launch Copilot with `COPILOT_ALLOW_ALL=true`; no folder-trust prompt appears in the new worktree and no confirmation is needed (not even for Ralph). The pause texts carry a security note (the worktree is trusted for this session, loads hooks/MCP/skills, no global configuration change); see [Installation](installation.md#copilot-folder-trust-worktrees). In the automated `real` run without `--interactive` the flows run over pipes (no TTY); whether Copilot works interactively there has not been verified live (timeout and the stub fallback question catch it).
6. `pr`: set exactly one release label on the PR (`release:no`), mark the PR "Ready for review"; the script waits for "Heroes release label" and the checks.
7. `review`: the reviewer account accepts the invitation (`https://github.com/<account>/<name>/invitations`); then `GH_TOKEN=$(gh auth token -u <reviewer-account>) npm run start-review IS<n>`; then approve the PR as the reviewer (UI or `gh pr review <n> --approve` with the reviewer token).
8. `merge`: squash-merge the PR (UI or `gh pr merge <n> --squash`, with `--admin` under branch protection).
9. `sync`: automatic (waits for `heroes-sync-project-board.yml`, status `In Review`).
10. `statuses`: set the card to `Done`. `verify`: automatic (fresh clone, tests, dev check); at the end the script prints the command to play (`cd <name> && npm run dev`).

At every pause: `Enter` = check again, `w` = continue anyway (only after a failed check), `a` = abort.

**5. Duration, cost, risks** (estimates, not measured)

- Duration: roughly 1.5–3 hours depending on the model, including waits (the three Copilot sessions and the CI runs dominate); the label-sync step costs one to two minutes per board move.
- Cost: Copilot requests of the three sessions (ReqEng, Work, Review) according to the account's plan, plus a few Actions minutes in the private test repo (CI, release label, sync, label-sync dispatches); check consumption in the Copilot usage settings.
- Risks: the real model is not deterministic (Snake may miss `npm test`/`npm run dev`; then `Enter` after fixing, or `w`); the Copilot sessions run with `--yolo` in the worktree (so only start them in the test repo); a wrong active gh account creates the repo under the wrong account (preflight and `--account` protect against it); the gh token stays in the test repo as a secret until it is deleted; `squad-heroes` itself is never pushed or modified.

**6. When something fails**

- Pause check red: read the hint, fix the cause, `Enter`. Label sync red: look at the run "heroes-go-label-sync" under Actions in the test repo (secret `HEROES_PROJECT_TOKEN`, variable `HEROES_BOARD_SYNC=enabled`); `go:yes` on the issue is deliberately left alone by the sync.
- Phase aborted (exit 1): log `e2e-logs/<name>.log`; resume with `npm run e2e -- --stage real --interactive --keep --account <e2e-account> --reviewer-account <reviewer-account> --resume <name>` (the name is in `e2e-logs/state-<name>.json`; completed phases are skipped; not with `--stage all`). A single phase: `--resume <name> --only <phase>`.
- Model unavailable or hanging: end the session, repeat the flow with `-- --model <ID>`.

**7. Cleanup**

```bash
npm run e2e:cleanup -- --dry-run                                        # shows what would be deleted
npm run e2e:cleanup -- --only <name> --switch-account --yes             # delete exactly this attempt
gh auth switch -u <your-account>                                        # afterwards re-activate your usual account
```

`e2e:cleanup` only touches names `squad-heroes-e2e-<YYYYMMDDHHMMSS>` on the E2E account (more switches: `--older-than`, `--local-only`, `--remote-only`, `--account`; see above). Alternatively use the commands the script prints at the end with `--keep` (`gh repo delete …`, `gh project delete …`, `rm -rf …`).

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

Sources: `e2e-logs/` (log, state, lock), `e2e-work/<name>`, repos and Projects of the E2E account (`--account`; Project title = repo name), tmux sessions and worktrees located in `e2e-work/<name>`. The repo secret disappears with the repo.

Safety: only names matching **exactly** `squad-heroes-e2e-<YYYYMMDDHHMMSS>` are touched, only on the E2E account, and only private repos; `squad-heroes`, `squad-heroes-snake`, other accounts, or organizations stay untouched. A running attempt (`e2e-logs/lock-NAME.json` with a live process; the E2E script creates the file) is skipped. If the remote traces cannot be listed, nothing is deleted. Single failures do not stop the run; logs and state of an attempt that was not fully removed stay in place.

| Switch | Effect |
| --- | --- |
| `--dry-run` | only list, delete nothing |
| `--yes` | skip the prompt (required without a TTY) |
| `--only NAME` | only this attempt (repeatable or comma-separated) |
| `--older-than DURATION` | only attempts older than `30m`, `12h`, `2d`, `1w` (age from the timestamp in the name) |
| `--local-only`, `--remote-only` | local traces only or remote traces only |
| `--account NAME`, `--switch-account` | E2E account (without the switch: `HEROES_E2E_ACCOUNT`; if both are missing, only `--local-only` works, otherwise exit code 64); run `gh auth switch -u NAME` itself when the active account is wrong and restore the previous account afterwards |

The account needs the scopes `repo`, `project`, and `delete_repo`; if they are missing, the script only prints the command (it never runs `gh auth refresh`) and deletes nothing. Exit code: 0 ok, 1 something remained (repeat the call, the script is idempotent), 2 prerequisite red, 64 usage error.

## Comparison

| Step | manual | automated (`npm run e2e`) |
| --- | --- | --- |
| Prerequisites | `gh auth status`, `squad --version`, `npm run check` | preflight (`--preflight-only`) |
| Repository, secret, labels | `gh repo create`, `gh secret set` | phases `repo`, `push` (secret); labels: installer |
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
