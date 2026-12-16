# Proposal

## Why

Turso (libSQL) databases live behind `libsql://` URLs with JWT auth tokens.
Today they cannot be reached at all, and adding them as a fourth engine
would duplicate the SQLite dialect, browser, and CRUD paths that already
exist. Extending the existing SQLite engine with a remote target keeps one
dialect and one spec surface.

## What Changes

- SQLite treats Manual mode as a local file and Connection URL mode as a remote target.
- Remote source opens a Turso/libSQL database over Hrana HTTP with a JWT
  auth token; token is a session secret with keychain opt-in.
- `parse_dsn` accepts `libsql://`/`turso://` and reports that the SQLite
  target is remote, including `authToken`/`token`/`access_token` aliases.
- Validation becomes source-aware: file path for local, URL plus token for
  remote.
- No new engine value: the engine list stays PostgreSQL, MySQL/MariaDB,
  SQLite.

## Capabilities

### New Capabilities

- `sqlite-remote`: source selection, transport, token secrecy, version
  probe, single-schema layout, and DSN handling for remote SQLite targets.

### Modified Capabilities

- `connection-profiles`: engine list stays at three; SQLite validation
  becomes source-aware; DSN parsing accepts libSQL URLs.

## Impact

- `src-tauri/Cargo.toml`: add `tauri-plugin-dialog`; Turso transport uses
  plain HTTP over `reqwest` (no extra database driver).
- `src-tauri/src/db.rs`: `Profile.sqlite_remote`, `DbPool::Sqlite` and
  `DbPool::SqliteRemote`, Hrana pipeline client, source-aware validation.
- `src-tauri/src/lib.rs`, `src/api.ts`, `src/types.ts`: profile fields and
  DSN result carry the remote flag.
- `src/main.ts`: SQLite file picker for Manual mode, URL plus auth token for URL mode, connect prompt
  shows "Turso auth token".
