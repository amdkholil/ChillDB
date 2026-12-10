# structure-management Specification

## Purpose

Create, rename, alter, and drop databases, schemas, tables, columns,
indexes, and constraints through guided UI with validation, destructive
confirmations, and automatic refresh of dependent tabs and sidebar caches.
Drop database and rename database exist in the backend but have no UI
wiring; that gap is recorded here as an explicit limitation.

## Requirements

### Requirement: Create and drop schema or database

The system SHALL create schemas (with target database on PostgreSQL) and
drop schemas (which drops the MySQL database of the same name) via modal
dialogs with required-name validation and success toasts.

#### Scenario: Create schema

- **WHEN** a user submits a valid schema name
- **THEN** the schema is created, the tree reloads, and the new schema
  expands

#### Scenario: Drop schema confirmed

- **WHEN** a user confirms dropping a schema
- **THEN** the schema is dropped, its tabs close, and the tree re-renders

#### Scenario: Drop cancelled

- **WHEN** a user dismisses a drop-schema confirmation
- **THEN** nothing is dropped

### Requirement: Create table with column builder

The system SHALL provide a create-table tab with table-name and per-column
name, type, default, nullability, and primary-key inputs, SHALL validate
that the table name is present, every column has a unique non-blank name,
and MySQL enum columns carry at least one value, and SHALL open the new
table's data tab on success.

#### Scenario: Create table succeeds

- **WHEN** a user submits a valid table definition
- **THEN** the table is created, the builder tab closes, the sidebar
  reloads, and a data tab opens for the new table

#### Scenario: Duplicate column name rejected

- **WHEN** two columns share the same name
- **THEN** creation is refused with a validation message and no DDL runs

### Requirement: Rename table with cache propagation

The system SHALL rename tables through the structure toolbar and propagate
the new name to open tab titles, sidebar caches, and dependent table tabs.

#### Scenario: Rename propagates

- **WHEN** a user renames a table
- **THEN** open tabs retitle, the sidebar cache renames the entry, and data
  tabs reload against the new name

### Requirement: Truncate and drop table with confirmation

The system SHALL truncate and drop tables only after explicit confirmation,
reload matching table tabs after truncate, and close tabs plus filter the
sidebar cache after drop.

#### Scenario: Truncate confirmed

- **WHEN** a user confirms truncating a table
- **THEN** all rows are deleted and open data tabs for that table reload

#### Scenario: Drop confirmed

- **WHEN** a user confirms dropping a table
- **THEN** the table is dropped, its tabs close, and the sidebar entry is
  removed

### Requirement: Add, edit, and drop columns

The system SHALL add, edit (name, type, nullability, default), and drop
columns from the structure tab, confirm drops, validate field name and type
plus MySQL enum values, short-circuit no-op edits, and reload dependent
table tabs after each change.

#### Scenario: Add column succeeds

- **WHEN** a user submits a valid new column
- **THEN** the column is added and structure plus data tabs reload

#### Scenario: Edit with no changes short-circuits

- **WHEN** a user saves column edits identical to the current definition
- **THEN** no ALTER runs

### Requirement: Index management

The system SHALL list indexes with primary/unique tags, create indexes from
a name, column list, engine-aware type, and uniqueness flag (requiring at
least one column), and drop non-primary indexes after confirmation.

#### Scenario: Create index

- **WHEN** a user submits an index with at least one column
- **THEN** the index is created and the structure view reloads

#### Scenario: Drop index confirmed

- **WHEN** a user confirms dropping a non-primary index
- **THEN** the index is dropped and the view reloads

### Requirement: Constraint and foreign-key management

The system SHALL list constraints (unique, check with expression, foreign
key with target and ON DELETE/ON UPDATE actions), create them through a
type-revealed form with per-type validation, and drop them after
confirmation.

#### Scenario: Create foreign key

- **WHEN** a user submits a foreign key with local columns, a foreign table,
  and referential actions
- **THEN** the constraint is created and dependent views reload

#### Scenario: Create check constraint

- **WHEN** a user submits a check constraint with an expression
- **THEN** the constraint is created

### Requirement: Destructive actions always confirm

The system SHALL gate drop schema, truncate table, drop table, drop column,
drop index, and drop constraint behind explicit confirmation dialogs
naming the target and warning the action cannot be undone.

#### Scenario: Any destructive cancel is safe

- **WHEN** a user dismisses any destructive confirmation
- **THEN** no backend command runs

### Requirement: Known limitation — database drop and rename have no UI

The backend SHALL continue to expose drop-database and rename-database
commands, but the UI MUST NOT claim they exist: no menu item, dialog, or
button wires them today, so PostgreSQL databases can only be dropped or
renamed outside the app.

#### Scenario: No drop-database affordance

- **WHEN** a user right-clicks a PostgreSQL database node
- **THEN** no drop-database or rename-database action is offered
