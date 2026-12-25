import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const { sections, columns, withOption } = await import(`data:text/javascript,${encodeURIComponent(read("../mods/mt-settings/options.js"))}`);

const { options } = JSON.parse(read("../layouts/my-threads.json"));
const keys = (o) => sections(o).map(([title, rows]) => [title, rows.map(([k]) => k)]);
assert.deepEqual(keys(options), [["Threads", ["settled", "working", "pinned", "compact", "follow_subagents", "ask_worktree"]], ["Search and New thread", ["search_preview", "new_triggers", "new_similar", "new_memory"]], ["Look", ["corners", "motion", "band"]], ["Pull requests and diffs", ["pr_status", "pr_merged", "diff_notes"]]]);
assert.deepEqual(keys({ new: { kind: "switch" }, odd: { kind: "slider" } }), [["Look", ["new"]]]); // undeclared here, still shown
assert.deepEqual(keys(undefined), []);
assert.deepEqual(columns(sections(options)).map((c) => c.map(([title]) => title)), [["Threads", "Look"], ["Search and New thread", "Pull requests and diffs"]]);
assert.deepEqual(columns([]), []);

const text = '{"zoom": 1, "layouts": {"main": {"a": 1}, "my-threads": {"compact": true}}}';
assert.deepEqual(JSON.parse(withOption(text, "my-threads", "settled", false)), {
  zoom: 1,
  layouts: { main: { a: 1 }, "my-threads": { compact: true, settled: false } },
});
for (const empty of [null, "", "{}"]) assert.deepEqual(JSON.parse(withOption(empty, "x", "a", true)), { layouts: { x: { a: true } } });
for (const bad of ["{", "[]", '{"layouts": []}', '{"layouts": {"x": 1}}']) assert.throws(() => withOption(bad, "x", "a", true));
console.log("ok");
