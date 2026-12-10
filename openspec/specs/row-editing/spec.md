# row-editing Specification

## Purpose

Create, update, and delete table rows through inline grid interactions with
primary-key safety, NULL handling, view protection, destructive
confirmations, and a smart fake-data filler. Views are read-only; every
mutation requires a primary key and refuses NULL key values.

## Requirements

### Requirement: Inline draft insert row

The system SHALL insert via an inline draft row rendered above the grid with
typed inputs (enum select, date/time/datetime-local pickers, text), saved by
button or `Ctrl+Enter` and cancelled by button or `Esc`.

#### Scenario: Save draft row

- **WHEN** a user fills the draft row and saves
- **THEN** an insert runs, the draft clears, the grid reloads, and a toast
  confirms

#### Scenario: Cancel draft row

- **WHEN** a user presses `Esc` in the draft row
- **THEN** the draft is discarded without any insert

### Requirement: Blank handling on insert

The system SHALL omit blank cells backed by a column default or
auto-increment, SHALL send NULL for blank nullable cells, and SHALL treat
the literal text "NULL" as null.

#### Scenario: Blank nullable cell becomes NULL

- **WHEN** a nullable cell is left blank on insert
- **THEN** the insert sends NULL for that column

### Requirement: Inline cell update

The system SHALL update on double-click cell edit, commit on Enter or blur,
cancel on `Esc`, skip unchanged values, and refuse primary-key columns,
views, tables without a primary key, and NULL key values.

#### Scenario: Commit inline edit

- **WHEN** a user changes a non-PK cell value and presses Enter
- **THEN** an update scoped by primary-key runs and the grid reloads

#### Scenario: Primary-key cell not editable inline

- **WHEN** a user double-clicks a primary-key cell
- **THEN** no inline editor opens

#### Scenario: Zero rows affected warns

- **WHEN** an update reports zero affected rows
- **THEN** the UI warns the row may have been modified or deleted and
  restores the cell display

### Requirement: Modal row editor for updates

The system SHALL provide a modal row editor (opened from the row context
menu) that loads column definitions, disables primary-key inputs, offers
NULL checkboxes, diffs changed values only, and blocks NULL primary keys.

#### Scenario: Save modal edits

- **WHEN** a user changes fields in the modal and saves
- **THEN** an update with only the changed columns runs and the grid reloads

#### Scenario: No changes short-circuits

- **WHEN** a user saves the modal without changes
- **THEN** no update runs

### Requirement: Single and bulk delete with confirmation

The system SHALL delete the selected rows (or the single current row) only
after an explicit confirmation dialog, and SHALL clear the selection and
reload on success.

#### Scenario: Bulk delete confirmed

- **WHEN** a user selects several rows, confirms "Delete N rows"
- **THEN** a single bulk delete runs, the selection clears, and the grid
  reloads

#### Scenario: Delete cancelled

- **WHEN** a user dismisses the delete confirmation
- **THEN** no delete runs

### Requirement: Primary-key and view safety

The system SHALL require a primary key for every update and delete, SHALL
refuse NULL key values, and SHALL block all row mutation affordances on
views (Add/Delete hidden, inline and modal edit refused, delete refused,
table context menu suppressed).

#### Scenario: View blocks editing

- **WHEN** the open object is a view
- **THEN** Add and Delete buttons are hidden and inline, modal, and delete
  paths refuse

### Requirement: Smart fake-data filler

The system SHALL offer a sparkle action on the inline draft row that fills
context-aware example values derived from column names and data types.

#### Scenario: Fill fake data

- **WHEN** a user triggers the fake-data action on a draft row
- **THEN** empty inputs receive plausible example values for their column
  names and types

### Requirement: Read-only enforcement is backend-owned

The system SHALL rely on backend read-only guards for row mutations; the UI
MUST NOT present row editing as available when it will be rejected, and any
rejected write SHALL surface the backend read-only message.

#### Scenario: Read-only write surfaces backend error

- **WHEN** a write runs on a read-only session
- **THEN** the UI shows "Database connection is in READ-ONLY mode.
  Modifications are blocked."
