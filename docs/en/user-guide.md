# User guide

For developers who use Squad Heroes in a project. Installation is covered in [Installation](installation.md), settings in [Configuration](configuration.md).

## Overview and concepts

Heroes takes an issue from idea to merge in three flows. Each flow is one command that checks gates, creates a dedicated worktree and (when available) a tmux session, and starts Copilot with the Squad agent there.

| Flow | Command | Result |
| --- | --- | --- |
| ReqEng | `npm run start-reqeng IS<n>` | clarified, testable issue with branch slug and an approval recommendation |
| Work | `npm run start-work IS<n>` | implementation on `squad/<n>-<slug>` with a draft PR |
| Review | `npm run start-review IS<n>` | review findings for exactly one PR |

Roles (profile 001): Tony (lead architect), Pepper (requirement engineer), Bruce (backend), Clint (tester), Maria (documentation), Natasha (frontend), Nick (DevOps). Routing lives in `.squad/routing.md`.

**The Project board status is leading.** Implementation needs a **dual approval**: the label `go:yes` is set by **Tony** (the Lead, once the requirements are clarified), the status `Ready to Implement` is set by the **human** on the board. `start-work` only starts with both. Labels never drive the status. The field is named `Status` and has eight fixed options:

| Status | Who sets it |
| --- | --- |
| `Backlog` | built-in workflow "Item added to project" |
| `Needs Research` | human; `start-reqeng` moves `Ready to Implement` back to it |
| `Ready to Implement` | human (second approval; the first is `go:yes` from Tony) |
| `In Progress` | `start-work` (from `Ready to Implement`) |
| `In Review` | sync workflow automatically as soon as the PR is merged (from `In Progress`). Means: the issue is presented to the team in a review round |
| `Blocked`, `Done`, `Cancelled` | humans only; the human sets `Done` after the review round, never a flow or workflow |

If board sync was off at installation, all status gates and status writes are skipped; the other gates still apply, including `go:yes` (without a board `start-work` always requires it, also when resuming; the "Ready to Implement" approval does not apply because there is no status).

## Prerequisites and quick start

- Heroes is installed (`.squad/heroes.json` and `scripts/start-*.mjs` exist); the `npm run start-*` scripts are in `package.json`. The installer also gives `package.json` a `name` and `version` (`0.1.0`) if they are missing, which the release gate needs.
- Squad 2.0.0+ in the repository (`.github/agents/squad.agent.md`) and authenticated `gh` with push permission. Status writes additionally need the `project` scope: `gh auth refresh -s project`.
- `copilot` CLI with access to the models set in `.squad/heroes.json`.
- `tmux` is optional. Without tmux (or with `--notmux`, or inside tmux) Copilot runs in the foreground.
- Native Windows (without WSL): the flows always run in the foreground (`--notmux` is implied). `copilot`, `npm` and `squad` are `.cmd` shims there; Heroes starts them through `cmd.exe` with every argument quoted and escaped, so characters such as `& | < > ^ % ! "` stay literal. Line breaks cannot pass through `cmd.exe` and become a space, so a multi-line `--prompt` arrives as one line.
- Once after installation: the manual Project settings from the installer's TODO block (see below).

Quick start for a new issue `#42`:

```bash
npm run start-reqeng IS42      # clarify requirements
# Tony (Lead): set go:yes once the requirements are clarified; human: set status "Ready to Implement", add a squad:<member> label
npm run start-work IS42        # implement
npm run start-review IS42      # review (by someone else)
```

## Daily workflow step by step

