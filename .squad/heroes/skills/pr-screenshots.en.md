---
name: pr-screenshots
description: Add before/after screenshots to a pull request for visible changes without committing image files to the repository.
---

# PR screenshots

Use for every pull request with a visible change (UI, generated documents, terminal output).

## Steps

1. Capture a "before" and an "after" image of the same view; crop to the relevant area; no personal or secret data.
2. Do not commit the images into the repository. Upload them as PR attachments (drag and drop into the
   description or a comment) or with the `github-pr-media` skill if available.
3. Embed them in the section `Screenshots` of the PR template with a one-line caption each.
4. For non-visible changes write "not applicable" with a reason (for example "no UI change").

## Rules

- Check every image for tokens, e-mail addresses, customer data and internal URLs before upload.
- Refresh the images when the visible behaviour changes during review.
