# 0006. Value rules that only tighten, the `decision` key, and a change limit

- Status: Accepted
- Date: 2026-11-28

## Context

Field lists alone can't express "deals over 10,000 need approval" or "only people mark a deal
as won". Rules must stay simple, safe and explainable.

## Decision

- **Comparisons:** each entry under `rules` has `when: { object, field, <comparison> }` with
  exactly one of `greaterThan`, `lessThan` or `equals`, and a `decision` of `approve` or `deny`.
- **Only stricter:** rules can only make a decision stricter. `decision: allow` is rejected.
  Across all checks, the strictest decision wins: deny > approve > allow.
- **Which changes:** rules apply to creates and updates that include the field, not to deletes.
- **Numbers as text:** numeric text (`"50000"`) counts as a number. A number rule meeting a
  value that isn't a number (text, empty, true/false) **applies anyway**, so unclear values
  never slip through.
- **The key name:** it's `decision:`, not `then:`. Biome rejects objects with a `then`
  property, because JavaScript can mistake them for promises.
- **The limit:** `limits.maxChangesPerRequest` holds requests with more changes than the limit
  for approval. It counts changes, not distinct records, hence the name (not
  `maxRecordsPerRequest`).
- **Reasons:** every check adds a plain-language reason, for example
  `Rule "big-deal": deals.amount is 50000, more than 10000, so this needs approval.`

## Consequences

- Clearing a field that has a number rule needs approval, which is the safe side.
- More operators (ranges, lists, regexes) can be added later without changing the rest.
