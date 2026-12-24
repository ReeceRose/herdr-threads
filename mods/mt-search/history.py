#!/usr/bin/env python3
"""Search the conversations coding agents keep on this computer.

mt-search runs this; it prints one JSON object. Transcripts are only read.
What was said (your messages and the agent's replies, not tool output or
reasoning) goes into a local SQLite full-text index, and only transcripts that
changed since the last run are read again.

    history.py --sync --query 'login "exact words"' --agent codex

It also reads one conversation (--show, --export) and finds the ones like a new
message (--similar), for New thread.

To add an agent, write a `files` and a `parse` function and list them in AGENTS.
"""

import argparse
import datetime
import glob
import json
import math
import os
import re
import sqlite3
import subprocess
import sys
import time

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


def terms(query):
    """What to look for: "quoted words" as they stand, any other word as a word's start."""
    out = []
    for quoted, word in re.findall(r'"([^"]*)"|([^"\s]+)', query):
        if words(quoted):
            out.append({"words": words(quoted), "whole": True})
        out += [{"words": [w], "whole": False} for w in words(word)]
    return out


def fts(term):
    return f'"{" ".join(term["words"])}"{"" if term["whole"] else "*"}'


def inside(cwd, project):
    """Whether a folder is a project's: in it, or in a worktree of it. One that
    is gone is told by its path: they are kept as .../<project>/<branch>."""
    if not cwd:
        return False
    cwd, project = cwd.rstrip("/"), project.rstrip("/")
    if cwd == project or cwd.startswith(f"{project}/"):
        return True
    if os.path.isdir(cwd):
        return os.path.realpath(project_of(cwd)) == os.path.realpath(project)
    d = os.path.dirname(cwd)
    while d != os.path.dirname(d) and not f"{HOME}/".startswith(f"{d}/"):
        # A repo of that name is another project, not where worktrees are kept.
        if os.path.basename(d) == os.path.basename(project) and not os.path.exists(f"{d}/.git"):
            return True
        d = os.path.dirname(d)
    return False


def among(rows, project):
    """The rows of a project; each folder is looked at once."""
    ours = {cwd for cwd in {r["cwd"] for r in rows} if inside(cwd, project)} if project else ()
    return [r for r in rows if not project or r["cwd"] in ours]


def named(cwd, name):
    """Whether a folder below home on the way to `cwd` has `name` in its own."""
    rel = cwd[len(HOME):] if cwd and cwd.startswith(f"{HOME}/") else cwd or ""
    return any(name.lower() in part.lower() for part in rel.split("/"))


def described(r, **more):
    return {"agent": r["agent"], "id": r["id"], "cwd": r["cwd"], "branch": r["branch"], "title": r["title"],
            "updated": int(r["updated"] * 1000), "there": bool(r["cwd"] and os.path.isdir(r["cwd"])), **more}


def search(db, query="", agent=None, limit=40, project=None, within=None, branch=None, since=None, until=None):
    ts = terms(query)
    if query.strip() and not ts:
        return []
    rows = [dict(r, score=0, role=None, snippet=None) for r in db.execute("SELECT * FROM sessions WHERE ? IS NULL OR agent = ?", (agent, agent))]
    rows = [r for r in among(rows, project) if (not within or named(r["cwd"], within))
            and (not branch or branch.lower() in (r["branch"] or "").lower())
            and (since is None or r["updated"] * 1000 >= since)
            and (until is None or r["updated"] * 1000 < until)]
    if ts:
        # Every term must be somewhere in the conversation, not all in one message.
        hits = None
        for t in ts:
            found = {r[0] for r in db.execute("SELECT DISTINCT path FROM said WHERE said MATCH ?", (fts(t),))}
            hits = found if hits is None else hits & found
        rows = [r for r in rows if r["path"] in hits]
        ws = [w.lower() for t in ts for w in t["words"]]
        for r in rows:
            title = [t.lower() for t in words(r["title"])]
            r["score"] = int(all(any(t.startswith(w) for t in title) for w in ws))
    rows.sort(key=lambda r: (-r["score"], -r["updated"]))
    out = rows[:limit]
    if ts:
        # The message with the most of the words says why a session is here.
        match = " OR ".join(map(fts, ts))
        want = {r["path"]: r for r in out}
        for path, role, snip in db.execute(
            "SELECT path, role, snippet(said, 0, ?, ?, '…', 18) FROM said WHERE said MATCH ? AND role <> 'head' ORDER BY rank", (START, END, match)
        ):
            r = want.get(path)
            if r and r["snippet"] is None:
                r["role"], r["snippet"] = role, " ".join(snip.split())
    return [described(r, role=r["role"], snippet=r["snippet"]) for r in out]


