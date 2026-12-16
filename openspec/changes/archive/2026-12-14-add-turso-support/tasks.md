# Tasks

## 1. Backend transport

- [x] 1.1 Add Turso HTTP transport (Hrana `/v3/pipeline`) reusing `reqwest`; no new driver crate
- [x] 1.2 Add `Profile.sqlite_remote` and `DbPool::SqliteRemote`; connect branches on the source flag and probes `SELECT sqlite_version()`
- [x] 1.3 Map 401/auth errors to "token invalid or expired"; never log or persist the token
- [x] 1.4 Extend `parse_dsn` for `libsql://`/`turso://` with `authToken`/`token`/`access_token` aliases and a remote flag
- [x] 1.5 Reuse the SQLite SQL set for all remote introspection/query/CRUD/DDL/dump paths (no PRAGMA writes on connect)

## 2. Profile and secrets

- [x] 2.1 Source-aware `save_profile` validation (file path vs URL); token excluded from the profile file
- [x] 2.2 Keychain opt-in reuse for tokens; purge on uncheck/delete

## 3. Frontend

- [x] 3.1 SQLite: Manual mode shows the file picker, Connection URL mode shows URL plus auth token; engine list stays at three
- [x] 3.2 DSN mode fills source, URL, and token from `libsql://` URLs
- [x] 3.3 Sidebar single-`main` layout with an engine-aware caption; `rowid` fallback active
- [x] 3.4 Read-only badge/control hiding and the connect prompt ("Turso auth token") cover remote sessions

## 4. Verification

- [x] 4.1 `npm run build` + `cargo check` green
- [x] 4.2 Local SQLite path exercised end to end (open, browse, filter/sort, CRUD, query, dump)
- [x] 4.3 `openspec validate --changes add-turso-support` green; checklist notes SQLite remote support
