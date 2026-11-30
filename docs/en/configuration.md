# Configuration

## State

`.squad/heroes.json` is the sole Companion metadata file. Schema v1 contains the immutable profile value `001`, repository, branches, language, flow models, ownership, extensions, and recovery data. Unknown keys, values, or types fail closed. An existing `typescript-development` value migrates once to `001` on the next plan.

`reviewBaseline` is optional and never prompted: new installations have none, a stored value is preserved on updates, and the hidden `--review-baseline SHA` option sets it (a full local commit ID that replaces the starting point of reviews). Without it, a review covers only what the pull request changes compared to its target branch. `start-review --baseline SHA` overrides it for a single run.

`recovery.targets` stores SHA-256 baselines and confirmed decisions for active targets. It never replaces `.squad/plugins/*`. The installer reads state in the consumer repository; updates show existing values as labeled defaults.

## Profiles

Profile 001 is displayed exactly as `001 Typescript developer project`. Its versioned local source is under `.squad/001/`; active agents are under `.squad/agents/`.

| Role | Agent |
| --- | --- |
| Lead architect | Tony |
| Requirement engineer | Pepper |
| Backend engineer | Bruce |
| Tester | Clint |
| Documentation | Maria |
| Frontend engineer | Natasha |
| DevOps specialist | Nick |

Agents, skills, and type-specific overrides come from 001. The three flows remain shared and are not duplicated below `.squad/001/`.

## Models

Installation and defaults use `--model-reqeng`, `--model-work`, and `--model-review`. Interactive selection accepts arrows or `j`/`k`; Enter confirms and Escape/`q` cancels. Numbers do not select.

The Companion resolves each model against the authorized catalog and passes the ID unchanged. There is no cache, family, team, prompt, or cross-flow fallback. `--model ID` overrides only the current launcher run. Discovery uses `copilot help config`; if it fails, the installer shows a labeled, verified fallback list.

## Deployment branches

Exactly one to three names are valid. Noninteractive mode requires `--deployment-branches 1|2|3` and the matching `--deployment-branch-N` arguments. Names are not normalized or guessed and render into state and five workflows.

## Prompt layers

Only paths listed in `.github/prompts/addon.config.json` load. Their order and additive combination are binding; base gates cannot be weakened. Symlinks, traversal, globs, invalid UTF-8, and files over 256 KiB are rejected.

## Board sync

Board sync is opt-in and requires the complete closed `extensions.board-sync` schema (extension `schemaVersion` 4): `owner` and `number` only. The Project board status is leading, together with `go:yes` as specification approval; humans move issues at the human gates and labels never drive status. The installer decides everything else and never asks for it: the single-select field is always named `Status` and has the seven fixed options `Backlog`, `Needs research`, `Ready to Implement`, `In Progress`, `In Review`, `Blocked`, `Done` (one constant in `src/config.mjs`, also used by the sync and configure workflows). The former `statusMap` (label-to-status), `statusField` and `statusOptions` keys, and the `--project-status-map` / `--project-status-options` flags, were removed: such keys in `.squad/heroes.json` fail closed (`extension_status_map_removed`, `extension_status_field_removed`, `extension_status_options_removed`); the installer's own earlier board-sync state (schema 1-3, including these keys) is migrated automatically: obsolete keys are dropped, `owner` and `number` are kept and re-verified against the board, a notice is shown, and a dry-run writes nothing. Unknown keys and newer schemas still fail closed, as do the removed CLI flags.

The owner derives from the repository. After the `project` scope check, the interactive installer lists the owner's Projects (`gh project list`, `gh project field-list`) and looks for a single-select field named `Status` (a fixed name, never asked for) with the fixed Heroes options. One exact match (all options present; extra options are reported only) is offered for use. A Project that lacks the `Status` field or some options is offered for modification, which adds the field and/or the missing options. Without a match, Companion creation, manual creation, or cancellation is offered. Nothing is written without explicit confirmation, and `--dry-run` only reports the plan. In non-interactive mode, an explicit `--project-number` that lacks the field or options requires `--adapt-project` (without `--dry-run`). The Project is checked for `viewerCanUpdate` before planning and mutation. Explicit `--project-number` overrides pass the same checks.

GitHub's built-in Project workflows cannot be disabled via API. The installer therefore prints a manual hint: disable "Item closed", "Item reopened", "Pull request merged", "Code review approved", "Code changes requested" and "Auto-close issue"; keep "Item added to project" (Backlog) enabled.

`--create-project` is an approval flag, not a boolean, and CI must provide a concrete `--project-title`. Dry-run uses `PLANNED_CREATE` and `{{PROJECT_NUMBER}}`; apply creates once, resolves the real number, idempotently configures schema and repository link, and stores the number.

Project workflows use the fixed `HEROES_PROJECT_TOKEN` expression. Project v2 accepts a classic PAT with only `project` or a fine-grained PAT with Projects read/write. Repository issue/PR access uses `${{ github.token }}`. The installer renders only the fixed expression and stores or logs no token value.