1. **Create the issue.** Use the template `.github/ISSUE_TEMPLATE/standard.yaml` ("Heroes Ticket": Goal, Technical description, Acceptance criteria, Scope / Out of scope, Affected components, Open questions, Risk); a rough ticket is enough, Pepper clarifies acceptance criteria and open questions in the ReqEng run. The ticket starts with `go:no` (the form sets it; for `gh issue create`, the API and scripts the `defaults` job of `heroes-label-enforce.yml` sets it when no `go:*` label is present; issues that a workflow opens with the repository `GITHUB_TOKEN` do not trigger the workflow, pass `--label go:no` there). It lands on `Backlog` through "Item added to project". The form has no branch-slug field; optionally a line or heading `Branch-Slug (EN): export-button` (lowercase with hyphens; Pepper adds it in the ReqEng run) sets the branch name. Without it the flow uses `--slug` or a proposal from the title.
2. **Clarify requirements.** A human sets the status to `Needs Research`, then `npm run start-reqeng IS42`. The flow makes you the sole assignee, creates the worktree, and asks one complete block of questions. Answer in the issue.
3. **Dual approval.** Once the requirements are clarified, **Tony (the Lead)** sets the label `go:yes` (not a human step; it replaces `go:needs-research`; `start-reqeng` sets `go:needs-research` in place of `go:no` at its start; if `go:yes` is already there it is replaced as well, i.e. a given approval is withdrawn when you rerun ReqEng, e.g. after going back from `Ready to Implement`. Tony may set `go:yes` at the end of the ReqEng session itself). The **human** sets the status `Ready to Implement` and a `squad:<member>` label for the responsible member. `start-work` only starts with both and names the missing approval; when resuming (status already `In Progress`, worktree present) `go:yes` is not required again.
4. **Implement.** `npm run start-work IS42`. The flow checks the gates, creates branch `squad/42-<slug>`, the worktree, and a draft PR with `Closes #42`, requests review from the human members in `.squad/team.md` (table `## Human Members`, last column GitHub login; if it is missing, the flow prints "No reviewers requested" and requests nobody; you add the table yourself), and sets the status to `In Progress`. Running it again resumes work on the existing branch (status stays `In Progress`).
5. **Finish the PR.** Checks green, template (`.github/PULL_REQUEST_TEMPLATE.md`) and `.github/PR_REQUIREMENTS.md` met, move the PR from draft to "Ready for review" (human; the issue stays `In Progress`).
6. **Review.** Precondition: issue `In Progress`, PR open and no longer a draft. Someone other than the PR author, who is a requested or previous reviewer, runs `npm run start-review IS42`. It finds the one open PR that closes issue 42. `PR<n>` as the alternative: `npm run start-review PR17`. `start-review` writes no status; the person submits the approval or change requests on the PR. The PR author is refused by the gate ("cannot review their own PR").
7. **Merge** into the integration branch (the first deployment branch). The sync workflow automatically moves the issue from `In Progress` to `In Review`: it is presented to the team in a review round. If a PR is closed without a merge the status does **not** change; a human decides (`Blocked`, `Cancelled`, back to `Backlog`, or a new PR).
8. **Close out (human).** After the review round a human sets `Done` (or `Blocked`/`Cancelled`). No flow and no workflow writes these statuses.

For time summaries use the prompt `gettimes` under `.github/prompts/` (in Copilot chat as `/gettimes`).

## Flags and references

The reference is positional: `IS42`, `IS_42`, or `42` (issue; primary form for all flows), `PR17` / `PR_17` (pull request, mainly for review). `--issue N` and `--pr N` work too. Flags go after `--`, otherwise npm swallows them:

```bash
npm run start-work -- --plan IS42
npm run start-review -- --baseline <sha> IS42
```

