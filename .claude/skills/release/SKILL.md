---
name: release
description: Finish a dealgate release after its release pull request is merged. Checks main, has the user publish to npm by hand, then tags the release and creates the GitHub release once the user confirms. Use when the user says a release PR was merged or asks to cut a release.
---

# Finish a release

Follow [`docs/releasing.md`](../../../docs/releasing.md). **Never run `npm login` or
`npm publish`.** Publishing is the maintainer's, by hand.

1. **Check `main`.**
   - Use the `after-merge` skill first if the release pull request was just merged.
   - Read `version` from `package.json`. Check that `CHANGELOG.md` has a section for it.
   - Run `npm view dealgate versions --json`. If the version is already there, stop and say so.
2. **Run the checks** on `main`: `pnpm lint`, `pnpm typecheck`, `pnpm test`, and
   `pnpm check:package`.
3. **Hand over the publish.** Give the user the commands from step 2 of `docs/releasing.md`,
   with the real version filled in. Then wait until they say it's published.
4. **Confirm it's on npm** with `npm view dealgate@<version> version`, and check that
   `npm view dealgate dist-tags` shows the new version as `latest`.
   - If the version isn't there, it's probably a staged publish. Ask the user to approve it
     on npmjs.com (step 2 of `docs/releasing.md`), then check again.
   - If the user pastes a 403 about two-factor authentication, they need to turn it on for
     the npm account. Never suggest a token that bypasses it.
5. **Ask before tagging.** A tag and a GitHub release are public. After the user says yes:
   - Write the version's section of `CHANGELOG.md` to a notes file in the scratchpad, not in
     the repo.
   - Run `git tag -a v<version> -m "dealgate <version>"`, then `git push origin v<version>`.
   - Run `gh release create v<version> --title "dealgate <version>" --notes-file <file>`, using
     the GitHub account pattern in `CLAUDE.local.md`.
6. **Report** the npm page and the GitHub release link. The roadmap update goes into the next
   step's branch.
