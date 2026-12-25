// The details panel's "Pull request" button: node tests/test_pull.mjs
import assert from "node:assert/strict";
import { pullRequest } from "../mods/mt-details/pull.js";

const URL = "https://github.com/o/r/pull/27";
const at = { cwd: "/w", on: "box" };
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const bad = (stderr) => ({ code: 1, stdout: "", stderr });
const LONG = bad("cannot open in browser: maximum URL length exceeded\n");
const NONE = bad('no pull requests found for branch "x"\n');

async function press(...answers) {
  const asked = [], visited = [];
  const note = await pullRequest(async (cmd, args, where) => {
    assert.equal(cmd, "gh");
    assert.deepEqual(where, at);
    asked.push(args.slice(0, 2).join(" ") + (args.includes("--fill") ? " filled" : ""));
    return answers.shift();
  }, (url) => visited.push(url), at);
  assert.equal(answers.length, 0);
  return { note, asked, visited };
}
const view = (state) => ok(JSON.stringify({ state, url: URL }));

// An open one is opened, and nothing is created.
assert.deepEqual(await press(view("OPEN")), { note: "", asked: ["pr view"], visited: [URL] });
// None, or an old one: create.
for (const seen of [NONE, view("MERGED"), view("CLOSED")])
  assert.deepEqual(await press(seen, ok()), { note: "", asked: ["pr view", "pr create filled"], visited: [] });
// Too many commits for a link: without them.
assert.deepEqual(await press(NONE, LONG, ok()), { note: "", asked: ["pr view", "pr create filled", "pr create"], visited: [] });
// Not knowing whether there is one is no reason to create another.
assert.deepEqual(await press(bad("x\nerror connecting to api.github.com\n")), { note: "error connecting to api.github.com", asked: ["pr view"], visited: [] });
assert.equal((await press(NONE, bad("must push first\n"))).note, "must push first");
console.log("ok");
