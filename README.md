# Session Desk

Session Desk is a local workspace for Claude Code, Codex and Antigravity
conversations. Find a message, pick up a project and keep useful decisions as
linked notes. The live workspace and its search index stay on your computer.

[Try the synthetic demo](https://aalvaropc.github.io/session-desk/)

## Get started

You'll need Python 3.9 or later and [uv](https://docs.astral.sh/uv/).

```sh
uv tool install git+https://github.com/aalvaropc/session-desk.git
session-desk start --open
```

`start` runs Session Desk in the background and prints its URL. If the browser
doesn't open, open the printed URL directly. The default address is
`http://127.0.0.1:8765`. Use `session-desk status` to find it again and
`session-desk stop` to shut down the managed server. Use `--port 0` with
`start` or `--serve` to let the OS choose an available port.

To try the synthetic workspace in the foreground while your regular instance is
running, use a separate port.

```sh
session-desk --demo --serve --port 0
```

Open the printed address. Press Ctrl+C in that terminal to stop the demo.

![Session Desk synthetic workspace showing the session list and conversation reader](docs/screenshots/workspace.png)

[Dark reading mode](docs/screenshots/dark.png) · [Mobile reader](docs/screenshots/mobile.png) · [Project activity](docs/screenshots/activity.png)

## Use the workspace

- **Sessions** searches readable transcripts, titles, projects and session IDs.
  Matching excerpts highlight the query. Use quotes, such as `"usage"`, to match
  whole words. Open a result to jump to its matching message. **Find in conversation** shows
  the number of matching messages and lets you step through them across pages.
  The reader displays Markdown, including code blocks and tables. Copy or save
  a message as a note to keep its Markdown source. Claude Code skills and
  memory attachments open from collapsed sections in the reader. Use
  **Resume context** for the latest request and reply, or **Details** for the
  session ID, source file and timestamp.
  Codex Guardian sessions are labeled **Automatic review** in the list and reader.
  On desktop, **Reading mode** gives the thread more space. Press Escape to
  return to the previous layout.
- **Activity** lists projects by latest activity. Open a project to see its
  latest conversation, resume action, linked notes and session history. The
  selected directory includes its subfolders and worktrees stored under it.
  For the activity chart, choose 7 or 30 days. Each session counts once, on the
  date of its latest activity in your browser's time zone. Select a day or a
  provider to filter the session list. The chart reports how many sessions use
  the file timestamp.
- **Memories** lets you browse Claude project memories and edit or export
  message-linked notes as Markdown. Open a note's source to return to the
  original message when it is available.
- **Trash** restores supported sessions and Claude project memories from
  recoverable removal. The provider table shows which items can be removed
  from Session Desk.

## Providers

| Source | Default location | Continue in the provider | Recoverable trash |
| --- | --- | --- | --- |
| Claude Code | `~/.claude` | Copy `claude --resume` | Sessions and project memories |
| Codex | `$CODEX_HOME` or `~/.codex` | Copy `codex resume` | Sessions |
| Antigravity CLI | `~/.gemini/antigravity-cli` | Copy `agy --conversation` | Read-only source |
| Antigravity App | `~/.gemini/antigravity` | Copy the title or ID and search in the App | Read-only source |
| Antigravity IDE | `~/.gemini/antigravity-ide` | Copy the title or ID and find it in agent history | Read-only source |

Use `--claude-home`, `--codex-home` or `--antigravity-home` to customize
discovery. The Antigravity option points at the shared parent directory.
Use `--project` to scope an entire launch to a project path substring.

Session Desk reads Antigravity JSONL and conversation summaries. When the App
mirrors a CLI session and the CLI transcript is available, the catalog shows
the CLI conversation once. Some native conversations are available as metadata
only. In readable transcripts,
the reader shows the request from a recognized Antigravity wrapper and tucks
timestamps and settings changes under **Antigravity metadata**. Expand
**Original text** to inspect the source. **Copy message** and **Copy context**
use the readable request.

## Diagnose startup and missing sessions

Open **Diagnostics** in the live workspace, or run the command below. The
report lists the server status, provider roots, index progress and the last
completed scan. Readable and metadata-only counts help distinguish a missing
directory from a conversation whose text is only available in the provider.

```sh
session-desk doctor
session-desk doctor --redact
```

Use the redacted command or **Copy redacted report** when sharing an issue.
The shared report includes statuses and counts. If launching the browser fails
or takes too long, the terminal prints the URL so you can open it directly.

## Local index and exports

Session Desk stores a rebuildable SQLite search index alongside your saved notes
and review states. Recent sessions become available in batches on the first
import. During later updates, search and reading use the saved catalog while the
background scan checks for changes. The panel shows progress until edits to
notes, reviews and provider files are available again.

To rebuild the index, run `session-desk stop` and then `session-desk reindex`.
Pass the same custom provider roots you use at launch. Reindex keeps saved notes
and review states.

To open an offline copy, export a read-only HTML snapshot and open the file in
your browser.

```sh
session-desk --static -o sessions.html
```

Real-data snapshots can include private conversation excerpts and file paths.
Conversation search in a static export covers the included previews.
For a shareable sample, use `session-desk --demo --static -o demo.html`.

## Development

Run `uv run session-desk start --open` from a source checkout to try its
current code. After switching branches, stop and restart an existing managed
instance to load the new backend.

[Contributing and test commands](CONTRIBUTING.md) · [Architecture](docs/architecture.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
