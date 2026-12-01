# Releasing

How a new version of dealgate gets to npm and GitHub. [ADR 0020](decisions/0020-npm-package-and-releases.md)
explains why it works this way.

**The maintainer publishes to npm by hand. Claude never runs `npm login` or `npm publish`.**
Claude can prepare the release pull request, and, once the maintainer says so, tag the release
and create the GitHub release (the `release` skill).

## 1. The release pull request

On a branch, like any other change:

- Set `version` in `package.json`, following semver. Before 1.0, a minor release (0.x.0) can
  include breaking changes, and a patch release (0.x.y) is for fixes only.
- In `CHANGELOG.md`, rename "Unreleased" to the new version and today's date, add a new empty
  "Unreleased" above it, and update the comparison links at the bottom.
- Run the usual checks and `pnpm check:package`. CI runs them too.

The maintainer merges it as usual.

## 2. Publish to npm (the maintainer)

From an up-to-date `main`, with nothing uncommitted:

```sh
git switch main
git pull --ff-only
pnpm install --frozen-lockfile
pnpm check:package
npm login          # once per machine; use two-factor authentication
pnpm publish
```

`pnpm publish` builds and packs dealgate, then publishes it. It refuses if the folder has
uncommitted changes or isn't on `main`. If npm asks for a one-time code, run it again with
`--otp <code>`.

Check it worked:

```sh
npm view dealgate version
npx dealgate@<version> --version
```

## 3. Tag it and make a GitHub release

After it's on npm. The notes are the version's section of `CHANGELOG.md`.

```sh
git tag -a v<version> -m "dealgate <version>"
git push origin v<version>
gh release create v<version> --title "dealgate <version>" --notes-file <notes-file>
```

## If something goes wrong

- **The publish failed halfway:** run `npm view dealgate versions`. If the version isn't
  there, fix the cause and publish again.
- **A bad version is out:** don't unpublish it. Publish a fixed patch release, then mark the
  bad one: `npm deprecate dealgate@<version> "<what's wrong and which version to use>"`.
- **A version number can never be used twice** on npm, even after unpublishing.
