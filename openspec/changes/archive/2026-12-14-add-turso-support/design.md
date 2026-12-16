# Design

## Context

SQLite support already owns the dialect seam (`quote_ident`, `sql_literal`,
`rowid` fallback, single-`main`-schema UI). Turso speaks the same SQL over
HTTP with bearer auth, so the dialect code is reused and only the transport
differs. See proposal.md for motivation.

## Goals / Non-Goals

- Goals: remote Turso inside the SQLite engine; token secrecy equal to
  passwords; identical workspace behavior to a local file.
- Non-Goals: embedded replicas/sync, Turso-native extras (vectors, CDC),
  multi-statement batches beyond the existing one-statement rule.

## Decisions

- **Source flag on the profile (`sqlite_remote`)** over a fourth engine:
  one dialect, one spec surface, one set of type lists.
- **`DbPool::Sqlite` and `DbPool::SqliteRemote`** as transport variants with
  the same SQL text; the remote variant posts to `/v3/pipeline` with a
  bearer token using the existing `reqwest` dependency instead of adding a
  database driver.
- **Token as session secret** (same slot as passwords) with keychain
  opt-in, so save/load/purge logic is shared.
- **Client-side read-only enforcement only** for remote targets: there is no
  `mode=ro` for a URL, so `ensure_writable` stays the guard.
- **Hrana one-statement limit aligns** with the existing stacked-statement
  rejection; no new rule.

## Risks / Trade-offs

- [Risk] Hrana response shapes drift → Mitigation: tolerant parser, clear
  "Bad Turso response" error naming the stage.
- [Risk] Token expiry mid-session → Mitigation: 401/forbidden mapped to
  "token invalid or expired".
- [Risk] Cloud rejects PRAGMA writes → Mitigation: remote connect issues no
  PRAGMAs (no WAL, no busy-timeout).
- [Risk] Extra latency vs local file → Mitigation: unchanged 120s timeout.

## Migration Plan

Additive: new optional profile field defaulting to false; existing profiles
behave as local SQLite. Rollback = revert commits.

## Open Questions

- None blocking. Replica support would be a separate change.
