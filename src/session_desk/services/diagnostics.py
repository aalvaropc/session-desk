from __future__ import annotations

import json
import os
import sqlite3
from collections.abc import Iterable
from contextlib import closing
from pathlib import Path
from typing import Any

PROVIDER_NAMES = {"claude": "Claude Code", "codex": "Codex", "antigravity": "Antigravity"}
SOURCE_STATES = {
    "missing": "Directory missing. Check the configured provider root.",
    "unreadable": "Directory cannot be read. Check its path and permissions.",
    "empty": "Directory is empty. Start a conversation in this provider if expected.",
    "unscanned": "Catalog unavailable. Open Session Desk to check provider files.",
    "no_sessions": "No sessions indexed. Check the configured root and launch filters.",
    "opaque": "Only metadata is available for indexed sessions. Open them in the provider.",
    "empty_transcripts": "Transcript files have no readable messages. Check the provider and scan warnings.",
    "indexed": "Sessions indexed. Use Refresh if recent sessions are missing.",
}


def root_status(root: Path) -> str:
    try:
        with os.scandir(root) as entries:
            return "empty" if next(entries, None) is None else "directory"
    except FileNotFoundError:
        return "missing"
    except OSError:
        return "unreadable"


def completed_scan(connection: sqlite3.Connection) -> str | None:
    if not connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'index_scan_state'"
    ).fetchone():
        return None
    result = connection.execute("SELECT completed_at FROM index_scan_state WHERE id = 1").fetchone()
    return str(result[0]) if result else None


def partial_scan(connection: sqlite3.Connection) -> bool:
    return bool(
        connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pending_initial_import'"
        ).fetchone()
        and connection.execute("SELECT 1 FROM pending_initial_import LIMIT 1").fetchone()
    )


def build_report(
    roots: dict[str, Path],
    entries: Iterable[tuple[str, bool, int | None]] | None = None,
    *,
    url: str | None = None,
    managed: bool = False,
    phase: str = "unscanned",
    last_completed_at: str | None = None,
    partial: bool = False,
    scoped: bool = False,
    warning_count: int | None = None,
    progress: dict[str, str | int] | None = None,
) -> dict[str, Any]:
    counts = {name: [0, 0, 0] for name in PROVIDER_NAMES}
    if entries is not None:
        for provider, has_transcript, message_count in entries:
            if provider in counts:
                counts[provider][0 if message_count else 2 if has_transcript else 1] += 1
    providers = []
    for name in PROVIDER_NAMES:
        readable, metadata_only, empty_transcripts = counts[name]
        state = root_status(roots[name])
        if state == "directory":
            if readable:
                state = "indexed"
            elif empty_transcripts:
                state = "empty_transcripts"
            elif metadata_only:
                state = "opaque"
            elif entries is None or partial or (not last_completed_at and phase != "cached"):
                state = "unscanned"
            else:
                state = "no_sessions"
        providers.append(
            {
                "provider": name,
                "root": str(roots[name]),
                "state": state,
                "readable": readable if entries is not None else None,
                "metadata_only": metadata_only if entries is not None else None,
                "empty_transcripts": empty_transcripts if entries is not None else None,
            }
        )
    return {
        "server": {"running": url is not None, "managed": managed, "url": url},
        "index": {
            "phase": phase,
            "last_completed_at": last_completed_at,
            "partial": partial,
            "scoped": scoped,
            "completed": (progress or {}).get("completed"),
            "total": (progress or {}).get("total"),
        },
        "providers": providers,
        "warning_count": warning_count,
    }


def cached_report(
    roots: dict[str, Path], index: Path, *, url: str | None = None, scoped: bool = False
) -> dict[str, Any]:
    options: dict[str, Any] = {"url": url, "managed": url is not None, "scoped": scoped}
    if index.is_file():
        wal = index.with_name(index.name + "-wal").is_file()
        shared_memory = index.with_name(index.name + "-shm").is_file()
        active_wal = wal and shared_memory
        phase = "checkpoint" if wal and not shared_memory else "cached"
        mode = "?mode=ro" if active_wal else "?mode=ro&immutable=1"
        try:
            with closing(sqlite3.connect(index.resolve().as_uri() + mode, uri=True)) as db:
                db.execute("BEGIN")
                rows = [
                    (item["provider"], item.get("has_transcript", True), item.get("message_count"))
                    for (snapshot,) in db.execute("SELECT snapshot FROM indexed_session")
                    for item in [json.loads(snapshot)]
                ]
                return build_report(
                    roots,
                    rows,
                    phase=phase,
                    last_completed_at=completed_scan(db),
                    partial=partial_scan(db),
                    **options,
                )
        except (OSError, sqlite3.Error, ValueError, KeyError, TypeError):
            return build_report(
                roots, phase="checkpoint" if phase == "checkpoint" else "error", **options
            )
    return build_report(roots, **options)


def report_text(
    report: dict[str, Any], *, redact: bool = False, different_roots: bool = False
) -> str:
    server, index = report["server"], report["index"]
    lines = ["Session Desk diagnostics"]
    if server["running"]:
        lines.append("Managed server running at " + server["url"])
    else:
        lines.append("Managed server stopped. Run session-desk start to open your workspace.")
    if different_roots:
        lines.append(
            "The running server uses different provider roots. Counts below cover the requested roots."
        )
    lines.append("Index " + index["phase"])
    if index["completed"] is not None:
        total = f" / {index['total']}" if index["total"] else ""
        lines.append(f"Index progress {index['completed']}{total}")
    if index["phase"] == "checkpoint":
        lines.append(
            "The checkpoint may omit recent updates. Open Session Desk for the current index."
        )
    if index["partial"]:
        lines.append(
            "First import in progress or interrupted. The counts cover indexed sessions so far."
        )
    if index["scoped"]:
        lines.append("The workspace launch uses filters.")
    lines.append("Last completed scan " + (index["last_completed_at"] or "unavailable"))
    warnings = report["warning_count"]
    lines.append(f"Scan warnings {warnings if warnings is not None else 'unavailable'}")
    for provider in report["providers"]:
        lines.extend(("", PROVIDER_NAMES[provider["provider"]], SOURCE_STATES[provider["state"]]))
        if not redact:
            lines.append(provider["root"])
        readable, metadata_only = provider["readable"], provider["metadata_only"]
        if readable is not None:
            empty = provider["empty_transcripts"]
            suffix = f", {empty} transcripts without readable messages" if empty else ""
            lines.append(f"{readable} readable, {metadata_only} metadata only{suffix}")
    return "\n".join(lines)
