import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/mt-threads/titles.js", import.meta.url), "utf8");
const { renames } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
const auto = { "first line": 1 };
const go = (tab, titles, panes = [{ tab: "a", terminal: "t1" }]) => renames([{ id: "a", named: true, name: "first line", ...tab }], panes, titles, auto, (s) => s.trim());
assert.deepEqual(go({}, { t1: " New topic " }), [{ id: "a", name: "New topic" }]);
assert.deepEqual(go({}, { t1: "first line" }), []); // already right
assert.deepEqual(go({ name: "mine" }, { t1: "New topic" }), []); // named by hand
assert.deepEqual(go({ name: "constructor" }, { t1: "New topic" }), []);
assert.deepEqual(go({ name: "2", named: false }, { t1: "New topic" }), []);
assert.deepEqual(go({}, {}), []); // nothing said yet: the name stays
assert.deepEqual(go({}, { t2: "Other" }, [{ tab: "a", terminal: null }, { tab: "b", terminal: "t2" }]), []);
assert.deepEqual(go({}, { t2: "Agent" }, [{ tab: "a", terminal: "t1" }, { tab: "a", terminal: "t2" }]), [{ id: "a", name: "Agent" }]); // a shell beside it
console.log("ok");
