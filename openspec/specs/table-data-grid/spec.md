# table-data-grid Specification

## Purpose

Present table contents as a paginated, sortable, filterable data grid with
quick text search, column visibility and ordering control, foreign-key
navigation, and JSON/XML/long-text cell viewing. The grid orders by primary
key when no explicit sort exists and never edits data itself; mutations
belong to the row-editing capability.

## Requirements

### Requirement: Pagination with bounded page size

The system SHALL paginate table data with selectable page sizes 100, 200,
500, and 1000 (default 200), SHALL clamp server-side to page >= 1 and page
size 1-2000, and SHALL re-clamp the current page when the total shrinks.

#### Scenario: Change page size

- **WHEN** a user changes the page size
- **THEN** the grid reloads from page 1 with the new size

#### Scenario: Page beyond last clamps back

- **WHEN** the current page exceeds the last page after data changes
- **THEN** the grid re-fetches the last valid page

### Requirement: Primary-key default ordering

The system SHALL order by primary-key columns when the user has set no
explicit sort.

#### Scenario: No sort set

- **WHEN** a table tab loads without user sorting
- **THEN** the query carries `ORDER BY <primary key columns>` when the table
  has a primary key

### Requirement: Multi-column manual sorting

The system SHALL sort by column-header click, SHALL add secondary sorts with
Shift/Ctrl/Cmd-click, and SHALL cycle each column through ascending,
descending, and no-sort, showing rank badges for multi-sort.

#### Scenario: Multi-sort

- **WHEN** a user Shift-clicks a second column header
- **THEN** both sorts apply and each header shows its rank

#### Scenario: Reset sort

- **WHEN** a user triggers Reset Sort
- **THEN** all manual sorts are cleared and the grid reloads from page 1

### Requirement: WHERE filter builder

The system SHALL offer a filter builder with column, operator, and value
inputs supporting `=`, `!=`, `<`, `<=`, `>`, `>=`, `LIKE`, `ILIKE`,
`STARTS_WITH`, `ENDS_WITH`, `IS NULL`, and `IS NOT NULL`, hiding the value
input for NULL operators, and SHALL reload from page 1 on apply.

#### Scenario: Apply filter

- **WHEN** a user adds a condition and applies it
- **THEN** the grid reloads from page 1 with the WHERE clause applied

#### Scenario: Clear filters

- **WHEN** a user clears all filter rows
- **THEN** the WHERE clause is removed and the grid reloads from page 1

### Requirement: Quick search across text columns

The system SHALL search the query string across textual columns
(char/text/json/uuid/name) with case-insensitive matching (`ILIKE` on
PostgreSQL, `LOWER(...) LIKE` on MySQL), debounced at 350 ms with page reset
to 1.

#### Scenario: Quick search matches text

- **WHEN** a user types a search term
- **THEN** after 350 ms the grid reloads from page 1 filtered to rows whose
  textual columns contain the term

### Requirement: Column visibility and ordering

The system SHALL let users hide/show columns and reorder them via
drag-and-drop, with a reset action restoring the natural order.

#### Scenario: Hide a column

- **WHEN** a user toggles a column off
- **THEN** the grid re-renders without that column while data stays intact

#### Scenario: Reset columns

- **WHEN** a user triggers column reset
- **THEN** visibility and order return to the table's natural column order

### Requirement: Foreign-key navigation

The system SHALL detect foreign keys for the open table, mark FK cells with
link affordances, and jump to the related table record on click.

#### Scenario: Jump to parent record

- **WHEN** a user clicks an FK cell link
- **THEN** the referenced table opens filtered to the related record

### Requirement: JSON, XML, and long-text viewer

The system SHALL show a preview affordance on JSON, XML, or long-text cells
that opens a modal with formatted (indented) content and a copy-to-clipboard
action.

#### Scenario: View formatted JSON cell

- **WHEN** a user opens the preview on a JSON cell
- **THEN** a modal shows the indented JSON with a working copy button
