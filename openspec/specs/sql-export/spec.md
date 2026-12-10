# sql-export Specification

## Purpose

Export table schemas plus data and whole database/schema contents as `.sql`
dump files from sidebar context menus, downloaded through the browser layer
as file attachments.

## Requirements

### Requirement: Table dump from context menu

The system SHALL dump a table's DDL plus its rows as INSERT statements when
invoked from the table context menu, downloading the result as
`<table>_dump.sql`.

#### Scenario: Export table

- **WHEN** a user triggers Export to SQL Dump on a table node
- **THEN** the backend dump is downloaded as `<table>_dump.sql` and a
  success toast appears

#### Scenario: Export failure surfaces

- **WHEN** the dump command fails
- **THEN** the error message is shown and no file is downloaded

### Requirement: Database and schema dump from context menu

The system SHALL dump a PostgreSQL database or schema, or a MySQL database,
when invoked from the schema/database context menu, downloading the result
as `<name>_dump.sql`.

#### Scenario: Export schema

- **WHEN** a user triggers Export to SQL Dump on a schema node
- **THEN** the backend dump is downloaded as `<name>_dump.sql`

### Requirement: Browser-layer download

The system SHALL deliver dumps through a blob plus anchor download without a
native save-path dialog.

#### Scenario: Download starts

- **WHEN** a dump succeeds
- **THEN** the browser starts a file download with the expected filename
