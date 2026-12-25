// A branch's pull request, asked of `gh`, and what matters most about it.
// Nothing here draws or keeps anything, so another mod can use it as it is.
// `exec` is Herdr's; tests/test_pr.mjs passes its own.

const BASIC = "number,state,url,headRefOid,mergedAt";
const FIELDS = `${BASIC},title,isDraft,baseRefName,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup`;

const SOON = 30e3; // while GitHub is still working something out
const EVERY = 180e3;
const RARELY = 900e3; // merged or closed: it may be reopened, or the branch used again
const MAX_FAILS = 4; // each failure doubles the wait, up to this many times
const STUCK = 3600e3; // a check that has been "running" for longer isn't worth asking about often
const UNSURE = 6; // times in a row to ask soon whether it can be merged
const SPREAD = 10e3; // with many pending, at most one question per this

const FAILED = ["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ERROR"];
const PASSED = ["SUCCESS", "NEUTRAL", "SKIPPED"];

const when = (s) => {
  const ms = Date.parse(s ?? "");
  return ms > 0 ? ms : null; // gh writes the year 1 for "not yet"
};

/** A check as { name, url, state, since }. Two kinds: a CheckRun (Actions and
 *  apps) has a status and a conclusion, a StatusContext only a state. */
export function check(c) {
  const run = c.__typename !== "StatusContext";
  const over = run ? c.status === "COMPLETED" : !["PENDING", "EXPECTED"].includes(c.state);
  const result = run ? c.conclusion : c.state;
  const state = !over ? "running" : FAILED.includes(result) ? "failing" : PASSED.includes(result) ? "passed" : result === "ACTION_REQUIRED" ? "waiting" : "cancelled";
  const name = run ? [c.workflowName, c.name].filter(Boolean).join(" / ") : c.context;
  return { name: name || "Unnamed check", url: (run ? c.detailsUrl : c.targetUrl) || "", state, since: when(c.startedAt) };
}

/** The newest run of each check, as `gh pr checks` has it: gh's JSON lists the
 *  ones a rerun replaced too. */
export function checks(rollup) {
  const newest = new Map();
  for (const c of (rollup ?? []).map(check)) {
    const at = (x) => x.since ?? (x.state === "running" ? Infinity : 0);
    const had = newest.get(c.name);
    if (!had || at(c) >= at(had)) newest.set(c.name, c);
  }
  return [...newest.values()];
}

/** gh's answer as this layout uses it. */
export function read(raw) {
  const all = checks(raw.statusCheckRollup);
  const open = raw.state === "OPEN";
  const of = (state) => all.filter((c) => c.state === state);
  const conflicts = open && (raw.mergeable === "CONFLICTING" || raw.mergeStateStatus === "DIRTY");
  return {
    number: raw.number,
    url: raw.url,
    state: raw.state,
    title: raw.title ?? "",
    draft: open && raw.isDraft === true,
    base: raw.baseRefName ?? "",
    head: raw.headRefOid ?? "",
    mergedAt: when(raw.mergedAt),
    failing: open ? of("failing").map(({ name, url }) => ({ name, url })) : [],
    running: open ? of("running").length : 0,
    since: Math.max(0, ...of("running").map((c) => c.since ?? 0)) || null,
    waiting: open ? of("waiting").length : 0,
    passed: of("passed").length,
    conflicts,
    changes: open && raw.reviewDecision === "CHANGES_REQUESTED",
    unreviewed: open && raw.reviewDecision === "REVIEW_REQUIRED",
    behind: open && raw.mergeStateStatus === "BEHIND",
    blocked: open && raw.mergeStateStatus === "BLOCKED",
    // GitHub's own verdict, with the repo's rules in it, if it has any.
    ready: open && raw.isDraft !== true && ["CLEAN", "HAS_HOOKS"].includes(raw.mergeStateStatus),
    unsure: open && !conflicts && (raw.mergeable === "UNKNOWN" || raw.mergeStateStatus === "UNKNOWN"),
  };
}

