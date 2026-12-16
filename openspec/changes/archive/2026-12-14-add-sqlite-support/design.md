# Design

## Context

ChillDB's backend funnels every engine through one `db.rs` dialect switch
(`DbKind` → `DbPool` → per-function `match`), with `quote_ident`,
`sql_literal`, and `qualified_name` as the three dialect seams. The frontend
binds engine-specific form fields and tree layout to `profile.kind`. SQLite
fits this shape: sqlx 0.8 ships a bundled `sqlite` driver, so no system
dependency is needed. See proposal.md for motivation and scope.

## Goals / Non-Goals

- Goals: open `.db`/`.sqlite` files and `:memory:`; reuse pagination,
  filter, CRUD, runner, structure, and export flows on SQLite syntax.
- Non-Goals: SQLite extensions/loadable modules, encryption (SQLCipher),
  multi-database `ATTACH`, user management, or server-side roles.

## Decisions

- **sqlx `sqlite` feature with bundled SQLite** over `rusqlite`: keeps the
  single async pool/query stack; no second DB API to mirror.
  Alternative (rusqlite + spawn_blocking) rejected: doubles every query
  path for no capability gain.
- **`DbPool::Sqlite(Pool<Sqlite>)`, one pool per connect (max 1 write
  connection)** over shared connection: matches existing session model;
  SQLite serializes writes anyway. WAL mode enabled per open.
- **File path in `Profile.file_path`, validated extension allow-list**
  (`.db`, `.sqlite`, `.sqlite3`, `.db3`) over free-form URI: predictable,
  no credential confusion. `:memory:` allowed explicitly.
- **`main` as the single schema name** in tree/API: matches SQLite's own
  naming; server engines keep their multi-schema layout.
- **`rowid` fallback for keyless tables** in ordering and key conditions:
  every SQLite row table has one (except `WITHOUT ROWID`, which errors
  explicitly).
- **Read-only via `mode=ro` query parameter** on the SQLite URL, plus the
  existing `ensure_writable` guards: defense in depth at open time and
  command time.
- **Introspection via `sqlite_master` + `PRAGMA table_info`** over
  `information_schema` (which SQLite lacks): table list, columns, PK order,
  indexes, triggers, foreign keys each get one small query.

## Risks / Trade-offs

- [Risk] `ALTER TABLE` limits (no drop/rename column on old SQLite,
  no `DROP COLUMN` before 3.35) → surface SQLite's own error plus a
  version hint; structure UI disables known-unsupported ops by version.
- [Risk] Type affinity (`TEXT` storing anything) confuses cell editors →
  Mitigation: editors key off declared type, dumps quote by storage class.
- [Risk] Large files lock during 120s queries → Mitigation: busy-timeout
  5s, single write connection, read-only opens for test/version probe.
- [Risk] `WITHOUT ROWID` tables lack `rowid` fallback → Mitigation:
  explicit error requiring a primary key for mutation.

## Migration Plan

Additive only: new dependency feature, new enum variant, new profile
field (defaults empty; existing profiles unaffected). Rollback = revert
commits; SQLite profiles saved after rollback fail validation with a
clear "unsupported engine" message until re-upgraded.

## Open Questions

- None blocking. Minor: file-picker default directory (last-used vs
  home) — decided at implementation as last-used path.
