# End-to-end test plan: `squad-heroes-snake`

One golden-path run in a single session. Placeholders: `{heroes-dir}` (this repository), `{owner}` (approved GitHub owner), `{snake-dir}` (empty consumer checkout). Never write tokens into commands or logs. Language, interrupt, idempotency, and update cases are covered by `npm run check`.

## Prerequisites

- Linux, Node.js 20+, npm, `git`, `gh`, `tmux`, stable Squad 2.0.0+.
- Authenticated `gh` with repository push permission and the writable `project` scope.

```bash
gh auth status --hostname github.com
squad --version
cd {heroes-dir} && npm ci && npm run check
```

Expected: auth succeeds (`project` scope present), Squad ≥ 2.0.0, product state green.

## Create the consumer

```bash
gh repo create {owner}/squad-heroes-snake --private --clone
cd squad-heroes-snake   # = {snake-dir}
squad init
squad upgrade
grep '<!-- version:' .github/agents/squad.agent.md
```

Expected: exactly one `<!-- version: X.Y.Z -->` marker with stable SemVer 2.0.0 or later. On `Permission denied` from the launcher see [Installation](installation.md#repair-the-squad-launcher).

## Install the plugin

```bash
squad plugin validate {heroes-dir}
squad plugin dry-run {heroes-dir}
squad plugin install {heroes-dir}
squad plugin enable squad-heroes
squad plugin verify
```

Expected: dry-run and verify succeed; files appear only under `.squad/templates/squad-heroes/companion/`.

## Install the Companion

Wizard (TTY): `node .squad/templates/squad-heroes/companion/scripts/install --target "$PWD"`; the first menu offers `001 Typescript developer project`. Or fully automatic; all switches are listed in `install --help`:

```bash
node .squad/templates/squad-heroes/companion/scripts/install --target "$PWD" \
  --repository {owner}/squad-heroes-snake --project-type 001 --language en \
  --deployment-branches 1 --deployment-branch-1 main \
  --model-reqeng mai-code-2 --model-work claude-sonnet-5.5 --model-review gpt-6.1-terra \
  --board-sync --create-project --project-title squad-heroes-snake \
  --conflict-policy merge --yes --dry-run
```

Expected: a concise plan without conflicts (including `scripts/start-work.mjs`, `.github/workflows/heroes-ci.yml`, `.squad/001/profile.json`), nothing written. Then repeat without `--dry-run` (for an existing Project use `--project-number N` instead of `--create-project`, plus `--adapt-project` if needed).

Expected: files under `scripts/`, `.github/`, and `.squad/` exist, the Project exists, and a cyan TODO block is printed at the end. Work through it: in the Project under Settings > Workflows disable the six built-in workflows "Item closed", "Item reopened", "Pull request merged", "Code review approved", "Code changes requested", and "Auto-close issue", keep "Item added to project" enabled and set its target to Set Status → Backlog (otherwise it fails), and hide the `Done` and `Cancelled` columns in the board view. Set the repository secret `HEROES_PROJECT_TOKEN` (the installer sets the variable `HEROES_BOARD_SYNC=enabled`; without admin rights it stops with the manual command), then commit and push:

```bash
git add -A && git commit -m "Install squad-heroes" && git push
```

## Create the Snake issue

```bash
gh issue create --repo {owner}/squad-heroes-snake \
  --title "Build browser-based Snake game" \
  --body-file {heroes-dir}/docs/en/testplan-snake-issue.md
```

Expected: one open issue; note its number as `{snake-issue}`. Board status: `Backlog` (set by "Item added to project", once its target Set Status → Backlog is configured).

## Run the flows

```bash
npm run start-reqeng IS{snake-issue}
npm run start-work IS{snake-issue}
```

Gates: the issue has a `squad:<member>` label, you are the sole assignee, status `Ready to Implement` (after ReqEng), the issue contains a `Branch-Slug (EN)` field, and a human has set `go:yes`. For review: the PR is no longer a draft, and a second account (not the author, requested as reviewer via the "## Human Members" table in `.squad/team.md`) runs `start-review`.

Expected: ReqEng questions are answered and `go:yes` is set; Work creates a branch and worktree. Move the issue to `In Progress`, implement, and open a PR containing `Closes #{snake-issue}`, then:

```bash
gh pr checks {snake-pr} --watch --fail-fast
npm run start-review IS{snake-issue}
gh pr merge {snake-pr} --squash
```

Expected: checks green; `start-review IS…` finds the PR through `Closes #{snake-issue}` (alternative: `PR{snake-pr}`), review without open findings, merge succeeds.

## Verify the board status

```bash
gh project item-list {project-number} --owner {owner} --format json
```

Expected: after the merge the issue is `In Review` (sync workflow, `In Progress` → `In Review`). Labels do not drive the status, and no built-in workflow changes it. `Done`, `Blocked`, and `Cancelled` are set by a human: move the issue to `Done` now.

## Verify Snake

```bash
npm ci && npm test && npm run build
```

Expected: tests green (seed-deterministic, axis-aligned movement only, reversal blocked, growth and score, wall and self collision, restart without a second loop). Briefly play in a browser (desktop and narrow window): controls, score, game over, restart, no console errors.

## Cleanup

```bash
git worktree remove {worktree-path}
tmux kill-session -t {session-name}
gh repo delete {owner}/squad-heroes-snake --yes
```

Expected: only your own worktrees and sessions removed; delete the test repository and Project only after explicit approval.
