import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../shared/send.js", import.meta.url), "utf8");
const { send } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
const ok = (x) => ({ code: 0, stdout: JSON.stringify(x), stderr: "" });
const bad = (code, kind, message = kind) => ({ code, stdout: "", stderr: JSON.stringify({ error: { kind, message } }) });
async function with_(state, answer) {
  const calls = [];
  const exec = async (_c, args) => {
    calls.push(args);
    const r = args[0] === "get" ? (state?.code ? state : ok({ status: state && { state } })) : answer;
    if (r instanceof Error) throw r;
    return r;
  };
  return [await send(exec, "t1", "-hi"), calls];
}
let [r, calls] = await with_("idle", ok({}));
assert.deepEqual(r, { sent: true });
assert.deepEqual(calls[1], ["send", "--if", "idle", "--json", "--", "t1", "-hi"]);
[r, calls] = await with_("done", ok({})); // --if doesn't know it
assert.deepEqual(calls[1], ["send", "--json", "--", "t1", "-hi"]);
[r, calls] = await with_(null, ok({})); // a shell would run it
assert.equal(r.sent, false);
assert.equal(calls.length, 1);
[r, calls] = await with_(bad(3, "not_found"), ok({}));
assert.equal(r.sent, false);
assert.equal(calls.length, 1);
for (const [code, kind] of [[9, "blocked"], [10, "status_mismatch"], [11, "finished"]]) {
  [r, calls] = await with_("working", bad(code, kind));
  assert.equal(r.sent, false, kind);
  assert.equal(calls.length, 2); // never by itself again
}
for (const answer of [bad(1, "timeout", "took too long"), { code: 1, stdout: "", stderr: "oops\n" }, new Error("cut off")]) {
  [r, calls] = await with_("idle", answer);
  assert.equal(r.sent, null);
  assert.ok(["took too long", "oops", "cut off"].includes(r.why));
  assert.equal(calls.length, 2);
}
console.log("ok");
