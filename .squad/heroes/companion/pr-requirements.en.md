# Pull request requirements

Every pull request must meet these rules before review.

1. **Issue link**: the description contains `Closes #<issue>` (a closing reference). The head
   branch is `squad/<issue>-<slug>`. One PR closes one issue.
2. **Target branch**: PRs go to the integration branch (the first deployment branch). Later
   deployment branches only receive PRs from the previous stage branch.
3. **Template**: every section of the PR template is filled; "not applicable" needs a reason.
4. **Scope**: the diff matches the issue scope. Unrelated changes become separate issues.
5. **Tests**: new or changed behaviour has tests; the CI checks are green.
6. **Draft until ready**: work starts as a draft PR. Mark it ready for review only when the
   work is complete and checks pass.
7. **Status**: the Project board status is changed by humans at the gates. Only the start
   scripts and the status-sync workflow write the documented transitions; labels never
   replace the status.
8. **No secrets**: no credentials, tokens or local environment files in the diff.
9. **Review**: the reviewer is not the author. Findings are answered before merge.
