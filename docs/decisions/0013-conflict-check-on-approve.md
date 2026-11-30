# 0013. Check for edits made since the agent asked, before applying an approval

- Status: Accepted
- Date: 2026-11-30

## Context

A change can wait hours for approval. Meanwhile, a person may edit the same record. Applying
the agent's change blindly would overwrite their edit.

## Decision

- **Re-read:** when a change is approved, the gate reads the record again and compares each
  field in the diff with its recorded "before" value.
- **Conflict:** if any field differs, or the record is gone, **nothing is written**. The change
  is marked `failed` with a message naming each field, its value now and its value then, and
  asking for the agent to try again if the change is still wanted.
- **No re-check of rules:** the rules aren't checked again at approval time, because a person
  is deciding.

## Consequences

- A person never loses an edit to a stale approval.
- Approving a stale change takes two steps: the agent proposes again, then a person approves.
