from __future__ import annotations

import argparse
import subprocess
import sys
from contextlib import ExitStack
from pathlib import Path
from typing import Optional, Sequence

from . import __version__, background
from .config import Settings
from .demo import demo_store
from .rendering import build_catalog, render_page
from .server import make_server
from .services.diagnostics import cached_report, report_text
from .services.workspace import Workspace, workspace_path
from .sessions import SessionStore


def parse_settings(arguments: Optional[Sequence[str]] = None) -> Settings:
    parser = argparse.ArgumentParser(
        prog="session-desk",
        description="A private workspace for your Claude Code, Codex and Antigravity conversations.",
    )
    parser.add_argument(
        "action",
        nargs="?",
        choices=("start", "status", "stop", "reindex", "doctor"),
        help="manage a local background workspace",
    )
    parser.add_argument("--managed-instance", help=argparse.SUPPRESS)
    parser.add_argument("--version", action="version", version=f"Session Desk {__version__}")
    parser.add_argument(
        "-o",
        "--output",
        default=str(Path.cwd() / "session-desk.html"),
        help="output path for the standalone HTML export",
    )
    parser.add_argument(
        "--open",
        dest="open_browser",
        action="store_true",
        help="start the panel and open it in your browser",
    )
    parser.add_argument(
        "--serve", action="store_true", help="serve the interactive panel on 127.0.0.1"
    )
    parser.add_argument("--static", action="store_true", help="export a self-contained HTML file")
    parser.add_argument(
        "--demo", action="store_true", help="use only synthetic sample conversations"
    )
    parser.add_argument(
        "--port", type=int, default=8765, help="local server port; use 0 for an available port"
    )
    parser.add_argument("--claude-home", help="Claude directory; defaults to ~/.claude")
    parser.add_argument("--codex-home", help="Codex directory; defaults to CODEX_HOME or ~/.codex")
    parser.add_argument("--antigravity-home", help="Antigravity data parent; defaults to ~/.gemini")
    parser.add_argument("-p", "--project", help="filter by a substring of the project path")
    parser.add_argument(
        "-g",
        "--grep",
        dest="search",
        help="search full transcripts and memory bodies during scanning",
    )
    parser.add_argument(
        "--redact", action="store_true", help="omit provider paths from the doctor report"
    )
    arguments_parsed = parser.parse_args(arguments)
    if arguments_parsed.action and (
        arguments_parsed.static or arguments_parsed.serve or arguments_parsed.managed_instance
    ):
        parser.error("background commands cannot be combined with --static or --serve")
    if arguments_parsed.action in ("status", "stop") and (
        arguments_parsed.open_browser
        or arguments_parsed.demo
        or arguments_parsed.project
        or arguments_parsed.search
        or arguments_parsed.claude_home
        or arguments_parsed.codex_home
        or arguments_parsed.antigravity_home
    ):
        parser.error("status and stop operate on the managed workspace and take no launch options")
    if arguments_parsed.serve and arguments_parsed.static:
        parser.error("--serve and --static cannot be used together")
    if not 0 <= arguments_parsed.port <= 65535:
        parser.error("--port must be between 0 and 65535")
    if arguments_parsed.demo and any(
        (
            arguments_parsed.claude_home,
            arguments_parsed.codex_home,
            arguments_parsed.antigravity_home,
        )
    ):
        parser.error("--demo uses isolated sample data and cannot be combined with provider roots")
    if arguments_parsed.redact and arguments_parsed.action != "doctor":
        parser.error("--redact applies to doctor")
    if arguments_parsed.action == "doctor" and (
        arguments_parsed.demo
        or arguments_parsed.open_browser
        or arguments_parsed.project
        or arguments_parsed.search
    ):
        parser.error("doctor accepts provider roots and --redact")
    if arguments_parsed.action == "reindex" and any(
        (
            arguments_parsed.demo,
            arguments_parsed.open_browser,
            arguments_parsed.project,
            arguments_parsed.search,
        )
    ):
        parser.error("reindex accepts provider roots and requires a stopped workspace")
    values = vars(arguments_parsed)
    values["output"] = Path(values["output"]).expanduser()
    return Settings(**values)


