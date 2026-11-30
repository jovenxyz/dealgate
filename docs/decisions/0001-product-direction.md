# 0001. Build a safety layer for AI agents, not a CRM sync framework

- Status: Accepted
- Date: 2026-11-27

## Context

The project was inspired by `samsgates/sales-connect`, an early-stage (v0.1.0) open-source
framework that syncs app data both ways with Salesforce, HubSpot and Zoho. Two-way CRM sync is
already well served by established integration platforms, so another sync framework would
struggle to stand out.

A newer problem is underserved: teams connect AI agents to their CRMs, and agents write bad
data (duplicates, overwritten fields, deals moved to "won") with no review step and no undo.

## Decision

Build **dealgate**: a gate between AI agents and a CRM.

- **Rules:** a rules file decides what an agent may change.
- **Before/after:** every write is shown as a before/after diff.
- **Approval:** risky writes wait for a person.
- **Undo and audit:** every change is logged and can be undone.

Keep the ideas sales-connect does well (saved copies of records, field ownership, an audit log),
but write all code from scratch. Nothing is copied, so its Apache-2.0 license imposes nothing.

v0.1 scope:

- HubSpot first, plus a fake/demo CRM
- a TypeScript library, a CLI for people and an MCP server for agents
- runs locally with zero setup

Out of scope for v0.1:

- two-way sync
- Salesforce/Pipedrive
- a hosted multi-tenant service
- a full web dashboard

## Consequences

- dealgate itself contains no AI. Decisions come from fixed rules, so they're predictable and
  testable.
- Success for v0.1: connect a HubSpot test account and an agent in about 10 minutes and see a
  change held, approved and undone.
