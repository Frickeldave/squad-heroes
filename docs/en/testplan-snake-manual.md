# Manual test plan: `squad-heroes-snake`

One golden-path run in a single session, by hand. The same scenario runs automated according to the [automated test plan](testplan-snake-automated.md) (`npm run e2e`); both plans have the same chapters, steps, and expectations in the same order, and the [comparison](#comparison) maps them. The issue template is [testplan-snake-issue.md](testplan-snake-issue.md). Placeholders: `{heroes-dir}` (this repository), `{owner}` (approved GitHub owner), `{snake-dir}` (empty consumer checkout). Never write tokens into commands or logs. Language, abort, idempotency, and update cases are covered by `npm run check`.

## Prerequisites

- Linux, Node.js 20+, npm, `git`, `gh`, `tmux` (optional), Squad 2.0.0+ (stable).
- Authenticated `gh` with repository push and the scopes `repo`, `project`, `workflow`, `delete_repo`.
- A second GitHub account for the review (the PR author must not review their own PR).

```bash
gh auth status --hostname github.com
squad --version
cd {heroes-dir} && npm ci && npm run check
```

Expected: auth succeeds (scope `project` present), Squad ≥ 2.0.0, product state green.

## Repository and Squad

```bash
gh repo create {owner}/squad-heroes-snake --private --clone
cd squad-heroes-snake   # = {snake-dir}
squad init
squad upgrade
grep '<!-- version:' .github/agents/squad.agent.md
```

Expected: exactly one `<!-- version: X.Y.Z -->` marker with a stable SemVer from 2.0.0. On `Permission denied` at the launcher see [Installation](installation.md#repair-the-squad-launcher). Also set the repository secret `HEROES_PROJECT_TOKEN` (`gh secret set HEROES_PROJECT_TOKEN`, token with `project`).

## Install plugin and Companion

```bash
squad plugin validate {heroes-dir}
squad plugin dry-run {heroes-dir}
squad plugin install {heroes-dir}
squad plugin enable squad-heroes
squad plugin verify
```

Expected: dry run and verify succeed; files appear only under `.squad/templates/squad-heroes/companion/`.

Companion: wizard (TTY) with `node .squad/templates/squad-heroes/companion/scripts/install --target "$PWD"`; the first menu offers `001 Typescript developer project`. Or fully automatic (all switches: `install --help`):

```bash
node .squad/templates/squad-heroes/companion/scripts/install --target "$PWD" \
  --repository {owner}/squad-heroes-snake --project-type 001 --language en \
  --deployment-branches 1 --deployment-branch-1 main \
  --model-reqeng mai-code-2 --model-work claude-sonnet-5.5 --model-review gpt-6.1-terra \
  --board-sync --create-project --project-title squad-heroes-snake \
  --conflict-policy merge --yes --dry-run
```

Expected: compact plan without conflicts (including `scripts/start-work.mjs`, `.github/workflows/heroes-ci.yml`, `.squad/001/profile.json`), nothing written. Then repeat without `--dry-run` (for an existing Project use `--project-number N` instead of `--create-project`, plus `--adapt-project` if needed). Then files under `scripts/`, `.github/`, and `.squad/` exist, the Project exists, and the repository variable `HEROES_BOARD_SYNC=enabled` is set (without admin rights the installer stops with the manual command); a cyan TODO block ends the run. Commit and push:

```bash
git add -A && git commit -m "Install squad-heroes" && git push
```

## Project and board sync

In the Project under Settings > Workflows (the TODO block lists the steps):

1. Disable the six built-in workflows "Item closed", "Item reopened", "Pull request merged", "Code review approved", "Code changes requested", and "Auto-close issue".
2. Keep "Item added to project" enabled and set its target to Set Status → Backlog (otherwise it fails).
3. Hide the columns `Done` and `Cancelled` in the board view (optional; not possible via API).
4. Check that the board view shows the field `Labels` and is grouped by `Status` (the installer sets this via the API; if missing, switch it on under "Fields" in the view).
5. In the repository, add a `## Human Members` table with the reviewer's login to `.squad/team.md` and commit it.

Expected: the Project has the field `Status` with the eight options Backlog, Needs Research, Ready to Implement, In Progress, In Review, Blocked, Done, Cancelled.

## Create the Snake issue

```bash
gh issue create --repo {owner}/squad-heroes-snake \
  --title "Build browser-based Snake game" \
  --body-file {heroes-dir}/docs/en/testplan-snake-issue.md \
  --label squad --label squad:<member> --assignee @me
gh project item-add {project-number} --owner {owner} --url <issue-url>
```

Expected: an open issue with `Branch-Slug (EN)`; remember the number as `{snake-issue}`. Board status `Backlog` (set by "Item added to project" once its target is configured).

## Run the flows

```bash
npm run start-reqeng IS{snake-issue}
```

Expected: ReqEng questions are answered, status `Needs Research`. The dual approval follows: Tony (the Lead) sets the label `go:yes` once the requirements are clarified (by hand in the test: `gh issue edit {snake-issue} --add-label go:yes`), and a human sets the status `Ready to Implement`. `start-work` only starts with both (without `go:yes` it names the missing approval from Tony).

```bash
npm run start-work IS{snake-issue}
```

Gates: label `squad:<member>`, you are the sole assignee, status `Ready to Implement` (human), `Branch-Slug (EN)` in the issue, `go:yes` (Tony). Expected: branch `squad/{snake-issue}-<slug>`, worktree, draft PR with `Closes #{snake-issue}`, status `In Progress`. Implement and push. Then a human sets the release label (the release gate "Heroes release label" requires exactly one of `release:yes`/`release:no`; `start-work` opens the PR without a label; `release:no` requires the same `package.json` version as the merge base) and marks the PR ready (no longer a draft; the issue stays `In Progress`):

```bash
gh pr edit {snake-pr} --add-label release:no
gh pr ready {snake-pr}
gh pr checks {snake-pr} --watch --fail-fast
npm run start-review IS{snake-issue}   # as the second account (not the author, requested reviewer)
gh pr merge {snake-pr} --squash
```

Expected: checks green; `start-review IS…` (precondition: issue `In Progress`, PR not a draft) finds the PR through `Closes #{snake-issue}` (alternative: `PR{snake-pr}`), review without open findings, merge into `main` succeeds. `start-review` writes no status. With only one account (the PR author) the gate refuses the call ("cannot review their own PR"); a review comment is then the only substitute.

## Board status and sync

```bash
gh run list --workflow heroes-sync-project-board.yml
gh project item-list {project-number} --owner {owner} --format json
```

Expected: after the merge the issue is automatically `In Review` (sync workflow, `In Progress` → `In Review`, only a merge into `main` as the integration branch); "In Review" means the issue is presented to the team in a review round. The status stays stable (labels do not drive it, no built-in workflow changes it). A human then sets `Done` on the board; no flow and no workflow writes `Done` or `Cancelled`. If a PR is closed without a merge the status stays unchanged (a human decides).

## Verify Snake

```bash
git clone {repo-url} snake-verify && cd snake-verify   # fresh clone instead of pulling in the main checkout (an untracked package-lock.json there would abort the pull)
npm ci && npm test && npm run build
npm run dev   # local development server, default port 5173
```

Expected: `src/snake.mjs` and `src/snake.test.mjs` are on `main`, tests green (seeded determinism, axis-aligned movement only, reversal blocked, growth and score, wall and self collision, restart without a second loop). `npm run dev` starts the server; open `http://localhost:5173` in a browser and briefly play (desktop and narrow window): controls, score, game over, restart, no console errors.

## Cleanup

```bash
git worktree remove {worktree-path}
tmux kill-session -t IS{snake-issue}
gh repo delete {owner}/squad-heroes-snake --yes
gh project delete {project-number} --owner {owner}
```

Expected: only your own worktrees and sessions removed; delete the test repository and Project only with explicit approval.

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
| Approval `go:yes` (Tony), Ready to Implement (human) | label and board | phase `approve` (the script sets `go:yes` in the role of Tony; the human moves the board) |
| Work and draft PR | `start-work IS<n>` | phase `work` |
| PR ready, checks | `gh pr edit --add-label release:no`, `gh pr ready`, `gh pr checks --watch` | phase `pr` |
| Review | `start-review IS<n>` as the second account | phase `review` (precondition checked: In Progress, not a draft; `--reviewer-account`, otherwise the gate refuses the author and a comment replaces the approval; calls `start-review IS<n>`) |
| Merge | `gh pr merge --squash` | phase `merge` (`--admin`) |
| Sync to `In Review` (automatic) | `gh run list`, check the board | phase `sync` (incl. stability check) |
| Done | human in the board | phase `statuses` |
| Verify Snake | `npm test`, `npm run dev`, browser | phase `verify` (fresh clone of `main`, tests, dev server serves the page with its scripts and styles; playing in the browser by hand) |
| Cleanup | `gh repo delete` etc. | automatic at the end (unless `--keep`) |