/** The one thing to show, or null. Conflicts come first: GitHub doesn't run a
 *  pull request's Actions while it has them, so its other results are old. */
export function signal(pr) {
  if (pr?.state !== "OPEN") return null;
  if (pr.conflicts) return "conflicts";
  if (pr.failing.length) return "failing";
  if (pr.changes) return "changes";
  if (pr.running) return "running";
  return pr.ready ? "ready" : null;
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Everything there is to say, most important first: [{ kind, text }]. */
export function details(pr) {
  if (pr.state === "MERGED") return [{ kind: "merged", text: "Merged" }];
  if (pr.state === "CLOSED") return [{ kind: "closed", text: "Closed without merging" }];
  const out = [];
  const say = (is, kind, text) => is && out.push({ kind, text });
  say(pr.conflicts, "conflicts", `Conflicts with ${pr.base || "its base branch"}`);
  say(pr.failing.length, "failing", `${count(pr.failing.length, "check")} failing`);
  say(pr.changes, "changes", "Changes requested");
  say(pr.running, "running", `${count(pr.running, "check")} still running`);
  say(pr.waiting, "note", `${count(pr.waiting, "check")} waiting for someone's action`);
  say(pr.ready, "ready", "Ready to merge");
  say(pr.draft, "note", "Draft");
  say(pr.unreviewed, "note", "Waiting for a review");
  say(pr.behind, "note", `Behind ${pr.base || "its base branch"}`);
  say(pr.unsure, "note", "GitHub is still working out if it can be merged");
  if (!out.length) say(true, "note", pr.blocked ? "Open. The repo's rules don't allow merging yet" : "Open");
  return out;
}

// gh's own words for "there is nothing here", which is an answer too.
const NONE = /no pull requests found|no git remotes|not a git repository|none of the git remotes/i;
// A token that may not see checks, or a gh from before one of the fields.
const LIMITED = /not accessible|unknown json field|required scopes/i;

/** Asks for the pull request of the branch checked out in `cwd`: gh follows the
 *  branch's remote, so one from a fork is told apart from another of the same
 *  name. { pr }, with pr null when there is none, or { failed: true }. */
export async function ask(exec, branch, { cwd, on }) {
  try {
    // The sidebar may be a moment behind a checkout.
    const now = await exec("git", ["branch", "--show-current"], { cwd, on });
    if (now.code !== 0 || now.stdout.trim() !== branch) return { failed: true };
    for (const fields of [FIELDS, BASIC]) {
      const r = await exec("gh", ["pr", "view", "--json", fields], { cwd, on });
      if (r.code === 0) return { pr: read(JSON.parse(r.stdout)) };
      if (NONE.test(r.stderr)) return { pr: null };
      if (!LIMITED.test(r.stderr)) break;
    }
  } catch {} // no gh, or the machine is away
  return { failed: true };
}

/** What is known of a branch, after an answer: { at, pr, fails, unsure }. A
 *  failure keeps the last answer. */
export function learn(was, answer, at) {
  if (answer.failed) return { pr: was?.pr ?? null, unsure: 0, at, fails: (was?.fails ?? 0) + 1 };
  return { pr: answer.pr, at, fails: 0, unsure: answer.pr?.unsure ? (was?.unsure ?? 0) + 1 : 0 };
}

/** Whether an answer will change by itself soon. */
export const pending = ({ pr, fails, unsure, at }) =>
  !fails && pr?.state === "OPEN" && ((pr.running > 0 && at - (pr.since ?? at) < STUCK) || (unsure > 0 && unsure < UNSURE));

/** How long to leave a branch alone. `others`: how many are pending in all. */
export function pause(known, others = 1) {
  if (known.fails) return EVERY * 2 ** (Math.min(known.fails, MAX_FAILS) - 1);
  if (known.pr && known.pr.state !== "OPEN") return RARELY;
  return pending(known) ? Math.min(EVERY, Math.max(SOON, SPREAD * others)) : EVERY;
}
