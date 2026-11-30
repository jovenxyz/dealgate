---
name: start-step
description: Begin the next dealgate roadmap step. Reads the roadmap and related ADRs, proposes the step's scope, asks the open questions with a recommended pick for each, and waits for answers before creating the branch. Use when the user says to continue development or start the next step.
---

# Start a roadmap step

Follow these steps in order. Don't write code until the user has answered.

1. **Find the step.**
   - Read `docs/roadmap.md`, the **Now / Next** section and the step table.
   - If a step is still in progress or in review, say so and ask whether to continue it or
     wait for the merge.
2. **Load the context.**
   - Read the parts of `docs/architecture.md` the step touches.
   - Read every ADR in `docs/decisions/` related to it.
   - Read the source files it will change.
3. **Propose the scope.**
   - **Includes:** what the step adds, in a few bullets.
   - **Doesn't include:** what's left for later steps.
4. **Ask the open questions.** For each decision the user hasn't already made:
   - state the question in plain words
   - give your recommended pick and why, in one or two sentences
   - give the main alternative

   Number the questions. End with: "If these work for you, say 'go with your picks'."
5. **Wait.** Stop here until the user answers.
6. **After the answers:**
   - Sync `main`: `git switch main && git pull --ff-only`.
   - Create the branch: `git switch -c <type>/<short-name>` (`feat/`, `fix/`, `chore/`,
     `docs/`, `ci/`).
   - Write down any decision that isn't already in an ADR; you'll add the ADR in the same
     pull request (see `docs/decisions/README.md`).
   - Build the step, then use the `ship-step` skill.

Machine-specific details (which git and GitHub accounts to use) are in `CLAUDE.local.md`.
