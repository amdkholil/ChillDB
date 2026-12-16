# sqlite-profiles Specification

## Purpose

Add file-backed SQLite as a third engine: profiles point at a `.db`/`.sqlite`
file (or `:memory:`), connect without network/credentials, and reuse every
existing workspace capability on the SQLite dialect.

## Requirements

### Requirement: SQLite profile shape

The system SHALL support `sqlite` engine profiles carrying a `filePath`
(absolute path or `:memory:`) and SHALL ignore host, port, username,
password, SSL, and SSH fields for SQLite profiles.

#### Scenario: SQLite profile saves without host

- **WHEN** a user saves a SQLite profile with a file path and blank
  host/username/password
- **THEN** validation passes and the profile persists with only name, kind,
  and file path

#### Scenario: Directory traversal rejected

- **WHEN** a file path escapes to a non-database extension outside the
  allowed set (`.db`, `.sqlite`, `.sqlite3`, `.db3`)
- **THEN** saving fails with an actionable message

### Requirement: SQLite file open and version probe

The system SHALL open the SQLite file on connect (creating parent
directories is NOT done; missing files fail clearly), SHALL report the
SQLite version on test, and SHALL support read-only open when the profile
is read-only.

#### Scenario: Missing file fails clearly

- **WHEN** a user connects to a path that does not exist
- **THEN** the error names the missing path and suggests checking it

#### Scenario: Test reports version

- **WHEN** test connection runs on a valid file
- **THEN** the UI shows the SQLite version inline without saving state

### Requirement: Single-schema browser layout

The system SHALL present SQLite databases as one `main` schema node whose
children are tables and views, with triggers listed and routines reported
as unsupported.

#### Scenario: Open SQLite database

- **WHEN** a SQLite session loads the sidebar
- **THEN** a single `main` schema expands directly to its tables and views

### Requirement: SQLite dialect pagination and sorting

Table pages SHALL use `LIMIT/OFFSET`, default ordering SHALL fall back to
`rowid` when no primary key exists, and filter/search operators SHALL map
to SQLite (`LIKE` case-insensitive for ASCII, `ILIKE` accepted as alias).

#### Scenario: Keyless table browses by rowid

- **WHEN** a table has no primary key
- **THEN** pages order by `rowid` and row mutations match on `rowid`

### Requirement: SQLite DDL mapping

The system SHALL map create/drop/rename table, add/drop column, and
create/drop index to SQLite syntax, and SHALL return explicit errors for
unsupported operations (`DROP COLUMN` on old SQLite, column alter, schema
and database DDL, foreign-key constraint management beyond parsing).

#### Scenario: Unsupported DDL fails explicitly

- **WHEN** a user requests column rename on an unsupported SQLite build
- **THEN** the error states the operation is not supported by the connected
  SQLite version

### Requirement: SQLite SQL dump

Dumps SHALL emit SQLite-compatible DDL (`sqlite_master` SQL text) and
literals, restorable via the query runner.

#### Scenario: Dump round-trips

- **WHEN** a user exports a SQLite table and runs the file in a fresh
  database
- **THEN** schema and rows are recreated
