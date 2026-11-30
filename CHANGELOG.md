# Changelog

## Unreleased

### Added

- Paginated full-text search with snippets and links to matching messages.
- Read-only Antigravity CLI, App and IDE discovery and conversation reading.
- A desktop reading mode, per-message copy actions and editable notes linked to
  their source messages.
- A resume context tab with a Markdown brief for the latest request and reply.
- Project sheets with the latest session, resume actions, linked notes and nested
  worktree sessions.
- Activity for 7 or 30 local calendar days, with daily and provider filters and
  a matching session list.
- A reproducible benchmark for catalogs of 1,000 and 10,000 synthetic sessions.
- A diagnostics panel and `session-desk doctor` for provider paths, index
  state, scan timestamps and a shareable report.
- In-thread search with match counts and previous and next navigation across pages.

### Changed

- Load the saved catalog immediately, refresh it in the background and make
  recently indexed sessions available in batches on the first import.
- Include nested project paths and worktrees under the selected root when
  filtering sessions.
- Show formatted Antigravity requests in the reader, search snippets and resume
  context. Keep provider metadata and original text accessible in the reader.
- Render conversation Markdown, including code blocks, lists and tables.

### Fixed

- Return control to the terminal when the browser opener fails or takes too long.
- Load complete Claude Code and Codex conversations in the live workspace.
- Use Claude project metadata to resolve the project path when a transcript
  lacks its own working directory.

## 0.3.0 — Session Desk

- Background `start`, `status` and `stop` commands with detached startup, authenticated
  lifecycle control, private logs/state and concurrent-launch protection.

- New compact workbench with session/conversation detail, coherent mobile layout,
  native keyboard controls, accessible actions, English/Spanish and light/dark themes.
- Typed provider, catalog, recovery, HTTP and CLI boundaries; frontend source and assets
  separated from Python. Source explanations moved to external documentation.
- Managed memory trash and restoration, collision-free identities, legacy recovery,
  resumable multi-file operations and malformed provider metadata handling.
- Synthetic demo that is safe to inspect and export without provider installations.
- Self-contained static HTML and bundled wheel assets; the package and command use
  the Session Desk name.
- Regression checks for browser persistence, keyboard/filter behavior, API/storage,
  packaging and supported environments; contribution and architecture documentation.

## 0.2.0

- Claude Code and Codex session discovery, direct loopback deletion and recoverable trash.
- Provider filters, memory browser, static exports and unchanged-transcript caching.
