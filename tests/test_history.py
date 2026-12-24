import importlib.util
import json
import os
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

    def test_titles(self):
        title = lambda kind, key, text: {"type": kind, key: text}
        clear = ("user", "<command-name>/clear</command-name>")
        self.assertIsNone(h.title_of("claude", self.claude("a", clear)))
        said = [clear, ("user", "review my diff\nand commit"), ("user", "later")]
        self.assertEqual(h.title_of("claude", self.claude("a", *said)), "review my diff")
        ai = [title("ai-title", "aiTitle", "Old"), title("ai-title", "aiTitle", "Diff review")]
        self.assertEqual(h.title_of("claude", self.claude("a", *said, extra=ai)), "Diff review")
        named = [title("custom-title", "customTitle", "Mine"), *ai]
        self.assertEqual(h.title_of("claude", self.claude("a", *said, extra=named)), "Mine")
        item = lambda text: {"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}}
        self.assertEqual(h.title_of("codex", self.codex(item("<environment_context>x"), item("fix it"), item("more"))), "fix it")


if __name__ == "__main__":
    unittest.main()
