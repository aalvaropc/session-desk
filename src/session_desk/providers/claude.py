from __future__ import annotations

import collections
import datetime
import os
from pathlib import Path
from typing import Callable

from ..models import LoadedMemory, Message
from .common import readable, text_content, timestamp


def message_text(record: dict) -> str:
    message = record.get("message")
    return text_content(message.get("content")) if isinstance(message, dict) else ""


def context_kind(record: dict, text: str) -> str | None:
    if record.get("type") == "user" and record.get("isMeta") is True:
        return "skill" if text.lstrip().startswith("Base directory for this skill: ") else "context"
    return None


def loaded_memory(record: dict) -> LoadedMemory | None:
    attachment = record.get("attachment")
    if not isinstance(attachment, dict) or attachment.get("type") != "nested_memory":
        return None
    content = attachment.get("content")
    text = content.get("content") if isinstance(content, dict) else content
    path = attachment.get("displayPath") or attachment.get("path")
    if not isinstance(text, str) or not text.strip() or not isinstance(path, str):
        return None
    return {
        "name": path.replace("\\", "/").rstrip("/").rsplit("/", 1)[-1],
        "text": text,
        "after": False,
    }


def load_history(path=None) -> dict:
    hist: dict[str, list[str]] = {}
    path = path or ""
    if not os.path.exists(path):
        return hist
    from .common import records

    for obj in records(path):
        sid, disp = obj.get("sessionId"), obj.get("display")
        if isinstance(sid, str) and isinstance(disp, str) and disp.strip():
            hist.setdefault(sid, []).append(disp.strip())
    return hist


def extract(
    path: str,
    hist: dict,
    grep: str | None = None,
    *,
    dialogue: list[Message] | None = None,
    previews: bool = True,
    checkpoint: Callable[[], None] | None = None,
) -> dict:
    sid = os.path.basename(path)[:-6]
    st = os.stat(path)
    title = first = cwd = branch = None
    n_msgs = 0
    activity = 0.0
    match = None
    needle = grep.lower() if grep else None
    tail: collections.deque[dict] = collections.deque(maxlen=150)
    memories: list[LoadedMemory] = []
    from .common import records, snippet

    for i, obj in enumerate(records(path, checkpoint=checkpoint)):
        typ = obj.get("type")
        txt = ""
        if typ in ("user", "assistant"):
            n_msgs += 1
            activity = max(activity, timestamp(obj.get("timestamp")))
            if previews:
                tail.append(obj)
            txt = message_text(obj)
            if dialogue is not None and readable(txt):
                item: Message = {"role": typ, "text": txt.strip().replace("\r", "")}
                if kind := context_kind(obj, txt):
                    item["context_kind"] = kind
                if memories:
                    item["loaded_memories"] = memories
                    memories = []
                dialogue.append(item)
            if needle and match is None:
                match = snippet(txt, needle) or None
        elif typ == "attachment" and dialogue is not None:
            if memory := loaded_memory(obj):
                memories.append(memory)
        if typ == "custom-title":
            value = obj.get("customTitle")
            if isinstance(value, str):
                title = value.strip() or title
        if i >= 150 or (first and cwd and branch):
            continue
        if not cwd and isinstance(obj.get("cwd"), str):
            cwd = obj["cwd"]
        if not branch and isinstance(obj.get("gitBranch"), str):
            branch = obj["gitBranch"]
        if first is None and typ == "user" and not context_kind(obj, txt):
            if readable(txt):
                first = txt.strip()
    if dialogue and memories:
        for memory in memories:
            memory["after"] = True
        dialogue[-1].setdefault("loaded_memories", []).extend(memories)
    prompts = hist.get(sid, [])
    if first is None and prompts:
        first = prompts[0]

    msgs = []
    for obj in tail:
        typ = obj.get("type")
        if typ not in ("user", "assistant"):
            continue
        txt = message_text(obj).strip()
        if not readable(txt):
            continue
        preview = {"r": "u" if typ == "user" else "a", "t": txt.replace("\r", "")[:600]}
        if kind := context_kind(obj, txt):
            preview["context_kind"] = kind
        msgs.append(preview)
    return {
        "id": sid,
        "sid": sid,
        "provider": "claude",
        "file": path,
        "proj": cwd or os.path.basename(os.path.dirname(path)),
        "date": datetime.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
        "activity": activity,
        "ts": int(st.st_mtime),
        "kb": st.st_size // 1024,
        "msgs": n_msgs,
        "branch": branch or "",
        "prompts": len(prompts),
        "title": (title or "").replace("\n", " ")[:160],
        "first": (first or "").replace("\n", " ")[:300],
        "last": msgs[-10:],
        "match": match or "",
    }


