import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../mods/mt-threads/motion.js", import.meta.url), "utf8");
const { changes } = await import(`data:text/javascript,${encodeURIComponent(source)}`);

const row = (status, place) => ({ id: "a", status, place });
const from = (was, now) => changes({ a: was }, [now]).a;
assert.deepEqual(changes({}, [row("done", "active")]), {}); // first sight
assert.equal(from(row("working", "working"), row("working", "working")), undefined);
assert.deepEqual(from(row("working", "working"), row("done", "active")), { moved: true, wash: true });
assert.deepEqual(from(row("working", "pinned"), row("done", "pinned")), { moved: false, wash: true });
assert.deepEqual(from(row("idle", "active"), row("working", "working")), { moved: true, wash: false });
assert.equal(from(row("done", "active"), row("idle", "active")), undefined); // you looked at it
console.log("ok");
