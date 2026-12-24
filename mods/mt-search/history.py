#!/usr/bin/env python3
"""Search the conversations coding agents keep on this computer.

mt-search runs this; it prints one JSON object. Transcripts are only read.
What was said (your messages and the agent's replies, not tool output or
reasoning) goes into a local SQLite full-text index, and only transcripts that
changed since the last run are read again.

    history.py --sync --query "login bug" --agent codex

To add an agent, write a `files` and a `parse` function and list them in AGENTS.
"""

import argparse
import glob
import json
import os
import re
import sqlite3
import subprocess
import sys

SCHEMA = 2  # raise it when parsing changes: everything is read again
PROC = "/proc"  # Linux; elsewhere ps and lsof say the same
START, END = "\x02", "\x03"  # around the matching words in a snippet
HOME = os.path.expanduser("~")
CLAUDE = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(HOME, ".claude")
CODEX = os.environ.get("CODEX_HOME") or os.path.join(HOME, ".codex")
CACHE = os.path.join(os.environ.get("XDG_CACHE_HOME") or os.path.join(HOME, ".cache"), "herdr-threads")

# Text the programs put in the user's turn, which nobody typed.
INJECTED = re.compile(r"<(system-reminder|local-command-\w+|command-\w+)>.*?</\1>", re.S)
NOT_TYPED = ("<environment_context", "<user_instructions", "<task-notification", "# AGENTS.md instructions", "Caveat: The messages below")


