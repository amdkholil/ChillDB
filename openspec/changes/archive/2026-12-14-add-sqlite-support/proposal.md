# Proposal

## Why

SQLite is the top missing driver on the roadmap (`docs/FEATURE_CHECKLIST.md`)
and the natural third engine for a desktop SQL client: local `.db`/`.sqlite`
files need no server, no SSH, and no credentials, covering embedded apps,
prototypes, and offline datasets that PostgreSQL/MySQL profiles cannot reach.

## What Changes

- New `sqlite` engine option in the connection form with a file picker for
  the database path (plus in-memory `:memory:` option).
- `sqlx` gains the `sqlite` feature; a `DbKind::Sqlite` variant flows through
  connection, introspection, query, CRUD, and DDL paths.
- Profiles store a file path instead of host/port/username/password; SSL and
  SSH sections are hidden for SQLite profiles.
- SQLite-dialect SQL: `quote_ident` with double quotes, `LIMIT/OFFSET`
  pagination, `sqlite_master` introspection, `last_insert_rowid()` semantics.
- Test connection opens the file read-only probe and reports the SQLite
  version.

## Capabilities

### New Capabilities

- `sqlite-profiles`: creating, opening, and managing file-backed (and
  in-memory) SQLite connections, including path validation and version probe.

### Modified Capabilities

- `connection-profiles`: engine list gains `sqlite`; per-engine field
  requirements (no host/user/password, no SSL/SSH) and session lifecycle for
  file-backed connections.
- `schema-browser`: SQLite exposes a single `main` schema; routines/triggers
  sections report what SQLite supports (triggers yes, routines no).
- `table-data-grid`: pagination and sorting work on the SQLite dialect.
- `row-editing`: CRUD works with SQLite `rowid` fallback for tables without
  an explicit primary key.
- `query-runner`: single-statement execution against SQLite with the same
  timeout and history behavior.
- `structure-management`: table/column/index DDL mapped to SQLite syntax
  (`ALTER TABLE` limits documented; unsupported ops return explicit errors).
- `sql-export`: dumps emit SQLite-compatible DDL and literals.

## Impact

- `src-tauri/Cargo.toml`: add `sqlite` to `sqlx` features (bundled SQLite via
  `sqlx-sqlite`; no system dependency).
- `src-tauri/src/db.rs`: new `DbKind::Sqlite`, `DbPool::Sqlite`, dialect
  branches in ~30 functions (introspection queries are the bulk).
- `src-tauri/src/lib.rs`, `src/api.ts`, `src/types.ts`: profile shape gains
  `filePath`; `db_kinds` returns three engines.
- `src/main.ts`: engine-specific connection form (file picker via Tauri
  dialog), tree rendering for single-schema layout.
- No breaking changes to existing PostgreSQL/MySQL behavior; SQLite profiles
  are additive. File-path secrets: none (paths are not secrets, stored in
  profile JSON like hostnames).