def open_browser(url: str, timeout: float = 1.0) -> None:
    try:
        opener = subprocess.Popen(
            [
                sys.executable,
                "-c",
                "import sys, webbrowser; sys.exit(0 if webbrowser.open(sys.argv[1]) else 1)",
                url,
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except OSError:
        opened = False
    else:
        try:
            opened = opener.wait(timeout=timeout) == 0
        except subprocess.TimeoutExpired:
            opener.kill()
            opener.wait()
            opened = False
    if not opened:
        print(f"Open this URL in your browser: {url}", flush=True)


def doctor(settings: Settings) -> None:
    instance = background.running_instance()
    explicit_roots = (settings.claude_home, settings.codex_home, settings.antigravity_home)
    fields = {"claude": "claude_home", "codex": "codex_home", "antigravity": "antigravity_home"}
    requested_store = SessionStore(*explicit_roots) if any(explicit_roots) else None
    matches = instance is not None and (
        requested_store is None
        or all(
            str(requested_store.roots[name]) == instance.configuration.get(field)
            for name, field in fields.items()
        )
    )
    if instance is not None and matches:
        try:
            report = background.control(instance, "/api/diagnostics")
        except (OSError, ValueError):
            pass
        else:
            print(report_text(report, redact=settings.redact))
            return

    if requested_store is None and instance is not None:
        requested_store = SessionStore(
            **{field: instance.configuration.get(field) for field in fields.values()}
        )
    store = requested_store or SessionStore()
    index = workspace_path(background.state_directory(), store)
    report = cached_report(store.roots, index, url=instance.url if instance is not None else None)
    print(
        report_text(
            report, redact=settings.redact, different_roots=instance is not None and not matches
        )
    )


def main(arguments: Optional[Sequence[str]] = None) -> None:
    settings = parse_settings(arguments)
    if settings.action == "doctor":
        doctor(settings)
        return
    if settings.action == "reindex":
        store = SessionStore(settings.claude_home, settings.codex_home, settings.antigravity_home)
        rebuild_path = workspace_path(background.state_directory(), store)
        try:
            with background.launch_lock(rebuild_path.with_suffix(".lock"), timeout=0):
                with Workspace(store, rebuild_path) as workspace:
                    workspace.refresh(rebuild=True)
                    print(f"Indexed {len(workspace.rows)} sessions.")
        except (OSError, RuntimeError, ValueError) as error:
            raise SystemExit(str(error)) from error
        return
    if settings.action:
        try:
            if settings.action == "start":
                instance = background.start(settings)
                print(f"Session Desk is running in the background: {instance.url}", flush=True)
                if settings.open_browser:
                    open_browser(instance.url)
            elif settings.action == "status":
                current_instance = background.running_instance()
                print(
                    f"Session Desk is running: {current_instance.url}"
                    if current_instance
                    else "Session Desk is not running."
                )
            else:
                print(
                    "Session Desk stopped." if background.stop() else "Session Desk is not running."
                )
        except (OSError, RuntimeError) as error:
            raise SystemExit(str(error)) from error
        return
    with ExitStack() as context:
        store = (
            context.enter_context(demo_store())
            if settings.demo
            else SessionStore(settings.claude_home, settings.codex_home, settings.antigravity_home)
        )
        if (settings.serve or settings.open_browser or settings.demo) and not settings.static:
            try:
                index_path = (
                    None if settings.demo else workspace_path(background.state_directory(), store)
                )
                if index_path is not None:
                    context.enter_context(
                        background.launch_lock(index_path.with_suffix(".lock"), timeout=0)
                    )
                server = make_server(
                    store,
                    settings.port,
                    settings.project,
                    settings.search,
                    settings.demo,
                    settings.managed_instance,
                    index_path=index_path,
                )
            except (OSError, RuntimeError, ValueError) as error:
                raise SystemExit(
                    f"Could not start Session Desk: {error}. Try another --port."
                ) from error
            if settings.managed_instance:
                background.publish(settings.managed_instance, server.token, server.origin, settings)
            print(f"Session Desk: {server.origin}\nPress Ctrl+C to stop.", flush=True)
            if settings.open_browser:
                open_browser(server.origin)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                print("\nSession Desk stopped.")
            finally:
                server.server_close()
                if settings.managed_instance:
                    background.remove_instance(settings.managed_instance)
            return
        mode = "demo" if settings.demo else "static"
        catalog = build_catalog(store, mode=mode, project=settings.project, search=settings.search)
        settings.output.parent.mkdir(parents=True, exist_ok=True)
        settings.output.write_text(render_page(catalog, standalone=True), encoding="utf-8")
        print(
            f"{len(catalog['sessions'])} sessions, {len(catalog['memories'])} memories: {settings.output}"
        )
        if settings.open_browser:
            open_browser(settings.output.resolve().as_uri())


if __name__ == "__main__":
    main()
