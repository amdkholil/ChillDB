# Spec Delta

## Purpose

Extend engine handling so every existing capability transparently covers a
third `sqlite` variant alongside `postgres` and `mysql`.

## ADDED Requirements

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
