# Spec Delta

## Purpose

Make remote SQLite behave like the local engine from the user's point of
view: correct cell values, correct affected-row counts, and a form that keeps
the chosen transport and can store the token.

## ADDED Requirements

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
