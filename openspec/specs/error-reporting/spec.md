# error-reporting Specification

## Purpose

Report application errors to an optional Discord webhook for diagnosis
without ever transmitting secrets, with frontend throttling and backend
truncation so a failing reporter never disrupts the app.

## Requirements

### Requirement: Global error hooks

The system SHALL forward `window.onerror` and unhandled promise rejections
to the `report_error` command with an application-error context.

#### Scenario: Uncaught exception reported

- **WHEN** an uncaught exception occurs
- **THEN** it is sent to `report_error` without blocking the UI

### Requirement: Frontend throttling and dedupe

The system SHALL deduplicate identical reports for 15 seconds, cap the
in-memory recent-report map at 200 entries with minute-old eviction, ignore
blank messages, and never surface reporter failures to the user.

#### Scenario: Repeated identical error

- **WHEN** the same error fires twice within 15 seconds
- **THEN** only one report is sent

#### Scenario: Reporter fails silently

- **WHEN** the `report_error` invocation itself fails
- **THEN** the failure is swallowed and the app continues normally

### Requirement: Webhook source and secrecy

The system SHALL read the webhook URL only from the
`CHILLDB_DISCORD_WEBHOOK` environment variable or the
 mode-`0600` `discord-webhook` file, SHALL never log or persist that URL,
and SHALL strip code fences from messages before sending.

#### Scenario: No webhook configured

- **WHEN** neither the environment variable nor the file provides a URL
- **THEN** reporting resolves successfully without sending anything

#### Scenario: Blank message ignored

- **WHEN** the reported message is blank
- **THEN** reporting resolves successfully without sending anything

### Requirement: Bounded Discord payload

The system SHALL truncate titles to 250 chars and descriptions to 3900
chars, tag the embed with app version plus OS and architecture, and time
out delivery after 10 seconds, surfacing non-success HTTP status as an
error string.

#### Scenario: Long error truncated

- **WHEN** an error message exceeds the description limit
- **THEN** the sent embed is truncated with an ellipsis marker

#### Scenario: Webhook rejects

- **WHEN** Discord returns a non-success status
- **THEN** the command fails with the rejection status and no retry is
  attempted