def load_messages(path: str, *, include_context: bool = False) -> list[Message]:
    """Return the complete readable conversation, without the catalog's preview limits."""
    from .common import records

    result: list[Message] = []
    if include_context:
        extract(path, {}, dialogue=result, previews=False)
        return result
    for obj in records(path):
        typ = obj.get("type")
        if typ not in ("user", "assistant"):
            continue
        txt = message_text(obj).strip()
        if readable(txt):
            result.append({"role": typ, "text": txt.replace("\r", "")})
    return result


def parse_frontmatter(text: str) -> tuple[dict, str]:
    if not text.startswith("---"):
        return {}, text
    end = text.find("\n---", 3)
    if end == -1:
        return {}, text
    fm, body = text[3:end], text[end + 4 :].lstrip("\n")
    meta: dict = {}
    cur_key = None
    for line in fm.splitlines():
        if not line.strip() or ":" not in line:
            continue
        indent = len(line) - len(line.lstrip(" "))
        k, _, v = line.strip().partition(":")
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if indent == 0:
            meta[k] = v or {}
            cur_key = None if v else k
        elif cur_key and isinstance(meta.get(cur_key), dict):
            meta[cur_key][k] = v
    return meta, body


def mem_type(meta: dict) -> str:
    t = meta.get("type")
    if isinstance(t, str) and t:
        return t
    md = meta.get("metadata")
    if isinstance(md, dict) and isinstance(md.get("type"), str) and md["type"]:
        return md["type"]
    return "other"


def mem_origin(meta: dict) -> str:
    o = meta.get("originSessionId")
    if isinstance(o, str) and o:
        return o
    md = meta.get("metadata")
    if isinstance(md, dict) and isinstance(md.get("originSessionId"), str):
        return md["originSessionId"]
    return ""


def slug_to_path_guess(slug_dir: str) -> str:
    base = os.path.basename(slug_dir)
    return base.replace("-", "/") if base.startswith("-") else base


def verified_project_path(value: str, folder: Path) -> str:
    if value != folder.name:
        return value
    candidate = Path(slug_to_path_guess(value))
    return str(candidate) if candidate.is_absolute() and candidate.is_dir() else value


def _meta_str(meta: dict, key: str) -> str:
    v = meta.get(key)
    return v if isinstance(v, str) and v else ""


def extract_memory(path: str, proj_map: dict) -> dict:
    st = os.stat(path)
    with open(path, encoding="utf-8", errors="replace") as f:
        text = f.read()
    meta, body = parse_frontmatter(text)
    slug_dir = os.path.dirname(os.path.dirname(path))
    return {
        "id": path,
        "file": path,
        "proj": proj_map.get(slug_dir) or slug_to_path_guess(slug_dir),
        "name": _meta_str(meta, "name") or os.path.splitext(os.path.basename(path))[0],
        "description": _meta_str(meta, "description"),
        "type": mem_type(meta),
        "origin": mem_origin(meta),
        "date": datetime.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
        "ts": int(st.st_mtime),
        "kb": max(1, st.st_size // 1024),
        "body": body.strip(),
    }
