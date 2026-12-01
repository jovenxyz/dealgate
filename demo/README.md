# The demo GIF

The README's GIF, [`docs/demo.gif`](../docs/demo.gif), is recorded from a script, so anyone can
re-record it when dealgate's output changes. [VHS](https://github.com/charmbracelet/vhs), a
terminal recorder, plays the script inside Docker, so the GIF looks the same whoever records it.
[ADR 0021](../docs/decisions/0021-demo-gif.md) explains why it's made this way.

| File         | What it is                                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `demo.tape`  | What's typed, and how long each screen stays up.                                                                                          |
| `agent.mjs`  | A scripted stand-in for an AI agent. It talks to `dealgate mcp` over MCP, the way Claude Code does, and proposes the updates you give it. |
| `Dockerfile` | VHS and Node.js, with dealgate installed from the packed tarball, the way people install it from npm, and a made-up person called `alex`. |

## Re-record the GIF

You need Docker running. From the repo's root:

```sh
pnpm demo:record
```

It packs dealgate, builds the container (slow the first time), plays the tape and writes
`docs/demo.gif`. Watch the new GIF before committing it.

Keep the GIF to made-up demo data, and check that each screen fits: the tape clears the screen
between scenes, and `Set Height` decides how many lines show.

## Try the scripted agent

In a project made with `dealgate init --demo`, with this repo's dependencies installed:

```sh
node /path/to/dealgate/demo/agent.mjs deals/302 amount=18500 contacts/102 "phone=+1 303 555 0142"
```

Each `object/id` starts a change, and the `field=value` pairs after it are what to update.
The agent runs `dealgate` from your PATH. To use another copy, such as a build of this repo,
set `DEALGATE_BIN` to its `dist/cli/bin.js`. `pnpm check:package` uses it this way.
