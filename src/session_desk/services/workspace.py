from __future__ import annotations

import datetime
import hashlib
import json
import os
import re
import sqlite3
import time
import uuid
from contextlib import nullcontext
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, ContextManager

from ..models import Message, Session
from ..providers.antigravity import present_message, request_text, user_request
from ..sessions import SessionStore
from .project_activity import ProjectPeriod

PAGE_SIZE = 50
MESSAGE_PAGE_SIZE = 40
PROJECT_PAGE_SIZE = 10
CONTEXT_EXCERPT_SIZE = 600
IMPORT_BATCH_SIZE = 25
IMPORT_BATCH_SECONDS = 1.0
MESSAGE_FORMAT = 1


def normalized(text: str) -> str:
    return " ".join(text.casefold().split())


def search_query(query: str) -> tuple[str, bool]:
    query = query.strip()
    quoted = len(query) > 2 and query[0] == query[-1] == '"'
    return normalized(query[1:-1] if quoted else query), quoted


@lru_cache(maxsize=64)
def whole_pattern(needle: str) -> re.Pattern[str]:
    start = r"(?<!\w)" if re.match(r"\w", needle) else ""
    end = r"(?!\w)" if re.search(r"\w$", needle) else ""
    return re.compile(start + re.escape(needle) + end)


def match_offset(text: str, needle: str, whole: bool = False) -> int:
    if not whole:
        return text.find(needle)
    match = whole_pattern(needle).search(text)
    return match.start() if match is not None else -1


def project_contains(project: str, path: str) -> bool:
    if not path:
        return False
    root = os.path.normcase(os.path.normpath(project))
    candidate = os.path.normcase(os.path.normpath(path))
    if root == candidate:
        return True
    if not os.path.isabs(root) and (root == "." or os.sep not in root):
        return False
    try:
        return os.path.commonpath((root, candidate)) == root
    except ValueError:
        return False


def workspace_key(store: SessionStore) -> str:
    roots = "\n".join(f"{key}={path}" for key, path in sorted(store.roots.items()))
    return hashlib.sha256(roots.encode()).hexdigest()[:24]


def workspace_path(directory: Path, store: SessionStore) -> Path:
    return directory / "workspaces" / workspace_key(store) / "workspace.sqlite3"


def result_snippet(text: str, needle: str, whole: bool = False) -> str:
    words = " ".join(text.split())
    folded = words.casefold()
    offset = match_offset(folded, needle, whole)
    if offset < 0:
        return words[:180]
    hit_end = offset + len(needle)
    if len(words) != len(folded):
        # Case folding can expand a character, so the indexed offset is not a source offset.
        folded_offset = 0
        for index, character in enumerate(words):
            next_offset = folded_offset + len(character.casefold())
            if folded_offset <= offset < next_offset:
                offset_in_source = index
            if folded_offset < hit_end <= next_offset:
                offset, hit_end = offset_in_source, index + 1
                break
            folded_offset = next_offset
    start = max(0, offset - 14)
    end = min(len(words), hit_end + 75)
    return ("…" if start else "") + words[start:end] + ("…" if end < len(words) else "")


