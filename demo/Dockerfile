# Where the demo GIF is recorded: VHS (a terminal recorder), Node.js, and dealgate installed
# from the packed tarball, the way someone installs it from npm. `pnpm demo:record` builds and
# runs it; see demo/README.md. Images are pinned to exact digests; the tag is for people.

FROM node:22-trixie-slim@sha256:f0960f8dc047f358e3fb428f36ccba21732194fa5f0cac849f401e63e62fb9e6 AS node

FROM ghcr.io/charmbracelet/vhs:v0.12.1@sha256:ea49a6a1c529be83153e88321892b5585964418f0b9055e8c1e0d732194234a3

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm

# dealgate and the scripted agent share a folder, so the agent can load the MCP SDK that comes
# with dealgate. `dealgate` and `agent` are then commands like any other.
COPY .build/dealgate.tgz agent.mjs /opt/dealgate/
RUN cd /opt/dealgate \
  && npm install --no-audit --no-fund --no-package-lock ./dealgate.tgz \
  && ln -s /opt/dealgate/node_modules/.bin/dealgate /usr/local/bin/dealgate \
  && printf '#!/bin/sh\nexec node /opt/dealgate/agent.mjs "$@"\n' > /usr/local/bin/agent \
  && chmod +x /usr/local/bin/agent

# A made-up person who approves changes, so the audit log doesn't say "root".
RUN useradd --create-home alex
USER alex
WORKDIR /home/alex
