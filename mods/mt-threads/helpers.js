// Plain functions: tests/test_helpers.mjs.

/** A helper terminal's status as the sidebar shows it. One whose program
 *  reports none (a plain command) is at work for as long as it lives. */
export function helperState(status) {
  if (status === "blocked" || status === "error") return "blocked";
  return status === "done" || status === "idle" ? "done" : "working";
}

/** The agents that are threads of their own though another agent started them,
 *  with `hc run --outlive-parent`: neither ends with the other. Each comes with
 *  the space of the thread it was started from, by way of helpers without a
 *  pane. `tabs` is terminal -> space, for those with a pane. Only on this
 *  computer: another machine's have a "/" in their address. */
export function ownThreads(terminals, tabs) {
  const by = new Map(terminals.map((x) => [x.address, x]));
  const out = [];
  for (const x of terminals) {
    if (x.state !== "live" || x.die_with_parent !== false || !x.parent || !x.program?.agent) continue;
    if (tabs.has(x.address) || x.address.includes("/") || x.labels?.["herdr.space"]) continue;
    const seen = new Set();
    let at = x.parent;
    while (at && !tabs.has(at) && !seen.has(at)) {
      seen.add(at);
      at = by.get(at)?.parent;
    }
    if (tabs.has(at) && !at.includes("/")) out.push({ address: x.address, key: `${x.address}:${x.created_ms}`, space: tabs.get(at) });
  }
  return out;
}
