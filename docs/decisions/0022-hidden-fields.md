# 0022. Hidden fields: agents can't read, search by or change them

- Status: Accepted
- Date: 2026-12-02

## Context

Agents can read every field of an object the rules file lists (ADRs 0017 and 0019). CRMs hold
fields a team may not want an AI model to see, such as personal details. A field's value can
reach an agent in more ways than reading the record:

- `get_record` and `search_records` return it.
- A search on the field shows its value, by whether a record matches.
- A proposed change shows the current value as its "before". A dry run that says a field
  "wouldn't change" confirms the value too.
- A delete's before/after lists every field of the record.
- `get_change_status` shows the same before/after values, and the error for an approval that
  failed because the record changed since. That error quotes the values.

## Decision

- **Rules file:** each object can list `hidden: [field, ...]`. Every other field stays readable,
  as before. A list of readable fields instead (safer for fields added later) could come later
  as a second option.
- **Names match ignoring case**, so asking for `EMAIL` doesn't get around `hidden: [email]`.
  Object names still match exactly; an object written differently counts as unlisted, so it's
  refused anyway.
- **The MCP server:**
  - leaves hidden fields out of records from `get_record` and `search_records`
  - refuses `get_record` with a hidden field in `fields`, and `search_records` with a hidden
    field in `where`. The message names the fields, so the agent can ask again without them.
  - refuses `propose_changes` if any create or update sets a hidden field. It refuses before
    anything is read or saved, the same way as for unlisted objects (ADR 0019).
  - leaves hidden fields out of the changes it returns, from `propose_changes` and
    `get_change_status`: their values, their before/after and their reasons. This covers
    deletes, and changes stored before a field was hidden.
  - lists the hidden fields in `get_rules`
- **Agents can't write hidden fields at all.** Write-only fields would still leak through a
  change's "before" values, and through dry runs that say "no change". Listing a hidden field
  under `update.allow` or `update.approve` is a rules file error. Listing it under `update.deny`
  is fine.
- **Left out, not replaced:** a hidden field is dropped from results, never shown as a
  placeholder that an agent could mistake for the value or copy into a change.
- **The gate** leaves hidden fields' values out of the "record changed since" error. It still
  names the field. Its decisions don't change: hiding is enforced where agents come in, like
  ADR 0019. Code that uses the library directly can use the exported `hiddenFields`,
  `isHiddenField` and `hideFields`.
- **People see everything:** `pending`, `show`, `log` and the local database are unchanged.
  `dealgate check` lists the hidden fields.

## Consequences

- `get_change_status` now reads the rules file, so a broken rules file stops it too.
- An error message written before a field was hidden keeps the text it had. The agent could
  read the field at that time anyway.
- With `update: allow` (every field), agents can change every field except hidden ones.
- The names of hidden fields aren't secret: `get_rules` shows them.
