# Spec Delta

## Purpose

Render SQLite's single-database layout without breaking the
database-then-schema tree used by server engines.

## ADDED Requirements

### Requirement: SQLite shows one main schema

The sidebar SHALL show a single `main` schema for SQLite sessions and
expand it directly to tables and views; database-switch and multi-schema
UI SHALL be hidden for SQLite.

#### Scenario: No database switcher on SQLite

- **WHEN** a SQLite session is active
- **THEN** no database list or switch control appears
