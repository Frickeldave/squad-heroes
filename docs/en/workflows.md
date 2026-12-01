# Workflows and automation

The companion distributes seven strictly separate consumer templates (marker sections in `.github/workflows/`):

- `heroes-ci.yml`: CI rendered from the branch strategy. The `pr-check` job requires a closing reference (`Closes #n`) in the PR description; `validate` runs `npm ci`, optional `lint`, `format:check`, `typecheck`, then `npm test` and optional `build`.
- `heroes-pr-target-guard.yml`: a PR into a later deployment stage is accepted only from the previous stage branch; otherwise it is closed with a comment. With a single deployment branch nothing is restricted.
- `heroes-label-enforce.yml`: at most one label per family (`go:`, `type:`, `priority:`) on an issue or PR; never writes a status.
- `heroes-configure.yml`: labels (`squad:<member>`, `squad`, `go:yes`, `release:yes`, `release:no`) and optional initial Project schema.
- `heroes-release-label.yml`: read-only label/version gate.
- `heroes-update-badges.yml`: one README marker block with bot/skip/stale guards.
- `heroes-sync-project-board.yml`: optional, after full opt-in. The only automatic board write of the workflows: on a merged pull request into the **integration branch** (`deploymentBranches[0]`), each issue that GitHub resolves as a closing reference (GraphQL `closingIssuesReferences`) moves from `In Progress` to `In Review`. Other statuses, labels, unmerged pull requests, and merges into other branches are never touched; `workflow_dispatch` re-evaluates one merged pull request and defaults to dry-run. Writable `project` access is verified before the first write.

All use `ubuntu-latest` and least privilege. Owner, repository, Project, runner,
statuses, branches, badge sources and release line are not defaults.

## README badges

`update-badges.mjs --check` reports drift without writing. The generator replaces
only one unique marker block and preserves all other bytes. Identical output
causes no write, commit or push.

## Version and release label

`versionbump` accepts only strict `X.Y.Z`, changes configured package files and
does not commit, push or deploy. The release gate is read-only and requires
exactly one configured positive or negative label.

## ReqEng and Ralph

Manual ReqEng creates no issue comment. Ralph mode uses exactly one block between
`<!-- squad:reqeng-questions -->` and `<!-- /squad:reqeng-questions -->`, waits
while blocking questions remain and evaluates bundled answers only against
currently displayed options.

## Active additions in the consumer

Besides workflows and scripts, the Companion installs `.github/PULL_REQUEST_TEMPLATE.md` and `.github/copilot-instructions.md` (each as a marker section), `.github/PR_REQUIREMENTS.md`, the issue form `.github/ISSUE_TEMPLATE/standard.yaml` ("Heroes Ticket", whole file), the prompts `startreqeng`, `startwork`, `startreview`, `fixreviewcomments`, `gettimes`, and `BLUEPRINT.md` under `.github/prompts/`, the prompt layers (`addon.config.json`, `addon-layers/`), four skills under `.github/skills/` (`tmux-session-management`, `worktree-naming-conventions`, `intent-extraction-grilling`, `pr-screenshots`), `.husky/pre-push`, and the `npm run` entries in `package.json`. The issue form sets the labels `squad`, `go:no`, `priority:p1`, and `type:feature`; the installer only creates `squad`, and GitHub silently ignores labels that do not exist. Create the other labels in the repository if you want to use them.

## Starting the flows

```bash
npm run start-reqeng IS329
npm run start-work IS329
npm run start-review IS329     # finds the open PR that closes issue 329
npm run start-review PR412     # alternative: no or several PRs, or no closing reference
```

The reference is positional: `IS329`, `IS_329` or a bare `329` (issue) is the primary form for all three flows; `start-review IS329` finds the open pull request that closes the issue through a closing reference (`Closes #329`). `PR412` / `PR_412` (pull request) is meant for review, as an alternative when there is no or more than one such PR, or no closing reference exists. `--issue N` and `--pr N` remain as alternatives; unknown, repeated or conflicting references are rejected. `npm` swallows flags, so put them after `--`: `npm run start-work -- --model gpt-6.1-terra IS329`. `npm run start-work -- --help` lists all options. Gates, status writes, worktrees, names, and error messages are described in the [user guide](user-guide.md). `start-work` always checks the label `go:yes` as a gate (also without a board), and `start-work PR<n>` runs the same work gate as `IS<n>` (the PR must link an issue). The flow requests reviewers only from the `## Human Members` table in `.squad/team.md`; if it is missing, it prints "No reviewers requested". Status writes of the flows: `start-work` moves `Ready to Implement` → `In Progress`, `start-reqeng` moves `Ready to Implement` → `Needs Research`; `start-review` never writes.
