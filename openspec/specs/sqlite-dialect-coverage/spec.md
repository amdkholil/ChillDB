# sqlite-dialect-coverage Specification

## Purpose

Carry grid, editing, runner, structure, and export behavior to SQLite with
only dialect-level differences.

## Requirements

### Requirement: Grid works on SQLite dialect

Pagination, multi-sort, filter builder, and quick search SHALL execute on
SQLite, with `rowid` as the default ordering and key source for tables
without a primary key.

#### Scenario: Sort on SQLite

- **WHEN** a user sorts by a column on a SQLite table
- **THEN** results order accordingly via quoted identifiers

### Requirement: Row editing uses rowid fallback

Insert, update, and delete SHALL work on SQLite tables; for tables without
a primary key the key condition SHALL use `rowid`.

#### Scenario: Delete keyless row

- **WHEN** a user deletes a row from a keyless SQLite table
- **THEN** exactly that `rowid` is removed

### Requirement: Query runner targets SQLite files

Ad-hoc SQL SHALL run against SQLite with the same single-statement rule,
120s timeout, and history capture.

#### Scenario: Run on SQLite

- **WHEN** a user runs a SELECT on a SQLite tab
- **THEN** typed results render with duration metadata

### Requirement: Structure DDL follows SQLite limits

Supported DDL SHALL execute; anything SQLite cannot do SHALL fail with an
explicit unsupported-operation message naming the operation.

#### Scenario: Create index on SQLite

- **WHEN** a user creates an index on a SQLite table
- **THEN** it is created with SQLite syntax

### Requirement: Export emits SQLite SQL

Table and database dumps SHALL be SQLite-compatible.

#### Scenario: Export SQLite table

- **WHEN** a user exports a SQLite table
- **THEN** the file downloads as `<table>_dump.sql`
