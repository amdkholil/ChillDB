# Spec Delta

## Purpose

Extend the existing SQLite engine entry with a remote target so DSN parsing
and profile validation cover Turso without adding a fourth engine.

## ADDED Requirements

### Requirement: SQLite covers local and remote

The system SHALL keep three engines (PostgreSQL, MySQL/MariaDB, SQLite) and
SHALL select the SQLite transport from the profile's remote flag rather than
from the engine value.

#### Scenario: Engine list stays at three

- **WHEN** the UI loads the engine selector
- **THEN** it offers PostgreSQL, MySQL/MariaDB, and SQLite only

#### Scenario: Remote SQLite needs no host

- **WHEN** a remote SQLite profile is saved with a URL and no host, port, or
  username
- **THEN** validation passes

### Requirement: DSN accepts libsql URLs

`parse_dsn` SHALL accept `libsql://` and `turso://` schemes in addition to
`postgres://`, `mysql://`, and `sqlite://`, reporting whether the parsed
SQLite target is remote.

#### Scenario: Unknown scheme rejected

- **WHEN** a URL uses an unsupported scheme
- **THEN** parsing fails naming the supported schemes

### Requirement: Remote SQLite uses SQLite browser layout

Schema browser, pagination, CRUD, runner, structure, and export SHALL behave
as on local SQLite (single `main` schema, `rowid` fallback, SQLite literals).

#### Scenario: Keyless remote table browses by rowid

- **WHEN** a remote SQLite table has no primary key
- **THEN** pages order by `rowid` and mutations match on `rowid`
