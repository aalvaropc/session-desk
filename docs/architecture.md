# Architecture

Session Desk reads provider files directly and serves its interface on loopback.
The private SQLite database for each workspace stores a rebuildable search index
and user-authored notes and reviews. The Python wheel bundles the compiled
interface, fonts and license.

## Responsibilities

- `cli.py` validates launch options, selects real or isolated demo roots and owns lifetime.
- `background.py` manages a detached instance, private runtime state, launch locking and authenticated status/shutdown.
- `config.py` is the immutable launch configuration.
- `models.py` defines the session, memory, warning, trash and operation-result boundaries.
- The Claude, Codex and Antigravity adapters normalize provider transcript formats.
- `providers/codex_index.py` owns the optional versioned Codex SQLite index.
- `services/catalog.py` discovers files and reuses unchanged transcript metadata.
- `services/workspace.py` synchronizes the message index and serves search, reviews, notes and project detail.
- `services/project_activity.py` counts sessions by calendar day and provider using the same rows as the filtered list.
- `services/diagnostics.py` reports provider root access and indexed transcript coverage.
- `services/state.py` owns roots, identities, fingerprints and scan warnings.
- `services/trash.py` journals reversible filesystem moves and recovery.
- `sessions.py` composes the catalog and trash behind a small facade.
- `rendering.py` serializes bootstrap data safely and reads packaged web resources.
- `server.py` enforces loopback, origin/token checks, bounded bodies and asset routing.
- `frontend/state.ts` owns filtering, validated browser state and links to source records.
- `frontend/analysis.ts` builds resume context and computes equivalent project data for the demo and static export.
- `frontend/views.ts` builds pure markup from typed view state.
- `frontend/app.ts` coordinates DOM interaction and local/demo operations.
- `frontend/i18n.ts` and `icons.ts` keep translations and icon definitions separate.

## Data flow

```mermaid
flowchart LR
    Files[Claude / Codex / Antigravity files] --> Providers[Provider adapters]
    Providers --> Catalog[Cached catalog]
    Catalog --> Models[Typed models]
    Models --> Index[Local SQLite index]
    Index --> HTTP[Local HTTP / static renderer]
    HTTP --> UI[TypeScript workbench]
    UI --> Trash[Journaled trash service]
    Trash --> Originals[Claude / Codex files]
```

## Recovery

Catalog IDs identify the provider and the source path. Claude Code and Codex
can have separate files with the same native session ID. Antigravity keeps
variants distinct even when they share the same native UUID. Versions combine inode, size and nanosecond mtime.
A mutation validates both the displayed version and current file before moving it.

Each removal has a unique directory under the provider's `trash/sessions-panel/` root.
A manifest records original paths and the information required to restore. Claude
session sidecars move with the transcript; memories use the same mechanism. Existing
v0.2 manifests remain readable. Recovery refuses to overwrite a newer/different file.

The current Codex SQLite schema is the only one updated; obsolete copies from previous
upgrades remain untouched. A trashed indexed transcript is archived and points to its
backup. Recovery targets the current schema even if Codex upgraded in the meantime.
Unindexed duplicates do not modify another file's index record.

Provider formats are internal and can change. Malformed metadata is normalized and
scan failures are exposed as warnings. Tests exercise locked indexes, interruptions,
changed destinations and invalid manifests using temporary directories.

## Browser state and distribution

The live page bootstraps its configuration before requesting the catalog and
session pages. Session lists use pages of 50 and the reader loads messages in
pages of 40. Search returns the position and excerpt of one matching message
per session, or the matched catalog field when the match is in the metadata.
Quoted queries require word boundaries. The reader uses the catalog ID, session version and message
position when opening a match or a project excerpt. In-thread search uses the
same normalized literal query, restricted to the indexed messages of that
session. Each request returns the match count and one position without loading
the rest of the transcript. Browser state also tracks
request identity to disregard outdated responses. Existing reviews migrate
from browser storage to the workspace database.

After a server restart, a tab can reload the same-origin bootstrap token
for the same workspace and retry its read request once.

The reader presents Conversation, Resume context and Details as separate tabs.
Claude Code rows marked as loaded context keep their original message
positions. Its recorded memory attachments appear next to the surrounding
messages in the local reader. Existing indexes read this metadata on demand
for the requested session. Resume context selects the latest human request.
The Markdown renderer escapes raw HTML, displays image descriptions as text and
permits explicitly opened HTTP and HTTPS links. Copy, notes and source links
continue to use the provider message and its original position.
When it opens from Activity, the browser keeps the project selection,
filters and scroll position so the source control can regain focus on return.

