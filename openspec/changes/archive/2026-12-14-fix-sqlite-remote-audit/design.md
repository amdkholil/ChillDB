# Design

## Context

Remote SQLite talks Hrana over HTTP. The wire format is defined by
`libsql-hrana` (present in the dependency tree): requests are
`{baton, requests:[{type:"execute", stmt:{sql}}]}`, responses carry
`results[].response.result.{cols,rows,affected_row_count}`, and each row is a
list of tagged values (`type` + `value`, integers as strings, blobs as
base64). The current decoder treats those as raw JSON, which is why cells and
row counts are wrong.

## Goals / Non-Goals

- Goals: correct cells, correct affected counts, mode-preserving form fill,
  token keychain opt-in, neutral naming.
- Non-Goals: switching to the `libsql` crate, replicas, batches, streaming
  cursors, or any change to the local SQLite path.

## Decisions

- **Decode by tag with a strict fallback** over permissive mapping: unknown
  tag returns an error naming the tag, so new protocol variants are visible
  instead of corrupting the grid.
- **Read `affected_row_count`** and keep `last_insert_rowid` unused for now;
  insert flows never relied on it.
- **Keep the form in URL mode for remote SQLite** after Fill form, while
  other engines still switch to Manual so the filled fields are visible.
- **Validation consults the stored secret** (load credentials when the
  profile already saved one) instead of forcing a retype; store stays
  additive (blank input preserves the existing token).
- **Neutral names**: `Profile.remoteUrl`, `RemoteSqliteClient`, version label
  `Remote SQLite {v}`. Keep the on-disk key backward compatible by  serde
  `alias = "tursoUrl"` so existing profiles still load.

## Risks / Trade-offs

- [Risk] Renaming the profile field breaks saved profiles → Mitigation:
  serde alias on the old name plus a defaults-preserving read.
- [Risk] Strict unknown-tag errors could block a future protocol extension →
  Mitigation: the error is actionable and localized to the cell.
- [Risk] Preserving URL mode changes the Fill-form UX for SQLite only →
  Mitigation: status message states that the remote target was kept.

## Migration Plan

No data migration required beyond the serde alias. Rollback = revert.

## Open Questions

None.
