# sqlite-remote Specification

## Purpose

Make remote SQLite behave like the local engine from the user's point of
view: correct cell values, correct affected-row counts, and a form that keeps
the chosen transport and can store the token.

## Requirements

### Requirement: Hrana value decoding

The remote transport SHALL decode Hrana JSON values by their type tag:
`integer` (string-encoded) and `float` become JSON numbers, `text` becomes a
string, `blob` is base64-decoded and rendered like other binary cells, and
`null` becomes null. Unknown tags SHALL surface a descriptive error rather
than a JSON object in a cell.

#### Scenario: Integer and text columns

- **WHEN** a remote query returns an integer and a text column
- **THEN** the grid shows `42` and `hello`, not tagged objects

#### Scenario: Blob column

- **WHEN** a remote row contains a blob value
- **THEN** the cell renders the same binary summary as a local SQLite blob

### Requirement: Affected-row reporting

The remote transport SHALL read `affected_row_count` so INSERT/UPDATE/DELETE
report the same counts as local SQLite.

#### Scenario: Update one row

- **WHEN** a remote update changes exactly one row
- **THEN** the UI reports one affected row with no "row may have been
  modified" warning

### Requirement: Transport survives form filling

Filling the form from a `libsql://` URL SHALL keep the form in Connection URL
mode (or otherwise preserve the remote target) so saving does not silently
convert the profile into a local file.

#### Scenario: Fill from libsql URL

- **WHEN** a user pastes a `libsql://` URL and presses Fill form
- **THEN** the form still represents a remote target with the URL and token
  populated, and saving keeps it remote

### Requirement: Token keychain opt-in

The remote form SHALL offer the keychain opt-in for its auth token, applying
the same save/purge rules as passwords, and validation SHALL accept a
previously stored token without requiring it to be re-entered.

#### Scenario: Save token

- **WHEN** a user enables the keychain opt-in on a remote profile
- **THEN** the token is stored through the OS credential store and reused on
  the next connect

#### Scenario: Edit with stored token

- **WHEN** a remote profile with a stored token is edited and saved with a
  blank token field
- **THEN** validation passes and the stored token is preserved

### Requirement: Local SQLite connects without a network URL

Connecting or testing a local SQLite profile SHALL NOT build or require a
network connection URL, and SHALL NOT start an SSH tunnel for a SQLite
profile.

#### Scenario: Local file connect

- **WHEN** a local SQLite profile connects
- **THEN** the file opens directly with no URL parsing step

### Requirement: Remote endpoint scheme

Remote SQLite SHALL send requests to an `https://` endpoint, coercing
`libsql://` and `turso://` URLs, and SHALL reject URLs with path or query
parts that would corrupt the endpoint.

#### Scenario: libsql URL

- **WHEN** a profile stores `libsql://db.example.com`
- **THEN** requests go to `https://db.example.com/v3/pipeline`

### Requirement: SQLite-specific DML

The system SHALL use `DELETE FROM` for truncate on SQLite and SHALL emit
SQLite-compatible literals in dumps, including `X'…'` blob literals.

#### Scenario: Truncate on SQLite

- **WHEN** a user truncates a SQLite table
- **THEN** all rows are deleted without a `TRUNCATE` syntax error

#### Scenario: Dump a blob

- **WHEN** a SQLite table with a blob column is exported
- **THEN** the dump contains an `X'…'` literal that restores the bytes

### Requirement: SQLite integer rendering

Integer columns SHALL render as numbers, not booleans, and rowid fallback
SHALL apply to tables without a declared primary key in both local and
remote sessions.

#### Scenario: Integer column

- **WHEN** a row contains `id = 42`
- **THEN** the grid shows `42`, not `true`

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
