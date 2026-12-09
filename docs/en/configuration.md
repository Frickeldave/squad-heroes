# Configuration

## State

`.squad/heroes.json` is the sole Companion metadata file. Schema v1 contains the immutable profile value `001`, repository, branches, language, flow models, optional runners, optional flow preflight, ownership, extensions, and recovery data. Unknown keys, values, or types fail closed.

`reviewBaseline` is optional and never prompted: new installations have none, a stored value is preserved on updates, and the hidden `--review-baseline SHA` option sets it (a full local commit ID that replaces the starting point of reviews). Without it, a review covers only what the pull request changes compared to its target branch. `start-review --baseline SHA` overrides it for a single run.

`recovery.targets` stores SHA-256 baselines and confirmed decisions for active targets. It never replaces `.squad/plugins/*`. The installer reads state in the consumer repository; updates show existing values as labeled defaults.

## Profiles

Profile 001 is displayed exactly as `001 Typescript developer project`. Its source is in the installed plugin under `.squad/templates/squad-heroes/companion/.squad/heroes/001/`; active agents are under `.squad/agents/`.

| Role | Agent |
| --- | --- |
| Lead architect | Tony |
| Requirement engineer | Pepper |
| Backend engineer | Bruce |
| Tester | Clint |
| Documentation | Maria |
| Frontend engineer | Natasha |
| DevOps specialist | Nick |

Agents and type-specific overrides come from 001. Skills (including Humanizer) are shared across project types: they live in `.squad/heroes/skills/` and are installed through the companion catalog under `.github/skills/`. The three flows remain shared as well and are not duplicated per project type.

## Models

Installation and defaults use `--model-reqeng`, `--model-work`, and `--model-review`. Interactive selection accepts arrows or `j`/`k`; Enter confirms and Escape/`q` cancels. Numbers do not select.

Each value in `modelDefaults` (and `--model`) is either an explicit model ID or a family `family:<prefix>`. `auto` is always rejected. An explicit ID is passed unchanged; the flow checks with `copilot config model ID` that the account can use it. `--model` overrides only the current launcher run. Discovery uses `copilot help config`; if it fails, the installer shows a labeled, verified fallback list.

### Model families

`family:<prefix>` resolves at every flow start to the highest numeric version of the prefix in the live model list of `copilot help config`, so new model versions need no change in `.squad/heroes.json`:

```json
"modelDefaults": { "reqeng": "family:claude-opus", "work": "family:gpt-5", "review": "claude-sonnet-5.5" }
```

- The prefix must end at a `-` boundary that is directly followed by a numeric version: `family:claude-opus` matches `claude-opus-5.5` and `claude-opus-6`. A prefix may contain the start of the version: `family:gpt-5` matches `gpt-5` and `gpt-5.4`, but never `gpt-55`.
- IDs with a suffix after the version (`-mini`, `-codex`, `-fast`, …) do not belong to the family; `family:gpt` does not match `gpt-5-mini` or `gpt-5.3-codex`.
- Versions compare numerically per component (`4.10` is newer than `4.9`).
- Order: live model list → cache `.squad/.heroes-cache/models.json` → the explicit model from `modelDefaults` (only when `--model family:…` overrides it) → clear error. There is no silent `auto` and the verified installer fallback list never resolves a family.
- The flow writes the cache after every successful read of the model list. The directory contains its own `.gitignore` (`*`), so the cache is never committed.
- The flow prints the result to stderr, for example `Model for work: family:claude-opus -> claude-opus-6 (Copilot model list)`, and checks the resolved ID like an explicit one. The installer also reports the current resolution of configured families.

## Deployment branches

Deployment branches are the branches that finished work is merged into (for example only `main`, or `dev` and `main`). CI, badge updates and the optional board sync run for exactly these branches, and a merged pull request into the integration branch moves its issue from `In Progress` to `In Review`. The **first** name is the integration branch: base of new issue branches, target of the draft PRs of the flows and the only merge target that triggers the status sync (`HEROES_SYNC_BASE_BRANCH`); via the PR target guard, each further stage accepts PRs only from the previous stage. Exactly one to three names are valid. Noninteractive mode requires `--deployment-branches 1|2|3` and the matching `--deployment-branch-N` arguments. Names are not normalized or guessed and render into state and four workflows (CI, PR target guard, board sync, badges).

