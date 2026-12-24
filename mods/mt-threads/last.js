// What ran in each terminal and when it was last active, kept so a reboot
// doesn't lose it: Herdr brings a lost terminal back as a shell, with the same
// address but another process. Plain functions: tests/test_last.mjs.
//
// last: terminal -> { agent, id, cwd, at, pid }. `at` is the conversation's
// last message, `pid` the terminal's first process while the agent ran, or
// null once you quit the agent yourself.

const FORGET = 30 * 86400e3; // a terminal that is gone, after this
const QUIT = 10e3; // an agent's own shell without it for this long; shutting down is quicker

/** `last` with the sessions open now ({ terminal: { agent, id, cwd, at } }).
 *  The same object if nothing changed. pids: terminal -> its first process. */
export function remember(last, sessions, pids, now) {
  const next = {};
  for (const [t, was] of Object.entries(last)) if (t in pids || now - (was.at ?? 0) < FORGET) next[t] = was;
  for (const [t, s] of Object.entries(sessions ?? {})) {
    if (!pids[t]) continue; // ended since, or not listed yet
    next[t] = { agent: s.agent, id: s.id, cwd: s.cwd ?? null, at: s.at ?? last[t]?.at ?? null, pid: pids[t] };
  }
  return JSON.stringify(next) === JSON.stringify(last) ? last : next;
}

/** `last` with the agents you quit marked so: their own shell has been back for
 *  a while. `since` (terminal -> when that was first seen) is kept up to date. */
export function quits(last, panes, pids, since, now) {
  let next = last;
  for (const p of panes) {
    const was = p.terminal && last[p.terminal];
    if (!was) continue;
    if (!p.program?.shell || !was.pid || was.pid !== pids[p.terminal]) delete since[p.terminal];
    else if (now - (since[p.terminal] ??= now) >= QUIT) next = { ...next, [p.terminal]: { ...was, pid: null } };
  }
  return next;
}

/** The terminals whose agent was cut off: a shell is there now, and not the one
 *  the agent ran in (that one is left when you quit it yourself). A conversation
 *  that is open somewhere else already is not cut off. */
export function cutOff(last, panes, pids) {
  const here = panes.filter((p) => p.terminal && last[p.terminal]?.pid && pids[p.terminal]);
  const same = (p) => last[p.terminal].pid === pids[p.terminal];
  const key = (p) => `${last[p.terminal].agent}:${last[p.terminal].id}`;
  const running = new Set(here.filter((p) => same(p) && !p.program?.shell).map(key));
  return new Set(here.filter((p) => !same(p) && p.program?.shell && !running.has(key(p))).map((p) => p.terminal));
}

const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** The line to type in a shell that is in `cwd`: agents look for a
 *  conversation in the folder it started in. */
export function line(argv, folder, cwd) {
  const start = argv.map(quote).join(" ");
  return folder && folder !== cwd ? `cd ${quote(folder)} && ${start}` : start;
}
