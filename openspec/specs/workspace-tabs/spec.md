# workspace-tabs Specification

## Purpose

Host query, table-data, structure, and create-table work in a deduplicated
tab bar with per-tab connection binding, right-click tab management, and
automatic tab cleanup when sessions end or databases change.

## Requirements

### Requirement: Four tab types

The system SHALL support `query`, `table` (data grid), `structure`
(schema editor), and `create-table` (builder) tabs, each bound to a profile
and connection id with its own loading, result, and error state.

#### Scenario: New query tab

- **WHEN** a user triggers New query
- **THEN** an empty query tab opens and becomes active

#### Scenario: Open table tab

- **WHEN** a user clicks a table node or a search hit
- **THEN** a table tab opens for that schema and table and loads its preview

### Requirement: Tab deduplication

The system SHALL focus the existing tab instead of creating a duplicate when
the same table, structure, or create-table target is already open for the
same profile.

#### Scenario: Reopen same table

- **WHEN** a user opens a table that already has a tab for the same profile,
  schema, and table
- **THEN** the existing tab is focused and no new tab is created

### Requirement: Per-tab connection selector for queries

The system SHALL restrict a query tab's connection selector to active
connections, and SHALL reset that tab's result and error when the connection
changes.

#### Scenario: Switch query connection

- **WHEN** a user changes the connection in a query tab
- **THEN** the previous result and error are cleared

### Requirement: Read-only badge on tabs

The system SHALL show an `RO` badge on the tab title whenever the tab's
profile has read-only mode enabled.

#### Scenario: Read-only tab indicator

- **WHEN** a tab belongs to a read-only profile
- **THEN** the tab title carries the `RO` badge

### Requirement: Tab context menu management

The system SHALL provide right-click tab actions: Close, Close others, Close
to right, Close to left, and Close all, each disabled when it would have no
effect.

#### Scenario: Close tabs to right disabled at end

- **WHEN** the rightmost tab is right-clicked
- **THEN** the "Close tabs to right" action is disabled

### Requirement: Automatic tab cleanup on session changes

The system SHALL close all tabs of a profile on disconnect or profile
deletion, and SHALL close that profile's non-query tabs on database switch,
reassigning the last-active profile when needed.

#### Scenario: Disconnect closes profile tabs

- **WHEN** a profile disconnects
- **THEN** every tab bound to that profile is closed

#### Scenario: Database switch keeps only query tabs

- **WHEN** the PostgreSQL database switches
- **THEN** non-query tabs of that profile close while query tabs remain
