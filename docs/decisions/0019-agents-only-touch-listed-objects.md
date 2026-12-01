# 0019. Agents can only propose changes to objects the rules file lists

- Status: Accepted
- Date: 2026-12-01

## Context

ADR 0017 limits agents' reads to objects listed in the rules file. But `propose_changes` goes
through the gate, which reads each record before checking the rules, and the result shows the
fields' current values. So an agent could propose a change to an unlisted object, even as a
dry run, and read values that `get_record` refuses to show. This was found while building
step 11.

## Decision

The MCP server refuses a `propose_changes` request if any change is for an object the rules
file doesn't list. It refuses before anything is read or saved, and the message says which
objects. The gate itself is unchanged: the library and the CLI still apply `default` to
unlisted objects.

## Consequences

- With `default: approve`, an agent still can't propose changes to unlisted objects through
  MCP. To let agents work with an object, list it.
- Field-level hiding is still for after v0.1. Within a listed object, a proposal's result can
  show any field's current value, and `get_record` can too.