Static export embeds catalog previews, CSS, fonts and bundled JavaScript.
Real-data exports are read-only. The synthetic demo includes sample project
notes and keeps any changes in browser memory. The package build includes
the same compiled interface as the live workspace.

## Local index and provider boundaries

The saved catalog and readable messages are available at startup. On a persistent
workspace, a background connection checks fingerprints, reads each changed transcript
once, and publishes an atomic SQLite snapshot. WAL lets readers continue using the
previous snapshot until publication. The initial import orders providers' candidates
by transcript modification time and publishes the first session and subsequent batches
as they are indexed. A marker persists until the last transaction, so an interrupted
initial import resumes from the saved batches. Edits to reviews, notes and provider files wait
for the background update to finish. The panel reports progress and offers a retry if
the scan fails. An explicit launch filter using `--grep` loads synchronously to keep
the results scoped to that query. Recoverable trash and restore update the index. Connections with FTS5 trigram use it to narrow literal substring searches;
other builds evaluate the same literal query directly. The workspace key uses the
three configured roots. Use reindex to rebuild messages while preserving reviews and
notes. A note retains a source fingerprint so a changed message at the same position
doesn't silently become its new source.

Antigravity prefers recognized JSONL when both it and an opaque native source
exist. An App summary tagged as a CLI copy is omitted when the exact native ID
has a CLI transcript and the App has only the summary. The workspace can list metadata for conversations with no readable
transcript. The adapter opens provider files for reading. Metadata in the
provider's SQLite write-ahead log becomes visible after the provider
checkpoints it.

Antigravity user records may wrap the request alongside timestamps and
settings changes. The adapter recognizes complete envelopes and prepares a
readable request plus technical metadata when serving message pages and
building static previews. Parsing preserves line breaks and fenced examples.
The reader escapes both the request and the original source. Search excerpts
and resume context display the readable text. Search, message positions and
note fingerprints still refer to the original stored record, so existing
indexes and saved notes remain usable.

The application manages transcripts and their sidecars, not secure erasure. Shared
provider history, caches and project files are retained. Provider-specific memory index
entries are not rewritten automatically. Compatibility is demonstrated by CI and
fixtures; undocumented future provider formats cannot be guaranteed.

## Background lifecycle

`start` launches the same Python interpreter with redirected standard streams and a
new POSIX session (detached process flags on Windows). Readiness uses a lightweight
loopback endpoint, so startup does not require scanning all transcripts. An OS-backed
launch lock serializes starts and is released automatically if the launcher exits.

A private atomic state record carries the instance UUID, token, PID, URL and launch
configuration. Status verifies the authenticated instance identity; stop requests a
graceful shutdown and never kills a PID read from disk. Shutdown waits for the catalog
mutation lock. Only the matching child removes its record, preventing stale cleanup
from deleting a replacement instance. No machine-wide service or login item is added.

## Diagnostics

The live interface requests diagnostics through the authenticated loopback API.
The report reads provider root status, the current catalog snapshot, scan
progress and the warning count. Each successful refresh records its completion
time in the same SQLite transaction as the catalog. Startup and diagnostics
read that timestamp after subsequent restarts.

`doctor` uses the authenticated managed instance when it can and reads
the saved catalog in read-only mode otherwise. Both versions probe directory
access without enumerating transcript contents. Shared reports contain
statuses, counts and scan timing. Provider paths are available in the local
report. The CLI runs browser opening in a separate process with a bounded
wait so the printed URL remains available when the browser is slow.

## Project activity

`GET /api/projects` lists the distinct project paths visible to the launch
scope, including older sessions. Passing `root` returns a project sheet.
The sheet uses the same normalized descendant check as the session filter.
It includes independently paginated notes and sessions, ten per page, and
bounded request and reply excerpts for the newest session. A note jump
verifies the original message hash before opening its source.

New notes persist their source project path so they remain associated after the
session enters the trash. The workspace fills in that path for existing notes
when it can resolve the source session. Static exports describe their embedded
conversation text as a preview.

Activity sends 8 or 31 epoch boundaries in `calendar` to cover 7 or 30 local
calendar days. Each day includes its start and ends at the next boundary.
This gives shorter and longer days the correct duration during time changes.
A session contributes once based on its latest recorded timestamp or its file
timestamp. The response calculates the daily totals, provider totals, file
timestamp count and filtered session page from one catalog snapshot. An
optional `day` or `provider` narrows the session list. The latest
conversation uses the full project history.
