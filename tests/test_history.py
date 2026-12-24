import importlib.util
import json
import os
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("history", os.path.join(HERE, "../mods/mt-search/history.py"))
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)

SID = "11111111-2222-3333-4444-555555555555"


class History(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        h.CLAUDE, h.CODEX = f"{self.dir}/claude", f"{self.dir}/codex"
        self.db = h.connect(":memory:")
        self.addCleanup(self.db.close)

    def write(self, path, rows):
        path = f"{self.dir}/{path}"
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            f.write("\n".join(r if isinstance(r, str) else json.dumps(r) for r in rows))
        return path

    def claude(self, name, *said, extra=()):
        rows = [{"type": role, "cwd": self.dir, "gitBranch": "main", "message": {"content": text}} for role, text in said]
        return self.write(f"claude/projects/p/{name}.jsonl", [*rows, *extra])

    def codex(self, *payloads, source="cli"):
        meta = {"type": "session_meta", "payload": {"id": SID, "cwd": "/gone", "source": source, "git": {"branch": "dev"}}}
        return self.write(f"codex/sessions/2026/01/01/rollout-x-{SID}.jsonl", [meta, *payloads])

    def find(self, *args, **kw):
        h.sync(self.db)
        return h.search(self.db, *args, **kw)

    def test_both_agents_and_filter(self):
        self.claude("a", ("user", "fix the login page"))
        self.codex({"type": "event_msg", "payload": {"type": "user_message", "message": "login is slow"}})
        self.assertEqual({r["agent"] for r in self.find("login")}, {"claude", "codex"})
        self.assertEqual([r["agent"] for r in self.find("login", agent="codex")], ["codex"])
        codex = self.find("login", agent="codex")[0]
        self.assertEqual((codex["id"], codex["branch"], codex["there"]), (SID, "dev", False))

    def test_words_span_messages_and_match_prefixes(self):
        self.claude("a", ("user", "look at authentication"), ("assistant", "the cookie expired"))
        self.assertEqual(len(self.find("auth cook")), 1)
        self.assertEqual(self.find("auth banana"), [])
        self.assertIn("\x02cookie\x03", self.find("cookie")[0]["snippet"])

    def test_title_match_first(self):
        a = self.claude("a", ("user", "hello"), extra=[{"type": "ai-title", "aiTitle": "Deploy script"}])
        b = self.claude("b", ("user", "hi"), ("assistant", "deploy it"))
        os.utime(a, (1, 1)); os.utime(b, (2, 2))
        self.assertEqual([r["id"] for r in self.find("deploy")], ["a", "b"])
        self.assertEqual([r["id"] for r in self.find("")], ["b", "a"])

    def test_injected_text_is_not_searchable(self):
        self.claude("a", ("user", "<system-reminder>zebra</system-reminder>real question"),
                    extra=[{"type": "user", "isMeta": True, "message": {"content": "giraffe"}},
                           {"type": "user", "isCompactSummary": True, "message": {"content": "walrus"}}, '{"half a li'])
        self.claude("empty", ("user", "<command-name>/clear</command-name>"))
        self.assertEqual([r["title"] for r in self.find("")], ["real question"])
        self.assertEqual(self.find("zebra") + self.find("giraffe") + self.find("walrus"), [])

    def test_codex_without_events_and_subagents(self):
        item = {"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "only items"}]}}
        self.codex(item)
        self.assertEqual(len(self.find("items")), 1)
        self.codex(item, item, source={"subagent": "review"})
        self.assertEqual(self.find("items"), [])

    def test_changes_and_deletes(self):
        path = self.claude("a", ("user", "first"))
        self.assertEqual(len(self.find("first")), 1)
        self.claude("a", ("user", "second thing"))
        self.assertEqual((len(self.find("first")), len(self.find("second"))), (0, 1))
        os.remove(path)
        self.assertEqual(self.find(""), [])

    def test_projects(self):
        repo, tree = f"{self.dir}/repo", f"{self.dir}/tree"
        os.makedirs(f"{repo}/.git"); os.makedirs(f"{repo}/sub"); os.makedirs(tree)
        self.write("tree/.git", [f"gitdir: {repo}/.git/worktrees/tree"])
        for name, cwd in (("a", f"{repo}/sub"), ("b", tree), ("c", "/gone")):
            self.write(f"claude/projects/p/{name}.jsonl", [{"type": "user", "cwd": cwd, "message": {"content": "hi"}}])
        h.sync(self.db)
        self.assertEqual(h.projects(self.db), [repo])

    def test_odd_queries(self):
        self.claude("a", ("user", 'a "quoted" thing'))
        self.assertEqual(self.find("***"), [])
        self.assertEqual(len(self.find('"quoted" AND(')), 0)
        self.assertEqual(len(self.find('"quoted"*')), 1)

    def test_phrases(self):
        self.claude("a", ("user", "the login page is broken"))
        self.claude("b", ("user", "this page needs a login"))
        ids = lambda q: sorted(r["id"] for r in self.find(q))
        self.assertEqual(ids("login page"), ["a", "b"])
        self.assertEqual(ids('"login page"'), ["a"])
        self.assertEqual(ids('"login pag"'), [])  # quoted: whole words
        self.assertEqual(ids('"login pag'), ["a", "b"])  # still being typed
        self.assertEqual(ids('"login page" needs'), [])

    def test_filters(self):
        rows = {"a": ("/x/app", "main"), "b": ("/x/app-two", "fix-login"), "c": ("/trees/app/fix-login", "fix-login")}
        for i, (name, (cwd, branch)) in enumerate(rows.items(), 1):
            os.utime(self.write(f"claude/projects/p/{name}.jsonl", [{"type": "user", "cwd": cwd, "gitBranch": branch, "message": {"content": "hi"}}]), (i, i))
        ids = lambda **kw: sorted(r["id"] for r in self.find("", **kw))
        self.assertEqual(ids(project="/x/app"), ["a", "c"])  # and its worktrees, but not app-two
        self.assertEqual(ids(within="two"), ["b"])
        self.assertEqual(ids(branch="LOGIN"), ["b", "c"])
        self.assertEqual(ids(since=2000), ["b", "c"])
        self.assertEqual(ids(since=2000, until=3000), ["b"])

    def test_inside(self):
        repo, tree, other = f"{self.dir}/app", f"{self.dir}/trees/app/fix", f"{self.dir}/old/app"
        for d in (f"{repo}/.git", f"{tree}/packages/api", f"{other}/.git", f"{other}/server"):
            os.makedirs(d)
        self.write("trees/app/fix/.git", [])
        with open(f"{tree}/.git", "w") as f:
            f.write(f"gitdir: {repo}/.git/worktrees/fix\n")
        for cwd in (repo, f"{repo}/x", tree, f"{tree}/packages/api", f"{self.dir}/trees/app/gone/packages/api"):
            self.assertTrue(h.inside(cwd, repo), cwd)
        for cwd in (None, f"{self.dir}/app-two", f"{other}/server", f"{other}/gone", "/elsewhere"):
            self.assertFalse(h.inside(cwd, repo), cwd)

    def test_show_and_export(self):
        long = "x " * 2000 + "needle here"
        self.claude("a", ("user", "start"), ("assistant", "one"), ("user", long), ("assistant", "two"), ("user", "three"), ("assistant", "four"), ("assistant", "end"))
        self.find("")
        s = h.show(self.db, "claude:a", "needle")
        self.assertEqual([m["n"] for m in s["messages"]], [0, 2, 4, 5, 6])
        self.assertIn("needle here", s["messages"][1]["text"])
        self.assertLess(len(s["messages"][1]["text"]), 1300)
        self.assertEqual((s["reply"], s["count"]), ("end", 7))
        self.assertEqual([m["n"] for m in h.show(self.db, "claude:a")["messages"]], [0, 4, 5, 6])
        self.assertIsNone(h.show(self.db, "claude:nope"))
        out = f"{self.dir}/out.md"
        self.assertTrue(h.export(self.db, "claude:a", out))
        with open(out) as f:
            text = f.read()
        self.assertIn("## User\n\nstart", text)
        self.assertIn("needle here", text)
        self.assertFalse(h.export(self.db, "claude:nope", out))

    def test_rescue(self):
        repo, tree = os.path.realpath(self.dir) + "/app", os.path.realpath(self.dir) + "/trees/app/fix"
        git = lambda *a: subprocess.run(["git", "-C", repo, "-c", "user.name=x", "-c", "user.email=x@x", *a], check=True, capture_output=True)
        os.makedirs(repo)
        git("init", "-b", "main"); git("commit", "--allow-empty", "-m", "x"); git("branch", "fix")
        for name, cwd in (("a", repo), ("b", tree)):
            self.write(f"claude/projects/p/{name}.jsonl", [{"type": "user", "cwd": cwd, "gitBranch": "fix", "message": {"content": "hi"}}])
        self.find("")
        self.assertEqual(h.show(self.db, "claude:b")["rescue"], repo)
        self.assertIsNone(h.show(self.db, "claude:a")["rescue"])  # not gone
        git("worktree", "add", f"{self.dir}/other", "fix")
        self.assertIsNone(h.rescue(self.db, tree, "fix"))  # in use elsewhere
        self.assertIsNone(h.rescue(self.db, tree, "deleted"))

    def test_similar(self):
        self.claude("a", ("user", "the login cookie expires after refresh"))
        for i in range(8):
            self.claude(f"n{i}", ("user", f"please update something about topic{i}"))
        self.find("")
        ids = lambda text, **kw: [r["id"] for r in h.similar(self.db, text, **kw)]
        self.assertEqual(ids("why does my login cookie expires early"), ["a"])
        self.assertEqual(ids("login"), [])  # too little to go on
        self.assertEqual(ids("please update something about"), [])  # everywhere
        self.assertEqual(ids("the login cookie expires after refresh", project="/elsewhere/app"), [])

    def test_live_codex_from_proc(self):
        os.makedirs(f"{self.dir}/proc/42/fd")
        os.symlink(f"/x/rollout-2026-01-01-{SID}.jsonl", f"{self.dir}/proc/42/fd/7")
        os.symlink("/dev/null", f"{self.dir}/proc/42/fd/0")
        self.write("proc/42/environ", ["A=1\0HC_TERMINAL_ID=t9\0B=2"])
        before, h.PROC = h.PROC, f"{self.dir}/proc"
        self.addCleanup(setattr, h, "PROC", before)
        self.assertEqual(h.live(), {f"codex:{SID}": "t9"})

    def test_models(self):
        said = lambda model, **more: {"type": "assistant", "message": {"model": model, "content": "x" * 50}, **more}
        path = self.write("claude/projects/p/a.jsonl", [said("old"), said("new"), said("helper", isSidechain=True), said("<synthetic>"), '{"half a li'])
        self.assertEqual(h.model_of("claude", path), "new")
        for block in (1, 7, 100):  # lines longer than a block
            self.assertEqual(list(h.backwards(path, block)), list(h.records(path))[::-1])
        self.assertIsNone(h.model_of("claude", self.claude("b", ("user", "hi"))))
        turn = lambda model: {"type": "turn_context", "payload": {"model": model}}
        self.assertEqual(h.model_of("codex", self.codex(turn("gpt-a"), turn("gpt-b"))), "gpt-b")
        self.assertIsNone(h.model_of("codex", self.codex(turn("gpt-a"), source={"subagent": "review"})))

    def test_last_said(self):
        at = lambda kind, minute, **more: {"type": kind, "timestamp": f"2026-01-01T00:{minute:02}:00.500Z", **more}
        start = 1767225600500
        path = self.write("claude/projects/p/a.jsonl", [at("user", 1, cwd="/first"), at("assistant", 2, cwd="/later"), at("user", 3, isMeta=True), at("system", 4), {"type": "mode"}])
        self.assertEqual(h.last_said("claude", path), start + 2 * 60e3)
        self.assertEqual(h.folder_of("claude", path), "/first")
        path = self.codex(at("response_item", 5, payload={}), at("turn_context", 6, payload={}))
        self.assertEqual(h.last_said("codex", path), start + 5 * 60e3)
        self.assertIsNone(h.last_said("claude", self.write("claude/projects/p/b.jsonl", [{"type": "mode"}])))

    def test_titles(self):
        title = lambda kind, key, text: {"type": kind, key: text}
        clear = ("user", "<command-name>/clear</command-name>")
        self.assertIsNone(h.title_of("claude", self.claude("a", clear))[0])
        said = [clear, ("user", "review my diff\nand commit"), ("user", "later")]
        self.assertEqual(h.title_of("claude", self.claude("a", *said)), ("review my diff", False))
        ai = [title("ai-title", "aiTitle", "Old"), title("ai-title", "aiTitle", "Diff review")]
        self.assertEqual(h.title_of("claude", self.claude("a", *said, extra=ai)), ("Diff review", False))
        named = [title("custom-title", "customTitle", "Mine"), *ai]
        self.assertEqual(h.title_of("claude", self.claude("a", *said, extra=named)), ("Mine", True))
        item = lambda text: {"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}}
        self.assertEqual(h.title_of("codex", self.codex(item("<environment_context>x"), item("fix it"), item("more"))), ("fix it", False))


    def agent(self, name, meta, rows=(), age=0):
        path = self.write(f"claude/projects/p/a/subagents/agent-{name}.jsonl", rows or [{"timestamp": name}])
        self.write(f"claude/projects/p/a/subagents/agent-{name}.meta.json", [meta])
        at = h.time.time() - age
        os.utime(path, (at, at))
        return path

    def test_subagents(self):
        main = self.claude("a", ("user", "hi"))
        self.assertEqual(h.subagents(main), [])
        self.agent("4", {"description": "Old", "finished": True}, age=h.LISTED + 60)
        self.agent("5", {"description": "Lost"}, age=h.LOST + 60)
        self.agent("6", "{half")
        self.agent("7", "[]")
        self.agent("2", {"description": "Review", "model": "m"})
        self.agent("1", {"agentType": "Explore", "finished": True}, age=60)
        self.agent("3", {}, age=h.QUIET + 60)
        self.assertEqual([(a["name"], a["state"]) for a in h.subagents(main)], [("Explore", "done"), ("Review", "working"), ("Subagent", "quiet")])

    def test_stopped_subagents(self):
        def notice(name, how, ago):
            at = h.datetime.datetime.fromtimestamp(h.time.time() - ago, h.datetime.timezone.utc).isoformat().replace("+00:00", "Z")
            return {"type": "queue-operation", "timestamp": at, "content": f"<task-notification>\n<task-id>{name}</task-id>\n<status>{how}</status>\n</task-notification>"}
        main = self.claude("a", ("user", "<task-notification><task-id>4</task-id><status>killed</status>"), extra=[notice("1", "killed", 60), notice("2", "killed", 300), notice("3", "completed", 60), notice("5", "killed", h.LISTED)])
        for name in "1234":
            self.agent(name, {"description": name}, age=61)
        self.agent("5", {"description": "5"}, age=h.LISTED + 1)
        self.assertEqual({a["name"]: a["state"] for a in h.subagents(main)}, {"1": "stopped", "2": "working", "3": "done", "4": "working"})

    def test_endings_reads_only_as_far_back_as_asked(self):
        def notice(name, how, minute):
            return {"type": "queue-operation", "timestamp": f"2026-01-01T01:{minute:02}:00Z", "content": f"<task-notification><task-id>{name}</task-id><status>{how}</status>"}
        path = self.claude("a", extra=[notice("1", "killed", 1), notice("2", "killed", 20), notice("2", "completed", 30), {"type": "mode"}])
        at = h.written(notice("", "", 20))
        self.assertEqual(h.endings(path, at), {"agent-2": (at + 600, "completed")})
        self.assertEqual(set(h.endings(path, at - 3600)), {"agent-1", "agent-2"})

    def test_subagent(self):
        use = lambda name, **given: {"type": "tool_use", "name": name, "input": given}
        said = lambda *blocks: {"type": "assistant", "isSidechain": True, "message": {"content": list(blocks)}}
        rows = [
            {"type": "user", "message": {"content": "check it"}},
            {"type": "user", "isMeta": True, "message": {"content": "hidden"}},
            said({"type": "text", "text": "Looking."}, use("Bash", command="ls\n-l")),
            {"type": "user", "message": {"content": [{"type": "tool_result", "content": "secret"}]}},
            said(use("SubagentHandback", message="All fine.")),
        ]
        got = h.subagent(self.agent("1", {"finished": True}, rows))
        self.assertEqual((got["task"], got["done"], got["skipped"]), ("check it", True, 0))
        self.assertEqual([(s["kind"], s["text"]) for s in got["steps"]], [("said", "Looking."), ("tool", "ls -l"), ("report", "All fine.")])
        for other in (self.claude("a", ("user", "hi")), self.write("else/subagents/agent-1.jsonl", [])):
            self.assertRaises(SystemExit, h.subagent, other)


if __name__ == "__main__":
    unittest.main()
