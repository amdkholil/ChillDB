# connection-profiles Specification

## Purpose

Manage named database connection profiles for PostgreSQL and
MySQL/MariaDB, including test/connect/disconnect, optional SSH tunnels,
SSL modes, read-only flag, OS-keychain credential storage with auto-purge,
and per-connection session lifecycle. Switching databases closes the old
pool before publishing the new session. Passwords are session-only secrets
and are never written to profile files, logs, or error messages.

## Requirements

### Requirement: Supported database engines

The system SHALL support `postgres` and `mysql` engine profiles with default
ports 5432 and 3306, and SHALL expose the engine list through the `db_kinds`
command.

#### Scenario: New profile defaults to PostgreSQL port

- **WHEN** a user creates a profile with engine `postgres` and leaves the
  port empty
- **THEN** the port defaults to 5432

#### Scenario: Engine switch updates default port

- **WHEN** a user switches the engine selector from `postgres` to `mysql`
- **THEN** the port field updates to 3306 unless the user already customized
  it

### Requirement: Profile persistence without secrets

The system SHALL persist profiles to `connections.json` (mode `0600`) via
atomic temp-file write plus rename, and SHALL never store database passwords,
SSH passwords, or key passphrases in that file.

#### Scenario: Saving a profile

- **WHEN** a user saves a valid profile
- **THEN** the profile is written to `connections.json` with no secret fields
  and the temp file is renamed over the original

#### Scenario: File has no plaintext secrets

- **WHEN** any profile with a password is saved
- **THEN** `connections.json` contains no password, SSH secret, or
  passphrase values

### Requirement: Profile validation

The system SHALL require a non-blank connection name and host, SHALL trim
name, host, username, database, and SSH text fields, and SHALL assign a UUID
when the profile has no id.

#### Scenario: Missing name rejected

- **WHEN** a user submits a profile with a blank name
- **THEN** saving fails with "Connection name is required"

#### Scenario: Missing host rejected

- **WHEN** a user submits a profile with a blank host
- **THEN** saving fails with "Host is required"

### Requirement: Test connection before saving

The system SHALL offer a test action that opens a real connection with the
entered credentials, closes it immediately, and reports the server version
without changing any saved state.

#### Scenario: Successful test

- **WHEN** a user runs Test connection with valid credentials
- **THEN** the UI shows an inline "Connected · \<version\>" status and no
  profile is saved or modified

#### Scenario: Failed test

- **WHEN** a user runs Test connection with wrong credentials
- **THEN** the UI shows the actionable database error inline and no session
  is kept open

### Requirement: Connect and session lifecycle

The system SHALL open one pooled session per connect (max 5 connections, 12s
acquire timeout), detect the server version and current database, route
through the SSH tunnel local port when SSH is enabled, and track the session
by connection id until disconnect or profile deletion.

#### Scenario: Successful connect

- **WHEN** a user connects with valid credentials
- **THEN** a session is registered, the sidebar loads schemas and databases,
  and the tree auto-expands the first schema

#### Scenario: Reconnect replaces the old session

- **WHEN** a user saves and reconnects an already-connected profile
- **THEN** the old session is disconnected before the new session is created

#### Scenario: Disconnect closes the session

- **WHEN** a user disconnects a profile
- **THEN** the pool is closed, the session is removed, and disconnect errors
  are swallowed

### Requirement: Actionable connection errors

The system SHALL rewrite authentication failures and unreachable-host errors
into actionable messages that name the likely cause (username/password vs
host/port) while preserving the original engine message.

#### Scenario: Wrong password

- **WHEN** PostgreSQL rejects authentication
- **THEN** the error starts with an authentication-failed hint and includes
  the original message

#### Scenario: Server unreachable

- **WHEN** the host refuses the TCP connection
- **THEN** the error advises checking host and port and includes the
  original message

### Requirement: Optional SSH tunnel

The system SHALL support SSH bastion tunnels with password or key-file plus
optional passphrase authentication, SHALL fail fast with a clear error when
SSH host, username, target host, or key material is invalid, and SHALL bind
the tunnel to a local 127.0.0.1 port used as the database host.

