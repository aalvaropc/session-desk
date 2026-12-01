import json
import os
from pathlib import Path

from session_desk.demo import demo_store
from session_desk.server import make_server

with demo_store() as store:
    sessions = store.scan()
    for provider in ("claude", "codex"):
        session = next(item for item in sessions if item.provider == provider)
        path = Path(session.file_path)
        original = path.stat()
        if provider == "codex":
            first, remainder = path.read_text(encoding="utf-8").split("\n", 1)
            metadata = json.loads(first)
            assert metadata["type"] == "session_meta"
            metadata["payload"]["thread_source"] = "guardian_review"
            path.write_text(json.dumps(metadata) + "\n" + remainder, encoding="utf-8")
        with path.open("a", encoding="utf-8") as stream:
            for i in range(44):
                text = f"{provider} synthetic middle message {i}"
                if provider == "codex" and i in (1, 43):
                    text += (
                        "\n\n**Review checkpoint**\n\n"
                        "1. Check the example\n\n"
                        "```text\nexample output\n```\n\n"
                        "| Item | Value |\n| --- | --- |\n| Test | OK |\n\n"
                        "Straße\n\n"
                        "<em>Literal markup</em>\n\n![Remote diagram](https://example.invalid/a.png)"
                    )
                if provider == "claude":
                    record = {"type": "assistant", "message": {"content": text}}
                else:
                    record = {
                        "type": "response_item",
                        "payload": {
                            "type": "message",
                            "role": "assistant",
                            "content": [{"type": "output_text", "text": text}],
                        },
                    }
                stream.write(json.dumps(record) + "\n")
                if provider == "claude" and i == 1:
                    for context in (
                        {
                            "type": "attachment",
                            "attachment": {
                                "type": "nested_memory",
                                "displayPath": "notes/project.md",
                                "content": {"type": "text", "content": "Synthetic memory decision"},
                            },
                        },
                        {
                            "type": "user",
                            "isMeta": True,
                            "message": {
                                "content": "Base directory for this skill: /skills/review\n\n## Review guide"
                            },
                        },
                    ):
                        stream.write(json.dumps(context) + "\n")
        os.utime(path, ns=(original.st_atime_ns, original.st_mtime_ns))
    server = make_server(
        store, port=8768, index_path=store.roots["antigravity"].parent / "workspace.sqlite3"
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
