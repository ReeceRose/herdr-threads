import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/mt-threads/titles.js", import.meta.url), "utf8");
const { renames } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
const auto = { "first line": 1 };
const go = (tab, titles, panes = [{ tab: "a", terminal: "t1" }], renamed = [], applied = { a: "" }) => renames([{ id: "a", named: true, name: "first line", ...tab }], panes, { titles, renamed }, auto, applied, (s) => s.trim());
assert.deepEqual(go({}, { t1: " New topic " }), [{ id: "a", name: "New topic" }]);
assert.deepEqual(go({}, { t1: "first line" }), []); // already right
assert.deepEqual(go({ name: "mine" }, { t1: "New topic" }), []); // named by hand
assert.deepEqual(go({ name: "constructor" }, { t1: "New topic" }), []);
assert.deepEqual(go({ name: "2", named: false }, { t1: "New topic" }), []);
assert.deepEqual(go({}, {}), []); // nothing said yet: the name stays
assert.deepEqual(go({}, { t2: "Other" }, [{ tab: "a", terminal: null }, { tab: "b", terminal: "t2" }]), []);
assert.deepEqual(go({}, { t2: "Agent" }, [{ tab: "a", terminal: "t1" }, { tab: "a", terminal: "t2" }]), [{ id: "a", name: "Agent" }]); // a shell beside it
const t1 = [{ tab: "a", terminal: "t1" }];
const given = [{ id: "a", name: "given", given: "given" }];
assert.deepEqual(go({ name: "mine" }, { t1: "given" }, t1, ["t1"]), given); // /rename beats a name of yours
assert.deepEqual(go({ name: "2", named: false }, { t1: "given" }, t1, ["t1"]), given);
assert.deepEqual(go({ name: "mine" }, { t1: "given" }, t1, ["t1"], { a: "given" }), []); // but only once
assert.deepEqual(go({ name: "mine" }, { t1: "given" }, t1, ["t1"], { a: "before" }), given); // renamed again
// First seen: a name of yours may be newer than the /rename, so it stays.
assert.deepEqual(go({ name: "mine" }, { t1: "given" }, t1, ["t1"], {}), [{ id: "a", given: "given" }]);
assert.deepEqual(go({}, { t1: "given" }, t1, ["t1"], {}), given);
assert.deepEqual(go({ name: "mine" }, { t1: "New topic" }, t1, [], {}), [{ id: "a", given: "" }]); // so a later /rename counts
assert.deepEqual(go({}, { t1: "New topic" }, t1, [], {}), [{ id: "a", name: "New topic", given: "" }]);
console.log("ok");
