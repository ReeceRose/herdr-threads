// Plain functions: tests/test_helpers.mjs.

/** A helper terminal's status as the sidebar shows it. One whose program
 *  reports none (a plain command) is at work for as long as it lives. */
export function helperState(status) {
  if (status === "blocked" || status === "error") return "blocked";
  return status === "done" || status === "idle" ? "done" : "working";
}