| Flag | Effect |
| --- | --- |
| `--plan` | dry run: read-only gates and the plan; no status, branch, worktree, PR, or launch |
| `--noprompt` | no additional prompt (not with `--prompt`) |
| `--prompt TEXT` | appends text to the flow prompt |
| `--model ID` | model for this run: explicit ID or `family:<prefix>` (newest version of the family, see [Configuration](configuration.md#model-families)); `auto` is rejected; default: `modelDefaults` in `.squad/heroes.json` |
| `--notmux` | no tmux, launch in the foreground (always on Windows) |
| `--preflight` | show the preflight report for this run (default: `flowPreflight.enabled`) |
| `--nopreflight` | skip the preflight report and the terminal setup for this run (not with `--preflight`) |
| `--slug SLUG` | branch slug for a new issue branch |
| `--baseline SHA` | review only: explicit starting point |
| `--help`, `-h` | help |

Exit codes: `0` ok, `1` gate or runtime failure, `2` Squad version problem, `64` usage error (unknown flag, blank value, conflicting references).

## Preflight and terminal setup

Optionally every flow shows a preflight report before the gates (`flowPreflight.enabled` in `.squad/heroes.json` or `--preflight`, see [Configuration](configuration.md#flow-preflight)). The report changes nothing and asks nothing, so it never blocks unattended runs with `--noprompt`. Each prerequisite shows `yes`, `no` or `error`:

- Copilot CLI installed (`copilot --version`) and signed in. Sign-in is checked offline: a set `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` or `GITHUB_TOKEN` variable (only the name is shown) or the active account in `$COPILOT_HOME/config.json`. Token validity and subscription are not checked.
- `gh` signed in for the resolved GitHub host (`gh auth token --hostname <host>`, offline; the output is discarded).
- `tmux` installed (always `no` on Windows; the flows run in the foreground there).
- One line per entry of `siblingRepositories` and `expectedFiles`. With empty lists no such lines appear.

A `no` does not stop the flow; the gates afterwards decide. The report ends with a hint on copying from tmux and VS Code.

When `vscodeMultiline` or `copilotMouse` is set, the preflight then sets up the terminal (never with `--plan`, which shows `planned`):

- **Shift+Enter in VS Code:** adds `{"key":"shift+enter","command":"workbench.action.terminal.sendSequence","args":{"text":"\u001b\r"},"when":"terminalFocus"}` at the start of the user `keybindings.json` (like Copilot's `/terminal-setup`). If the binding is already there, nothing is written. If another terminal binding already uses Shift+Enter, the preflight reports `conflict` and leaves the file unchanged. Comments and existing entries are kept. If the VS Code user directory is missing, nothing is created (`skipped`). In a Remote-SSH session the binding belongs in the local VS Code client.
- **Copilot TUI mouse:** only when `copilot help config` lists the `mouse` setting, the preflight runs `copilot config mouse false` (nothing happens if it is already `false`). Otherwise nothing changes. The flows turn off the tmux mouse for their session anyway.

The exact file paths per platform are listed in [Security](security.md#writes-outside-the-repository).

## Gates and typical errors

| Message (excerpt) | Cause and fix |
| --- | --- |
| `board status is "X", but starting requires "Ready to Implement"` | Set the status by hand; labels do not replace it. For `Needs Research` run `start-reqeng` first. |
| `is "Blocked"; refusing setup` | A human resolves the block and sets the status again. |
| `the label go:yes is missing (Tony, the Lead, sets it after the requirements are clarified)` | The first approval is missing: Tony (the Lead) sets `go:yes` once the requirements are clarified. The message always ends with "Both approvals are required" and also names the board status if it is not `Ready to Implement` either. Without a board the gate always applies; with a board it does not apply when resuming (status `In Progress`, worktree present). |
| `PR #n … is not linked to an issue; the work gate cannot run` | Start `start-work` with `IS<n>`; `PR<n>` also runs the same work gate. |
| `needs a squad:<member> label` | Name the responsible member with a `squad:<member>` label. |
| `the executor (…) must be the sole assignee` | Assign the issue to yourself only (`start-reqeng` does this automatically). |
| `is not on Project …` / `has no readable Status` | Add the issue to the Project and set its status. |
| `GitHub Projects write access (the project scope) is missing` | `gh auth refresh -s project`, rerun the flow. |
| `needs a branch slug` | The title yields no valid slug proposal: add `Branch-Slug (EN): …` to the issue or pass `--slug`. |
| `tmux session "IS42" already exists` | `tmux attach -t IS42` or `--notmux`. |
| `Branch … is checked out in …, but the canonical path … is occupied` | Inspect the occupied path and resolve it yourself; Heroes never forces. |
| `PR #n is still a draft` / `is a fork PR` | Mark it ready for review first; fork PRs are unsupported. |
| `must link exactly one issue that matches its head branch` | Branch `squad/<n>-<slug>` and exactly one `Closes #<n>` in the PR. |
| `the executor … is the PR author` / `neither a requested reviewer` | Only a non-author who is requested or already reviewed can start the review. |
| `must be "In Progress" for a review` | The linked issue is not `In Progress`. |
| `issue n must have exactly one open PR that closes it` | Use `PR<n>`. |
| `no explicit valid model` / `model is not available` | Pass a valid model ID or `family:<prefix>` with `--model`; `copilot config model ID` must work. |
| `no available model matches family:…` / `family:… cannot be resolved` | The prefix matches no versioned model ID, or the model list is offline without a cache: check the prefix, retry online, or pass an explicit ID. |
| `squad-heroes needs Squad 2.0.0 or newer` (exit 2) | See Troubleshooting. |

## Naming conventions

| Object | Form | Example |
| --- | --- | --- |
| Branch | `squad/<n>-<slug>` | `squad/42-export-button` |
| Issue worktree | `<repo>_IS_<n>` beside the main checkout | `app_IS_42` |
| Review worktree | `<repo>_PR_<n>` | `app_PR_17` |
| tmux session | `IS<n>` / `PR<n>` | `IS42` |

Worktrees sit beside the main checkout, never inside it. Reviews check out the exact PR head; a locally modified review worktree is not overwritten.

**Folder trust:** the flows launch Copilot with `COPILOT_ALLOW_ALL=true`, so the new worktree is trusted for this one session without a prompt (needed so Ralph can start them automatically). This loads the worktree's hooks, MCP servers, skills and plugins (consistent with `--yolo`) but changes no global configuration. Use it only in worktrees the flows created for your own repository. Details: [Installation](installation.md#copilot-folder-trust-worktrees).

## Labels

- `squad:<member>`: responsible team member (required for `start-work`); `squad`: triage inbox. Nothing assigns `squad:<member>` automatically: the stock Squad triage workflows are removed by the installer, so a human sets it (`start-reqeng` proposes the member).
- `go:` labels (only one per issue): `go:no` = not approved yet, the default for new tickets (form or the `defaults` job in `heroes-label-enforce.yml`); `go:needs-research` = the requirements are being clarified (set by `start-reqeng`, i.e. Pepper/ReqEng); `go:yes` = approval of the specification by **Tony (the Lead)** once the requirements are clarified; together with the status `Ready to Implement` (human) the dual approval for `start-work`.
  - **Cosmetic label sync (with board sync):** when a human moves the card in the Project from `Backlog` to `Needs Research`, the workflow `heroes-go-label-sync.yml` automatically sets `go:needs-research` (and removes `go:no`); from `Needs Research` back to `Backlog` it sets `go:no`. `go:no` and `go:needs-research` have **no effect whatsoever** (no gate, no flow); they are display only. The sync never touches `go:yes`: an issue that has `go:yes` stays unchanged. Latency: GitHub has no trigger for board changes (neither user nor organization Projects), and moving a card alone creates no event. The workflow runs whenever the issue is touched (comment, label, assignment, edit, ...), for that issue only; after a pure card move the label therefore follows at the next touch, or at the latest with the scheduled fallback run (about every 15 minutes); "Run workflow" in Actions gives an immediate effect. The board stays leading: a `go:` label set against the board is mirrored back to the board status by the next sync. Details: [Workflows](workflows.md).
- `release:yes` / `release:no`: release gate; exactly one per release PR.
- Creation: the installer creates `squad`, `squad:<member>`, `go:*` and `release:*` in the repository right after it writes the files (`--no-labels` skips it); both reset a differing colour/description of these labels to the Heroes definition, other labels stay untouched; `heroes-configure.yml` adds anything missing on a push of `.squad/team.md` or via `gh workflow run heroes-configure.yml` (needs `issues: write` and a first push).
- At most one label per family (`go:`, `type:`, `priority:`) is allowed; the "Heroes label exclusivity" workflow checks this.

## Review baseline

A review covers only what the PR adds compared to its target. The starting point comes from, in this order: `--baseline SHA`, then `reviewBaseline` in `.squad/heroes.json`, then the merge base of the PR base and head. Every value must be a local commit.

## Manual Project settings

For a Project newly created by Companion, the installer automatically configures the default view as a **Board grouped by `Status`**. Existing Projects and their views are not changed by this behavior. After configuring the Status field, the installer verifies the view returned by GitHub and stops on unexpected grouping; any partial state remains visible and is reported for recovery. The following steps still are not reliably available through the API; the installer lists them as a TODO block. In the Project under Settings > Workflows:

1. **Disable** the six built-in workflows: "Item closed", "Item reopened", "Pull request merged", "Code review approved", "Code changes requested", "Auto-close issue". They would overwrite the leading status.
2. **Keep** "Item added to project" enabled and set its target to `Set Status → Backlog`; without a target the workflow fails.
3. **Enable** "Auto-add to project" for this repository with filter `is:issue is:open`. Heroes workflows only update items already on the board and never add issues themselves; add existing issues once with `gh project item-add`.
4. Hide the `Done` and `Cancelled` columns in the board view.
   The installer shows the **Labels** field in the default view via the API (`updateProjectV2View`, `visibleFieldIds`) and verifies the response, so `go:yes` is visible on the cards. If it is missing anyway (for example in an existing Project), switch it on under "Fields" in the view.
5. Set the repository secret `HEROES_PROJECT_TOKEN` (PAT with `project`); the installer sets the variables `HEROES_BOARD_SYNC=enabled`, `HEROES_PROJECT_OWNER` and `HEROES_PROJECT_NUMBER` (needs admin rights, otherwise run `gh variable set` manually as printed by the installer).

## Troubleshooting

- **Squad version, CLI vs. repository.** The flow checks the `<!-- version: X.Y.Z -->` marker in `.github/agents/squad.agent.md`. If it is too old or missing, the CLI is probed as well and the error names both. Old CLI: `squad upgrade --self` as the normal user (never `sudo squad`). Old repository: `squad upgrade` inside the repository.
- **Conflicts on reinstall.** The installer asks once for all conflicting files. "Merge" replaces only Heroes sections (markers) in shared files such as `.squad/team.md`, `README.md`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/copilot-instructions.md`, and the workflows; "Heroes version" does the same for these files. Without markers, the Heroes block is inserted (in `README.md` after the first `#` heading, otherwise at the end); content outside the markers is never changed or removed. Heroes-owned whole files (prompts, scripts, skills, `PR_REQUIREMENTS.md`, `.github/ISSUE_TEMPLATE/standard.yaml`) are replaced by the Heroes version, with no backup. The seed files `.github/prompts/*.custom.md`, `.github/copilot-instructions.custom.md`, `.github/PULL_REQUEST_TEMPLATE.custom.md`, and `.squad/agents/<name>/customizing.md` are never part of a conflict and are never overwritten, so keep your own customizations there (see [Configuration](configuration.md#prompt-layers)).
- **Update/reinstall.** Run `squad plugin install` again, then rerun the installer (`--dry-run` first). Delete an old `.squad/heroes.json` from an earlier state beforehand.
- More failure patterns: [Recovery](recovery.md).

## FAQ

- **May I use labels instead of the status?** No. The board status is leading.
- **Who sets `In Progress`?** `start-work` (from `Ready to Implement`), not the board.
- **Why does my review fail although the PR is ready?** Usually the reviewer request is missing, or the issue is not `In Progress`.
- **Can I work without tmux?** Yes, with `--notmux`; on native Windows this is automatic.
- **What happens on a merge into a later deployment branch?** Nothing changes in the status; only merges into the integration branch trigger the sync. The "Heroes PR target guard" workflow closes PRs that do not come from the previous stage.
- **Can I customize the prompts?** Only through `.github/prompts/common.custom.md` (all flows) and `.github/prompts/<flow>.custom.md` (`startreqeng`, `startwork`, `startreview`); the start scripts append them in that order, and the prompts also read them when invoked directly in Copilot. Base gates stay in force. The installer creates these files once and keeps your edits on every reinstall.
- **Can I adapt the agents to my project?** Yes, in `.squad/agents/<name>/customizing.md` (project context, paths, tools, target values, own rules). The charter stays generic; the layer is created once and never overwritten. Project-wide Copilot instructions belong in `.github/copilot-instructions.custom.md` in the same way; the Heroes section in `.github/copilot-instructions.md` tells Copilot to read it.
