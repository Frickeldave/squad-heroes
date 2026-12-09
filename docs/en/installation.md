# Installation

## Prerequisites

- Node.js 20+, npm, and `git` on Linux or macOS. Native Windows (without WSL) is supported for the start flows; they run in the foreground there (`--notmux`). The installer on Windows is best effort.
  - Windows limits for the start flows: an npm-installed `copilot.cmd`/`squad.cmd` is started as `node <entry point>` without `cmd.exe`, so the prompt keeps its line breaks and may be up to about 32,000 characters (Windows process limit). A `.cmd`/`.bat` wrapper without a recognizable Node entry point has to run through `cmd.exe`: line breaks in arguments become spaces, and if the command line would exceed 8,191 characters the flow stops before the start with a clear error. Remedy: install the CLI with npm or as a native `.exe`, use WSL, or shorten the prompt (for example the issue body).
- Stable Squad 2.0.0 or later.
- Authenticated `gh` with repository read/push permission. On GitHub Enterprise log in for that host, see [GitHub host](#github-host-github-enterprise).
- Writable `project` scope, including for a full dry-run. `read:project` only supports isolated reads.
- Exactly one stable `<!-- version: X.Y.Z -->` marker in `.github/agents/squad.agent.md`.

The Companion checks these gates before menus and writes. It never asks for tokens.

Before the first question (also without a TTY and with `--dry-run`) the installer runs a startup preflight: Node.js version, target directory, `gh` installed and logged in, Squad CLI and repository marker. All failures are shown together and nothing is changed. Checks that need your input (for example `--repository` access) follow as soon as the value is known.

After that, the TTY installation starts with the "Project type" arrow-key menu. It currently contains exactly `001 Typescript developer project`. Non-TTY operation must explicitly pass `--project-type 001`; no implicit default replaces the menu.

## GitHub host (GitHub Enterprise)

Heroes passes the GitHub host explicitly to every `gh` call (installer, flows, release gate and workflow scripts), so a token for an Enterprise host is never sent to github.com. The host is resolved in this order:

1. `GITHUB_SERVER_URL` (for example `https://acme.ghe.com`; GitHub Actions sets it),
2. `GH_HOST` (host name only, for example `ghes.example.com`),
3. the host of the `origin` remote of the repository (https, `git@host:owner/repo` or `ssh://`),
4. otherwise `github.com`.

A set but invalid `GITHUB_SERVER_URL` or `GH_HOST` stops the run before any `gh` call. An SSH host alias from `~/.ssh/config` (a remote host without a dot, such as `git@github-work:owner/repo`) is not a host and is ignored; set `GH_HOST` in that case. Log in once per host:

```bash
gh auth login --hostname acme.ghe.com --web
gh auth status --hostname acme.ghe.com
```

Without any of these sources and with a github.com remote nothing changes. On Enterprise hosts the scripts pass `--repo host/owner/repo` and mirror an Actions `GH_TOKEN` into `GH_ENTERPRISE_TOKEN` for the child `gh` process.

## Installer language

The exact priority is explicit `--language de|en` > the language in an existing `.squad/heroes.json` > normalized system locale (`LC_ALL`, then `LC_MESSAGES`, then `LANG`, then `LANGUAGE`). Only `de` and `en` are supported; locale forms such as `en_US.UTF-8` normalize only to `en`. Explicit and stored values must be exactly `de` or `en`. The neutral `C`/`POSIX` locale (including `C.UTF-8`, the default on many CI runners) and a missing locale select English. Other unsupported or ambiguous values fail clearly. There is no silent language mix and no partial translation. If the locale is unsupported, rerun with `--language de` or `--language en`. External Squad/GitHub CLI language is outside this product contract.

The same language applies to every installed text: team and routing sections, prompts, prompt layers, skills, PR template, `PR_REQUIREMENTS.md`, issue form, Copilot instructions including `copilot-instructions.custom.md`, charters, and agent layers. Each of these files exists exactly once in the selected language. Language-independent by design are scripts, workflows (their closing comment follows the language), and the humanizer skill, which ships `de-DE.md` and `en-US.md` together. The installer creates no additional language copies (`.de.md`/`.en.md`); both language versions exist only in the plugin distribution under `.squad/templates/squad-heroes/companion/`, which it reads from. When you switch the language with `--language`, the installer asks once about `.squad/heroes.json`; after that, Heroes sections and unchanged Heroes whole files follow the new language, and locally changed whole files go through the normal conflict dialog. Seed files (`.github/prompts/*.custom.md`, `.github/copilot-instructions.custom.md`, `.github/PULL_REQUEST_TEMPLATE.custom.md`, agent layers) belong to the project and keep their language; the plan reports the changed template. To get them in the other language, delete them and install again.

For maintainers: the companion catalog `.squad/heroes/companion-targets.json` defines which source is installed where. A language-dependent entry carries `{{language}}` in its `source` path (for example `routing.{{language}}.md`); the installer substitutes `de` or `en`. `scripts/validate-product.mjs` (part of `npm run check`) requires every target ending in `.md` and every target below `.github/ISSUE_TEMPLATE/` to use such a `{{language}}` source whose de and en files differ. If a target is language-independent by design, its entry sets `"languageIndependent": "<reason>"` instead, for example for the bilingual humanizer skill. The check rejects targets with a `.de.*`/`.en.*` language suffix. The reason is required and must not be empty; the check rejects `languageIndependent` combined with `{{language}}`.

Help is not a special case: `--language de --help` and `--help --language de` produce German Companion help; the equivalent applies to `en`. Companion help never adopts the language of external `ls --help`, `gh help`, or similar output.

## Install the plugin

```bash
git clone https://github.com/Frickeldave/squad-heroes.git /path/to/squad-heroes
squad plugin validate /path/to/squad-heroes
squad plugin dry-run /path/to/squad-heroes
squad plugin install /path/to/squad-heroes
squad plugin enable squad-heroes
squad plugin verify
```

This **plugin distribution plan** targets only `templates/squad-heroes/companion/`. It contains the installer, runtime, scripts, workflows, Humanizer files, and resources, but does not change active root scripts or `.github/` files.

**Required next step:** `squad plugin install` does not run the Companion, not even on an update. Until the Companion is activated (next section), there is no `.squad/heroes.json`, and nothing under `.squad/agents/` or `.github/` changes. The charters in `.squad/templates/squad-heroes/companion/` already reference `.squad/agents/<name>/customizing.md`, but that file is only created by the Companion apply (see [Recovery](recovery.md#companion-not-activated)).

## Activate the Companion

```bash
node .squad/templates/squad-heroes/companion/scripts/install \
  --target "$PWD" \
  --dry-run
```

The separate **Companion activation plan** is a concise summary, not a raw JSON dump. It groups files to add, existing files to merge, Project actions, unchanged files, and totals:

```text
Plan: <N> add, 2 merge, 0 unchanged, 0 Project actions, 0 conflicts; Project state: off.
Examples: scripts/start-work.mjs, .github/workflows/heroes-ci.yml, .github/prompts/startwork.prompt.md.
Dry run: <N> add, 2 merge, 0 unchanged, 0 Project actions, 0 conflicts; no changes.
```

Normal output shows at most three representative paths and never the complete target list. `--plan-json plan.json` retains every technical entry; that detail mode must be selected explicitly.

The plan also lists `package.json`. Without one, the installer creates a minimal file: `name` from the repository part of `owner/repo` (lowercase, npm-valid), `version` `0.1.0`, `private: true` and the `npm run` scripts. An existing file only gets a missing `name` and/or `version` (in front of the existing keys) plus the scripts; existing values are never overwritten and the key order is kept. The conflict policy applies as usual (`keep` leaves the file untouched, `cancel` aborts). The release gate needs this version, see [Workflows](workflows.md#version-and-release-label).

Review it, then run the same command without `--dry-run`. Only that step writes. Repeating unchanged input is a no-op. Use `--plan-json plan.json` to write the machine-readable plan to a file, or `--json-plan` for explicit JSON on stdout.

TTY menus use arrows or `j`/`k`, Enter, Escape, and `q`. Without a TTY, model and Project flags are required:

Pressing Ctrl+C at any menu, confirmation, or readline prompt immediately exits with status 130 and prints `Cancelled with Ctrl+C. No change made.` The installer restores raw mode and the cursor, closes readline, and removes key listeners. No later plan or apply stage resumes. If Ctrl+C arrives while a synchronous `gh` operation is still returning, the installer waits only for that operation to end and then stops before any next external mutation or file write; inspect remote recovery guidance if that operation itself was mutating. A second Ctrl+C forces termination after cleanup.

Wide TTYs show a small local Squad Heroes block/ASCII mark beside a localized explanation of the current section (profile, authentication, models, Project, plan, conflict, or apply) and the next action. Narrow terminals receive wrapped text without the mark; piped/non-TTY output receives neither banner. The banner never inspects host, OS, CPU, disk, memory, or other system details.

```bash
node .squad/templates/squad-heroes/companion/scripts/install \
  --target "$PWD" \
  --repository owner/repository \
  --project-type 001 \
  --language en \
  --deployment-branches 2 \
  --deployment-branch-1 main \
  --deployment-branch-2 int \
  --model-reqeng mai-code-2 \
  --model-work claude-sonnet-5.5 \
  --model-review gpt-6.1-terra \
  --dry-run
```

Conflicts stop before writes. The TTY first prints a short explanation and the affected files (path and kind of conflict, limited to twelve entries), then asks exactly one question for all conflicting files: `Merge (recommended)` (preselected; only Heroes sections are added or updated, files that Heroes owns completely, such as prompts and scripts, cannot be merged and are replaced with the Heroes version; local edits to them are lost and no backup is written), `Use Heroes version` (replaces Heroes sections or Heroes-owned whole files, no backup), `Keep my version`, or `Cancel`. `history.md` is only ever appended to. `Show details / diff` is optional and bounded. Non-interactively, `--conflict-policy` applies the same choice to all conflicts, and `--decisions` per target still applies. `.github/prompts/common.custom.md`, `.github/prompts/<flow>.custom.md`, `.github/copilot-instructions.custom.md`, `.github/PULL_REQUEST_TEMPLATE.custom.md`, and `.squad/agents/<name>/customizing.md` are seed files: created only when missing, never a conflict and never overwritten by any choice (see [Configuration](configuration.md#prompt-layers)).

CI passes per-file decisions through `--decisions` (values: `use`, `keep`, `merge`, `abort`):

```json
{
  ".squad/team.md": "merge",
  ".squad/routing.md": "merge"
}
```

The installer reads the profile and charters directly from the plugin payload `.squad/templates/squad-heroes/companion/.squad/heroes/001/`; none of it is copied into the project. Each agent gets exactly one charter in the configured language under `.squad/agents/<name>/charter.md`, next to the project-owned customizing layer `.squad/agents/<name>/customizing.md`, which is seeded once. Shared ReqEng, Work, and Review launchers, prompts, workflows, and skills (including Humanizer under `.github/skills/humanizer/`) remain singletons in the shared bundle.

## Copilot folder trust (worktrees)

Copilot would ask `Do you trust the files in this folder?` on every start in the worktree folder `<repo>_IS_<n>` or `<repo>_PR_<n>` (a sibling of the main checkout). Because Ralph will start the flows automatically, no manual confirmation may be required: the flows therefore launch Copilot with `COPILOT_ALLOW_ALL=true` (as process environment in the foreground, as `env COPILOT_ALLOW_ALL=true copilot …` inside the command in tmux). According to the Copilot docs exactly this value trusts the working directory without a prompt; other truthy spellings (`1`, `yes`) only auto-approve tools. Verified in practice (Copilot 1.0.119, fresh folder and fresh `COPILOT_HOME`, tmux): without the variable "Confirm folder trust" appears (also with `--yolo`), with `COPILOT_ALLOW_ALL=true` it does not, with `COPILOT_ALLOW_ALL=1` it still does.

- **Security model:** the worktree is trusted for this one Copilot session only. Copilot thereby loads the worktree's hooks (including shell commands), MCP servers, skills and plugins, consistent with `--yolo` (all tools allowed). Use the flows only in worktrees they created themselves for your own repository, and review branches and hooks from other authors as well as prompt injection via issue/PR text before Ralph or you start them.
- There is **no** global configuration change: `~/.copilot/config.json` (`trustedFolders`) stays untouched, nothing is remembered. The flows print a security note before starting.
- The flows start interactively (`-i`), never with `-p`; `--trust-folder` (prompt mode only) and `--add-dir` are not involved.
- One-time terminal dialogs of Copilot (e.g. "Set up terminal for multi-line input" in a fresh `COPILOT_HOME`) are independent of folder trust and belong to the user's own configuration.

## Flow preflight and terminal setup (optional)

The installer does not set up a preflight. To see a report on Copilot CLI, `gh`, `tmux` and expected sibling repositories or files before every flow start, set `flowPreflight` in `.squad/heroes.json` (see [Configuration](configuration.md#flow-preflight)); a later installer run keeps the value. The terminal setup (Shift+Enter in VS Code, Copilot TUI mouse) is a separate opt-in and writes only to the user files listed in [Security](security.md#writes-outside-the-repository). Alternatively, `/terminal-setup` in Copilot sets up the Shift+Enter binding itself.

## Fully automatic runs (CI, no TTY)

Every wizard question has a switch. In the wizard a switch skips its question; without a TTY a required switch that is missing stops the run with an error naming it, before anything is written.

| Question | Switch |
| --- | --- |
| Language | `--language de` or `en` |
| Project type | `--project-type 001` (`--profile`) |
| Repository | `--repository owner/name` |
| Branches finished work is merged into | `--deployment-branches N`, `--deployment-branch-1 ..` |
| Model per workflow (ID or `family:<prefix>`, see [Configuration](configuration.md#model-families)) | `--model-reqeng`, `--model-work`, `--model-review` |
| Runner labels (optional, asked on the first run only; default `ubuntu-latest`) | `--runner LABEL[,LABEL...]`, per workflow `--runner-workflow WORKFLOW=LABEL[,LABEL...]` (repeatable), see [Configuration](configuration.md#runners) |
| Board sync y/N | `--board-sync` / `--no-board-sync` (aliases `--enable-board-sync`, `--disable-board-sync`) |
| Use an existing Project | `--project-number N` |
| Create a Project | `--create-project --project-title TITLE` |
| Adapt the Project's Status options | `--adapt-project` / `--no-adapt-project` |
| Conflicts (one decision for all files) | `--conflict-policy merge`, `heroes`, `keep` or `cancel` |
| Per-file conflict decisions | `--decisions FILE` (wins over `--conflict-policy` for the listed files) |
| Heroes labels in the repository | created by default; `--no-labels` skips it |
| Repository variable `HEROES_BOARD_SYNC=enabled` | set with board sync; `--no-board-sync-variable` skips it (`--board-sync-variable` is the default) |
| Repository variables `HEROES_PROJECT_OWNER`, `HEROES_PROJECT_NUMBER` | set with board sync to the resolved Project (after a creation its real number); missing rights only skip them with a hint; `--no-board-sync-variable` skips them too |
| Expected GitHub account (optional) | `--expected-github-account NAME` |
| Final apply approvals | `--yes` (`-y`, `--approve-apply`) |
| Install directory | `--target DIR` |
| Plan output | `--dry-run` (writes nothing), `--plan-json FILE`, `--json-plan` (JSON on stdout) |
| Check only | `--verify` (plans and checks conflicts, writes nothing, creates no labels) |

Without a TTY, board sync stays off unless `--board-sync` is given, and conflicts need `--conflict-policy` or `--decisions`. `--dry-run` never writes, also with all switches set. `--verify` prints the plan, resolves conflicts like a normal run (TTY question or `--conflict-policy`/`--decisions`), and then reports with exit code 0 "Verification complete: the plan applies without conflicts; nothing was written." or, after resolved conflicts, "… applies with the chosen handling for <n> conflicting files …", also together with `--dry-run`; unresolved conflicts and other errors end with exit code 1, and nothing is written. `--yes` only skips the wizard's final confirmations; a Project is created only with `--create-project` and an existing Project is changed only with `--adapt-project`.

Without a TTY and without a required switch, the installer fails with an error that names the switch. There are no wizard questions for the Status field or the review baseline: the field is fixed as `Status` with fixed options, and the review baseline comes from `--baseline SHA`, then `reviewBaseline` in `.squad/heroes.json`, then the pull request's base commit.

The installer contains no general migration logic, with two explicit exceptions: it removes the obsolete stock Squad workflows that Heroes supersedes (exact file names in `.github/workflows/`, no per-file prompt; plan, dry run and apply list every file; see [Workflows](workflows.md)). `--conflict-policy keep` keeps them, `cancel` aborts. It also removes retired Heroes files from earlier layouts (catalog `.squad/heroes/retired-files.json`: the old profile copy `.squad/001/`, the language copies `.squad/agents/<name>/charter.de.md`/`charter.en.md` and `.github/prompts/start{reqeng,work,review}.de.md`/`.en.md`, the removed prompts `.github/prompts/BLUEPRINT.md` and `.github/prompts/fixreviewcomments.prompt.md`, the old layer configuration `.github/prompts/addon.config.json` with `.github/prompts/addon-layers/*.md`, and `.github/instructions/customizing.instructions.md`, and the former workflow `.github/workflows/heroes-issue-defaults.yml`, now job `defaults` in `heroes-label-enforce.yml`) only when their content matches an earlier Heroes stock version; folders that become empty are removed as well. Locally edited copies stay and are listed as kept on every run, old layers together with the target file for their content (see [Configuration](configuration.md#prompt-layers)); when an edited file remains under `.squad/001/`, that folder stays too. An old `.squad/heroes.json` from earlier states must be deleted manually before installation. It never pushes; committing and pushing the generated files stays with the user.

With board sync the installer also sets the repository variable `HEROES_BOARD_SYNC=enabled` (plan line "Set repository variable HEROES_BOARD_SYNC=enabled in owner/repo"), which the sync workflow needs. This needs repository admin rights; if `gh variable set` fails, the run stops with the manual command `gh variable set HEROES_BOARD_SYNC --body enabled --repo owner/repo`, and nothing else is changed. Use `--no-board-sync-variable` to set it yourself. In the same step it sets `HEROES_PROJECT_OWNER` and `HEROES_PROJECT_NUMBER` to the resolved Project (plan line "Set repository variables HEROES_PROJECT_OWNER=… and HEROES_PROJECT_NUMBER=…"; for a Project created in this run the real number), which `heroes-configure.yml` needs for `configure_project`. If that fails (for example without admin rights) the installer does not stop: it skips both and prints the two `gh variable set` commands. `--dry-run` only shows the plan line; `--no-board-sync-variable` skips these variables as well.

With board sync the companion also installs `heroes-go-label-sync.yml` and `scripts/sync-go-labels.mjs` (cosmetic label sync `Backlog` → `go:no`, `Needs Research` → `go:needs-research`, no effect on gates; see [Workflows](workflows.md)). It needs the same variable `HEROES_BOARD_SYNC=enabled` and the same secret `HEROES_PROJECT_TOKEN` (scope `project`) as the status sync so it can read the Project; without the secret the run ends red, without the variable the job is skipped. Because GitHub Actions has no trigger for board changes (user or organization Project) and a card move alone creates no event, it runs whenever an issue is touched (`issues` and `issue_comment` events, for that issue only; issue events need the workflow file on the default branch) and additionally polls the board on a schedule every 15 minutes as a fallback for pure card moves (schedules only run on the default branch, i.e. after the first push). `HEROES_PROJECT_TOKEN` is available to these events (same repository, no forks, not for Dependabot).

After the files are written the installer aligns the Heroes labels in the repository (`squad`, `squad:<member>` per roster row of `.squad/team.md`, `go:no`, `go:needs-research`, `go:yes`, `release:yes`, `release:no`): it creates missing ones and resets a differing colour or description of existing ones to the Heroes definition (`gh label edit`; colours are compared case-insensitively). Labels Heroes does not define (for example `type:*`, `priority:*`, `go:done`) are never touched. It prints how many it created, aligned and left unchanged. This needs triage or write access; if it fails the installer only warns and names the fallback. `heroes-configure.yml` creates or aligns the same labels on the first push that contains `.squad/team.md` (or the workflow file) and on `gh workflow run heroes-configure.yml`; it needs `issues: write` (set in the workflow) and a first push. `--dry-run` changes no labels but reads them and lists which would be created and which aligned.

At the end the installer prints a colored TODO block with the remaining manual steps (see [Configuration](configuration.md#board-sync)).

## Create a Project

The wizard first compares existing Projects with the Heroes status options and offers an exact or adaptable match; only without a match does it offer Companion creation, manual creation, or cancellation. It derives the owner from `--repository`. CI requires `--create-project` and `--project-title`; the external write occurs only without `--dry-run` after plan approval. A newly created Project's default view is changed to a Board grouped by `Status`; existing Project views are never changed by this create behavior.

```bash
node .squad/templates/squad-heroes/companion/scripts/install \
  --target "$PWD" \
  --repository owner/repository \
  --enable-board-sync \
  --project-type 001 \
  --language en \
  --deployment-branches 1 \
  --deployment-branch-1 main \
  --model-reqeng mai-code-2 \
  --model-work claude-sonnet-5.5 \
  --model-review gpt-6.1-terra \
  --create-project \
  --project-title repository \
  --dry-run
```

For manual creation, verify `gh project create --help`, confirm the owner, then rerun the Companion with `--project-number <number>`. Do not blindly recreate after partial failure; see [Recovery](recovery.md).

## Upgrade

There is no `plugin update`. Reinstall the newer plugin:

```bash
squad plugin verify
squad plugin install /path/to/newer/squad-heroes
squad plugin verify
```

That replaces only the plugin distribution under `.squad/templates/squad-heroes/companion/`; it never writes the `*.custom.md` files, the agent layers, or any other active target. Active Companion targets change only after a separate dry-run and apply of the newly installed Companion ([Activate the Companion](#activate-the-companion)); without that step, new seed files such as `.squad/agents/<name>/customizing.md` are not created either. When the project comes from an earlier layout, that run also cleans up language copies, `.squad/001/`, and old layer files as far as they are unchanged ([Fully automatic runs](#fully-automatic-runs-ci-no-tty)). `squad plugin uninstall squad-heroes` leaves active targets and `.squad/heroes.json`.

## Repair the Squad launcher

The installer names what is missing (`Squad CLI: …; repository marker: …`) and prints only the needed step:

| Detected | Step |
| --- | --- |
| Squad CLI missing or older than 2.0.0 | `squad upgrade --self` (below), restart the terminal |
| CLI fine, repository marker missing or older than 2.0.0 (for example an emptied repository) | `squad upgrade` inside the target repository; no `--self`, no `sudo` |
| Both | first the CLI, then the repository |

The CLI is only probed when the repository marker is unusable. For the CLI case, run `squad upgrade --self` as the normal user. For `EACCES` or `EPERM` from a root-owned global npm package:

```bash
sudo sh -c 'umask 022 && exec npm install -g --allow-scripts=@bradygaster/squad-cli,node-pty,koffi,protobufjs @bradygaster/squad-cli@latest'
```

```bash
command -v squad
ls -l "$(command -v squad)"
squad --version
```

Then run `squad upgrade` in the consumer. Never run Squad under `sudo`, recursively `chmod`, or use `--dangerously-allow-all-scripts`.
