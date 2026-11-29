from __future__ import annotations

import argparse
import json
import os
import platform
import statistics
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from threading import Event

from session_desk.services.workspace import Workspace
from session_desk.sessions import SessionStore


def milliseconds(start):
    return round((time.perf_counter() - start) * 1000, 2)


def median_latency(operation):
    samples = []
    for _ in range(7):
        start = time.perf_counter()
        operation()
        samples.append(milliseconds(start))
    return statistics.median(samples)


def benchmark(total):
    with tempfile.TemporaryDirectory(prefix="session-desk-benchmark-") as temp:
        root = Path(temp)
        project = root / "example"
        directory = root / "claude" / "projects" / "example"
        directory.mkdir(parents=True)
        for number in range(total):
            path = project if number % 2 else project / "worktrees" / f"change-{number % 10}"
            transcript = directory / f"session-{number:06d}.jsonl"
            record = {
                "type": "user",
                "cwd": str(path),
                "message": {"content": f"Synthetic task number {number}: retain the smoke test."},
            }
            lines = [json.dumps(record)]
            for position in range(60 if number % 100 == 0 else 2):
                lines.append(
                    json.dumps(
                        {
                            "type": "assistant",
                            "message": {
                                "content": f"Synthetic response {position} for task {number}."
                            },
                        }
                    )
                )
            transcript.write_text("\n".join(lines) + "\n", encoding="utf-8")
            os.utime(transcript, (1_700_000_000 + number,) * 2)

        index = root / "benchmark.sqlite3"
        store = SessionStore(root / "claude", root / "codex", root / "gemini")
        first_batch = []
        start = time.perf_counter()

        @contextmanager
        def published(candidate):
            yield
            if not first_batch:
                candidate.page()
                first_batch.append(milliseconds(start))

        with Workspace(store, index) as workspace:
            workspace.refresh(publish_partial=published)
        cold = milliseconds(start)
        start = time.perf_counter()
        with Workspace(store, index) as workspace:
            workspace.page()
            warm = milliseconds(start)
            result = {
                "sessions": total,
                "first_batch_ms": first_batch[0],
                "cold_import_ms": cold,
                "cached_open_ms": warm,
                "search_ms": median_latency(lambda: workspace.page(query="smoke test")),
            }
            if hasattr(workspace, "project_detail"):

                def detail():
                    return workspace.project_detail(str(project), 0, 0, "", False)

                result["project_ms"] = median_latency(detail)
                page = detail()
                result["project_rows"] = len(page["sessions"]["items"])
                result["project_response_bytes"] = len(json.dumps(page).encode())
                updating = Event()

                def rescan():
                    with Workspace(store, index) as candidate:
                        candidate.refresh(progress=lambda *_: updating.set())

                with ThreadPoolExecutor(max_workers=1) as executor:
                    pending = executor.submit(rescan)
                    if updating.wait(10):
                        result["project_during_refresh_ms"] = median_latency(detail)
                    pending.result()
        result["index_bytes"] = index.stat().st_size
        return result


def main():
    parser = argparse.ArgumentParser(
        description="Measure project queries with reproducible synthetic sessions."
    )
    parser.add_argument("sizes", nargs="*", type=int, default=[1_000, 10_000])
    sizes = parser.parse_args().sizes
    if any(total < 1 for total in sizes):
        parser.error("sizes must be positive")
    results = [benchmark(total) for total in sizes]
    environment = {"platform": platform.platform(), "python": platform.python_version()}
    try:
        import resource
    except ImportError:
        pass
    else:
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        environment["peak_rss_bytes"] = peak if platform.system() == "Darwin" else peak * 1024
    print(json.dumps({"environment": environment, "results": results}, indent=2))


if __name__ == "__main__":
    main()
