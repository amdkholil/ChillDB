# Tasks

## 1. Hrana decoding

- [x] 1.1 Rewrite the value decoder for tagged Hrana values (`integer` as string, `float`, `text`, `blob` base64, `null`) with an actionable unknown-tag error
- [x] 1.2 Read `affected_row_count` instead of `rows_affected` and verify DML counts
- [x] 1.3 Handle BLOB base64 decoding into the existing binary display path

## 2. Connection form

- [x] 2.1 Keep remote SQLite in Connection URL mode after Fill form (other engines still switch to Manual)
- [x] 2.2 Un-hide the keychain opt-in for remote SQLite tokens and keep save/purge behavior identical to passwords
- [x] 2.3 Accept a stored token during save/test validation (load credentials when the profile has one saved)

## 3. Naming and consistency

- [x] 3.1 Rename `tursoUrl`/`TursoClient`/version label to neutral names, keeping a serde alias for existing profiles
- [x] 3.2 Update `add-turso-support/proposal.md` wording so it matches the mode-based rule

## 4. Verification

- [x] 4.1 `cargo check` clean and `npm run build` green
- [x] 4.2 Exercise against a real libSQL endpoint: SELECT with integer/text/blob, UPDATE one row (count = 1), filter/sort, dump (confirmed manually)
- [x] 4.3 Local SQLite covered by automated round-trip + read-only tests; `openspec validate --changes` green
- [x] 4.4 Remote protocol covered offline: pipeline response decoding, error results, URL normalization, DSN parsing
- [x] 4.5 Transport loopback test: mock Hrana server asserts `POST /v3/pipeline`, bearer token, SQL body, decoded rows and affected rows

## 5. Audit follow-ups (scope expanded during apply)

- [x] 5.1 Skip network URL building (and SSH tunnels) for SQLite connect/test so local files open
- [x] 5.2 Coerce `libsql://`/`turso://` to an `https://` endpoint and accept HTTPS DSNs that carry a token
- [x] 5.3 Render SQLite integers as numbers, not booleans
- [x] 5.4 Use `DELETE FROM` for SQLite truncate and emit `X'…'` blob literals in dumps
- [x] 5.5 Restore rowid fallback (page ordering, `__rowid` column, key matching, `WITHOUT ROWID` guard)
- [x] 5.6 Enable WAL only for writable non-memory files; treat `PRAGMA` reads as row-returning
- [x] 5.7 Single-query remote index introspection and wrap the command in the 120s timeout
- [x] 5.8 Drop the unused `libsql` crate dependency
