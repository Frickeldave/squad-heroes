# Non-goals

- Product-managed or automatic installation, upgrade or downgrade of Squad;
  operator-run `squad upgrade` guidance is diagnostic only.
- A proprietary Squad/plugin/overlay CLI or global installer.
- Executable plugin hooks or plugin writes outside `.squad/`.
- Automatic Copilot, MCP, provider or package-manager installation.
- Project-specific owners, boards, branches, secrets, runners, products,
  databases or deployments as defaults (the consumer configures runner labels
  in `.squad/heroes.json`; the default stays `ubuntu-latest`).
- Runner mapping for workflows outside `heroes-*` (such as `squad-*`) or
  provisioning and registering self-hosted runners.
- Blind 1:1 copying or runtime dependency on the reference tree.
- Whole README generation or automatic label selection.
- Commit/push/deploy from `versionbump`.
- Silent overwrite, profile migration, history reordering or global rollback.
- Operating systems or package managers beyond Linux/macOS/Windows with
  Node.js/npm. Native Windows (without WSL) is supported for the start flows,
  which always run in the foreground there (`--notmux`, no tmux); the
  installer and the workflow scripts on Windows are best effort.
- Automatically setting `Done`, `Blocked`, or `Cancelled`; labels as a status source.
- Status sync for fork PRs, cross-repo issues, or merges outside the integration branch.
- Push, merge, or approval by the installer and flows (`start-review` writes nothing).
