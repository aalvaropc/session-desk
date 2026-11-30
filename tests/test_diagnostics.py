import io
import json
import sqlite3
import subprocess
import tempfile
import unittest
from contextlib import closing, redirect_stdout
from pathlib import Path
from threading import Thread
from unittest.mock import Mock, patch
from urllib.request import Request, urlopen

from test_sessions import claude_session


class DiagnosticsTests(unittest.TestCase):
    def test_cached_report_checks_custom_roots_without_modifying_index(self):
        from session_desk.services.diagnostics import cached_report, report_text
        from session_desk.services.workspace import Workspace
        from session_desk.sessions import SessionStore

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = SessionStore(
                root / "private-claude", root / "missing-codex", root / "empty-gemini"
            )
            claude_session(store.roots["claude"], text="Confidential transcript")
            store.roots["antigravity"].mkdir()
            index = root / "index.sqlite3"
            with Workspace(store, index) as workspace:
                workspace.refresh()
                self.assertTrue(cached_report(store.roots, index)["index"]["last_completed_at"])
            before = index.read_bytes()
            report = cached_report(store.roots, index)
            by_provider = {item["provider"]: item for item in report["providers"]}
            self.assertEqual(by_provider["claude"]["readable"], 1)
            self.assertEqual(by_provider["codex"]["state"], "missing")
            self.assertEqual(by_provider["antigravity"]["state"], "empty")
            self.assertFalse(report["server"]["running"])
            self.assertTrue(report["index"]["last_completed_at"])
            public = report_text(report, redact=True)
            self.assertNotIn(str(root), public)
            self.assertNotIn("Confidential transcript", public)
            self.assertEqual(before, index.read_bytes())
            self.assertFalse(index.with_name(index.name + "-wal").exists())

            with closing(sqlite3.connect(index)) as db, db:
                db.execute("INSERT INTO pending_initial_import VALUES (1)")
            partial = cached_report(store.roots, index)
            self.assertTrue(partial["index"]["partial"])

    def test_partial_counts_distinguish_an_opaque_provider(self):
        from session_desk.services.diagnostics import build_report

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            roots = {name: root / name for name in ("claude", "codex", "antigravity")}
            roots["antigravity"].mkdir()
            (roots["antigravity"] / "summaries.db").touch()
            report = build_report(
                roots, [("antigravity", False, None)], phase="index", partial=True
            )
            antigravity = report["providers"][-1]
            self.assertEqual(antigravity["state"], "opaque")
            self.assertEqual(antigravity["readable"], 0)
            self.assertEqual(antigravity["metadata_only"], 1)
            self.assertTrue(report["index"]["partial"])

    def test_root_probe_distinguishes_denied_directory(self):
        from session_desk.services.diagnostics import root_status

        with patch("session_desk.services.diagnostics.os.scandir", side_effect=PermissionError):
            self.assertEqual(root_status(Path("restricted")), "unreadable")

    def test_report_remains_available_during_a_locked_scan(self):
        from session_desk.server import make_server
        from session_desk.sessions import SessionStore

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = SessionStore(root / "claude", root / "codex", root / "gemini")
            server = make_server(store, port=0)
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                with server.store_lock:
                    server.index_progress = {"phase": "index", "completed": 2, "total": 5}
                    request = Request(
                        server.origin + "/api/diagnostics", headers={"X-Panel-Token": server.token}
                    )
                    with urlopen(request, timeout=2) as response:
                        report = json.load(response)
                    self.assertEqual(report["index"]["phase"], "index")
                    self.assertEqual(report["index"]["completed"], 2)
                    self.assertTrue(report["index"]["partial"])
            finally:
                server.shutdown()
                server.server_close()
                worker.join()

    def test_browser_failure_or_slow_opener_returns_control(self):
        from session_desk.cli import open_browser

        slow = Mock()
        slow.wait.side_effect = (subprocess.TimeoutExpired("opener", 0.02), -1)
        refused = Mock()
        refused.wait.return_value = 1
        for outcome in (OSError("private path"), slow, refused):
            stdout = io.StringIO()
            with patch("session_desk.cli.subprocess.Popen", side_effect=[outcome]) as spawn:
                with redirect_stdout(stdout):
                    open_browser("http://127.0.0.1:8765", timeout=0.02)
                self.assertEqual(spawn.call_args.kwargs["stdout"], subprocess.DEVNULL)
            self.assertIn("http://127.0.0.1:8765", stdout.getvalue())
            self.assertNotIn("private path", stdout.getvalue())
        slow.kill.assert_called_once_with()

    def test_doctor_command_uses_requested_roots_and_omits_paths_from_shared_report(self):
        from session_desk.cli import main

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            private_root = root / "private-claude"
            private_root.mkdir()
            state = root / "uncreated-state"
            arguments = ["doctor", "--claude-home", str(private_root)]
            with patch("session_desk.cli.background.running_instance", return_value=None):
                with patch("session_desk.cli.background.state_directory", return_value=state):
                    report = io.StringIO()
                    with redirect_stdout(report):
                        main(arguments)
                    copy = io.StringIO()
                    with redirect_stdout(copy):
                        main(arguments + ["--redact"])
            self.assertIn(str(private_root), report.getvalue())
            self.assertNotIn(str(private_root), copy.getvalue())
            self.assertFalse(state.exists())
