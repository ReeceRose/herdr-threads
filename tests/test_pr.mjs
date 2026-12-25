import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/mt-threads/pr.js", import.meta.url), "utf8");
const { check, checks, read, signal, details, ask, learn, pending, pause } = await import(`data:text/javascript,${encodeURIComponent(src)}`);

const run = (name, status, conclusion, startedAt = "2026-12-24T04:00:00Z") => ({ __typename: "CheckRun", name, workflowName: "CI", status, conclusion, startedAt, detailsUrl: `https://x/${name}` });
const context = (name, state) => ({ __typename: "StatusContext", context: name, state, startedAt: "2026-12-24T04:00:00Z", targetUrl: "https://ci/1" });
// As gh 2.108 answers for a pull request that can be merged, in a repo without rules.
const raw = (x = {}) => ({ number: 5, url: "https://github.com/a/b/pull/5", state: "OPEN", title: "T", isDraft: false, baseRefName: "main", headRefOid: "abc", mergedAt: null, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: "", statusCheckRollup: [], ...x });
const see = (x) => signal(read(raw(x)));
const say = (x) => details(read(raw(x))).map((d) => d.text);

const states = { FAILURE: "failing", TIMED_OUT: "failing", STARTUP_FAILURE: "failing", SUCCESS: "passed", NEUTRAL: "passed", SKIPPED: "passed", ACTION_REQUIRED: "waiting", CANCELLED: "cancelled", STALE: "cancelled" };
for (const [conclusion, state] of Object.entries(states)) assert.equal(check(run("a", "COMPLETED", conclusion)).state, state, conclusion);
for (const status of ["QUEUED", "IN_PROGRESS", "WAITING", "PENDING", "REQUESTED"]) assert.equal(check(run("a", status, "")).state, "running", status);
assert.deepEqual(["PENDING", "EXPECTED", "FAILURE", "ERROR", "SUCCESS"].map((s) => check(context("c", s)).state), ["running", "running", "failing", "failing", "passed"]);
assert.equal(check(run("test", "COMPLETED", "SUCCESS")).name, "CI / test");

// A rerun takes the place of the run before it, also while it is queued.
assert.deepEqual(checks([run("a", "COMPLETED", "SUCCESS", "2026-12-24T05:00:00Z"), run("a", "COMPLETED", "FAILURE")]).map((c) => c.state), ["passed"]);
assert.deepEqual(checks([run("a", "QUEUED", "", "0001-01-01T00:00:00Z"), run("a", "COMPLETED", "FAILURE")]).map((c) => c.state), ["running"]);
assert.deepEqual(checks(null), []);

const failing = [run("a", "COMPLETED", "FAILURE"), run("b", "IN_PROGRESS", "")];
assert.equal(see(), "ready"); // no checks and no review rules
assert.equal(see({ statusCheckRollup: failing, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY", reviewDecision: "CHANGES_REQUESTED" }), "conflicts");
assert.equal(see({ statusCheckRollup: failing, mergeStateStatus: "BLOCKED", reviewDecision: "CHANGES_REQUESTED" }), "failing");
assert.equal(see({ statusCheckRollup: [failing[1]], mergeStateStatus: "BLOCKED", reviewDecision: "CHANGES_REQUESTED" }), "changes");
assert.equal(see({ statusCheckRollup: [failing[1]], mergeStateStatus: "UNSTABLE" }), "running");
assert.equal(see({ mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" }), null);
assert.equal(see({ mergeStateStatus: "UNKNOWN", mergeable: "UNKNOWN" }), null); // never a guess
assert.equal(see({ isDraft: true }), null);
assert.equal(see({ mergeStateStatus: "BEHIND" }), null);
assert.equal(see({ state: "MERGED", statusCheckRollup: failing }), null);
assert.equal(see({ state: "CLOSED", mergeStateStatus: "DIRTY" }), null);
assert.equal(signal(null), null);

assert.deepEqual(say({ statusCheckRollup: failing, reviewDecision: "CHANGES_REQUESTED", mergeStateStatus: "BLOCKED" }), ["1 check failing", "Changes requested", "1 check still running"]);
assert.deepEqual(say({ state: "MERGED" }), ["Merged"]);
assert.deepEqual(say({ mergeStateStatus: "BLOCKED" }), ["Open. The repo's rules don't allow merging yet"]);
assert.deepEqual(say({ mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }), ["GitHub is still working out if it can be merged"]);
// Only what every gh and token can tell.
assert.equal(signal(read({ number: 1, state: "OPEN", url: "u" })), null);
assert.deepEqual(details(read({ number: 1, state: "OPEN", url: "u" })).map((d) => d.text), ["Open"]);

const at = { cwd: "/r", on: null };
async function asked(...answers) {
  const calls = [];
  const exec = async (c, args, options) => {
    calls.push([c, ...args]);
    assert.equal(options, options && Object.assign(options, at));
    if (c === "git") return { code: 0, stdout: "topic\n", stderr: "" };
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return typeof a === "string" ? { code: 1, stdout: "", stderr: a } : { code: 0, stdout: JSON.stringify(a), stderr: "" };
  };
  return [await ask(exec, "topic", { ...at }), calls.filter(([c]) => c === "gh").length];
}
assert.equal((await asked(raw()))[0].pr.number, 5);
for (const none of ['no pull requests found for branch "topic"', "no git remotes found"]) assert.deepEqual(await asked(none), [{ pr: null }, 1]);
for (const bad of ["HTTP 401: Bad credentials", "To get started with GitHub CLI, please run:  gh auth login", new Error("not installed")]) assert.deepEqual(await asked(bad), [{ failed: true }, 1]);
for (const limited of ['Unknown JSON field: "mergeStateStatus"', "GraphQL: Resource not accessible by personal access token"]) assert.equal((await asked(limited, { number: 5, state: "OPEN", url: "u" }))[0].pr.number, 5);
assert.deepEqual(await ask(async () => ({ code: 0, stdout: "other\n", stderr: "" }), "topic", at), { failed: true }); // checked out something else since

const min = 60e3;
const now = Date.parse("2026-12-24T04:01:00Z");
const known = (x, was) => learn(was, { pr: read(raw(x)) }, now);
assert.equal(pause(known()), 3 * min);
assert.equal(pause(known({ statusCheckRollup: [failing[1]] })), min / 2);
assert.equal(pause(known({ statusCheckRollup: [failing[1]] }), 10), 100e3); // many pending share the rate
assert.equal(pause(known({ statusCheckRollup: [failing[1]] }), 99), 3 * min);
assert.equal(pause(known({ statusCheckRollup: [run("cla", "QUEUED", "", "2026-12-23T04:00:00Z")] })), 3 * min); // never going to finish
assert.equal(pause(known({ state: "MERGED" })), 15 * min);
assert.equal(pause(learn(null, { pr: null }, now)), 3 * min);
let k = null;
for (let i = 0; i < 8; i++) {
  k = known({ mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }, k);
  assert.equal(pending(k), i < 5, String(i)); // not forever
}
k = known();
for (const wait of [3, 6, 12, 24, 24]) {
  k = learn(k, { failed: true }, now);
  assert.equal(pause(k), wait * min);
  assert.equal(k.pr.number, 5); // the last answer stays
}
assert.equal(learn(k, { pr: null }, now).fails, 0);
console.log("ok");