#### Scenario: Missing SSH host

- **WHEN** SSH is enabled but the SSH host is blank
- **THEN** connecting fails with "SSH host is required"

#### Scenario: Missing SSH username

- **WHEN** SSH is enabled but the SSH username is blank
- **THEN** connecting fails with "SSH username is required"

### Requirement: SSL mode selection

The system SHALL support SSL modes `disable`, `require`, `verify-ca`, and
`verify-full`, mapping to `sslmode` for PostgreSQL and `ssl-mode`
(`disabled`, `required`, `verify_ca`, `verify_identity`) for MySQL/MariaDB,
falling back to the legacy boolean `ssl` flag when no mode is set.

#### Scenario: PostgreSQL verify-full

- **WHEN** a profile sets SSL mode `verify-full` for PostgreSQL
- **THEN** the connection URL carries `sslmode=verify-full`

#### Scenario: MySQL verify-ca mapping

- **WHEN** a profile sets SSL mode `verify-ca` for MySQL
- **THEN** the connection URL carries `ssl-mode=verify_ca`

### Requirement: Read-only connection mode

The system SHALL store a per-profile read-only flag, surface it as an `RO`
badge on sidebar rows and tab titles, and SHALL block data-modifying work in
the backend with "Database connection is in READ-ONLY mode. Modifications
are blocked."

#### Scenario: Read-only badge visible

- **WHEN** a profile has read-only enabled
- **THEN** its sidebar row and all its tabs show the `RO` badge

#### Scenario: Write blocked in read-only session

- **WHEN** any insert, update, delete, or non-row-returning statement runs on
  a read-only session
- **THEN** it fails with the read-only error and no data changes

### Requirement: OS keychain credential storage

The system SHALL store database passwords and SSH secrets in the OS
credential store only when **Save password** is enabled, SHALL reuse the
stored secret when the password field is left blank on edit, and SHALL delete
the stored entry when the toggle is unchecked or the profile is deleted.

#### Scenario: Save with opt-in

- **WHEN** a user saves a profile with **Save password** checked
- **THEN** the secrets are written to the OS credential store under the
  profile id

#### Scenario: Uncheck purges secrets

- **WHEN** a user unchecks **Save password** and saves
- **THEN** the keychain entry for that profile is deleted

#### Scenario: Delete profile purges secrets

- **WHEN** a user deletes a profile
- **THEN** its keychain entry is deleted and its open sessions are closed

#### Scenario: Silent connect with saved secrets

- **WHEN** a user connects a profile that has stored secrets
- **THEN** the system connects without prompting; on failure it shows
  "Saved password failed: …" and falls back to the password prompt

### Requirement: Switch database on PostgreSQL

The system SHALL allow switching the active database on a PostgreSQL session
by opening a new pooled connection to the target database, SHALL reject empty
names, non-PostgreSQL sessions, and the already-open database, and SHALL
clear cached schema state after switching.

#### Scenario: Successful switch

- **WHEN** a user selects a different PostgreSQL database
- **THEN** a new session replaces the old one and schema caches are cleared

#### Scenario: MySQL switch rejected

- **WHEN** a database switch is requested on a MySQL session
- **THEN** it fails with "Switching databases is only supported for
  PostgreSQL."

#### Scenario: Same database rejected

- **WHEN** a user selects the already-open database
- **THEN** it fails with "This database is already open."

### Requirement: Three-engine support

The system SHALL accept `sqlite` wherever a `DbKind` is expected
(connection form, profile validation, `db_kinds`, session tracking), with
no host/port/username/password/SSL/SSH requirements.

#### Scenario: Engine list has three entries

- **WHEN** the UI loads the engine selector
- **THEN** it offers PostgreSQL, MySQL/MariaDB, and SQLite

#### Scenario: SQLite skips network validation

- **WHEN** a SQLite profile has blank host and zero port
- **THEN** connect does not attempt any TCP connection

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
