# query-runner Specification

## Purpose

Execute ad-hoc SQL from per-connection editor tabs with run-selection
support, typed result grids, friendly errors, a 120-second timeout guard,
and a local execution history for reuse.

## Requirements

### Requirement: Per-connection editor tabs

The system SHALL bind each query tab to one active connection, allow
switching connections within the tab, and reset result and error state on
switch.

#### Scenario: Switch connection clears stale result

- **WHEN** a user changes the connection in a query tab that shows results
- **THEN** the result and error panels clear before the next run

### Requirement: Run selection or buffer

The system SHALL execute the current text selection when one exists and the
whole buffer otherwise, and SHALL refuse empty input with a "Nothing to run"
message without calling the backend.

#### Scenario: Run selected text only

- **WHEN** a user selects part of the editor and runs
- **THEN** only the selected text is executed

#### Scenario: Empty buffer refused

- **WHEN** a user runs with an empty editor
- **THEN** a "Nothing to run" notice appears and no query executes

### Requirement: No active session is an error

The system SHALL require an open session for the tab's connection and show
an error panel when none exists.

#### Scenario: Query tab without connection

- **WHEN** a user runs a query while the tab has no open session
- **THEN** an error panel explains there is no active connection

### Requirement: Typed results with metadata

The system SHALL render column names and types, row values, row counts or
rows-affected counts, and execution duration, and SHALL show a "no result
set" notice for statements that return no columns.

#### Scenario: SELECT shows rows and duration

- **WHEN** a SELECT returns rows
- **THEN** the grid shows columns, values, "N rows", and duration in
  milliseconds

#### Scenario: DML shows rows affected

- **WHEN** an INSERT, UPDATE, or DELETE succeeds
- **THEN** the panel shows the affected-row count and duration

### Requirement: Actionable SQL errors

The system SHALL surface database engine errors verbatim and
actionably in the result panel without closing the tab or losing the SQL.

#### Scenario: Syntax error keeps SQL

- **WHEN** a query fails with a syntax error
- **THEN** the error text appears in the result panel and the editor content
  is preserved

### Requirement: Execution timeout guard

The system SHALL bound every query execution at 120 seconds and report
"Query timed out after 120 seconds" on expiry.

#### Scenario: Long query times out

- **WHEN** a query runs longer than 120 seconds
- **THEN** it aborts with the timeout message

### Requirement: Local execution history

The system SHALL append every run (SQL, connection name, timestamp,
duration, success flag) to a local history capped at 100 entries, allow
reopening any entry into a query tab, and allow clearing the history.

#### Scenario: Reuse history entry

- **WHEN** a user clicks a history entry
- **THEN** its SQL loads into the active query tab or a new query tab

#### Scenario: History capped

- **WHEN** history exceeds 100 entries
- **THEN** the oldest entries are dropped

### Requirement: Read-only guard on statements

The system SHALL block non-row-returning statements on read-only sessions in
the backend while still allowing row-returning SELECT statements.

#### Scenario: SELECT allowed in read-only

- **WHEN** a SELECT runs on a read-only session
- **THEN** it executes normally

#### Scenario: DROP blocked in read-only

- **WHEN** a DROP runs on a read-only session
- **THEN** it fails with the read-only error
