import json
import os
import sqlite3
import tempfile
import unittest
from contextlib import closing, contextmanager
from pathlib import Path
from unittest.mock import patch

from session_desk.sessions import SessionStore


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.project = self.root / "sample project"
        self.agy = self.root / "gemini"
        self.store = SessionStore(self.root / "claude", self.root / "codex", self.agy)

    def test_claude_loaded_context_keeps_message_positions_and_resume_request(self):
        from test_sessions import write_jsonl

        from session_desk.services.workspace import Workspace

        records = [
            {"type": "user", "cwd": str(self.project), "message": {"content": "Review this"}},
            {
                "type": "attachment",
                "attachment": {
                    "type": "nested_memory",
                    "displayPath": "notes/project.md",
                    "content": {"type": "text", "content": "Project decision"},
                },
            },
            {"type": "assistant", "message": {"content": "I reviewed it"}},
            {
                "type": "user",
                "isMeta": True,
                "message": {
                    "content": [
                        {
                            "type": "text",
                            "text": "Base directory for this skill: /skills/review\n\nGuide",
                        }
                    ]
                },
            },
        ]
        write_jsonl(self.store.roots["claude"] / "projects" / "-fixture" / "review.jsonl", records)
        index = self.root / "workspace.sqlite3"
        with Workspace(self.store, index) as workspace:
            workspace.refresh()
            row = next(iter(workspace.rows.values()))
            page = workspace.message_page(row.id, 0)
            self.assertEqual(page["total"], 3)
            self.assertEqual(page["messages"][1]["loaded_memories"][0]["text"], "Project decision")
            self.assertEqual(page["messages"][2]["context_kind"], "skill")
            self.assertEqual(page["context"]["user"], {"position": 0, "text": "Review this"})
            self.assertEqual(row.prompt_count, 1)
            self.assertEqual(workspace.message_match(row.id, "Guide", 0)["position"], 2)
            workspace.save_note(None, row.id, 2, "Guide", "Review later")
            workspace.db.execute("UPDATE indexed_session SET message_format = 0")
            workspace.db.execute("UPDATE message SET context_kind = NULL, loaded_memories = NULL")
            workspace.db.commit()
        with Workspace(self.store, index) as workspace:
            workspace.refresh()
            self.assertEqual(
                workspace.db.execute("SELECT message_format FROM indexed_session").fetchone()[0], 0
            )
            page = workspace.message_page(row.id, 0)
            self.assertEqual(page["messages"][2]["context_kind"], "skill")
            self.assertEqual(page["context"]["user"]["position"], 0)
            self.assertTrue(workspace.notes()[0]["source_available"])

    def antigravity(self, variant, transcript=True):
        native_id = "b0000000-0000-0000-0000-000000000001"
        root = self.agy / variant
        logs = root / "brain" / native_id / ".system_generated" / "logs"
        logs.mkdir(parents=True)
        with closing(sqlite3.connect(root / "conversation_summaries.db")) as db, db:
            db.execute(
                "CREATE TABLE conversation_summaries (conversation_id, title, preview, "
                "workspace_uris, last_modified_time)"
            )
            db.execute(
                "INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)",
                (
                    native_id,
                    "Synthetic title",
                    None,
                    json.dumps([self.project.as_uri()]),
                    "2026-11-27T12:00:00Z",
                ),
            )
        path = logs / "transcript_full.jsonl"
        if transcript:
            rows = [
                {"type": "USER_INPUT", "content": "first"},
                {
                    "type": "PLANNER_RESPONSE",
                    "content": "Two words/middle",
                    "step_index": 1,
                    "created_at": "2026-11-27T13:00:00Z",
                },
                {"type": "GENERIC", "content": "internal tool text"},
            ]
            path.write_text("".join(json.dumps(row) + "\n" for row in rows) + "{", encoding="utf-8")
            path.with_name("transcript.jsonl").write_text(
                json.dumps({"type": "USER_INPUT", "content": "duplicate file"}), encoding="utf-8"
            )
        return path

    def test_antigravity_app_cli_summary_is_deduplicated_when_transcript_exists(self):
        from session_desk.services.workspace import Workspace

        cli_path = self.antigravity("antigravity-cli")
        app_path = self.antigravity("antigravity", transcript=False)
        source = self.agy / "antigravity" / "conversation_summaries.db"
        with Workspace(self.store, self.root / "mirrors.sqlite3") as workspace:
            workspace.refresh()
            rows = {row.variant: row for row in workspace.rows.values()}
            cli = rows["cli"]
            app = rows["app"]
            workspace.save_note(None, cli.id, 0, "Original request", "Keep this link")
            with closing(sqlite3.connect(source)) as db, db:
                db.execute("ALTER TABLE conversation_summaries ADD COLUMN source TEXT")
                db.execute(
                    "UPDATE conversation_summaries SET source = 'CORTEX_TRAJECTORY_SOURCE_CLI'"
                )
            workspace.refresh()
            self.assertEqual(list(workspace.rows), [cli.id])
            self.assertEqual(workspace.rows[cli.id].message_count, 2)
            self.assertEqual(workspace.page(query="Two words/middle")["total"], 1)
            self.assertTrue(workspace.notes()[0]["source_available"])
            self.assertIsNone(workspace.message_page(app.id, 0))

            app_path.write_text(
                json.dumps({"type": "USER_INPUT", "content": "Separate App transcript"}) + "\n",
                encoding="utf-8",
            )
            workspace.refresh()
            self.assertTrue(workspace.rows[app.id].has_transcript)
            app_path.unlink()
            cli_path.unlink()
            cli_path.with_name("transcript.jsonl").unlink()
            workspace.refresh()
            self.assertIn(app.id, workspace.rows)
            self.assertFalse(workspace.rows[app.id].has_transcript)

    def test_search_shows_the_match_and_quotes_require_whole_words(self):
        from test_sessions import write_jsonl

        from session_desk.services.workspace import Workspace

        source = self.store.roots["claude"] / "projects" / "-fixture"
        write_jsonl(
            source / "word.jsonl",
            [
                {"type": "custom-title", "customTitle": "Synthetic keyword"},
                {"type": "user", "message": {"content": "Check ccusage"}},
                {
                    "type": "assistant",
                    "message": {"content": "Straße and more context " * 100 + "API usage report"},
                },
            ],
        )
        write_jsonl(
            source / "substring.jsonl",
            [{"type": "user", "message": {"content": "Check ccusage only"}}],
        )
        with Workspace(self.store) as workspace:
            workspace.refresh()
            self.assertEqual(workspace.page(query="usage")["total"], 2)
            for fts in (workspace.fts, False):
                workspace.fts = fts
                page = workspace.page(query='"usage"')
                self.assertEqual(page["total"], 1)
                match = page["sessions"][0]["hit"]
                self.assertEqual(match["position"], 1)
                self.assertIn("usage", match["snippet"][:24])
                session_id = page["sessions"][0]["id"]
                self.assertEqual(
                    workspace.message_match(session_id, '"usage"', 0),
                    {"total": 1, "position": 1},
                )
            title = workspace.page(query="keyword")["sessions"][0]["hit"]
            self.assertEqual(title, {"field": "title", "snippet": "Synthetic keyword"})

    def test_antigravity_surfaces_are_distinct_and_read_only(self):
        path = self.antigravity("antigravity-cli")
        self.antigravity("antigravity")
        self.antigravity("antigravity-ide", transcript=False)
        by_variant = {session.variant: session for session in self.store.scan()}
        self.assertEqual(set(by_variant), {"cli", "app", "ide"})
        self.assertEqual(len({session.id for session in by_variant.values()}), 3)
        cli = by_variant["cli"]
        self.assertEqual(Path(cli.project_path), self.project)
        self.assertEqual(self.store.messages(cli.id)[-1]["text"], "Two words/middle")
        self.assertFalse(by_variant["ide"].has_transcript)
        before = path.read_bytes()
        self.assertTrue(self.store.trash([cli.id], {cli.id: cli.version}).errors)
        self.assertEqual(before, path.read_bytes())

    def test_antigravity_envelope_is_formatted_without_changing_source(self):
        from session_desk.services.workspace import Workspace

        path = self.antigravity("antigravity-cli")
        raw = (
            "<USER_REQUEST>\nInvestigate the activity graph.\n\n"
            "```xml\n</USER_REQUEST>\n```\n</USER_REQUEST>\n"
            "<ADDITIONAL_METADATA>\nLocal time 09:00\n</ADDITIONAL_METADATA>\n"
            "<USER_SETTINGS_CHANGE>\nModel changed\n</USER_SETTINGS_CHANGE>"
        )
        path.write_text(json.dumps({"type": "USER_INPUT", "content": raw}) + "\n", encoding="utf-8")
        index = self.root / "envelope.sqlite3"
        with Workspace(self.store, index) as workspace:
            workspace.refresh()
            row = next(iter(workspace.rows.values()))
            identifier = row.id
            workspace.save_note(None, identifier, 0, "Graph decision", "Check the source")
            row.first_message = raw[:300]
            workspace.db.execute(
                "UPDATE indexed_session SET first_message = ?, snapshot = ? WHERE id = ?",
                (row.first_message, json.dumps(row.to_dict()), identifier),
            )
            workspace.db.commit()
        with Workspace(self.store, index) as workspace:
            page = workspace.message_page(identifier, 0)
            message = page["messages"][0]
            self.assertEqual(message["text"], raw)
            self.assertEqual(
                message["presentation"]["text"],
                "Investigate the activity graph.\n\n```xml\n</USER_REQUEST>\n```",
            )
            self.assertEqual(
                [block["text"] for block in message["presentation"]["metadata"]],
                ["Local time 09:00", "Model changed"],
            )
            self.assertEqual(page["context"]["user"]["text"], message["presentation"]["text"])
            result = workspace.page(query="activity graph")["sessions"][0]
            self.assertEqual(result["hit"]["position"], 0)
            self.assertTrue(result["first_message"].startswith("Investigate the activity graph."))
            self.assertNotIn("<USER_REQUEST>", result["hit"]["snippet"])
            self.assertTrue(workspace.notes()[0]["source_available"])
            summary = workspace.project_detail(str(self.project), 0, 0, "", False)
            self.assertEqual(summary["context"]["user"]["text"], message["presentation"]["text"])
            self.assertEqual(workspace.full_messages(identifier)[0]["text"], raw)

    def test_antigravity_incomplete_envelopes_and_literal_tags_stay_intact(self):
        from session_desk.providers.antigravity import user_request

        for text in (
            "<USER_REQUEST>\nUnclosed",
            "<USER_REQUEST>\nWrapped\n</USER_REQUEST>\nOrdinary text",
            "```xml\n<USER_REQUEST>\nLiteral example\n</USER_REQUEST>\n```",
            "A plain request",
        ):
            self.assertIsNone(user_request(text))

    def test_index_updates_and_survives_reopen(self):
        from session_desk.services.workspace import Workspace

        transcript = self.antigravity("antigravity-cli")
        index = self.root / "index.sqlite"
        with Workspace(self.store, index) as workspace:
            workspace.refresh()
            results = workspace.page(query="words/middle")
            self.assertEqual(results["total"], 1)
            self.assertEqual(results["sessions"][0]["hit"]["position"], 1)
            self.assertEqual(results["sessions"][0]["updated_at"][:10], "2026-11-27")
            self.assertEqual(results["sessions"][0]["activity_source"], "recorded")
            workspace.fts = False
            self.assertEqual(workspace.page(query="words/middle"), results)
            identifier = results["sessions"][0]["id"]
            workspace.set_reviews({identifier: "keep"})
            note = workspace.save_note(None, identifier, 1, "Decision", "Use both")
        transcript.write_text('{"type":"USER_INPUT","content":"updated"}\n', encoding="utf-8")
        with Workspace(self.store, index) as workspace:
            workspace.refresh()
            self.assertEqual(workspace.page(query="words/middle")["total"], 0)
            self.assertEqual(workspace.page(query="updated", review="keep")["total"], 1)
            self.assertEqual(workspace.notes()[0]["id"], note["id"])
            self.assertFalse(workspace.notes()[0]["source_available"])
            workspace.refresh(rebuild=True)
            self.assertEqual(workspace.page(query="updated", review="keep")["total"], 1)
            self.assertEqual(workspace.notes()[0]["id"], note["id"])

    def test_paginated_filters_and_index_after_trash_restore(self):
        from session_desk.services.workspace import Workspace

        project = self.root / "claude" / "projects" / "sample"
        project.mkdir(parents=True)
        for i in range(51):
            record = {"type": "user", "cwd": "/sample", "message": {"content": f"Find needle {i}."}}
            (project / f"sample-{i}.jsonl").write_text(json.dumps(record) + "\n", encoding="utf-8")
        with Workspace(self.store) as workspace:
            workspace.refresh()
            first = workspace.page(query="needle", provider="claude", project="/sample")
            second = workspace.page(query="needle", offset=50)
            self.assertEqual(first["total"], 51)
            self.assertEqual(len(first["sessions"]), 50)
            self.assertTrue(all(row["messages"] == [] for row in first["sessions"]))
            self.assertEqual(len(second["sessions"]), 1)
            target = second["sessions"][0]
            self.assertNotIn(target["id"], {row["id"] for row in first["sessions"]})
            workspace.set_reviews({target["id"]: "keep"})
            workspace.set_reviews({target["id"]: "pending"}, migrate=True)
            self.assertEqual(workspace.session_detail(target["id"])["review"], "keep")
            trash = self.store.trash([target["id"]], {target["id"]: target["version"]})
            self.assertTrue(trash.done)
            workspace.refresh()
            self.assertEqual(workspace.page(query="needle")["total"], 50)
            restored = self.store.restore([self.store.list_trash()[0].id])
            self.assertTrue(restored.done)
            workspace.refresh()
            self.assertEqual(workspace.page(query="needle")["total"], 51)

    def test_project_resume_scope_context_and_note_recovery(self):
        from session_desk.services.workspace import Workspace

        directory = self.root / "claude" / "projects"
        for name, path, timestamp, count in (
            ("base", self.project, 1_600_000_000, 1),
            ("worktree", self.project / "worktrees" / "fix", 1_600_000_050, 43),
            ("module", self.project / "frontend", 1_600_000_020, 1),
            ("sibling", self.project.with_name(self.project.name + "-tools"), 1_600_000_060, 1),
        ):
            records = [
                {
                    "type": "user" if position % 2 == 0 else "assistant",
                    "cwd": str(path),
                    "sessionId": "same-native-id",
                    "message": {"content": f"{name} message {position} " + "x" * 610},
                }
                for position in range(count)
            ]
            transcript = directory / name / "same-native-id.jsonl"
            transcript.parent.mkdir(parents=True)
            transcript.write_text(
                "".join(json.dumps(row) + "\n" for row in records), encoding="utf-8"
            )
            os.utime(transcript, (timestamp, timestamp))

        with Workspace(self.store) as workspace:
            workspace.refresh()
            root = str(self.project)
            projects = workspace.projects("", False)
            self.assertIn(os.path.normcase(root), [row["path"] for row in projects])
            detail = workspace.project_detail(root, 0, 0, "", False)
            self.assertEqual(detail["sessions"]["total"], 3)
            self.assertEqual(
                detail["latest"]["project_path"], str(self.project / "worktrees" / "fix")
            )
            self.assertEqual(detail["context"]["user"]["position"], 42)
            self.assertEqual(detail["context"]["assistant"]["position"], 41)
            self.assertEqual(len(detail["context"]["user"]["text"]), 601)
            first = detail["latest"]["id"]
            self.assertEqual(len({row["id"] for row in detail["sessions"]["items"]}), 3)
            self.assertEqual(
                {row["session_id"] for row in detail["sessions"]["items"]}, {"same-native-id"}
            )
            note = workspace.save_note(None, first, 42, "Decision", "Continue here")
            self.assertTrue(workspace.note_source_is_current(note["id"], first, 42))
            self.assertEqual(workspace.project_detail(root, 0, 0, "", False)["notes"]["total"], 1)
            self.assertEqual(
                workspace.project_detail(root, 0, 0, "sample project-tools", False)["notes"][
                    "total"
                ],
                0,
            )
            workspace.db.execute(
                "UPDATE message SET text = 'changed' WHERE session_id = ? AND position = 42",
                (first,),
            )
            self.assertFalse(
                workspace.project_detail(root, 0, 0, "", False)["notes"]["items"][0][
                    "source_available"
                ]
            )
            self.assertFalse(workspace.note_source_is_current(note["id"], first, 42))
            latest = detail["latest"]
            self.assertTrue(self.store.trash([first], {first: latest["version"]}).done)
            workspace.refresh()
            retained = workspace.project_detail(root, 0, 0, "", False)["notes"]["items"][0]
            self.assertEqual(retained["id"], note["id"])
            self.assertFalse(retained["source_available"])

    def test_project_keeps_newest_metadata_only_session_and_offers_readable_fallback(self):
        from session_desk.services.workspace import Workspace

        self.antigravity("antigravity-cli")
        self.antigravity("antigravity-ide", transcript=False)
        database = self.agy / "antigravity-ide" / "conversation_summaries.db"
        with closing(sqlite3.connect(database)) as connection, connection:
            connection.execute(
                "UPDATE conversation_summaries SET last_modified_time = '2026-11-28T12:00:00Z'"
            )
        with Workspace(self.store) as workspace:
            workspace.refresh()
            page = workspace.project_detail(str(self.project), 0, 0, "", False)
            self.assertEqual(page["latest"]["variant"], "ide")
            self.assertFalse(page["latest"]["has_transcript"])
            self.assertEqual(page["context"], {})
            self.assertEqual(page["readable"]["variant"], "cli")

    def test_project_period_shares_session_totals_and_applies_combined_filters(self):
        from session_desk.services.project_activity import ProjectPeriod
        from session_desk.services.workspace import Workspace

        self.antigravity("antigravity-cli")
        self.antigravity("antigravity-ide", transcript=False)
        claude = self.root / "claude" / "projects" / "synthetic"
        claude.mkdir(parents=True)
        (claude / "timeline.jsonl").write_text(
            json.dumps(
                {
                    "type": "user",
                    "cwd": str(self.project / "worktree"),
                    "timestamp": "2026-11-27T14:00:00Z",
                    "message": {"content": "Compare activity"},
                }
            )
            + "\n",
            encoding="utf-8",
        )
        with Workspace(self.store) as workspace:
            workspace.refresh()
            rows = list(workspace.rows.values())
            for row, stamp, source in zip(
                sorted(rows, key=lambda row: (row.provider, row.variant or "")),
                (1795507200, 1795507200 + 82_800, 1795507200 - 1),
                ("file", "recorded", "recorded"),
            ):
                row.timestamp, row.activity_source = stamp, source
            start = 1795507200
            boundaries = (start, *(start + 82_800 + n * 86_400 for n in range(7)))
            period = ProjectPeriod(boundaries)
            root = str(self.project)
            page = workspace.project_detail(root, 0, 0, "", False, period)
            activity = page["activity"]
            self.assertEqual([day["count"] for day in activity["days"]], [1, 1, 0, 0, 0, 0, 0])
            self.assertEqual(activity["providers"], {"claude": 0, "codex": 0, "antigravity": 2})
            self.assertEqual(activity["file_dates"], 1)
            self.assertEqual(page["sessions"]["total"], 2)
            filtered = workspace.project_detail(
                root, 0, 0, "", False, ProjectPeriod(boundaries, boundaries[1], "antigravity")
            )
            self.assertEqual(filtered["sessions"]["total"], 1)
            self.assertEqual(filtered["sessions"]["items"][0]["variant"], "ide")
            empty = workspace.project_detail(
                root, 0, 0, "", False, ProjectPeriod(boundaries, boundaries[1], "codex")
            )
            self.assertEqual(empty["sessions"]["total"], 0)
            self.assertEqual(empty["latest"]["id"], page["latest"]["id"])
            self.assertEqual(empty["activity"]["total"], 2)
            future_bounds = tuple(stamp + 30 * 86_400 for stamp in boundaries)
            future = workspace.project_detail(root, 0, 0, "", False, ProjectPeriod(future_bounds))
            self.assertEqual(future["activity"]["total"], 0)
            self.assertEqual(future["activity"]["file_dates"], 0)
            self.assertEqual(future["latest"]["id"], page["latest"]["id"])
        with self.assertRaises(ValueError):
            ProjectPeriod(boundaries, boundaries[-1])

    def test_project_note_migrates_existing_database_twice(self):
        from session_desk.services.workspace import Workspace

        self.antigravity("antigravity-cli")
        index = self.root / "legacy.sqlite"
        with Workspace(self.store, index) as workspace:
            workspace.refresh()
            row = next(iter(workspace.rows.values()))
            digest = workspace.source_hash(row.id, 0)
            workspace.db.execute("DROP TABLE note")
            workspace.db.execute(
                "CREATE TABLE note (id TEXT PRIMARY KEY, session_id TEXT, position INTEGER, source_text_hash TEXT, title TEXT, body TEXT, updated_at INTEGER)"
            )
            workspace.db.execute(
                "INSERT INTO note VALUES (?, ?, ?, ?, ?, ?, ?)",
                ("old", row.id, 0, digest, "Legacy", "Keep this", 1),
            )
            workspace.db.commit()
        for _ in range(2):
            with Workspace(self.store, index) as workspace:
                note = workspace.project_detail(str(self.project), 0, 0, "", False)["notes"][
                    "items"
                ][0]
                self.assertEqual(note["id"], "old")
                self.assertTrue(note["source_available"])

    def test_concurrent_write_preserves_last_readable_snapshot(self):
        from session_desk.providers import antigravity
        from session_desk.services.workspace import Workspace

        transcript = self.antigravity("antigravity-cli")
        index = self.root / "workspace.sqlite3"
        with Workspace(self.store, index) as workspace:
            workspace.refresh()
            saved = workspace.page(query="words/middle")["sessions"][0]
        with transcript.open("a", encoding="utf-8") as stream:
            stream.write('\n{"type":"USER_INPUT","content":"new synthetic turn"}\n')
        read_steps = antigravity.read_steps

        def append_during_scan(path, **options):
            result = read_steps(path, **options)
            with path.open("a", encoding="utf-8") as stream:
                stream.write("\n")
            return result

        with Workspace(self.store, index) as workspace:
            with patch.object(antigravity, "read_steps", side_effect=append_during_scan):
                workspace.refresh()
            previous = workspace.page(query="words/middle")["sessions"][0]
            self.assertEqual(previous["version"], saved["version"])
            self.assertEqual(self.store.warnings[0].code, "changed_during_scan")
            workspace.refresh()
            self.assertEqual(workspace.page(query="new synthetic turn")["total"], 1)

    def test_index_tolerates_lone_surrogate_in_an_old_message(self):
        from session_desk.services.workspace import Workspace

        project = self.root / "claude" / "projects" / "sample"
        project.mkdir(parents=True)
        rows = [{"type": "assistant", "message": {"content": "malformed \ud800 older answer"}}]
        rows.extend({"type": "user", "message": {"content": "legible"}} for _ in range(12))
        (project / "damaged.jsonl").write_text(
            "\n".join(json.dumps(row) for row in rows), encoding="utf-8"
        )
        with Workspace(self.store) as workspace:
            workspace.refresh()
            hit = workspace.page(query="older answer")["sessions"][0]
            self.assertEqual(hit["hit"]["position"], 0)
            self.assertIn("\ufffd", hit["hit"]["snippet"])

    def test_reads_each_changed_transcript_once_and_skips_unchanged_files_after_restart(self):
        from session_desk.providers import common
        from session_desk.services.workspace import Workspace

        project = self.root / "claude" / "projects" / "sample"
        project.mkdir(parents=True)
        transcript = project / "story.jsonl"
        transcript.write_text('{"type":"user","message":{"content":"first"}}\n', encoding="utf-8")
        index = self.root / "workspace.sqlite3"
        with patch.object(common, "records", wraps=common.records) as reads:
            with Workspace(self.store, index) as workspace:
                workspace.refresh()
                self.assertEqual(workspace.page(query="first")["total"], 1)
            self.assertEqual(reads.call_count, 1)
            reads.reset_mock()
            reopened = SessionStore(self.root / "claude", self.root / "codex", self.agy)
            with Workspace(reopened, index) as workspace:
                self.assertEqual(workspace.page(query="first")["total"], 1)
                workspace.refresh()
                self.assertEqual(reads.call_count, 0)
                with transcript.open("a", encoding="utf-8") as output:
                    output.write('{"type":"assistant","message":{"content":"second"}}\n')
                workspace.refresh()
                self.assertEqual(reads.call_count, 1)
                self.assertEqual(workspace.page(query="second")["total"], 1)

    def test_initial_import_publishes_newest_then_resumes_from_the_saved_batch(self):
        from session_desk.providers import common
        from session_desk.services.workspace import Workspace

        project = self.root / "claude" / "projects" / "sample"
        project.mkdir(parents=True)
        for filename, modified in (("old", 1000000000), ("new", 1000000001)):
            path = project / f"{filename}.jsonl"
            path.write_text(
                json.dumps({"type": "user", "message": {"content": f"{filename} message"}}) + "\n",
                encoding="utf-8",
            )
            os.utime(path, (modified, modified))
        index = self.root / "progressive.sqlite3"

        @contextmanager
        def interrupt_after_first_batch(workspace):
            yield
            self.assertEqual(workspace.page(query="new message")["total"], 1)
            self.assertEqual(workspace.page(query="old message")["total"], 0)
            raise InterruptedError

        with Workspace(self.store, index) as workspace:
            with self.assertRaises(InterruptedError):
                workspace.refresh(publish_partial=interrupt_after_first_batch)

        with Workspace(self.store, index) as workspace:
            self.assertTrue(workspace.needs_initial_import())
            self.assertEqual(workspace.page(query="new message")["total"], 1)
            with patch.object(common, "records", wraps=common.records) as reads:
                workspace.refresh()
                self.assertEqual(reads.call_count, 1)
            self.assertEqual(workspace.page(query="old message")["total"], 1)
            self.assertFalse(workspace.needs_initial_import())

    def test_project_filter_includes_descendants_and_recovers_a_claude_folder_without_cwd(self):
        from session_desk.services.workspace import Workspace

        project = self.root / "SamurAI"
        project.mkdir()
        bucket = self.root / "claude" / "projects" / "-synthetic-SamurAI"
        bucket.mkdir(parents=True)
        for filename, path in (
            ("root", None),
            ("worktree", project / "worktrees" / "feature"),
            ("sibling", project.with_name("SamurAI-archive")),
        ):
            record = {"type": "user", "message": {"content": filename}}
            if path is not None:
                record["cwd"] = str(path)
            (bucket / f"{filename}.jsonl").write_text(json.dumps(record) + "\n", encoding="utf-8")
        index = self.root / "project-test.sqlite3"
        with Workspace(self.store, index) as workspace:
            workspace.refresh()
        with patch("session_desk.providers.claude.slug_to_path_guess", return_value=str(project)):
            with Workspace(self.store, index) as workspace:
                workspace.refresh()
                results = workspace.page(project=str(project))["sessions"]
                self.assertEqual({row["session_id"] for row in results}, {"root", "worktree"})
