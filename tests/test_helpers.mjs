import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { helperState, ownThreads } = await import(`data:text/javascript,${encodeURIComponent(readFileSync(new URL("../mods/mt-threads/helpers.js", import.meta.url), "utf8"))}`);
assert.deepEqual(["blocked", "error", "done", "idle", "working", null, undefined].map(helperState), ["blocked", "blocked", "done", "done", "working", "working", "working"]);

const agent = (address, parent, more) => ({ address, parent, state: "live", die_with_parent: false, program: { agent: "claude" }, created_ms: 1, ...more });
const own = (...list) => ownThreads(list, new Map([["t1", "s1"], ["m/t1", "m/s1"]])).map((x) => [x.key, x.space]);
assert.deepEqual(own(agent("t2", "t1")), [["t2:1", "s1"]]);
// Subagents, plain programs, finished ones, those with a pane or nobody's, and other machines'.
assert.deepEqual(own(agent("t2", "t1", { die_with_parent: true }), agent("t3", "t1", { die_with_parent: undefined }), agent("t4", "t1", { program: { agent: null } }), agent("t5", "t1", { state: "exited" }), agent("t1", "t9"), agent("t6", null), agent("m/t2", "m/t1"), agent("t7", "t1", { labels: { "herdr.space": "s2" } })), []);
// Started by a subagent; and parents that lead nowhere or in a circle.
assert.deepEqual(own(agent("t2", "t1", { die_with_parent: true }), agent("t3", "t2")), [["t3:1", "s1"]]);
assert.deepEqual(own(agent("t2", "t8"), agent("t3", "t4"), agent("t4", "t3")), []);
console.log("ok");
