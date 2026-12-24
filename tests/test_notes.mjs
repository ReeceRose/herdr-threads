import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/mt-diff/notes.js", import.meta.url), "utf8");
const { rows, anchor, locate, place, split, notesOf, compose } = await import(`data:text/javascript,${encodeURIComponent(src)}`);

// Line numbers, from the hunks.
const diff = ["@@ -1,3 +1,3 @@", " a", "-b", "+B", " c", "@@ -10,2 +10,3 @@ fn", " j", "+k", "\\ No newline at end of file", ""];
const r = rows(diff);
assert.deepEqual(r.filter((x) => x.side).map((x) => [x.kind, x.side, x.line]), [[" ", "new", 1], ["-", "old", 2], ["+", "new", 2], [" ", "new", 3], [" ", "new", 10], ["+", "new", 11]]);
assert.equal(r.length, diff.length - 1); // what follows the last newline is no line
assert.deepEqual(rows(["@@ new file, 2 lines @@", "+x", "+y"]).map((x) => x.line), [undefined, 1, 2]);
assert.equal(rows([]).length, 0);
let a = anchor(r, 3); // +B: "b" is not in the new file, so not around it
assert.deepEqual([a.side, a.line, a.text, a.before, a.after], ["new", 2, "B", ["a"], ["c"]]);
a = anchor(r, 2);
assert.deepEqual([a.side, a.line, a.before, a.after], ["old", 2, ["a"], ["c"]]);

// Keeping a note on its line.
const L = (s) => s.split("|");
const on = (lines, line) => place({ line, text: lines[line - 1], before: [], after: [], twins: null }, lines);
const file = L("fn a() {|  one|  return null;|}||fn b() {|  two|  return null;|}");
const n = on(file, 3);
assert.deepEqual([n.line, n.twins, n.nth, n.lost], [3, 2, 0, false]);
assert.equal(place(n, file), n); // nothing changed, nothing to save
for (const prev of [file, null]) {
  assert.equal(locate(n, ["import x", ...file], prev), 4); // moved down
  assert.equal(locate(n, L("fn a() {|  one|    return null;|}||fn b() {|  two|  return null;|}"), prev), 3); // indented
  // Its line went; b's identical one is not it.
  assert.equal(locate(n, L("fn a() {|  one|}||fn b() {|  two|  return null;|}"), prev), null);
  assert.equal(locate(n, L("fn b() {|  two|  return null;|}"), prev), null);
  assert.equal(locate(on(file, 7), L("fn b() {|  two|}||fn a() {|  one|}"), prev), 2); // the only one like it, moved
  assert.equal(locate(on(file, 2), L("fn a() {|  uno|  return null;|}"), prev), null); // rewritten
  assert.equal(locate(on(file, 2), [], prev), null);
}
// Lines that all look alike keep their place in the row of them.
const list = L("[|  x,|  x,|  x,|  x,|  x,|  x,|  x,|  x,|]");
assert.equal(locate(on(list, 5), ["", ...list], list), 6);
assert.equal(locate(on(list, 5), ["", ...list]), 6);
assert.equal(locate(on(list, 5), L("[|  x,|  x,|  x,|  x,|  x,|]")), null); // some went: which?
// A bare "}" is told by what is around it.
assert.equal(locate(on(file, 4), L("fn a() {|  one|  more|  return null;|}||fn b() {|  two|  return null;|}"), file), 5);
// Lost, then back again.
const lost = place(n, L("nothing"), file);
assert.deepEqual([lost.lost, lost.line, lost.text], [true, 3, "  return null;"]);
assert.equal(place(lost, L("nothing"), L("nothing")), lost);
assert.equal(place(lost, null), lost);
assert.deepEqual([place(lost, ["", ...file], L("nothing")).line, place(lost, file).lost], [4, false]);
assert.deepEqual([split("a\n\n"), split(""), split(null), split("a")], [["a", ""], [], [], ["a"]]);

// Whose notes.
const all = [{ id: 1, tab: "A", to: "t1" }, { id: 2, tab: "A", to: "t2" }, { id: 3, tab: "B", to: "t3" }, { id: 4, tab: "A", to: null }];
const ids = (at, agents) => notesOf(all, at, agents).map((x) => x.id);
assert.deepEqual(ids({ tab: "A", to: "t1" }, ["t1", "t2", "t3"]), [1, 4]);
assert.deepEqual(ids({ tab: "A", to: "t2" }, ["t2", "t3"]), [1, 2, 4]); // t1 left; its notes stay in the thread
assert.deepEqual(ids({ tab: "A", to: null }, ["t3"]), [1, 2, 4]);
assert.deepEqual(ids({ tab: "B", to: "t3" }, ["t1", "t2", "t3"]), [3]);

// The message.
const note = (x) => ({ root: "/r", path: "a.js", side: "new", line: 1, text: "", lost: false, body: "", at: 0, ...x });
assert.equal(
  compose([note({ path: "b.js", line: 9, text: "  old();", side: "old", body: "Why?" }), note({ line: 12, text: "\tgo();", body: "One\n\nTwo\n" }), note({ line: 3, text: "", body: "x", lost: true })]),
  `Notes on the changes in /r:

1. a.js (was line 3; I can't find that line any more, it has changed or gone)
   > (an empty line)
   x

2. a.js:12
   > go();
   One

   Two

3. b.js (removed; it was line 9 in the last commit)
   > old();
   Why?`,
);
assert.ok(compose([note({}), note({ root: "/s" })]).includes("A note on the changes in /s:\n\n2. a.js:1"));
const odd = compose([note({ text: `\x1b[201~\r${"y".repeat(900)}`, body: "a\x1b[201~\rb" })]);
assert.ok(!/[\x00-\x09\x0b-\x1f]/.test(odd) && odd.length < 500);
console.log("ok");