## Runners

`runners` sets the runner for the `heroes-*` workflows. The key is optional; without it every workflow runs on `ubuntu-latest`.

```json
"runners": {
  "default": ["self-hosted", "linux"],
  "workflows": { "heroes-ci": ["self-hosted", "large"] }
}
```

- `default`: labels for all Heroes workflows.
- `workflows`: labels per workflow (file name without `.yml`); wins over `default`. Allowed are `heroes-ci`, `heroes-configure`, `heroes-go-label-sync`, `heroes-issue-defaults`, `heroes-label-enforce`, `heroes-pr-target-guard`, `heroes-release-label`, `heroes-sync-project-board`, `heroes-update-badges`.
- Each value is an array of 1 to 10 unique labels made of letters, digits, `.`, `_` and `-` (at most 100 characters). A job needs a runner that has all labels. Invalid values stop the installer and the state check with a message naming key and value.

On the first run the wizard asks once for the labels of all workflows (default `ubuntu-latest`) and optionally for different labels per workflow; the answer is stored in `.squad/heroes.json`. Later runs do not ask again; an existing installation without `runners` is asked once on the next wizard run (the default `ubuntu-latest` changes no workflow). Non-interactively, `--runner LABEL[,LABEL...]` (`default`) and the repeatable `--runner-workflow WORKFLOW=LABEL[,LABEL...]` set the mapping; a later run with switches replaces `default` and adds or replaces the named workflows, other stored overrides stay. To change it, edit `.squad/heroes.json` or run the installer again with these switches. See [Workflows](workflows.md#runners).

`badges` (optional) configures the README badges: workflow status badges, issues, pull requests, release and custom badges. See [Workflows](workflows.md#readme-badges).

## Default issue labels

`defaultIssueLabels` (optional) lists project labels that every new issue gets in addition to `go:no` and `squad`, for example `["priority:p1", "type:feature"]`. The installer writes them into `labels:` of the issue form (`.github/ISSUE_TEMPLATE/standard.yaml`) after `go:no` and `squad`; `heroes-issue-defaults.yml` adds them on `issues: opened` for issues created any other way (CLI, API). A scoped default (`priority:p1`) is skipped when the issue already has a label of the same scope (`priority:p2`), so an explicit choice at creation wins; an unscoped default is only added when missing. `go:no` is always set first and on its own, so a missing project label never costs the approval default.

Heroes neither creates nor deletes these labels: create them in the repository yourself. GitHub silently ignores a missing label in the web form, while `heroes-issue-defaults` fails visibly. Up to 10 unique names with 1 to 50 characters are allowed, without leading or trailing spaces, commas, quotes, backslashes, or control characters; `go:*` and `squad` are rejected because Heroes manages them. Non-interactively, `--default-issue-labels LABEL[,LABEL...]` sets the list and `--no-default-issue-labels` removes it; a run without either switch keeps the stored list. The wizard does not ask for it.

## Flow preflight

`flowPreflight` (optional) controls the preflight report and the terminal setup of the start flows. Without the key no preflight runs and there are no project-specific assumptions.

```json
"flowPreflight": {
  "enabled": true,
  "siblingRepositories": ["shared-data"],
  "expectedFiles": [".env.local"],
  "vscodeMultiline": false,
  "copilotMouse": false
}
```

- `enabled` (`true`/`false`, default `false`): report before every flow start. `--preflight` shows it for one run even without `enabled`; `--nopreflight` suppresses report and terminal setup for one run.
- `siblingRepositories` (default empty): directory names next to the main checkout (no `/`, not `.` or `..`) that should be cloned Git repositories.
- `expectedFiles` (default empty): paths relative to the main checkout (no `..`, not absolute). Only the existence of the file is checked; it is never read.
- `vscodeMultiline` (default `false`): adds the Shift+Enter binding for multi-line input to the VS Code `keybindings.json`.
- `copilotMouse` (default `false`): turns off the mouse capture of the Copilot TUI (`copilot config mouse false`), only when `copilot help config` lists the `mouse` setting.

Each list allows at most 50 unique entries. Invalid values stop the installer and the state check. The terminal setup only runs together with the preflight and never with `--plan`. Flow and output are described in the [User guide](user-guide.md#preflight-and-terminal-setup), the written files in [Security](security.md#writes-outside-the-repository).

## Prompt layers

Every start flow appends up to two project-owned files to its base prompt, found by name only: first `.github/prompts/common.custom.md` (for all flows), then `.github/prompts/<flow>.custom.md` (`startreqeng`, `startwork`, or `startreview`). Every appended layer starts with the line `PROJECT_LAYER: <path>`. An HTML comment (`<!-- ... -->`) at the very top of a file is a note for humans and is not appended; comments further down stay. A missing file is skipped silently, and so is an empty file or one that holds only that leading comment. There is no configuration file; no other file names are ever loaded. The flow stops on symlinks, files that are not regular files, invalid UTF-8, files over 256 KiB, content that looks like credentials (GitHub tokens, private keys), and paths whose real path lies outside the working directory.

The base prompts name both files themselves. When you invoke a prompt directly in Copilot (without a start script), Copilot therefore reads the layers too. When the start script has already appended them as `PROJECT_LAYER`, Copilot does not read them again. Layers supplement the base rules but never weaken a gate.

The four `*.custom.md` files are seed files: the installer creates them in the configured language when they are missing and never overwrites them afterwards, regardless of `--conflict-policy` or `--decisions`. The next installer run creates a deleted file again. To switch a layer off permanently, empty the file instead of deleting it: the start flow then appends no `PROJECT_LAYER` section for it. When the Heroes template of a seed file changes, the plan only prints a notice; compare with `.squad/templates/squad-heroes/companion/.squad/heroes/companion/` and adopt changes manually.

Every agent also has a customizing layer `.squad/agents/<name>/customizing.md` with the same seed rules. The charter is generic and points to it; project-specific paths, tools, target values, and additional rules belong only in the layer. It supplements the charter but never weakens its gates.

Project-wide Copilot rules (context, build/test/lint, code conventions, documentation language, additional rules) belong in `.github/copilot-instructions.custom.md`, also a seed file. Copilot does not load it automatically: the first rule of the Heroes section in `.github/copilot-instructions.md` tells Copilot to read it before every task. On a conflict, the governance, security, and gate rules of the Heroes section win. Content outside the Heroes section of `.github/copilot-instructions.md` is kept as well, but the custom file is the intended place.

| Files | Owner | On reinstall |
| --- | --- | --- |
| `.github/prompts/common.custom.md`, `.github/prompts/<flow>.custom.md`, `.github/copilot-instructions.custom.md`, `.github/PULL_REQUEST_TEMPLATE.custom.md`, `.squad/agents/<name>/customizing.md` | project | created once, then kept |
| `.squad/team.md`, `.squad/routing.md`, agent charters, `README.md`, `.github/copilot-instructions.md`, `.github/PULL_REQUEST_TEMPLATE.md`, workflows | shared | only the Heroes marker section is managed; edit outside the markers |
| prompts (`*.prompt.md`), scripts, skills, `PR_REQUIREMENTS.md`, issue form, `.husky/pre-push` | Heroes | replaced; do not edit locally |

Earlier layouts used `.github/prompts/addon.config.json`, `.github/prompts/addon-layers/*.md`, and `.github/instructions/customizing.instructions.md`. These files are no longer read. When they match Heroes stock content, the installer removes them (along with folders that become empty). Locally modified files stay, and the plan names where their content belongs on every run until you delete them:

| Old file | Move content into |
| --- | --- |
| `.github/prompts/addon-layers/common.md` | `.github/prompts/common.custom.md` |
| `.github/prompts/addon-layers/<flow>.md` | `.github/prompts/<flow>.custom.md` |
| `.github/prompts/addon.config.json` | `.github/prompts/common.custom.md` or `<flow>.custom.md`: the content of your own layer files listed there (the list itself goes away) |
| `.github/instructions/customizing.instructions.md` | `.github/copilot-instructions.custom.md` (without front matter) |

The installer never deletes your own layer files with other names in `.github/prompts/addon-layers/`; as long as the folder still contains files after the cleanup, the plan lists them in a note.

Move the content, then delete the old file and run the installer again.

## Pull request files

| File | Purpose | Management |
| --- | --- | --- |
| `.github/PR_REQUIREMENTS.md` | rules every PR must meet (issue reference, target branch, scope, tests, draft) | whole file, owned by Heroes, replaced |
| `.github/PULL_REQUEST_TEMPLATE.md` | form for the PR description; GitHub fills it into every new PR | only the Heroes marker section is managed |
| `.github/PULL_REQUEST_TEMPLATE.custom.md` | project-specific sections of the PR template (for example a release checklist) | seed file, owned by the project, never overwritten |

GitHub reads only `.github/PULL_REQUEST_TEMPLATE.md`, so the installer renders the content of `.github/PULL_REQUEST_TEMPLATE.custom.md` on every run at the end of the Heroes section, right before its end marker. The leading HTML comment of the custom file is guidance and is not copied; an empty file or one with only that comment adds nothing. Edit the custom file, not its copy inside the markers, and run the installer again: the next run updates the Heroes section without a conflict as long as nobody edited the section locally. Squad Heroes markers in the custom file, symlinks, files that are not regular files, invalid UTF-8, and files over 64 KiB stop the installer. Content outside the markers of `.github/PULL_REQUEST_TEMPLATE.md` stays as before; the custom file is the intended place for project sections.

GitHub uses only one PR template. When another spelling sits next to `.github/PULL_REQUEST_TEMPLATE.md` in the root, `.github/`, or `docs/` (for example a lowercase `pull_request_template.md` or a `pull_request_template/` folder), the installer warns in the plan and apply output. It deletes nothing and does not abort. Move your own additions into `.github/PULL_REQUEST_TEMPLATE.custom.md` and delete the duplicate in the project. `.github/PULL_REQUEST_TEMPLATE.custom.md` itself is not a duplicate: GitHub does not read it.

## Board sync

Board sync is opt-in and requires the complete closed `extensions.board-sync` schema (extension `schemaVersion` 1): `owner` and `number` only. The Project board status is leading, together with `go:yes` (from Tony, the Lead) as dual approval for `start-work`; humans move issues at the human gates and labels never drive status. The installer decides everything else and never asks for it: the single-select field is always named `Status` and has the eight fixed options, in this order: `Backlog`, `Needs Research`, `Ready to Implement`, `In Progress`, `In Review`, `Blocked`, `Done`, `Cancelled` (`Blocked`, `Done` and `Cancelled` are set by humans only; one constant in `src/config.mjs`, also used by the sync and configure workflows).

The owner derives from the repository. After the `project` scope check, the interactive installer lists the owner's Projects (`gh project list`, `gh project field-list`) and looks for a single-select field named `Status` (a fixed name, never asked for) with the fixed Heroes options. Option names are compared ignoring case and surrounding whitespace. One exact match (all names, the order and no extra options) is offered for use. A Project that differs is offered for modification after confirmation: the plan lists `rename "In progress" -> "In Progress"` (option id and assigned items are kept; `Needs research` becomes `Needs Research` the same way), `add "Cancelled"`, `remove option: Ready` and `reorder options: ...` (only when the order differs), and the confirmation question repeats this list. Extra non-Heroes options such as GitHub's default `Ready` are removed only if no item uses them; an option that is still in use (or cannot be checked) is kept with a warning and a TODO item to move the items and delete it manually. Nothing is deleted without that confirmation, and `--dry-run` writes nothing. The API can order options and set a view to `BOARD_LAYOUT`, but it cannot configure an explicit board grouping or hide board columns (a view configuration only controls visible fields), so the TODO list still asks you to hide `Done` and `Cancelled` in the board view. Already duplicated variants are only reported as a warning with a manual cleanup hint. Without a match, Companion creation, manual creation, or cancellation is offered. Nothing is written without explicit confirmation, and `--dry-run` only reports the plan. In non-interactive mode, an explicit `--project-number` that lacks the field or options requires `--adapt-project` (without `--dry-run`). The Project is checked for `viewerCanUpdate` before planning and mutation. Explicit `--project-number` overrides pass the same checks.

GitHub's built-in Project workflows cannot be disabled via API. The plan only says "Manual steps follow at the end." (a dry run previews the list). After "Installation complete" the installer prints one separated, numbered `TODO – what you still have to do` block (heading in cyan on a TTY without `NO_COLOR`): 1. open the Project (link, owner, number); 2. in Project settings > Workflows disable "Item closed", "Item reopened", "Pull request merged", "Code review approved", "Code changes requested" and "Auto-close issue" (one line each), 3. keep "Item added to project" enabled (or enable it) and set its target to Set Status → Backlog, because its target cannot be read or set via API and the workflow fails without it; 4. enable "Auto-add to project" for this repository with filter `is:issue is:open` (Heroes workflows only update items already on the board and never add issues; if an enabled "Auto-add to project" workflow is found, the item only asks to check its repository filter, which the API cannot read); 5. hide the columns `Done` and `Cancelled` in the board view; 6. only if duplicate status options were found, delete them in the Status field settings; 7. one item per extra option that is still in use (move its items, then delete it). The installer reads the Project's workflows (`ProjectV2.workflows`) and lists only built-in workflows that are still enabled; if all are already disabled the item is omitted, and if they cannot be read all six are listed. Whether board columns are hidden cannot be read or set via API, so items 3 to 5 always stay. The wizard asks (y/N) before adapting an existing Project, also for a stored or explicit project number and in `--dry-run`, unless `--adapt-project` is given.

`--create-project` is an approval flag, not a boolean, and CI must provide a concrete `--project-title`. Dry-run uses `PLANNED_CREATE` and `{{PROJECT_NUMBER}}`; apply creates once, resolves the real number, idempotently configures schema and repository link, and stores the number. Only for a Project actually created in that run, view 1 is then changed to a `BOARD_LAYOUT` named `Board` with the supported `updateProjectV2View` GraphQL mutation. GitHub supplies a Board's default `Status` grouping for that operation; although `groupByFields` is readable, `UpdateProjectV2ViewInput` exposes no writable grouping field. In the same call Companion also sets the field `Labels` as a visible card field through `configuration.visibleFieldIds` (the already visible fields are kept) and verifies in the response that it is visible; otherwise it stops with a hint. Companion therefore accepts the implicit default grouping (empty `groupByFields`) or an explicitly returned Status grouping and stops on any other response. If apply recovers an existing same-title Project, its view is left unchanged.

The sync workflow runs only when the repository variable `HEROES_BOARD_SYNC` is `enabled` (`gh variable set HEROES_BOARD_SYNC --body enabled`); the installer sets it itself with board sync (plan line; `--no-board-sync-variable` skips this). Without admin rights it stops with the manual command `gh variable set HEROES_BOARD_SYNC --body enabled --repo owner/repo`. It also sets `HEROES_PROJECT_OWNER` and `HEROES_PROJECT_NUMBER` for `heroes-configure.yml` (`configure_project`); without rights it only skips them with the manual commands.

Project workflows use the fixed `HEROES_PROJECT_TOKEN` expression. Project v2 accepts a classic PAT with only `project` or a fine-grained PAT with Projects read/write. Repository issue/PR access uses `${{ github.token }}`. The installer renders only the fixed expression and stores or logs no token value.
