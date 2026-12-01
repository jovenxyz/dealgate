# 0021. Record the demo GIF from a script, with VHS in Docker

- Status: Accepted
- Date: 2026-12-01

## Context

The README needs to show the flow that defines v0.1:

- an agent asks for changes
- one is held
- a person approves it and undoes it

Screen recordings made by hand go stale as soon as the output changes, can't be reviewed in a
pull request, and can leak whatever else is on the screen.

## Decision

- **A script, not a screen recording.**
  - `demo/demo.tape` is played by [VHS](https://github.com/charmbracelet/vhs).
  - `pnpm demo:record` (`scripts/record-demo.mjs`) re-records it.
  - The GIF is committed at `docs/demo.gif`, so the README doesn't depend on another service.
- **In Docker.** The image is VHS plus Node.js, both pinned to exact digests. dealgate is
  installed from the packed tarball, so the GIF shows the package as people get it, and looks
  the same whoever records it.
- **A scripted agent.** `demo/agent.mjs` talks to `dealgate mcp` over MCP with the official
  SDK, the way Claude Code does, and proposes the changes given on its command line. The README
  says that it's a stand-in. Recording a real model would make the GIF slow and different each
  time. `pnpm check:package` uses the same script.
- **Made-up data only:** the demo CRM, and a made-up user called `alex` inside the container, so
  the audit log doesn't say `root` or show anyone's real username.

## Consequences

- Re-recording needs Docker, and its first run downloads about 1 GB of images.
- Each re-recording adds a new GIF of about 400 KB to git history, so re-record only when the
  output shown changes.
- The GIF shows the date it was recorded.
