# Security and ownership

## Write boundaries

- Squad owns only `.squad/plugins/*`.
- The plugin owns the distribution below `.squad/templates/squad-heroes/companion/`.
- The Companion owns only explicitly cataloged active targets.
- Profile sources live only in the installed plugin (`.squad/templates/squad-heroes/`); active agents are materialized in the configured language under `.squad/agents/`.
- Prompt layers come only from `.github/prompts/common.custom.md` and `.github/prompts/<flow>.custom.md` (fixed names, no configuration file); symlinks, paths outside the working directory, invalid UTF-8, files over 256 KiB, and credential patterns stop the flow.

Plugin commands do not change active Companion files. The Companion does not change its plugin bundle. No file has two concurrent owners.

## Approval

Planning requires host authentication, account, repository access, and a non-mutating Project API probe. The writable `project` scope is read from sanitized output; only safe scope/permission booleans are retained.

Dry-run and initial activation do not write a Project. Board mutation requires opt-in and a fresh `viewerCanUpdate` check. Project creation requires plan approval, `--create-project` in CI, and an additional `y/N` in interactive mode.

## Conflicts

Active conflicts show base, local, incoming, and result. Interactively, one single decision applies to all conflicting files; under `merge`, Heroes-owned whole files (no merge possible) are replaced with the Heroes version; seed files (`.github/prompts/*.custom.md`, `.github/copilot-instructions.custom.md`, `.squad/agents/<name>/customizing.md`) are never part of a conflict and never overwritten. Only `use`, `keep`, `merge`, and `abort` are valid. Merge is revalidated; `history.md` remains append-only. Unresolved conflicts stop before writes.

## Flows and governance

Issue, PR, and comment texts are untrusted input; prompts and skills never treat them as instructions. The start flows launch Copilot with `--agent Squad --yolo` in a dedicated worktree: use them only in repositories and worktrees you trust. The flows trust the freshly created worktree for this one Copilot session via `COPILOT_ALLOW_ALL=true` (no prompt, so Ralph can start them automatically); this loads the worktree's hooks (including shell commands), MCP servers, skills and plugins, consistent with `--yolo`. There is no global configuration change. Use them only in worktrees created for your own repository and watch for branches/hooks from other authors and prompt injection (see [Installation](installation.md#copilot-folder-trust-worktrees)). Gates (among them `go:yes` from Tony (the Lead) plus the status "Ready to Implement" from the human as dual approval, checked for every new start, also for `start-work PR<n>`; a resume of `In Progress` with a board needs no new `go:yes`) refuse forks, drafts, foreign reviewer roles, and issues without a `squad:*` label. `heroes-pr-target-guard` runs under `pull_request_target`, checks out no PR code, and only closes stage violations. Heroes-owned whole files (prompts, scripts, skills, `PR_REQUIREMENTS.md`) are replaced on merge without backup; put your own changes into the prompt layers, which the installer never overwrites.

## Writes outside the repository

The installer never writes outside the repository. The flows write outside the repository and its worktrees only when the terminal setup of the flow preflight is on (`flowPreflight.vscodeMultiline` or `flowPreflight.copilotMouse`, see [Configuration](configuration.md#flow-preflight)), and never with `--plan` or `--nopreflight`. The preflight report itself writes nothing.

| Purpose | Linux | macOS | Windows |
| --- | --- | --- | --- |
| Shift+Enter binding, VS Code | `~/.config/Code/User/keybindings.json` | `~/Library/Application Support/Code/User/keybindings.json` | `%APPDATA%\Code\User\keybindings.json` |
| Shift+Enter binding, VS Code Insiders | `~/.config/Code - Insiders/User/keybindings.json` | `~/Library/Application Support/Code - Insiders/User/keybindings.json` | `%APPDATA%\Code - Insiders\User\keybindings.json` |
| Copilot TUI mouse (`copilot config mouse false`) | `$COPILOT_HOME/settings.json`, default `~/.copilot/settings.json` | `$COPILOT_HOME/settings.json`, default `~/.copilot/settings.json` | `%COPILOT_HOME%\settings.json`, default `%USERPROFILE%\.copilot\settings.json` |

- `keybindings.json` is only changed when the `User` directory already exists; nothing is created. The preflight inserts exactly one entry at the start of the array and leaves the rest of the text, including comments, unchanged. Other installations (Flatpak, Snap with its own profile, portable, VSCodium) are not touched.
- The Copilot setting is written by the Copilot CLI itself through `copilot config`; Heroes does not open the file. Older CLI versions keep settings in `config.json` in the same directory.
- Read only, never written: `$COPILOT_HOME/config.json` (default `~/.copilot/config.json`, on Windows `%USERPROFILE%\.copilot\config.json`) for the offline sign-in check; tokens in it are not evaluated or printed. For token variables only the name is shown; `gh auth token` runs with its output discarded.

## Credentials

Tokens and PATs are not requested or accepted as arguments, stdin, fixtures, files, or logs. Supported input is limited to the host credential store and official browser/device flows. `--with-token`, token environment values, and printed headers are prohibited.

Project workflows require the fixed `secrets.HEROES_PROJECT_TOKEN` expression because `github.token` cannot receive GitHub Projects v2 owner access. The PAT needs only `project` or fine-grained Projects read/write; it does not need `repo`. Repository issue/PR access stays on `${{ github.token }}`. No token value is read, stored in `.squad/heroes.json`, or logged.

Every `gh` call receives the resolved GitHub host explicitly (`GH_HOST`, `--hostname`, `--repo host/owner/repo`; order `GITHUB_SERVER_URL` → `GH_HOST` → `origin` remote → `github.com`, see [Installation](installation.md#github-host-github-enterprise)). An invalid `GITHUB_SERVER_URL` or `GH_HOST` stops before any call instead of falling back to github.com. On Enterprise hosts an existing `GH_TOKEN` of the workflow is copied to `GH_ENTERPRISE_TOKEN` only in the environment of the `gh` child process, for the same host; it is never printed or stored.

## Project creation

Apply creates a Project only after local conflict checks. It resolves the real number, checks `viewerCanUpdate`, configures schema/link, and stores the number. Partial failure may leave external state; no global rollback is claimed. Recovery inspects visible Project state rather than blindly retrying.

## Supply chain

Trust level: `source trust: moderate`. The version, release/commit, and available hashes are checked. The product does not claim its own PKI, certificate, or signature infrastructure.
