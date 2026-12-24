import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { helperState } = await import(`data:text/javascript,${encodeURIComponent(readFileSync(new URL("../mods/mt-threads/helpers.js", import.meta.url), "utf8"))}`);
assert.deepEqual(["blocked", "error", "done", "idle", "working", null, undefined].map(helperState), ["blocked", "blocked", "done", "done", "working", "working", "working"]);
console.log("ok");
