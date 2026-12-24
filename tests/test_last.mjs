import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/mt-threads/last.js", import.meta.url), "utf8");
const { remember, quits, cutOff, line } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
const day = 86400e3;
const now = 100 * day;
const s = { agent: "claude", id: "a", cwd: "/x", at: now - 5 };
const kept = { ...s, pid: 7 };

const last = remember({}, { t1: s }, { t1: 7 }, now);
assert.deepEqual(last, { t1: kept });
assert.equal(remember(last, { t1: s }, { t1: 7 }, now), last); // the same: nothing to write
assert.equal(remember(last, {}, { t1: 8 }, now), last); // after a reboot: what ran there stays
assert.equal(remember(last, {}, {}, now), last); // the list is empty right after a start
assert.deepEqual(remember(last, {}, {}, now + 31 * day), {}); // gone and old
assert.equal(remember(last, {}, { t1: 8 }, now + 31 * day), last); // old, but still there
assert.deepEqual(remember({}, { t1: s }, {}, now), {}); // not listed yet
assert.equal(remember(last, { t1: { ...s, at: null } }, { t1: 7 }, now).t1.at, s.at);
assert.equal(remember(last, { t1: { ...s, id: "b" } }, { t1: 7 }, now).t1.id, "b"); // /clear

const pane = (terminal, shell) => ({ terminal, program: { shell } });
const cut = (...a) => [...cutOff(...a)];
assert.deepEqual(cut(last, [pane("t1", true)], { t1: 8 }), ["t1"]);
assert.deepEqual(cut(last, [pane("t1", true)], { t1: 7 }), []); // you quit it yourself
assert.deepEqual(cut(last, [pane("t1", false)], { t1: 7 }), []); // running
assert.deepEqual(cut(last, [pane("t1", false)], { t1: 8 }), []); // resumed, not remembered yet
assert.deepEqual(cut(last, [pane("t2", true), { terminal: null }], { t2: 8 }), []); // a plain terminal
const two = { t1: kept, t2: { ...kept, pid: 9 } };
assert.deepEqual(cut(two, [pane("t1", true), pane("t2", false)], { t1: 8, t2: 9 }), []); // resumed in t2

const since = {};
const own = [pane("t1", true)];
assert.equal(quits(last, own, { t1: 7 }, since, now), last); // maybe shutting down
assert.equal(quits(last, [pane("t1", false)], { t1: 7 }, since, now + 5e3), last); // it was only starting
assert.equal(quits(last, own, { t1: 7 }, since, now + 11e3), last);
const left = quits(last, own, { t1: 7 }, since, now + 21e3);
assert.deepEqual(left, { t1: { ...kept, pid: null } }); // its time stays
assert.deepEqual(cut(left, own, { t1: 8 }), []); // so a reboot after that cuts nothing off
assert.equal(quits(left, own, { t1: 7 }, since, now + 60e3), left);
assert.equal(quits(last, own, { t1: 8 }, {}, now), last); // cut off, not quit
assert.equal(remember(left, { t1: s }, { t1: 7 }, now).t1.pid, 7); // started again

assert.equal(line(["claude", "--resume", "a-1"], "/x", "/x"), "claude --resume a-1");
assert.equal(line(["claude", "--resume", "a"], "/it's here", "/x"), `cd '/it'\\''s here' && claude --resume a`);
assert.equal(line(["claude"], null, "/x"), "claude");
console.log("ok");
