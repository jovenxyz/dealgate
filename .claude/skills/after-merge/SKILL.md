---
name: after-merge
description: Clean up after the user merges a dealgate pull request. Confirms the merge on GitHub, syncs main, deletes the branch locally and on GitHub, and checks the roadmap. Use when the user says a PR was merged.
---

# After a merge

1. **Confirm the merge** with `gh pr view <number> --json state,mergedAt`, using the GitHub
   account pattern in `CLAUDE.local.md`. If it isn't merged, stop and say so.
2. **Make sure nothing is left uncommitted** with `git status`. If there are changes, stop and
   ask.
3. **Sync `main`:**

   ```sh
   git switch main
   git pull --ff-only
   ```
4. **Delete the branch:**
   - locally, with `git branch -d <branch>` (lowercase `-d`, so git refuses if it isn't merged)
   - on GitHub, only if it still exists: `git push origin --delete <branch>`
5. **Check `docs/roadmap.md`.** The merged step should show as merged with its PR link. If it
   doesn't, include the fix in the next step's branch. Never commit to `main` directly.
6. **Report** in one or two lines, then continue with whatever the user asked next. If that's
   the next step, use the `start-step` skill.
