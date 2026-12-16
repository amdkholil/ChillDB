# Spec Delta

## Purpose

Extend the SQLite engine with a remote target so Turso/libSQL databases are
reached through the same capability, while the auth token stays a
session-only secret.

## ADDED Requirements

### Requirement: Input mode decides SQLite transport

The system SHALL treat a SQLite connection as local when the form is in
Manual mode (a file path is required) and as remote when the form is in
Connection URL mode (a `libsql://` URL plus auth token are required). No
separate source selector SHALL be shown.

#### Scenario: Local file profile

- **WHEN** a user saves a SQLite profile in Manual mode with a path
- **THEN** validation requires only the file path

#### Scenario: Remote profile

- **WHEN** a user saves a SQLite profile in Connection URL mode with a
  `libsql://` URL and token
- **THEN** the profile stores the URL and requires the token at connect
  time, with no file path

### Requirement: Token secrecy

The system SHALL keep the auth token in memory for the session only, SHALL
store it in the OS keychain only with explicit opt-in, and SHALL never write
it to profile files, logs, or error messages.

#### Scenario: Token not persisted by default

- **WHEN** a remote SQLite profile connects without save-token opt-in
- **THEN** `connections.json` contains no token and disconnect drops it from
  memory

### Requirement: Test and version probe

Test connection SHALL open the selected transport, run
`SELECT sqlite_version()`, report the version inline, and close without
saving state.

#### Scenario: Successful remote test

- **WHEN** test runs with a valid URL and token
- **THEN** the UI shows the libSQL version inline

### Requirement: Single-schema layout

The sidebar SHALL present the remote database as one `main` schema with
tables and views, exactly like a local SQLite file.

#### Scenario: Open remote database

- **WHEN** a remote SQLite session loads the sidebar
- **THEN** a single `main` schema expands to tables and views and the caption
  reads "Remote (URL)"

### Requirement: DSN with auth token

`parse_dsn` SHALL accept `libsql://host?authToken=...` (plus `token=` and
`access_token=` aliases, and the `turso://` scheme), returning the token as
the session secret and marking the profile as a remote SQLite target.

#### Scenario: Turso URL fills the form

- **WHEN** a user fills from `libsql://db.turso.io?authToken=xyz`
- **THEN** the engine becomes SQLite in URL mode and the token lands in the
  auth token field
