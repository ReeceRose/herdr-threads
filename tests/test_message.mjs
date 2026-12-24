import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/mt-new/message.js", import.meta.url), "utf8");
const { trigger, compose, saved } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
const kind = (before, after, at = after.length) => trigger(before, after, at)?.kind ?? null;
assert.equal(kind("", "@"), "thread");
assert.equal(kind("see ", "see #"), "item");
assert.equal(kind("a b", "a @b", 3), "thread");
assert.equal(kind("me", "me@"), null); // an address
assert.equal(kind("", "/"), "prompt");
assert.equal(kind("cd ", "cd /"), null); // a path
assert.equal(kind("@x", "@"), null); // deleting
assert.equal(kind("", "see #"), null); // a paste
assert.equal(kind("", ""), null);
assert.equal(compose("do it", null, []), "do it");
const issue = { number: 4, title: "Broken", url: "https://x/4", body: "one\ntwo" };
assert.equal(compose("fix", issue, []), "fix\n\nThis is about GitHub issue #4 Broken\nhttps://x/4\nIts description, quoted from GitHub:\n> one\n> two");
assert.equal(compose("", { ...issue, pull: true, body: "" }, []), "Look at GitHub pull request #4 Broken\nhttps://x/4");
assert.ok(compose("", { ...issue, body: "y".repeat(9000) }, []).length < 6500);
assert.equal(compose("go", null, [{ title: "Old", path: "/a.md" }]), "go\n\nFor context, read this earlier conversation first:\n- /a.md (Old)");
assert.deepEqual(saved([{ name: "a", text: "1" }, { name: "b", text: "2" }], { name: "a", text: "3" }), [{ name: "b", text: "2" }, { name: "a", text: "3" }]);
console.log("ok");
