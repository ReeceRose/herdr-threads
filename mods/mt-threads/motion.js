// What changed since the last render, so a row can animate it. Plain
// functions: tests/test_motion.mjs.

const CALLS = ["done", "blocked"]; // the statuses worth a glance

/** Rows ({ id, status, place }) against `seen` (id -> row): id -> { moved, wash }.
 *  A row seen for the first time is not a change, so nothing plays at startup. */
export function changes(seen, rows) {
  const out = {};
  for (const r of rows) {
    const was = seen[r.id];
    if (!was) continue;
    const moved = was.place !== r.place;
    const wash = was.status !== r.status && CALLS.includes(r.status);
    if (moved || wash) out[r.id] = { moved, wash };
  }
  return out;
}
