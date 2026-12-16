# Proposal

## Why

The SQLite/Turso unification shipped, but a follow-up audit found that remote
connections are functionally broken: Hrana responses are decoded with the
wrong shape, affected-row counts read the wrong field, and the connection
form loses the remote target or hides the keychain opt-in. The feature cannot
be trusted against a real libSQL endpoint until these are fixed.

## What Changes

- Decode Hrana values properly: tagged values (`integer`/`float`/`text`/
  `blob`/`null`), base64 blob decoding, and `affected_row_count`.
- Keep remote SQLite in URL mode after "Fill form" instead of forcing Manual.
- Allow the keychain opt-in for remote SQLite tokens (stop hiding
  `Save password` for the remote case).
- Accept a stored token during save/test validation so editing a remote
  profile does not require re-pasting it.
- Correct the stale proposal wording that still describes a source selector.
- Rename internal Turso-flavoured identifiers (`tursoUrl`, `TursoClient`,
  version label) to transport-neutral names.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `sqlite-remote`: response decoding, affected-row reporting, and
  mode-preserving form behavior for remote targets.

## Impact

- `src-tauri/src/db.rs`: Hrana value decoder, affected-row field, blob
  handling, neutral naming, remote version label.
- `src/main.ts`: fill-form mode handling, keychain toggle visibility,
  validation against saved tokens.
- `openspec/changes/add-turso-support/proposal.md`: wording alignment (no
  behavior change).
