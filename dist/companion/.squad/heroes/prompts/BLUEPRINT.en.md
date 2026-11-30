# Prompt blueprint

Use this structure for every new flow prompt in `.github/prompts/` so prompts stay
comparable, reviewable and safe.

## Required sections (in this order)

1. **Role**: who acts, in which context (worktree, session) and what the prompt must not do.
2. **Goal**: one paragraph with the verifiable result.
3. **Inputs**: every input with its source. Mark untrusted data (issue, PR and comment text).
4. **Gates**: preconditions that are verified, never bypassed. If a gate cannot be verified: stop, change nothing, name the reason.
5. **Procedure**: numbered, small steps; delegate to named team members only as `.squad/routing.md` allows.
6. **Hard limits**: what the flow never does (no status writes beyond the flow's own, no secrets, no merges, no scope growth).
7. **Output format**: exact shape of the result so humans and scripts can read it.

## Rules

- The Project board status is leading; labels never replace it. Statuses: Backlog, Needs Research,
  Ready to Implement, In Progress, In Review, Blocked, Done, Cancelled.
- Automatic status writers are fixed: start-work (`Ready to Implement` -> `In Progress`), start-reqeng
  (`Ready to Implement` -> `Needs Research`) and the status-sync workflow (`In Progress` -> `In Review`
  after a merge into the integration branch). Everything else is a human decision.
- One question block per round: collect all independent blocking questions, never ask piecemeal.
- Pass the flow model unchanged to every subagent.
- Project-specific additions go into the manifest-listed layers (`.github/prompts/addon-layers/`),
  never into the base prompts; layers must not weaken a gate.
- Prompts are generic: no credentials, no local environment files, no product-specific names.