def records(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                r = json.loads(line)
            except ValueError:
                continue  # a line still being written
            if isinstance(r, dict):
                yield r


def text_of(content):
    if isinstance(content, str):
        parts = [content]
    elif isinstance(content, list):
        parts = [b["text"] for b in content if isinstance(b, dict) and b.get("type") in ("text", "input_text", "output_text") and isinstance(b.get("text"), str)]
    else:
        parts = []
    return "\n".join(parts)


def typed(text):
    text = INJECTED.sub("", text).strip()
    return "" if text.startswith(NOT_TYPED) else text


def claude_files():
    # One level only: deeper files are sub-agents' transcripts.
    return glob.glob(os.path.join(CLAUDE, "projects", "*", "*.jsonl"))


def claude_parse(path):
    s = {"id": os.path.splitext(os.path.basename(path))[0], "cwd": None, "branch": None, "title": None, "messages": []}
    custom = ai = None
    for r in records(path):
        kind = r.get("type")
        if kind == "custom-title":
            custom = r.get("customTitle") or custom
        elif kind == "ai-title":
            ai = r.get("aiTitle") or ai
        elif kind in ("user", "assistant") and not any(r.get(k) for k in ("isMeta", "isSidechain", "isCompactSummary")):
            # The first folder is where --resume finds the session.
            s["cwd"] = s["cwd"] or r.get("cwd")
            s["branch"] = r.get("gitBranch") or s["branch"]
            text = text_of((r.get("message") or {}).get("content"))
            text = typed(text) if kind == "user" else text.strip()
            if text:
                s["messages"].append((kind, text))
    s["title"] = custom or ai
    return s


def codex_files():
    return [p for d in ("sessions", "archived_sessions") for p in glob.glob(os.path.join(CODEX, d, "**", "rollout-*.jsonl"), recursive=True)]


def codex_parse(path):
    s = {"id": None, "cwd": None, "branch": None, "title": None, "messages": []}
    events, items = [], []
    for r in records(path):
        p = r.get("payload")
        if not isinstance(p, dict):
            continue
        kind = p.get("type")
        if r.get("type") == "session_meta" and s["id"] is None:
            if isinstance(p.get("source"), dict):
                return None  # started by another agent
            s["id"], s["cwd"] = p.get("id"), p.get("cwd")
            s["branch"] = (p.get("git") or {}).get("branch")
        elif r.get("type") == "event_msg" and kind in ("user_message", "agent_message"):
            text = p.get("message") if isinstance(p.get("message"), str) else ""
            text = typed(text) if kind == "user_message" else text.strip()
            if text:
                events.append(("user" if kind == "user_message" else "assistant", text))
        elif r.get("type") == "response_item" and kind == "message" and p.get("role") in ("user", "assistant"):
            text = typed(text_of(p.get("content")))
            if text:
                items.append((p["role"], text))
    # Both record the same conversation; some versions write only one.
    s["messages"] = events if any(role == "user" for role, _ in events) else items
    return s if s["id"] else None


AGENTS = {
    "claude": (claude_files, claude_parse),
    "codex": (codex_files, codex_parse),
}


def connect(path):
    if path != ":memory:":
        os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
        os.close(os.open(path, os.O_CREAT | os.O_RDWR, 0o600))  # conversations: yours only
    db = sqlite3.connect(path, timeout=20)
    db.row_factory = sqlite3.Row
    if db.execute("PRAGMA user_version").fetchone()[0] != SCHEMA:
        db.executescript(f"""
            DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS sessions; DROP TABLE IF EXISTS said;
            CREATE TABLE files (path TEXT PRIMARY KEY, stamp TEXT NOT NULL);
            CREATE TABLE sessions (path TEXT PRIMARY KEY, agent TEXT, id TEXT, cwd TEXT, branch TEXT, title TEXT, updated REAL);
            CREATE VIRTUAL TABLE said USING fts5(text, role UNINDEXED, path UNINDEXED, tokenize='unicode61 remove_diacritics 2');
            PRAGMA user_version = {SCHEMA};
        """)
    return db


def one_line(text, size=120):
    text = " ".join(text.split())
    return text if len(text) <= size else text[: size - 1] + "…"


def sync(db):
    have = dict(db.execute("SELECT path, stamp FROM files").fetchall())
    seen = set()
    with db:
        for agent, (files, parse) in AGENTS.items():
            for path in files():
                try:
                    st = os.stat(path)
                    stamp = f"{st.st_mtime_ns}:{st.st_size}"
                    seen.add(path)
                    if have.get(path) == stamp:
                        continue
                    s = parse(path)
                except OSError:
                    continue
                forget(db, path)
                db.execute("INSERT INTO files VALUES (?, ?)", (path, stamp))
                first = next((t for role, t in (s or {}).get("messages", []) if role == "user"), None)
                if not first:
                    continue  # opened, nothing asked
                title = one_line(s["title"] or first)
                db.execute("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?)", (path, agent, s["id"], s["cwd"], s["branch"], title, st.st_mtime))
                # The title, folder and branch are searchable too.
                head = " ".join(filter(None, [title, s["cwd"], s["branch"]]))
                db.execute("INSERT INTO said VALUES (?, 'head', ?)", (head, path))
                db.executemany("INSERT INTO said VALUES (?, ?, ?)", [(t, role, path) for role, t in s["messages"]])
        for path in set(have) - seen:
            forget(db, path)


def forget(db, path):
    for table in ("files", "sessions", "said"):
        db.execute(f"DELETE FROM {table} WHERE path = ?", (path,))


def words(query):
    return re.findall(r"\w+", query, re.UNICODE)


def search(db, query="", agent=None, limit=40):
    ws = words(query)
    if query.strip() and not ws:
        return []
    rows = [dict(r, score=0, role=None, snippet=None) for r in db.execute("SELECT * FROM sessions WHERE ? IS NULL OR agent = ?", (agent, agent))]
    if ws:
        # Every word must be somewhere in the conversation, not all in one message.
        hits = None
        for w in ws:
            found = {r[0] for r in db.execute("SELECT DISTINCT path FROM said WHERE said MATCH ?", (f'"{w}"*',))}
            hits = found if hits is None else hits & found
        rows = [r for r in rows if r["path"] in hits]
        for r in rows:
            title = [t.lower() for t in words(r["title"])]
            r["score"] = int(all(any(t.startswith(w.lower()) for t in title) for w in ws))
    rows.sort(key=lambda r: (-r["score"], -r["updated"]))
    out = rows[:limit]
    if ws:
        # The message with the most of the words says why a session is here.
        match = " OR ".join(f'"{w}"*' for w in ws)
        want = {r["path"]: r for r in out}
        for path, role, snip in db.execute(
            "SELECT path, role, snippet(said, 0, ?, ?, '…', 18) FROM said WHERE said MATCH ? AND role <> 'head' ORDER BY rank", (START, END, match)
        ):
            r = want.get(path)
            if r and r["snippet"] is None:
                r["role"], r["snippet"] = role, " ".join(snip.split())
    return [
        {"agent": r["agent"], "id": r["id"], "cwd": r["cwd"], "branch": r["branch"], "title": r["title"],
         "updated": int(r["updated"] * 1000), "role": r["role"], "snippet": r["snippet"],
         "there": bool(r["cwd"] and os.path.isdir(r["cwd"]))}
        for r in out
    ]


def project_of(cwd):
    """The main checkout of a folder's repo, else the folder."""
    d = cwd
    while True:
        dot = os.path.join(d, ".git")
        if os.path.isdir(dot):
            return d
        if os.path.isfile(dot):  # a linked worktree says where its repo is
            with open(dot, encoding="utf-8") as f:
                m = re.match(r"gitdir: (/.+)/\.git/worktrees/", f.read())
            return m.group(1) if m else d
        if os.path.dirname(d) == d:
            return cwd
        d = os.path.dirname(d)


def projects(db):
    """Folders worked in, latest first."""
    out = []
    for (cwd,) in db.execute("SELECT cwd FROM sessions WHERE cwd IS NOT NULL GROUP BY cwd ORDER BY max(updated) DESC"):
        p = project_of(cwd) if os.path.isdir(cwd) else None
        if p and p != HOME and os.path.isdir(p) and p not in out:
            out.append(p)
    return out


def output(*argv):
    try:
        return subprocess.run(argv, capture_output=True, text=True, errors="replace", timeout=5).stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def terminal_of(pid):
    """The herdr terminal a process runs in: core puts it in its environment."""
    try:
        with open(f"{PROC}/{pid}/environ", encoding="utf-8", errors="replace") as f:
            env = f.read().replace("\0", "\n")
    except OSError:  # no /proc on macOS
        env = output("ps", "eww", "-o", "command=", "-p", str(pid))
    m = re.search(r"(?:^|\s)HC_TERMINAL_ID=(\S+)", env)
    return m and m.group(1)


def open_files():
    """(pid, path) of the files Codex has open: its transcripts, among others."""
    if os.path.isdir(PROC):
        for fd in glob.glob(f"{PROC}/[0-9]*/fd/*"):  # other people's can't be listed
            try:
                yield fd.split("/")[-3], os.readlink(fd)
            except OSError:
                continue
        return
    pid = None
    for line in output("lsof", "-a", "-c", "codex", "-u", str(os.getuid()), "-Fn").splitlines():
        if line.startswith("p"):
            pid = line[1:]
        elif line.startswith("n") and pid:
            yield pid, line[1:]


def open_sessions():
    """(agent, session id, terminal, transcript) of the sessions open right now, oldest first per agent."""
    found = []
    for path in glob.glob(os.path.join(CLAUDE, "sessions", "*.json")):
        try:
            with open(path, encoding="utf-8") as f:
                s = json.load(f)
            t = terminal_of(int(s["pid"]))
        except (OSError, ValueError, KeyError, TypeError):
            continue
        if t:
            sid = s.get("sessionId")
            files = glob.glob(os.path.join(CLAUDE, "projects", "*", f"{sid}.jsonl"))
            found.append((s.get("startedAt") or 0, ("claude", sid, t, files[0] if files else None)))
    out = [s for _, s in sorted(found, key=lambda f: f[0])]
    # Codex holds its transcript open.
    for pid, path in sorted(open_files(), key=lambda f: f[1]):  # named by when they started
        m = re.search(r"/rollout-.*?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$", path)
        t = m and terminal_of(pid)
        if t:
            out.append(("codex", m.group(1), t, path))
    return out


def live():
    """{"claude:<session id>": "<terminal>"} for the sessions open right now."""
    return {f"{agent}:{sid}": t for agent, sid, t, _ in open_sessions()}


def backwards(path, block=1 << 16):
    """A transcript's records, last first, reading only as far back as asked."""
    with open(path, "rb") as f:
        at = f.seek(0, os.SEEK_END)
        parts = []  # the pieces of a line whose start is not read yet, last first
        while at:
            size = min(block, at)
            at -= size
            f.seek(at)
            lines = f.read(size).split(b"\n")
            if len(lines) > 1:
                lines[-1] += b"".join(reversed(parts))
                parts = []
            parts.append(lines[0])
            for line in reversed(lines[1:]):
                yield from record(line)
        yield from record(b"".join(reversed(parts)))


def record(line):
    try:
        r = json.loads(line)
    except ValueError:
        return  # empty, or still being written
    if isinstance(r, dict):
        yield r


def model_of(agent, path):
    """The model of a transcript's last turn."""
    if agent == "codex" and isinstance(((next(records(path), None) or {}).get("payload") or {}).get("source"), dict):
        return None  # started by another agent
    for r in backwards(path):
        if agent == "claude" and r.get("type") == "assistant" and not r.get("isSidechain"):
            model = (r.get("message") or {}).get("model")
        elif agent == "codex" and r.get("type") == "turn_context":
            model = (r.get("payload") or {}).get("model")
        else:
            continue
        if model and model != "<synthetic>":  # Claude Code's own messages, such as errors
            return model
    return None


def title_of(agent, path):
    """What a conversation is called now: its title, else the first line you wrote."""
    custom = ai = first = None
    with open(path, "rb") as f:
        for line in f:
            # Transcripts are long: parse only the lines that can matter.
            if not (b'-title"' in line or first is None and b'"user' in line):
                continue
            for r in record(line):
                kind, p = r.get("type"), r.get("payload")
                if agent == "claude" and kind == "custom-title":
                    custom = r.get("customTitle") or custom
                elif agent == "claude" and kind == "ai-title":
                    ai = r.get("aiTitle") or ai
                elif first is None:
                    if agent == "claude" and kind == "user" and not any(r.get(k) for k in ("isMeta", "isSidechain", "isCompactSummary")):
                        text = text_of((r.get("message") or {}).get("content"))
                    elif agent == "codex" and isinstance(p, dict) and p.get("type") == "user_message":
                        text = p.get("message") if isinstance(p.get("message"), str) else ""
                    elif agent == "codex" and isinstance(p, dict) and p.get("type") == "message" and p.get("role") == "user":
                        text = text_of(p.get("content"))
                    else:
                        continue
                    text = typed(text)
                    first = one_line(text.splitlines()[0]) if text else None
            if agent == "codex" and first:
                break  # it keeps no titles
    return custom or ai or first


def models():
    """The model and the title, by terminal, of the sessions open right now."""
    models, titles, seen = {}, {}, set()
    for agent, _, terminal, path in open_sessions():
        if path and terminal not in seen:  # the first: later ones are its helpers
            try:
                model = model_of(agent, path)
                title = title_of(agent, path)
            except OSError:
                continue
            if agent == "claude" or model:  # a Codex helper has no model
                seen.add(terminal)
            else:
                continue
            if model:
                models[terminal] = model
            if title:
                titles[terminal] = title
    return {"models": models, "titles": titles}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--query", default="")
    a.add_argument("--agent", choices=list(AGENTS))
    a.add_argument("--limit", type=int, default=40)
    a.add_argument("--sync", action="store_true", help="read changed transcripts first")
    a.add_argument("--live", action="store_true", help="also say which sessions are open")
    a.add_argument("--projects", action="store_true", help="only list the folders worked in")
    a.add_argument("--models", action="store_true", help="only say which model each open session uses, and its title")
    a.add_argument("--db", default=os.path.join(CACHE, "history.db"))
    a = a.parse_args()
    if a.models:
        return json.dump(models(), sys.stdout)
    db = connect(a.db)
    if a.projects:
        sync(db)
        return json.dump({"projects": projects(db)}, sys.stdout)
    if a.sync:
        sync(db)
    out = {"sessions": search(db, a.query, a.agent, a.limit)}
    if a.live:
        out["live"] = live()
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()