class Workspace:
    def __init__(self, store: SessionStore, path: Path | None = None) -> None:
        self.store = store
        if path is not None:
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            if path.is_symlink():
                raise ValueError("The workspace index must be a regular file")
            os.close(os.open(path, os.O_CREAT | os.O_RDWR, 0o600))
        self.db = sqlite3.connect(path if path is not None else ":memory:", check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.create_function(
            "whole_match", 2, lambda text, needle: match_offset(text, needle, True) >= 0
        )
        if path is not None:
            self.db.execute("PRAGMA journal_mode = WAL").fetchone()
        self.rows: dict[str, Session] = {}
        self.library: dict[str, Any] | None = None
        self.context_cache: dict[tuple[str, str], dict[int, dict[str, Any]]] = {}
        self.db.executescript("""
            PRAGMA foreign_keys = ON;
            PRAGMA secure_delete = ON;
            CREATE TABLE IF NOT EXISTS indexed_session (
                id TEXT PRIMARY KEY,
                version TEXT NOT NULL,
                first_message TEXT NOT NULL,
                latest REAL NOT NULL,
                count INTEGER NOT NULL,
                prompts INTEGER NOT NULL,
                snapshot TEXT NOT NULL,
                message_format INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS message (
                rowid INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL REFERENCES indexed_session(id) ON DELETE CASCADE,
                position INTEGER NOT NULL,
                role TEXT NOT NULL,
                text TEXT NOT NULL,
                search_text TEXT NOT NULL,
                context_kind TEXT,
                loaded_memories TEXT,
                UNIQUE(session_id, position)
            );
            CREATE TABLE IF NOT EXISTS review (
                session_id TEXT PRIMARY KEY,
                state TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS pending_initial_import (id INTEGER PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS index_scan_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                completed_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS note (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                position INTEGER NOT NULL,
                source_text_hash TEXT NOT NULL,
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                project_path TEXT
            );
        """)
        try:
            self.db.execute(
                "CREATE VIRTUAL TABLE IF NOT EXISTS message_fts USING fts5("
                "search_text, content='message', content_rowid='rowid', tokenize='trigram')"
            )
            self.db.execute("SELECT rowid FROM message_fts LIMIT 0")
            self.fts = True
            self.db.executescript("""
                CREATE TRIGGER IF NOT EXISTS workspace_message_insert AFTER INSERT ON message BEGIN
                    INSERT INTO message_fts(rowid, search_text) VALUES (new.rowid, new.search_text);
                END;
                CREATE TRIGGER IF NOT EXISTS workspace_message_delete AFTER DELETE ON message BEGIN
                    INSERT INTO message_fts(message_fts, rowid, search_text)
                    VALUES ('delete', old.rowid, old.search_text);
                END;
            """)
            if not self.db.execute(
                "SELECT 1 FROM sqlite_schema WHERE name = 'workspace_fts_ready'"
            ).fetchone():
                with self.db:
                    self.db.execute("INSERT INTO message_fts(message_fts) VALUES ('rebuild')")
                    self.db.execute("CREATE TABLE workspace_fts_ready (version INTEGER)")
        except sqlite3.OperationalError:
            self.fts = False
            self.db.executescript("""
                DROP TRIGGER IF EXISTS workspace_message_insert;
                DROP TRIGGER IF EXISTS workspace_message_delete;
                DROP TABLE IF EXISTS workspace_fts_ready;
            """)

        self.rows = self.snapshots(
            {row["id"]: row for row in self.db.execute("SELECT * FROM indexed_session")}
        )

        with self.db:
            for table, additions in (
                ("note", {"project_path": "TEXT"}),
                ("indexed_session", {"message_format": "INTEGER NOT NULL DEFAULT 0"}),
                ("message", {"context_kind": "TEXT", "loaded_memories": "TEXT"}),
            ):
                columns = {row["name"] for row in self.db.execute(f"PRAGMA table_info({table})")}
                for name, definition in additions.items():
                    if name not in columns:
                        self.db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
            self.backfill_note_projects(self.rows)

    def backfill_note_projects(self, rows: dict[str, Session]) -> None:
        identifiers = self.db.execute(
            "SELECT DISTINCT session_id FROM note WHERE project_path IS NULL"
        ).fetchall()
        self.db.executemany(
            "UPDATE note SET project_path = ? WHERE session_id = ? AND project_path IS NULL",
            (
                (rows[item[0]].project_path, item[0])
                for item in identifiers
                if item[0] in rows and rows[item[0]].project_path
            ),
        )

    @staticmethod
    def snapshots(records: dict[str, sqlite3.Row]) -> dict[str, Session]:
        return {
            identifier: Session(**json.loads(record["snapshot"]))
            for identifier, record in records.items()
        }

    def __enter__(self) -> Workspace:
        return self

    def __exit__(self, *_args: object) -> None:
        self.close()

    def close(self) -> None:
        self.db.close()

    def needs_initial_import(self) -> bool:
        return (
            not self.rows
            or self.db.execute("SELECT 1 FROM pending_initial_import LIMIT 1").fetchone()
            is not None
        )

    def refresh(
        self,
        *,
        rebuild: bool = False,
        grep: str | None = None,
        progress: Callable[[int, int], None] | None = None,
        checkpoint: Callable[[], None] | None = None,
        publish: Callable[[Workspace, list[Session]], ContextManager[None]] | None = None,
        publish_partial: Callable[[Workspace], ContextManager[None]] | None = None,
    ) -> None:
        known = {item["id"]: item for item in self.db.execute("SELECT * FROM indexed_session")}
        snapshots = self.snapshots(known)
        processed = 0
        published = dict(snapshots)
        pending = 0
        last_publish = time.monotonic()
        progressive = publish_partial if self.needs_initial_import() else None

        def consume(row: Session, messages: list[Message], latest: float) -> None:
            nonlocal processed, pending, last_publish
            if checkpoint is not None:
                checkpoint()
            self.write_session(row, messages, latest)
            processed += 1
            if progressive is not None:
                published[row.id] = row
                pending += 1
                if (
                    processed == 1
                    or pending >= IMPORT_BATCH_SIZE
                    or time.monotonic() - last_publish >= IMPORT_BATCH_SECONDS
                ):
                    with progressive(self):
                        self.db.commit()
                        self.rows = dict(published)
                    pending = 0
                    last_publish = time.monotonic()
            if progress is not None:
                progress(processed, 0)

        with self.db:
            if progressive is not None:
                self.db.execute("INSERT OR IGNORE INTO pending_initial_import VALUES (1)")
            rows = {
                row.id: row
                for row in self.store.scan(
                    grep=grep,
                    previews=False,
                    known={} if rebuild else snapshots,
                    consume=consume,
                    checkpoint=checkpoint,
                    recent_first=progressive is not None,
                )
            }
            unstable = {
                warning.path
                for warning in self.store.warnings
                if warning.code == "changed_during_scan"
            }
            for identifier in snapshots.keys() - rows.keys():
                previous = snapshots[identifier]
                if previous.file_path in unstable and Path(previous.file_path).is_file():
                    if not grep:
                        rows[identifier] = previous
                else:
                    self.db.execute("DELETE FROM indexed_session WHERE id = ?", (identifier,))
            for identifier, row in rows.items():
                previous_record = known.get(identifier)
                if (
                    not rebuild
                    and previous_record is not None
                    and previous_record["version"] == row.version
                ):
                    self.apply_metadata(row, previous_record)
                    # Reuse the saved messages while keeping provider metadata changes durable.
                    if row != snapshots[identifier]:
                        self.db.execute(
                            "UPDATE indexed_session SET snapshot = ? WHERE id = ?",
                            (json.dumps(row.to_dict(), ensure_ascii=False), identifier),
                        )
            if progress is not None:
                progress(len(rows), len(rows))
            if checkpoint is not None:
                checkpoint()
            self.backfill_note_projects(rows)
            self.db.execute("DELETE FROM pending_initial_import")
            self.db.execute(
                "INSERT OR REPLACE INTO index_scan_state VALUES (1, ?)",
                (datetime.datetime.now().astimezone().isoformat(timespec="seconds"),),
            )
            with publish(self, list(rows.values())) if publish is not None else nullcontext():
                self.db.commit()
                self.rows = rows

    def write_session(self, row: Session, messages: list[Message], latest: float) -> None:
        prompts = [
            message
            for message in messages
            if message["role"] == "user" and not message.get("context_kind")
        ]
        first = prompts[0]["text"] if prompts else ""
        stats = {
            "first_message": (request_text(first) if row.provider == "antigravity" else first)[
                :300
            ],
            "latest": latest,
            "count": len(messages),
            "prompts": len(prompts),
        }
        self.apply_metadata(row, stats)
        self.db.execute("DELETE FROM indexed_session WHERE id = ?", (row.id,))
        self.db.execute(
            """INSERT INTO indexed_session (id, version, first_message, latest, count, prompts,
               snapshot, message_format) VALUES (:id, :version, :first_message,
               :latest, :count, :prompts, :snapshot, :message_format)""",
            {
                "id": row.id,
                "version": row.version,
                "message_format": MESSAGE_FORMAT,
                **stats,
                "snapshot": json.dumps(row.to_dict(), ensure_ascii=False),
            },
        )
        self.db.executemany(
            """INSERT INTO message(session_id, position, role, text, search_text, context_kind,
               loaded_memories) VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (
                (
                    row.id,
                    position,
                    message["role"],
                    message["text"],
                    normalized(message["text"]),
                    message.get("context_kind"),
                    json.dumps(message["loaded_memories"], ensure_ascii=False)
                    if message.get("loaded_memories")
                    else None,
                )
                for position, message in enumerate(messages)
            ),
        )

    @staticmethod
    def apply_metadata(row: Session, stats: Any) -> None:
        if not row.first_message:
            row.first_message = stats["first_message"]
        if row.has_transcript:
            row.message_count = stats["count"]
            row.prompt_count = stats["prompts"]
        latest = stats["latest"]
        if latest and (row.activity_source != "recorded" or latest > row.timestamp):
            row.timestamp = int(latest)
            row.updated_at = datetime.datetime.fromtimestamp(latest).astimezone().isoformat()
            row.activity_source = "recorded"

    def session_payload(self, row: Session) -> dict[str, Any]:
        data = row.to_dict()
        if row.provider == "antigravity" and row.first_message.startswith("<USER_REQUEST>"):
            message = self.db.execute(
                "SELECT text FROM message WHERE session_id = ? AND role = 'user' ORDER BY position LIMIT 1",
                (row.id,),
            ).fetchone()
            if message:
                data["first_message"] = request_text(message[0])[:300]
        return data

    def session_detail(self, identifier: str) -> dict[str, Any]:
        review = self.db.execute(
            "SELECT state FROM review WHERE session_id = ?", (identifier,)
        ).fetchone()
        return {
            **self.session_payload(self.rows[identifier]),
            "review": review[0] if review else "pending",
        }

    def set_reviews(self, values: dict[str, str], *, migrate: bool = False) -> None:
        operation = "INSERT OR IGNORE" if migrate else "INSERT OR REPLACE"
        with self.db:
            self.db.executemany(f"{operation} INTO review VALUES (?, ?)", values.items())

    def page(
        self,
        *,
        query: str = "",
        provider: str = "all",
        project: str = "",
        review: str = "all",
        sort: str = "updated",
        ascending: bool = False,
        offset: int = 0,
        project_scope: str = "",
        grep_scope: bool = False,
    ) -> dict[str, Any]:
        available = self.scoped_rows(project_scope, grep_scope)
        reviews = dict(self.db.execute("SELECT session_id, state FROM review"))
        projects = sorted({row.project_path for row in available if row.project_path})
        needle, whole = search_query(query)
        rows = [
            row
            for row in available
            if (provider == "all" or row.provider == provider)
            and (not project or project_contains(project, row.project_path))
            and (review == "all" or reviews.get(row.id, "pending") == review)
        ]
        hits = self.hits(needle, whole) if needle and rows else {}
        metadata_hits = {}
        if needle:
            for row in rows:
                if row.id in hits:
                    continue
                for field in ("title", "first_message", "project_path", "branch", "session_id"):
                    value = getattr(row, field)
                    if match_offset(normalized(value), needle, whole) >= 0:
                        metadata_hits[row.id] = (field, value)
                        break
            rows = [row for row in rows if row.id in hits or row.id in metadata_hits]
        if sort == "title":
            rows.sort(
                key=lambda row: (normalized(row.title or row.first_message), row.id),
                reverse=not ascending,
            )
        else:
            rows.sort(key=lambda row: (row.timestamp, row.id), reverse=not ascending)
        paged = rows[offset : offset + PAGE_SIZE]
        snippets = self.snippets(needle, [hits[row.id] for row in paged if row.id in hits], whole)
        for row in paged:
            if row.id in metadata_hits:
                field, value = metadata_hits[row.id]
                snippets[row.id] = {"field": field, "snippet": result_snippet(value, needle, whole)}
        return {
            "sessions": [
                {
                    **self.session_payload(row),
                    "hit": snippets.get(row.id),
                    "review": reviews.get(row.id, "pending"),
                }
                for row in paged
            ],
            "total": len(rows),
            "catalog_total": len(available),
            "projects": projects,
        }

    def scoped_rows(self, project: str, grep: bool) -> list[Session]:
        return [
            row
            for row in self.rows.values()
            if (not project or project.casefold() in row.project_path.casefold())
            and (not grep or row.match)
        ]

    def hits(self, needle: str, whole: bool = False) -> dict[str, int]:
        indexed = self.fts and len(needle) >= 3 and "\x00" not in needle
        source = (
            "message JOIN message_fts ON message.rowid = message_fts.rowid"
            if indexed
            else "message"
        )
        condition = "message_fts MATCH ? AND " if indexed else ""
        phrase = '"' + needle.replace('"', '""') + '"'
        parameters = (phrase, needle) if indexed else (needle,)
        literal = (
            "whole_match(message.search_text, ?)" if whole else "instr(message.search_text, ?) > 0"
        )
        return dict(
            self.db.execute(
                f"""SELECT message.session_id, min(message.rowid) FROM {source}
                    WHERE {condition}{literal} GROUP BY message.session_id""",
                parameters,
            )
        )

    def snippets(
        self, needle: str, matches: list[int], whole: bool = False
    ) -> dict[str, dict[str, Any]]:
        placeholders = ", ".join("?" for _ in matches)
        if not matches:
            return {}
        snippets = {}
        for row in self.db.execute(
            f"SELECT session_id, position, role, text FROM message WHERE rowid IN ({placeholders})",
            matches,
        ):
            identifier = row["session_id"]
            text = row["text"]
            if self.rows[identifier].provider == "antigravity" and row["role"] == "user":
                presentation = user_request(text)
                if presentation is not None:
                    visible = presentation["text"]
                    matches_visible = match_offset(normalized(visible), needle, whole) >= 0
                    if matches_visible:
                        text = visible
                    else:
                        text = next(
                            (
                                block["text"]
                                for block in presentation["metadata"]
                                if match_offset(normalized(block["text"]), needle, whole) >= 0
                            ),
                            text,
                        )
            snippets[identifier] = {
                "position": row["position"],
                "snippet": result_snippet(text, needle, whole),
            }
        return snippets

    def full_messages(self, identifier: str) -> list[Message]:
        return [
            {"role": row["role"], "text": row["text"]}
            for row in self.db.execute(
                "SELECT role, text FROM message WHERE session_id = ? ORDER BY position",
                (identifier,),
            )
        ]

    def message_match(self, identifier: str, query: str, offset: int) -> dict[str, int | None]:
        needle, whole = search_query(query)
        if not needle:
            return {"total": 0, "position": None}
        # Restrict the literal scan to the requested session using its position index.
        literal = "whole_match(search_text, ?)" if whole else "instr(search_text, ?) > 0"
        criteria = f"FROM message WHERE session_id = ? AND {literal}"
        parameters = (identifier, needle)
        total = self.db.execute(f"SELECT count(*) {criteria}", parameters).fetchone()[0]
        position = None
        if offset < total:
            position = self.db.execute(
                f"SELECT position {criteria} ORDER BY position LIMIT 1 OFFSET ?",
                (*parameters, offset),
            ).fetchone()[0]
        return {"total": total, "position": position}

    def message_page(self, identifier: str, offset: int) -> dict[str, Any] | None:
        saved = self.db.execute(
            "SELECT count, version, message_format FROM indexed_session WHERE id = ?", (identifier,)
        ).fetchone()
        if not saved:
            return None
        count = self.db.execute(
            "SELECT count(*) FROM message WHERE session_id = ?", (identifier,)
        ).fetchone()[0]
        messages = [
            {
                "role": row["role"],
                "text": row["text"],
                **({"context_kind": row["context_kind"]} if row["context_kind"] else {}),
                **(
                    {"loaded_memories": json.loads(row["loaded_memories"])}
                    if row["loaded_memories"]
                    else {}
                ),
            }
            for row in self.db.execute(
                """SELECT role, text, context_kind, loaded_memories FROM message
                   WHERE session_id = ? ORDER BY position LIMIT ? OFFSET ?""",
                (identifier, MESSAGE_PAGE_SIZE, offset),
            )
        ]
        if self.rows[identifier].provider == "antigravity":
            messages = [
                dict(present_message(message["role"], message["text"])) for message in messages
            ]
        elif annotations := self.legacy_context(identifier, saved):
            for position, message in enumerate(messages, offset):
                message.update(annotations.get(position, {}))
        return {
            "messages": messages,
            "total": count,
            "offset": offset,
            "context": self.session_context(identifier, saved=saved),
        }

    def legacy_context(self, identifier: str, saved: sqlite3.Row) -> dict[int, dict[str, Any]]:
        if self.rows[identifier].provider != "claude" or saved["message_format"] == MESSAGE_FORMAT:
            return {}
        # Unchanged catalogs keep their search rows. Read only the requested legacy session.
        key = (identifier, saved["version"])
        if key not in self.context_cache:
            try:
                messages, _ = self.store.conversation(identifier, include_context=True)
            except (OSError, ValueError, KeyError):
                return {}
            if len(messages) != saved["count"]:
                return {}
            if len(self.context_cache) >= 8:
                self.context_cache.pop(next(iter(self.context_cache)))
            annotations: dict[int, dict[str, Any]] = {}
            for position, item in enumerate(messages):
                if kind := item.get("context_kind"):
                    annotations.setdefault(position, {})["context_kind"] = kind
                if memories := item.get("loaded_memories"):
                    annotations.setdefault(position, {})["loaded_memories"] = memories
            self.context_cache[key] = annotations
        return self.context_cache[key]

    def session_context(
        self, identifier: str, limit: int | None = None, *, saved: sqlite3.Row | None = None
    ) -> dict[str, dict[str, Any]]:
        antigravity = self.rows[identifier].provider == "antigravity"
        if saved is None and self.rows[identifier].provider == "claude":
            saved = self.db.execute(
                "SELECT count, version, message_format FROM indexed_session WHERE id = ?",
                (identifier,),
            ).fetchone()
        annotations = self.legacy_context(identifier, saved) if saved is not None else {}
        context = {}
        for role in ("user", "assistant"):
            candidates = self.db.execute(
                """SELECT position, CASE WHEN ? IS NULL THEN text ELSE substr(text, 1, ?) END AS text
                   FROM message WHERE session_id = ? AND role = ? AND context_kind IS NULL
                   ORDER BY position DESC""",
                (
                    None if antigravity and role == "user" else limit,
                    (limit or 0) + 1,
                    identifier,
                    role,
                ),
            )
            message = next(
                (
                    item
                    for item in candidates
                    if "context_kind" not in annotations.get(item["position"], {})
                ),
                None,
            )
            if message is not None:
                value = dict(message)
                if antigravity and role == "user":
                    value["text"] = request_text(value["text"])
                if limit is not None and len(value["text"]) > limit:
                    value["text"] = value["text"][:limit] + "…"
                context[role] = value
        return context

    def project_notes(self, scope: str, grep: bool, visible_ids: set[str]) -> list[sqlite3.Row]:
        return [
            row
            for row in self.db.execute(
                "SELECT id, session_id, project_path FROM note WHERE project_path IS NOT NULL "
                "ORDER BY updated_at DESC, id"
            )
            if (not scope or scope.casefold() in row["project_path"].casefold())
            and (not grep or row["session_id"] in visible_ids)
        ]

    def projects(self, scope: str, grep: bool) -> list[dict[str, Any]]:
        rows = self.scoped_rows(scope, grep)
        roots: dict[str, tuple[int, str] | None] = {
            os.path.normcase(os.path.normpath(row.project_path)) if row.project_path else "": None
            for row in rows
        }
        roots.update(
            (os.path.normcase(os.path.normpath(note["project_path"])), None)
            for note in self.project_notes(scope, grep, {row.id for row in rows})
        )
        for row in sorted(rows, key=lambda row: (-row.timestamp, row.id)):
            path = os.path.normcase(os.path.normpath(row.project_path)) if row.project_path else ""
            if not roots[path]:
                roots[path] = (row.timestamp, row.updated_at)
            if path:
                for parent in map(str, Path(path).parents):
                    if parent in roots and not roots[parent] and project_contains(parent, path):
                        roots[parent] = (row.timestamp, row.updated_at)
        return [
            {"path": path, "updated_at": stamp[1] if stamp else ""}
            for path, stamp in sorted(
                roots.items(), key=lambda root: (-(root[1][0] if root[1] else 0), root[0])
            )
        ]

    def project_detail(
        self,
        root: str,
        offset: int,
        note_offset: int,
        scope: str,
        grep: bool,
        period: ProjectPeriod | None = None,
    ) -> dict[str, Any]:
        visible = self.scoped_rows(scope, grep)
        rows = sorted(
            (
                row
                for row in visible
                if (project_contains(root, row.project_path) if root else not row.project_path)
            ),
            key=lambda row: (-row.timestamp, row.id),
        )
        latest = rows[0] if rows else None
        readable = next((row for row in rows if row.has_transcript and row.message_count), None)
        visible_ids = {row.id for row in rows}
        note_ids = [
            row["id"]
            for row in self.project_notes(scope, grep, visible_ids)
            if root and project_contains(root, row["project_path"])
        ]
        note_page = note_ids[note_offset : note_offset + PROJECT_PAGE_SIZE]
        notes = []
        for identifier in note_page:
            row = self.db.execute("SELECT * FROM note WHERE id = ?", (identifier,)).fetchone()
            note = self.note_payload(row)
            note["source_available"] = (
                note["source_available"] and note["session_id"] in visible_ids
            )
            if len(note["body"]) > 240:
                note["body"] = note["body"][:240] + "…"
            notes.append(note)
        activity, sessions = period.summarize(rows) if period else (None, rows)
        return {
            "latest": self.session_detail(latest.id) if latest else None,
            "readable": self.session_payload(readable)
            if readable and latest and not latest.has_transcript
            else None,
            "context": self.session_context(latest.id, CONTEXT_EXCERPT_SIZE)
            if latest and latest.has_transcript
            else {},
            "activity": activity,
            "sessions": {
                "items": [
                    self.session_payload(row)
                    for row in sessions[offset : offset + PROJECT_PAGE_SIZE]
                ],
                "total": len(sessions),
            },
            "notes": {"items": notes, "total": len(note_ids)},
        }

    def activity(self, days: int, provider: str, project: str, grep: bool) -> list[dict[str, Any]]:
        cutoff = time.time() - days * 86400
        groups: dict[str, dict[str, Any]] = {}
        for row in sorted(
            self.scoped_rows(project, grep), key=lambda item: item.timestamp, reverse=True
        ):
            if row.timestamp < cutoff or (provider != "all" and row.provider != provider):
                continue
            path = os.path.normcase(os.path.normpath(row.project_path)) if row.project_path else ""
            group = groups.setdefault(path, {"project": path, "sessions": []})
            group["sessions"].append(
                {
                    "id": row.id,
                    "title": row.title or row.first_message,
                    "provider": row.provider,
                    "updated_at": row.updated_at,
                    "activity_source": row.activity_source,
                }
            )
        return list(groups.values())

    def source_hash(self, identifier: str, position: int) -> str | None:
        row = self.db.execute(
            "SELECT role, text FROM message WHERE session_id = ? AND position = ?",
            (identifier, position),
        ).fetchone()
        return (
            hashlib.sha256((row["role"] + "\n" + row["text"]).encode()).hexdigest() if row else None
        )

    def note_payload(self, row: sqlite3.Row) -> dict[str, Any]:
        item = dict(row)
        source = item.pop("source_text_hash")
        item["source_available"] = self.source_hash(item["session_id"], item["position"]) == source
        return item

    def note_source_is_current(self, note_id: str, identifier: str, position: int) -> bool:
        note = self.db.execute(
            "SELECT source_text_hash FROM note WHERE id = ? AND session_id = ? AND position = ?",
            (note_id, identifier, position),
        ).fetchone()
        return note is not None and self.source_hash(identifier, position) == note[0]

    def notes(self) -> list[dict[str, Any]]:
        return [
            self.note_payload(row)
            for row in self.db.execute("SELECT * FROM note ORDER BY updated_at DESC, id")
        ]

    def save_note(
        self, note_id: str | None, identifier: str, position: int, title: str, body: str
    ) -> dict[str, Any]:
        with self.db:
            if note_id:
                result = self.db.execute(
                    "UPDATE note SET title = ?, body = ?, updated_at = ? WHERE id = ?",
                    (title, body, int(time.time()), note_id),
                )
                if not result.rowcount:
                    raise ValueError("Note not found")
            else:
                digest = self.source_hash(identifier, position)
                if digest is None:
                    raise ValueError("Message is no longer available")
                note_id = uuid.uuid4().hex
                self.db.execute(
                    """INSERT INTO note
                    (id, session_id, position, source_text_hash, title, body, updated_at, project_path)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        note_id,
                        identifier,
                        position,
                        digest,
                        title,
                        body,
                        int(time.time()),
                        self.rows[identifier].project_path or None,
                    ),
                )
        return self.note_payload(
            self.db.execute("SELECT * FROM note WHERE id = ?", (note_id,)).fetchone()
        )
