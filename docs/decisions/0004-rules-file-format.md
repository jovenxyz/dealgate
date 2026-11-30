# 0004. A YAML rules file, blocked by default, with the CRM's own field names

- Status: Accepted
- Date: 2026-11-28

## Context

The people who own a CRM (sales operations) need to say what agents may change, without
writing code. The format must be readable, reviewable in pull requests, and strict enough to
catch typos.

## Decision

- **Format:** the rules live in `dealgate.yaml` (YAML), validated with Zod. Unknown keys are
  errors, and every problem is reported with its location, such as `objects.deals: unknown key "updte"`.
- **Blocked by default:** anything the file doesn't list is denied. `default: approve` holds
  unlisted things for a person instead. There is no "allow everything" default.
- **Names:** objects and fields use the **CRM's own names** (HubSpot internal names such as
  `dealstage`), not a shared vocabulary across CRMs.
- **Per object:** `create` and `delete` take allow / approve / deny. `update` takes either one
  decision for all fields, or field lists under `allow`, `approve` and `deny`. A field may
  appear in only one list.
- **Version:** `version: 1` and `crm:` are required.
- **Reference:** `examples/dealgate.yaml` is the commented reference for the format.

## Consequences

- Teams use field names they already know, and custom fields work with no mapping.
- A rules file is tied to one CRM. Shared names across CRMs could be added later as aliases,
  when a second CRM arrives.
- Value rules and limits are in ADR 0006.
