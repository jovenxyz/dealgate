---
name: ship-step
description: Finish a dealgate roadmap step. Runs all checks, reviews the diff, updates the roadmap and ADRs, commits with Conventional Commits, pushes, opens the pull request, watches CI, reports and stops. Use when a step's code is written and ready for review.
---

# Ship a roadmap step

Never merge the pull request. The user reviews and merges.

1. **Run the checks.** All four must pass:

   ```sh
   pnpm lint:fix && pnpm lint && pnpm typecheck && pnpm test && pnpm build
   ```

   Fix any failure at its cause. Don't weaken a test or switch off a lint rule to get green.
2. **Review your own diff.**
   - Run `git status` and `git diff`.
   - Look for leftovers, debug output, unrelated changes, and files that shouldn't be
     committed (`.dealgate/`, `CLAUDE.local.md`, `.env`).
   - Check that errors and messages are in plain language.
3. **Update the docs in the same branch:**
   - `docs/roadmap.md`: the step's status, its PR link once known, and **Now / Next**.
   - `docs/architecture.md`: if modules, data flow or statuses changed.
   - `docs/decisions/`: a new ADR for each new decision, plus a row in its `README.md`.
   - `CHANGELOG.md`: a line under "Unreleased" for each change people using dealgate would
     notice.
   - `docs/demo.gif`: if the output it shows changed, re-record it (`pnpm demo:record`).
4. **Privacy check.** Grep the staged files for tokens, personal emails, account names and
   machine paths, and remove anything you find.
5. **Commit.**
   - Use Conventional Commits (`feat(scope): ...`).
   - Split unrelated parts into separate commits, such as a schema change and its feature.
   - Stage files by path; avoid `git add -A` if untracked files you don't recognise are present.
6. **Push** with `git push -u origin <branch>`.
7. **Open the pull request** with `gh pr create`, using the GitHub account and command pattern
   in `CLAUDE.local.md`. The description covers:
   - what it does and why
   - decisions, with links to ADRs
   - how to check it
   - what's not included
8. **Watch CI** with `gh pr checks <number> --watch`. If it fails, fix it on the same branch
   and push again.
9. **Report and stop.**
   - Give the PR link, the CI result, and the test count.
   - Give a short plain summary.
   - Propose the next step and its open questions, but don't start it.
