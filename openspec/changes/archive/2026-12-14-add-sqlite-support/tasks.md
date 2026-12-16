# Tasks

## 1. Backend engine plumbing

- [x] 1.1 Add `sqlite` to sqlx features in `src-tauri/Cargo.toml` and verify `cargo check`
- [x] 1.2 Add `DbKind::Sqlite` + `DbPool::Sqlite`, extend `connection_url` (file path / `:memory:` / `mode=ro`) and `connect` (open, WAL, busy-timeout, version probe)
- [x] 1.3 Extend `quote_ident`, `sql_literal`, `qualified_name` for SQLite dialect
- [x] 1.4 Add `ensure_writable` coverage check for all new SQLite paths

## 2. Introspection (sqlite_master + PRAGMA)

- [x] 2.1 `list_tables` (incl. views), `describe_table`, `primary_keys` via `PRAGMA table_info`
- [x] 2.2 `list_indexes`, `list_constraints` (parse `sqlite_master` SQL), `list_foreign_keys` (`PRAGMA foreign_key_list`), `list_triggers`
- [x] 2.3 `list_schemas` returns `["main"]`; routines return empty with documented reason

## 3. Query, pagination, CRUD

- [x] 3.1 `execute` SQLite branch (row vs rows-affected, `RETURNING` support, timeout unchanged)
- [x] 3.2 `table_page` on SQLite: `LIMIT/OFFSET`, `rowid` default order, `LIKE` mapping, non-fatal count
- [x] 3.3 `insert/update/delete/delete_rows` with `rowid` fallback for keyless tables; `cell_literal` per storage class
- [x] 3.4 `is_row_returning` / stacked-statement / CTE-modifying guards apply to SQLite inputs

## 4. DDL and export

- [x] 4.1 `create/drop/rename_table`, `add/drop_column`, `create/drop_index` in SQLite syntax with version-gated explicit errors
- [x] 4.2 Schema/database DDL return explicit unsupported errors for SQLite
- [x] 4.3 `dump_table_sql` / `dump_database_sql` emit SQLite-compatible DDL + literals; round-trip test via runner

## 5. Frontend

- [x] 5.1 `DbKind` + `Profile.filePath` in `src/types.ts`; `db_kinds` order
- [x] 5.2 Connection form: SQLite engine hides host/port/user/password/SSL/SSH, shows file-path field + picker (Tauri dialog) + `:memory:` toggle
- [x] 5.3 Sidebar single-`main`-schema layout; hide database switcher for SQLite; active-table highlight unchanged
- [x] 5.4 Settings/structure/export flows verified on SQLite; unsupported DDL surfaces backend message

## 6. Verification

- [x] 6.1 `npm run build` + `cargo check` green
- [x] 6.2 Manual pass: open file, browse, filter/sort, CRUD keyless + keyed tables, run query, create/drop index, dump + reimport
- [x] 6.3 `openspec validate --change add-sqlite-support` green; update `docs/FEATURE_CHECKLIST.md` SQLite row to `[x]`
