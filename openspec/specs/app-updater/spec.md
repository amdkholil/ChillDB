# app-updater Specification

## Purpose

Keep the desktop app current through signed in-app updates with a silent
startup check, a manual Updates button, progress feedback, and restart to
install. On Linux only the AppImage build supports in-app updates; `.deb`
and `.rpm` installs require manual replacement.

## Requirements

### Requirement: Silent startup check

The system SHALL check for updates once, 5 seconds after startup, skipping
the check while any modal is open and staying silent when no update exists
or the check fails.

#### Scenario: Update available at startup

- **WHEN** the delayed startup check finds a newer signed release
- **THEN** an install confirmation dialog appears

#### Scenario: Modal open skips check

- **WHEN** a modal is open at the 5-second mark
- **THEN** the automatic check is skipped silently

### Requirement: Manual update check

The system SHALL provide an Updates button that always reports the outcome:
an install prompt when an update exists, an up-to-date toast otherwise, or
the error when the check fails.

#### Scenario: Already up to date

- **WHEN** a user clicks Updates and no newer release exists
- **THEN** a "ChillDB is up to date" toast appears

### Requirement: Signed download, install, and relaunch

The system SHALL download signed artifacts with progress feedback and, on
completion, install and relaunch the app; declining the prompt closes the
update without changes.

#### Scenario: Install confirmed

- **WHEN** a user confirms installing an available update
- **THEN** a progress modal shows download percentage and the app installs
  and restarts

#### Scenario: Install declined

- **WHEN** a user declines the update prompt
- **THEN** the update is closed and the app keeps running unchanged

### Requirement: No overlapping checks

The system SHALL guard update checks so only one runs at a time.

#### Scenario: Double-click Updates

- **WHEN** a user clicks Updates while a check is already running
- **THEN** the second click is ignored
