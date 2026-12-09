# Workflows and automation

The companion distributes nine strictly separate consumer templates (marker sections in `.github/workflows/`):

- `heroes-ci.yml`: CI rendered from the branch strategy. The `pr-check` job requires a closing reference (`Closes #n`) in the PR description; `validate` installs dependencies (`npm ci` if `package-lock.json` or `npm-shrinkwrap.json` exists, otherwise `npm install` with a notice), enables the npm cache in `actions/setup-node` only when such a lockfile exists, and then runs optional `lint`, `format:check`, `typecheck`, then `npm test` and optional `build`. `npm test` only runs when `package.json` defines a `test` script; otherwise a notice is printed instead of the failure `Missing script: "test"` (a fresh consumer repo has no test script before the first code exists). As soon as a `test` script exists, `npm test` runs and fails the job as before.
- `heroes-pr-target-guard.yml`: a PR into a later deployment stage is accepted only from the previous stage branch; otherwise it is closed with a comment. With a single deployment branch nothing is restricted.
- `heroes-label-enforce.yml`: two jobs, neither writes a status. Job `defaults` (only `issues: opened`, the only job with `issues: write`, checks out the default branch only): a new issue without any `go:*` label gets `go:no`; afterwards the missing `defaultIssueLabels` from `.squad/heroes.json` are added (a scoped default is skipped when the issue already has a label of that scope, see [Configuration](configuration.md#default-issue-labels)). The issue form's `labels:` only applies to issues created through the web form; `gh issue create`, the API and scripts do not set it. Issues that a workflow opens with the repository `GITHUB_TOKEN` do not trigger a workflow (GitHub's loop protection): give such issues `--label go:no` when creating them. Then job `exclusive` checks on every trigger (also `pull_request_target`) that each family (`go:`, `type:`, `priority:`) has at most one label on an issue or PR; it checks out nothing and runs no repository code. `defaults` used to be the separate workflow `heroes-issue-defaults.yml`: the installer removes an unchanged installed copy; a modified one (also one with a custom runner) is kept with a notice and can be deleted.
- `heroes-configure.yml`: creates missing labels and resets a differing colour/description of existing Heroes labels to the Heroes definition; other labels stay untouched, with `check_only` it only reports (`would create`/`would update`) (`squad:<member>` per roster row, also `squad:copilot` for `@copilot`, plus `squad`, `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`) and checks the optional initial Project schema (`configure_project`, needs the repository variables `HEROES_PROJECT_OWNER` and `HEROES_PROJECT_NUMBER`, which the installer sets with board sync). It runs on a push that changes `.squad/team.md` or the workflow, and via `workflow_dispatch`; it needs `issues: write`. A single failing label no longer aborts the run: all others are created or aligned, then the run ends red with the list (label descriptions are limited to 100 characters, a longer one makes GitHub reject it with 422). The installer creates the same labels itself at install time (see below); the workflow is the safety net for repositories where the installer lacks rights and for new roster members.
- `heroes-release-label.yml`: read-only label/version gate; `release:yes` needs the repository variable `HEROES_RELEASE_TAG_PREFIX` (see below).
- `heroes-update-badges.yml`: one README marker block with bot/skip/stale guards.
- `heroes-sync-project-board.yml`: optional, after full opt-in. The only automatic board write of the workflows: on a merged pull request into the **integration branch** (`deploymentBranches[0]`), each issue that GitHub resolves as a closing reference (GraphQL `closingIssuesReferences`) moves from `In Progress` to `In Review` ("In Review" means the issue is presented to the team in a review round; a human sets `Done` afterwards). Other statuses, labels, pull requests closed without a merge (the status stays, a human decides: `Blocked`, `Cancelled`, `Backlog`, or a new PR), and merges into other branches are never touched; the workflow never writes `Done` or `Cancelled`; `workflow_dispatch` re-evaluates one merged pull request and defaults to dry-run. Writable `project` access is verified before the first write.
- `heroes-go-label-sync.yml`: optional, together with `heroes-sync-project-board.yml` (extension `board-sync`, same variable `HEROES_BOARD_SYNC`, same secret `HEROES_PROJECT_TOKEN`). A **purely cosmetic** label sync: it mirrors the *current* board status of open issues into a label – `Backlog` → `go:no`, `Needs Research` → `go:needs-research` – and removes the other of these two labels (the `go:` family is exclusive). Both labels have **no effect at all**: no gate, flow or workflow reads them (only `go:yes` is part of the approval). The workflow never touches: issues with `go:yes` (Tony's approval; logged and left unchanged), issues with other `go:*` labels, issues in other statuses, closed issues, pull requests and issues of other repositories. It never sets or removes `go:yes` and never writes a status (labels never control status; the Project is only read). Idempotent; if a label is missing in the repository it is created from the Heroes catalog. Permissions: `contents: read`, `issues: write`; concurrency group per issue (`heroes-go-label-sync-<n>`; `heroes-go-label-sync-all` for schedule, full dispatch and relay), runs are never cancelled in progress.
  - **Triggers:** GitHub Actions offers **no workflow trigger for Project item changes** – neither for user nor for organization Projects (`projects_v2_item` is only a webhook event, not an `on:` trigger); moving a card on the board therefore creates **no event**. The workflow runs instead **whenever the issue is touched**, for exactly that issue: `issues` (`opened`, `edited`, `labeled`, `unlabeled`, `assigned`, `unassigned`, `reopened`, `milestoned`, `demilestoned`) and `issue_comment` (`created`; pull request comments are skipped). As a fallback it additionally runs on `schedule` (every 15 minutes, `4,19,34,49 * * * *`, all open Backlog/Needs Research issues), `workflow_dispatch` (inputs `issue` for a single issue and `dry_run`) and `repository_dispatch` (type `heroes-project-status-changed`). There is no difference between user and organization Projects here; the query uses `HEROES_PROJECT_TOKEN` (scope `project`), which is available to events of this repository (issues cannot come from forks) but not to Dependabot actors (those runs are skipped).
  - **Remaining limitation (honest):** a **pure card move still produces no event**. The label then follows at the next touch of the issue (comment, label, assignment, edit, ...), at the next scheduled run (up to about 15 minutes, often later: GitHub does not guarantee scheduled runs – delays or drops under load, especially at the top of the hour, hence the offset minutes; the schedule only runs on the default branch, and in public repositories GitHub disables schedules after 60 days without repository activity) or immediately via Actions → "heroes-go-label-sync" → "Run workflow" (or `gh workflow run heroes-go-label-sync.yml -f issue=<number>`). The E2E test performs a real touch (short comment with the E2E account's token) and falls back to `workflow_dispatch`. Events, workflow files and schedules only apply once the workflow file is on the default branch.
  - **Early exit, loops and races:** the job-level `if` ends the run before checkout and Node when `HEROES_BOARD_SYNC` is not `enabled`, the actor is Dependabot, or – for issue events – the item is a pull request, the issue is not open, or the issue already has `go:yes` (the script also re-reads the labels right before writing). Label edits of the sync use the repository `GITHUB_TOKEN` and therefore start **no** workflow (no loop; never switch them to a personal token). The script derives the label from the *current* board status only, so repeated or concurrent runs (event run and schedule for the same issue) write the same result and nothing the second time. **The board status is leading:** if a human sets a label against the board (for example `go:needs-research` on a card in `Backlog`), the next sync mirrors the board (`go:no`) and does not flap. the `defaults` job of `heroes-label-enforce` (`go:no` on `opened`) and the sync agree; if the item is not on the board yet or has no `Status` when the issue is opened, the run does nothing and logs it (no error); the label follows with the next touch or the schedule. `heroes-label-enforce` also reacts to a human `labeled` event: with two `go:*` labels it is red until the sync has fixed the labels (the sync's own edits start no re-run; re-run the check or touch the label again). Event runs per issue use their own concurrency group so queued runs of different issues never replace each other; of several queued runs for the same issue only the newest stays (it reads the current board anyway).
  - **Why 15 minutes (fallback):** the event triggers cover every touch of the issue, so the schedule only catches pure card moves; 15 instead of 5 minutes therefore saves cost. GitHub allows at most every 5 minutes. In private repositories every run costs at least one Actions minute: every 5 minutes would be about 8,640 minutes/month, every 15 minutes about 2,880 (compare 2,000 free minutes on the Free plan). Without `HEROES_BOARD_SYNC=enabled` the job is skipped and not billed. To run faster or less often, change the cron line in the managed section of the workflow file (an upgrade overwrites it again; keep the change in your own configuration).
  - **Organization Projects only, optional:** a webhook relay (organization webhook or GitHub App on `projects_v2_item`, action `edited`, with `changes.field_value.from/to`) can trigger the workflow immediately via `repository_dispatch` (`event_type: heroes-project-status-changed`, payload in `client_payload`); the script then evaluates only the named issue. Heroes ships no relay and this path is not tested live. Without a relay (and for user Projects always) polling applies.
  - The status sync workflow `heroes-sync-project-board.yml` is unchanged: labels never influence the status, and the label sync writes no status; label edits made with the `GITHUB_TOKEN` do not trigger workflows (no loop). `start-reqeng` still sets `go:needs-research` itself and idempotently; both paths reach the same result. When approving, Tony sets `go:yes` first or in the same call that removes `go:needs-research`/`go:no` (`gh issue edit --add-label go:yes --remove-label go:needs-research`); with `go:yes` on the issue the sync leaves it alone anyway.

All use least privilege. Owner, repository, Project, statuses, branches, badge
sources and release line are not defaults.

### Runners

The templates contain no fixed `runs-on`; each job has the placeholder `{{runner:<workflow>}}` (for example `{{runner:heroes-ci}}` for both jobs of `heroes-ci.yml`). The installer renders it from `runners` in `.squad/heroes.json` (see [Configuration](configuration.md#runners)): an override for the workflow wins over `runners.default`; without either it is `ubuntu-latest`. One label renders as a plain value (`runs-on: ubuntu-latest`), several as a flow array (`runs-on: [self-hosted, linux]`). Without `runners` the rendered workflows are byte-identical to the version with a fixed `ubuntu-latest`. GitHub expressions `${{ … }}` stay unchanged.

## Obsolete Squad workflows

`squad init` / `squad upgrade` install stock Squad workflows that Heroes supersedes. The installer removes exactly these files from `.github/workflows/` without a per-file prompt:

| Removed | Why it is obsolete in Heroes |
| --- | --- |
| `sync-squad-labels.yml` | The installer and `heroes-configure.yml` create `squad`, `squad:<member>` (including `squad:copilot` for an `@copilot` roster row), `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no` from `.squad/team.md`. |
| `squad-ci.yml` | `heroes-ci.yml` is the CI. |
| `squad-docs.yml` | Docs publishing is not part of the Heroes flow. |
| `squad-preview.yml`, `squad-release.yml`, `squad-insider-release.yml` | Heroes releases through the `release:yes` / `release:no` gate (`heroes-release-label.yml`) and `npm run versionbump`; tags and GitHub releases are created by the team. |
| `squad-promote.yml` | Heroes promotes by pull request, guarded by `heroes-pr-target-guard.yml`. |
| `squad-label-enforce.yml` | `heroes-label-enforce.yml` replaces it. The stock version also auto-set `release:backlog`, a third state that conflicts with the `release:yes|no` gate. |
| `squad-triage.yml` | Keyword routing that sets `squad:<member>` and `go:needs-research` on label `squad`. Heroes lets `start-reqeng` propose and a human set `squad:<member>`; board status, not labels, carries "needs research". |
| `squad-heartbeat.yml` | Runs `ralph-triage.js` for the same automatic routing; replaced the same way. |
| `squad-issue-assign.yml` | Acknowledgement comment per `squad:<member>` label; `start-work` makes the executor the sole assignee. **Kept** if `.squad/team.md` lists `@copilot` / `🤖 Coding Agent`, because the Copilot coding-agent handoff (`COPILOT_ASSIGN_TOKEN`) has no Heroes replacement. |

Behavior:

- Plan and dry run list every file ("remove .github/workflows/squad-triage.yml (stock content)"); the apply run logs every removal. A file that differs from the known stock content is still removed and logged as "modified, removed".
- Only these exact file names directly in `.github/workflows/` are touched; nothing else is deleted. Symlinks stop the run. A file already gone is not listed again (idempotent).
- `--conflict-policy keep` keeps all of them (listed as "keep"); `cancel` aborts before anything is written; `--decisions` with `keep` for a target keeps that one file. `merge` and `heroes` remove.
- Already created labels (`release:backlog`, `type:*`, `priority:*`) remain in the repository; Heroes neither creates nor deletes them. The labels `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`, `squad` and `squad:<member>` are created by the installer and `heroes-configure.yml`, which also keep their colour and description current. Who sets which `go:` label: the form or the `defaults` job of `heroes-label-enforce.yml` set `go:no`; `start-reqeng` (Pepper, ReqEng) replaces `go:no`/`go:yes` with `go:needs-research`; **Tony (the Lead)** sets `go:yes` once the requirements are clarified; `start-work` additionally requires the status `Ready to Implement` (human). In addition, the cosmetic label sync `heroes-go-label-sync.yml` mirrors the board statuses `Backlog`/`Needs Research` into `go:no`/`go:needs-research` (no effect whatsoever, `go:yes` stays untouched).

## README badges

`update-badges.mjs --check` reports drift without writing. The generator replaces
only one unique marker block and preserves all other bytes. Identical output
causes no write, commit or push. The installer inserts the block after the first
`#` heading of an existing README and never replaces the rest of the file; an
existing generated badge block without Heroes markers is adopted, not duplicated.
The inner `squad-heroes:readme-badges` markers stay in place, so a later installer
run still finds its section; the badges follow them inside the block.

Badges, in this order: version (from `package.json`), the status badge of each
listed workflow that exists in `.github/workflows` (default `heroes-ci.yml`), and
on github.com issues, pull requests and latest release (shields.io); followed by
custom badges. The repository comes from `GITHUB_REPOSITORY`, then
`git remote get-url origin` (https, `git@host:owner/repo` and `ssh://` URLs), then
`repository` in `.squad/heroes.json`; the host from `GITHUB_SERVER_URL`, `GH_HOST`
or the remote. On GitHub Enterprise hosts only the host's own workflow badges are
generated, because shields.io cannot read them. Without a resolvable repository
only the version and custom badges remain.

Optional `badges` in `.squad/heroes.json` (the installer keeps the key):

```json
"badges": {
  "workflows": ["heroes-ci.yml", "deploy.yml"],
  "pullRequests": false,
  "custom": [{ "label": "License", "image": "https://img.shields.io/badge/license-MIT-green", "link": "LICENSE" }]
}
```

`workflows` replaces the default list (up to 20 file names); `issues`,
`pullRequests` and `release` are `true` or `false`; custom badges need a `label`
and an https `image`, `link` is an https URL or a relative path.

Modes: no argument writes `README.md`; `--check` writes nothing and exits with 1
on drift; `--precommit` writes and stages `README.md` with `git add` only when it
changed. Instead of (or in addition to) the workflow, a Husky pre-commit hook
keeps badges current locally:

```sh
# .husky/pre-commit
node scripts/update-badges.mjs --precommit
```

## Version and release label

`versionbump` accepts only strict `X.Y.Z`, changes configured package files and
does not commit, push or deploy. The release gate is read-only and requires
exactly one configured positive or negative label.

The gate reads the root `package.json` version and needs a strict `X.Y.Z`. The
installer provides it: without a `package.json` it creates one (`name` from the
repository name, `version` `0.1.0`, `private: true`, plus the scripts); an
existing file only receives a missing `name` or `version`, existing values are
never changed. First release in a fresh repository: `release:yes` passes with
`0.1.0` as long as no release with the configured tag prefix exists yet (the
version only has to exceed existing releases). The tag prefix comes from the
repository variable `HEROES_RELEASE_TAG_PREFIX` (Settings > Secrets and variables >
Actions > Variables; e.g. `v`); `release:yes` fails with "positive release gate
requires repository and release tag prefix" while it is not set, the
installer does not set it. After that every `release:yes`
needs a version higher than the **highest** existing release with that tag
prefix (`npm run versionbump`); `1.5.0` therefore fails when `v1.0.0` and
`v2.0.0` exist. `release:no` requires the same version as the merge base for the
root `package.json` and every workspace `package.json`; a workspace added in the
PR has no version there and is only checked against the root.

### npm workspaces

The gate and `versionbump` resolve workspaces from the root `package.json`
through the shared module `scripts/heroes-workspaces.mjs`. `workspaces` may be
an array or `{ "packages": [...] }`. Supported are explicit paths (`tools/cli`)
and `*` within one path segment (`apps/*`, `packages/*`); `*` skips hidden
directories and `node_modules`. Every resolved package must carry the root
version; the gate names each deviating file. `versionbump` sets the version in
the root and in every resolved package.

- A pattern without matches, a directory without `package.json` or a missing
  explicit path produces a warning (`warning: …`) and is skipped.
- `**`, negated patterns (`!…`) and other glob syntax (`?`, `[]`, `{}`) are
  rejected with `error: workspace pattern "…"`; so are paths outside the
  repository. List such packages as explicit paths.

## ReqEng and Ralph

Manual ReqEng creates no issue comment. Ralph mode uses exactly one block between
`<!-- squad:reqeng-questions -->` and `<!-- /squad:reqeng-questions -->`, waits
while blocking questions remain and evaluates bundled answers only against
currently displayed options.

## Active additions in the consumer

Besides workflows and scripts, the Companion installs `.github/PULL_REQUEST_TEMPLATE.md` and `.github/copilot-instructions.md` (each as a marker section), `.github/PR_REQUIREMENTS.md`, the issue form `.github/ISSUE_TEMPLATE/standard.yaml` ("Heroes Ticket", whole file), the prompts `startreqeng`, `startwork`, `startreview`, and `gettimes` under `.github/prompts/`, the prompt layers `.github/prompts/common.custom.md` and `.github/prompts/<flow>.custom.md`, the project-owned Copilot layer `.github/copilot-instructions.custom.md`, and the PR template layer `.github/PULL_REQUEST_TEMPLATE.custom.md` (seed files), six shared skills under `.github/skills/` (`humanizer`, `tmux-session-management`, `worktree-naming-conventions`, `intent-extraction-grilling`, `issue-simplification`, `pr-screenshots`), `.husky/pre-push`, and the `npm run` entries in `package.json`. The issue form sets the labels `go:no` and `squad` (the installer creates both), followed by the optional project labels from `defaultIssueLabels` (see [Configuration](configuration.md#default-issue-labels); Heroes does not create them). This applies to the web form only; the `defaults` job of `heroes-label-enforce.yml` provides `go:no` and the missing default labels for every other way of creating an issue.

## Starting the flows

```bash
npm run start-reqeng IS329
npm run start-work IS329
npm run start-review IS329     # finds the open PR that closes issue 329
npm run start-review PR412     # alternative: no or several PRs, or no closing reference
```

The reference is positional: `IS329`, `IS_329` or a bare `329` (issue) is the primary form for all three flows; `start-review IS329` finds the open pull request that closes the issue through a closing reference (`Closes #329`). `PR412` / `PR_412` (pull request) is meant for review, as an alternative when there is no or more than one such PR, or no closing reference exists. `--issue N` and `--pr N` remain as alternatives; unknown, repeated or conflicting references are rejected. `npm` swallows flags, so put them after `--`: `npm run start-work -- --model gpt-6.1-terra IS329`. `npm run start-work -- --help` lists all options. Gates, status writes, worktrees, names, and error messages are described in the [user guide](user-guide.md). `start-work` requires the label `go:yes` as a gate (always without a board; with a board only for a new start, a resume from `In Progress` with an existing worktree does not need it again), and `start-work PR<n>` runs the same work gate as `IS<n>` (the PR must link an issue). The flow requests reviewers only from the `## Human Members` table in `.squad/team.md`; if it is missing, it prints "No reviewers requested". Status writes of the flows: `start-work` moves `Ready to Implement` → `In Progress`, `start-reqeng` moves `Ready to Implement` → `Needs Research`; `start-review` never writes.