def session(db, key):
    """The indexed conversation "<agent>:<id>" names."""
    agent, _, sid = key.partition(":")
    return db.execute("SELECT * FROM sessions WHERE agent = ? AND id = ? ORDER BY updated DESC", (agent, sid)).fetchone()


def said_in(db, path):
    return db.execute("SELECT rowid, role, text FROM said WHERE path = ? AND role <> 'head' ORDER BY rowid", (path,)).fetchall()


def crop(text, at=0, size=1200):
    """`size` letters of a long message, from a little before `at`."""
    start = max(0, at - size // 4) if at > size // 2 else 0
    part = text[start:start + size]
    return ("…" if start else "") + part + ("…" if start + size < len(text) else "")


def show(db, key, query=""):
    """What a conversation was about: its first message, the ones with what is
    searched for, and how it ended. `n` counts messages, so gaps show."""
    s = session(db, key)
    if not s:
        return None
    said, ts = said_in(db, s["path"]), terms(query)
    at = {}  # message number -> where the match is
    if ts:
        numbers = {r["rowid"]: n for n, r in enumerate(said)}
        found = db.execute("SELECT rowid FROM said WHERE said MATCH ? AND path = ? AND role <> 'head' ORDER BY rank LIMIT 3", (" OR ".join(map(fts, ts)), s["path"]))
        look = re.compile("|".join(r"\b" + r"\W+".join(map(re.escape, t["words"])) for t in ts), re.I)
        for (rowid,) in found.fetchall():
            n = numbers[rowid]
            m = look.search(said[n]["text"])
            at[n] = m.start() if m else 0
    first = next(n for n, r in enumerate(said) if r["role"] == "user")
    shown = sorted({first, *at, *range(max(0, len(said) - 3), len(said))})
    reply = next((r["text"] for r in reversed(said) if r["role"] == "assistant"), None)
    gone = s["cwd"] and not os.path.isdir(s["cwd"])
    return described(s, count=len(said), reply=reply, terms=ts, rescue=rescue(db, s["cwd"], s["branch"]) if gone else None,
                     messages=[{"n": n, "role": said[n]["role"], "text": crop(said[n]["text"], at.get(n, 0))} for n in shown])


def rescue(db, cwd, branch):
    """The repo whose removed worktree `cwd` was, if it can be made again there:
    its branch still exists and is not checked out somewhere else."""
    for repo in projects(db):
        if not branch or os.path.basename(repo) != os.path.basename(os.path.dirname(cwd)) or not os.path.exists(f"{repo}/.git"):
            continue
        if not output("git", "-C", repo, "for-each-ref", "--format=x", f"refs/heads/{branch}").strip():
            continue
        path = None
        for line in output("git", "-C", repo, "worktree", "list", "--porcelain").splitlines():
            if line.startswith("worktree "):
                path = line[9:]
            elif line == f"branch refs/heads/{branch}" and os.path.isdir(path):
                break
        else:
            return repo
    return None


def export(db, key, out):
    """Writes a conversation to a Markdown file, for another agent to read."""
    s = session(db, key)
    if not s:
        return False
    lines = [f"# {s['title']}", "", f"An earlier {s['agent']} conversation in {s['cwd']}, branch {s['branch'] or 'unknown'}. Tool output is left out."]
    for r in said_in(db, s["path"]):
        lines += ["", f"## {'User' if r['role'] == 'user' else 'Agent'}", "", r["text"]]
    with open(os.open(out, os.O_CREAT | os.O_WRONLY | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    return True


def similar(db, text, project=None, limit=2):
    """Conversations about what a new message is about: what you asked there has
    most of its telling words, the rare ones counting most."""
    every = db.execute("SELECT * FROM sessions").fetchall()
    rows = {r["path"]: r for r in among(every, project)}
    telling = {}  # word -> the conversations with it
    for w in list(dict.fromkeys(w.lower().rstrip("s") for w in words(text) if len(w) > 3))[:24]:
        found = {r[0] for r in db.execute("SELECT DISTINCT path FROM said WHERE said MATCH ? AND role <> 'assistant'", (f'"{w}"*',))}
        if found and len(found) <= max(3, len(every) * 0.25):  # else it is everywhere
            telling[w] = found
    weight = {w: math.log(1 + len(every) / len(found)) for w, found in telling.items()}
    total = sum(weight.values())
    scores = {}
    for path in rows:
        shared = [w for w, found in telling.items() if path in found]
        score = sum(weight[w] for w in shared)
        if len(shared) >= 2 and score >= total * 0.45:
            scores[path] = score
    best = sorted(scores, key=lambda path: (-scores[path], -rows[path]["updated"]))[:limit]
    return [described(rows[path]) for path in best]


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
    """What a conversation is called now, and whether you named it (/rename):
    your name, else its automatic title, else the first line you wrote."""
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
    return custom or ai or first, bool(custom)


def written(r):
    """When a transcript's record was written, in seconds, or None."""
    try:
        return datetime.datetime.fromisoformat(r["timestamp"].replace("Z", "+00:00")).timestamp()
    except (KeyError, AttributeError, ValueError):
        return None


def last_said(agent, path):
    """When the last message of a transcript was written, in ms. Its file's own
    time also changes when a conversation is only opened."""
    for r in backwards(path):
        said = r.get("type") in ("user", "assistant") and not r.get("isMeta") if agent == "claude" else r.get("type") == "response_item"
        when = written(r) if said else None
        if when is not None:
            return int(when * 1000)
    return None


def folder_of(agent, path):
    """The folder a conversation started in, which is where it can be resumed."""
    for r in records(path):
        cwd = r.get("cwd") if agent == "claude" else (r.get("payload") or {}).get("cwd")
        if cwd:
            return cwd
    return None


QUIET = 600  # seconds without a word before an unfinished subagent may have been stopped
LISTED = 600  # seconds a finished subagent stays listed
LOST = 3600  # and an unfinished one that says nothing


def endings(path, since):
    """{subagent: (when, how)}, from the notices Claude Code gives a conversation
    when one ends. One that was stopped isn't marked finished in its own files.
    Only read back to `since`: a transcript can be long, and this runs often."""
    out = {}
    for r in backwards(path):
        when = written(r)
        if when is None:
            continue
        if when < since - 60:  # records can be a little out of order
            break
        text = r.get("content")
        if r.get("type") != "queue-operation" or not isinstance(text, str) or "<task-notification>" not in text:
            continue
        task, how = (re.search(rf"<{tag}>([^<]+)</{tag}>", text) for tag in ("task-id", "status"))
        if task and how:
            out.setdefault(f"agent-{task.group(1)}", (when, how.group(1)))  # the last one counts
    return out


def subagents(path):
    """The subagents of a Claude Code conversation that are at work or were just now, oldest first."""
    found = []
    for meta in glob.glob(os.path.join(glob.escape(path[:-6]), "subagents", "**", "agent-*.meta.json"), recursive=True):
        said = meta[: -len(".meta.json")] + ".jsonl"
        try:
            changed = os.path.getmtime(said)
            if time.time() - changed > LOST:
                continue
            with open(meta, encoding="utf-8") as f:
                m = json.load(f)
        except (OSError, ValueError):
            continue
        if isinstance(m, dict):
            found.append((os.path.basename(meta)[: -len(".meta.json")], m, said, changed))
    open_ones = [changed for _, m, _, changed in found if not m.get("finished")]
    ended = endings(path, min(open_ones)) if open_ones else {}
    out = []
    for name, m, said, changed in found:
        since = time.time() - changed
        state = "done" if m.get("finished") else "quiet" if since > QUIET else "working"
        when, how = ended.get(name, (0, ""))
        if state != "done" and when > changed - 5:  # else it was resumed since
            state = "done" if how == "completed" else "stopped"
        if state in ("done", "stopped") and since > LISTED:
            continue
        try:
            started = next((r["timestamp"] for r in records(said) if isinstance(r.get("timestamp"), str)), "")
        except OSError:
            continue
        out.append((started, {
            "id": name,
            "name": m.get("description") or m.get("agentType") or "Subagent",
            "model": m.get("model"),
            "state": state,
            "path": said,
        }))
    return [a for _, a in sorted(out, key=lambda a: (a[0], a[1]["id"]))]


ABOUT = ("description", "file_path", "path", "pattern", "url", "query", "command", "prompt")  # what says most about a tool's use
SHOWN = 150  # the latest steps of a subagent's work


def subagent(path):
    """What a subagent was asked, did and said, for mt-subagent to show. Tool output is left out."""
    real = os.path.realpath(path)
    if not re.search(r"/subagents/(.*/)?agent-[^/]+\.jsonl$", real) or not real.startswith(os.path.realpath(os.path.join(CLAUDE, "projects")) + os.sep):
        sys.exit("Not a subagent's transcript.")
    task, given_by_program, steps = None, None, []
    for r in records(real):
        content = (r.get("message") or {}).get("content")
        if r.get("type") == "user" and r.get("isMeta"):
            given_by_program = given_by_program or typed(text_of(content))  # a slash command's
        elif r.get("type") == "user":
            text = typed(text_of(content))
            if text:
                if task is None:
                    task = text
                else:
                    steps.append({"kind": "asked", "text": text})
        elif r.get("type") == "assistant":
            for b in [{"type": "text", "text": content}] if isinstance(content, str) else content or []:
                if not isinstance(b, dict):
                    continue
                if b.get("type") == "text" and str(b.get("text") or "").strip():
                    steps.append({"kind": "said", "text": b["text"].strip()})
                elif b.get("type") == "tool_use":
                    given = b.get("input") if isinstance(b.get("input"), dict) else {}
                    if b.get("name") == "SubagentHandback" and isinstance(given.get("message"), str):
                        steps.append({"kind": "report", "text": given["message"]})
                        continue
                    about = next((given[k] for k in ABOUT if isinstance(given.get(k), str)), "")
                    steps.append({"kind": "tool", "name": b.get("name") or "Tool", "text": one_line(about)[:200]})
    for n, step in enumerate(steps):
        step["n"] = n
    try:
        with open(real[:-6] + ".meta.json", encoding="utf-8") as f:
            done = bool(json.load(f).get("finished"))
    except (OSError, ValueError, AttributeError):
        done = False
    return {"task": task or given_by_program or None, "steps": steps[-SHOWN:], "skipped": max(0, len(steps) - SHOWN), "done": done}


def models():
    """The model, the title and the session itself, by terminal, of the sessions
    open right now, and the terminals whose title you gave with /rename."""
    models, titles, renamed, sessions, helpers, seen = {}, {}, [], {}, {}, set()
    for agent, sid, terminal, path in open_sessions():
        if path and terminal not in seen:  # the first: later ones are its helpers
            try:
                model = model_of(agent, path)
                title, yours = title_of(agent, path)
                session = {"agent": agent, "id": sid, "cwd": folder_of(agent, path), "at": last_said(agent, path)}
            except OSError:
                continue
            if agent == "claude" or model:  # a Codex helper has no model
                seen.add(terminal)
            else:
                continue
            sessions[terminal] = session
            if model:
                models[terminal] = model
            if title:
                titles[terminal] = title
            if yours:
                renamed.append(terminal)
            found = subagents(path) if agent == "claude" else []
            if found:
                helpers[terminal] = found
    return {"models": models, "titles": titles, "renamed": renamed, "sessions": sessions, "subagents": helpers}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--query", default="")
    a.add_argument("--agent", choices=list(AGENTS))
    a.add_argument("--limit", type=int, default=40)
    a.add_argument("--sync", action="store_true", help="read changed transcripts first")
    a.add_argument("--live", action="store_true", help="also say which sessions are open")
    a.add_argument("--projects", action="store_true", help="only list the folders worked in")
    a.add_argument("--models", action="store_true", help="only say which model each open session uses, its title and when it was last active")
    a.add_argument("--project", help="only this project's conversations: its main folder")
    a.add_argument("--in", dest="within", help="only from folders with this in their name")
    a.add_argument("--branch", help="only from branches with this in their name")
    a.add_argument("--since", type=int, help="only those changed since, in ms")
    a.add_argument("--until", type=int, help="only those last changed before, in ms")
    a.add_argument("--show", metavar="AGENT:ID", help="only this conversation, shortened")
    a.add_argument("--export", metavar="AGENT:ID", help="write this conversation to --out")
    a.add_argument("--out")
    a.add_argument("--similar", metavar="TEXT", help="only the conversations about the same thing")
    a.add_argument("--db", default=os.path.join(CACHE, "history.db"))
    a.add_argument("--subagent", metavar="PATH", help="only what this subagent did")
    a = a.parse_args()
    if a.subagent:
        return json.dump(subagent(a.subagent), sys.stdout)
    if a.models:
        return json.dump(models(), sys.stdout)
    db = connect(a.db)
    if a.projects:
        sync(db)
        return json.dump({"projects": projects(db)}, sys.stdout)
    if a.sync:
        sync(db)
    if a.show:
        return json.dump(show(db, a.show, a.query), sys.stdout)
    if a.export:
        return None if export(db, a.export, a.out) else sys.exit("That conversation is gone.")
    if a.similar:
        return json.dump(similar(db, a.similar, a.project), sys.stdout)
    out = {"sessions": search(db, a.query, a.agent, a.limit, a.project, a.within, a.branch, a.since, a.until)}
    if a.live:
        out["live"] = live()
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()
