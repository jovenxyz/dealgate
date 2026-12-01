# 0018. The HubSpot connector: one access token, plain HTTP, careful retries

- Status: Accepted
- Date: 2026-12-01

## Context

v0.1 needs a real CRM. HubSpot is first (ADR 0001). dealgate runs locally for one HubSpot
account at a time. As of October 26, 2026, HubSpot no longer lets accounts create new private
apps. It recommends service keys for scripts, and static-auth apps or OAuth for apps.

## Decision

- **Login:** one access token, read from the `HUBSPOT_TOKEN` environment variable and never
  stored by dealgate. The README recommends a HubSpot **service key** with the CRM scopes
  dealgate needs. Tokens from existing private apps or static-auth apps work too, since all are
  sent as a Bearer token. No OAuth; that only makes sense for a hosted, multi-account dealgate.
- **HTTP:** Node's built-in `fetch` against HubSpot's CRM API v3, with no HubSpot library.
  dealgate needs only a few endpoints:
  - `objects/{type}/{id}`
  - `objects/{type}/batch/read`
  - `objects/{type}/search`
  - `objects/{type}` for create
  - `properties/{type}`
- **Retries:**
  - **Reads** are retried after "too many requests" (429), server errors and network problems,
    up to 3 tries. dealgate waits as long as HubSpot's `Retry-After` asks, or 1 then 2 seconds.
  - **Writes** are retried only after 429, because HubSpot didn't run them. After a server
    error or timeout, a create may have happened anyway, so retrying could make a duplicate.
    The change fails with "check HubSpot before trying again".
  - A wait longer than 10 seconds isn't waited out; the request fails straight away.
- **Whole records** (`get` without fields) are every property HubSpot lets you write, read
  through batch read. Undoing a delete re-creates the record from those, because HubSpot
  rejects the ones it calculates or manages, such as `hs_object_id` and `createdate`.
- **Safe URLs:** object types, record IDs and property names must be letters, digits, `_` or
  `-` before they go into a request path. That way agent input can't point a request, with the
  token on it, at another HubSpot endpoint.
- **Errors** get their own codes (`unauthorized`, `forbidden`, `rejected`, `rate_limited`,
  `unavailable`) and plain messages. Messages pass on HubSpot's own explanation, such as a
  missing scope, plus its reference ID. They never include the token.
- **Testing:** CI uses a fake HubSpot (`test/crm/fake-hubspot.ts`). A live test
  (`test/crm/hubspot.live.test.ts`) runs only when `HUBSPOT_TOKEN` is set, against a developer
  test account. It creates one contact and deletes it again.

## Consequences

- Deleting a record in HubSpot archives it. dealgate's undo creates a new record with a new ID
  rather than restoring the archived one, and links to other records (associations) aren't
  restored.
- Search results carry HubSpot's default properties for each object, not every field; agents use
  `get_record` for more.
- Whether service keys can hold every write scope dealgate needs is still to be confirmed on a
  real account; the live test is how to check.
- Only one HubSpot account per dealgate project.
