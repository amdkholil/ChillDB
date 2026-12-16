# schema-browser Specification

## Purpose

Browse databases, schemas, tables, views, stored routines, triggers, and
indexes in the sidebar tree, with per-node refresh, quick table search,
PostgreSQL database switching, and SQL dump export entry points. Views are
labeled as such and stay read-only in table workflows.

## Requirements

### Requirement: Database and schema listing

The system SHALL list PostgreSQL databases and schemas plus MySQL/MariaDB
databases, and SHALL treat a MySQL database as a schema node in the tree.

#### Scenario: PostgreSQL tree shows databases and schemas

- **WHEN** a PostgreSQL session loads the sidebar
- **THEN** the tree shows a databases section with the current database
  marked and a schemas section per database

#### Scenario: MySQL tree shows databases as schemas

- **WHEN** a MySQL session loads the sidebar
- **THEN** each database appears as a schema node that can be expanded to
  its tables

### Requirement: Tables and views per schema

The system SHALL list tables and views per schema with a table/view kind
indicator, and SHALL flag any kind containing "VIEW" as a view for
read-only handling downstream.

#### Scenario: View flagged read-only

- **WHEN** an object kind contains "VIEW"
- **THEN** the tree shows a view tag and table workflows hide Add/Delete
  and block editing

### Requirement: Routines, triggers, and index introspection

The system SHALL list stored routines (procedures and functions), triggers
with table/event/timing detail, schema-level indexes, and custom enum types
per connection.

#### Scenario: Expandable object sections

- **WHEN** a user expands a schema node
- **THEN** Tables, Routines, Triggers, and Indexes sections are available
  and load on demand

#### Scenario: Routine row shows type

- **WHEN** routines are listed
- **THEN** each row shows schema, name, routine type, and return type when
  known

### Requirement: Per-node refresh

The system SHALL offer refresh actions on every database, schema, and table
node that reload cached objects without reconnecting.

#### Scenario: Refresh schema tables

- **WHEN** a user triggers refresh on a schema node
- **THEN** the table list is re-fetched and the tree re-renders with fresh
  data

### Requirement: Quick table search

The system SHALL provide a debounced sidebar search over the active
database, discard stale responses, and open the selected table on click or
Enter.

#### Scenario: Debounced search

- **WHEN** a user types in the table search box
- **THEN** the request fires after a 180 ms debounce and older in-flight
  responses are ignored

#### Scenario: Enter opens first hit

- **WHEN** search results are shown and the user presses Enter
- **THEN** the first result opens in a table tab

### Requirement: Switch PostgreSQL database from sidebar

The system SHALL let users switch the active PostgreSQL database from the
sidebar, replacing the session, clearing cached schema state and the table
search, closing non-query tabs of that profile, and showing a toast.

#### Scenario: Successful switch from tree

- **WHEN** a user clicks another database node
- **THEN** the session is replaced, caches are cleared, non-query tabs
  close, and the tree reloads for the new database

### Requirement: Create entry points from tree captions

The system SHALL expose create-database and create-table actions from the
tree captions that open the corresponding modal or tab.

#### Scenario: Create database from caption

- **WHEN** a user clicks the create action on the databases caption
- **THEN** the create-database modal opens

#### Scenario: Create table from schema caption

- **WHEN** a user clicks the create action on a schema node
- **THEN** a create-table tab opens for that schema

### Requirement: Destructive and export actions live in context menus

The system SHALL expose Export to SQL Dump, Truncate, Delete, and Structure
actions through right-click context menus on schema/database and table
nodes, and SHALL NOT show the table context menu for views.

#### Scenario: Table context menu

- **WHEN** a user right-clicks a table node
- **THEN** the menu offers Structure, Export to SQL Dump, Truncate, and
  Delete

#### Scenario: View has no table menu

- **WHEN** a user right-clicks a view node
- **THEN** no table context menu is shown

### Requirement: SQLite shows one main schema

The sidebar SHALL show a single `main` schema for SQLite sessions and
expand it directly to tables and views; database-switch and multi-schema
UI SHALL be hidden for SQLite.

#### Scenario: No database switcher on SQLite

- **WHEN** a SQLite session is active
- **THEN** no database list or switch control appears
