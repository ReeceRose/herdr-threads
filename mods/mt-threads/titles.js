// Which threads to rename. A name given to the conversation with /rename goes on
// its thread once, whatever the thread was called: rename the thread afterwards
// and yours stays, until the next /rename. One already there when a thread with
// a name of yours is first seen may be the older of the two: yours stays. Any other title only replaces a name
// the thread was given automatically (`auto`, see autoNamed in ui.js).
// Plain functions: tests/test_titles.mjs.

/** [{ id, name, given }]. titles: terminal -> its conversation's title;
 *  renamed: the terminals whose title came from /rename; applied: thread -> the
 *  last such title seen on it, "" for none yet. `given` is what to remember
 *  there, if anything; without a `name` the thread keeps its own. */
export function renames(tabs, panes, { titles, renamed }, auto, applied, nameOf) {
  const out = [];
  for (const c of tabs) {
    const at = panes.find((p) => p.tab === c.id && titles[p.terminal]);
    const title = at && titles[at.terminal];
    const name = title && nameOf(title);
    if (!name) continue;
    const mine = c.named && !Object.hasOwn(auto, c.name);
    const before = applied[c.id];
    if (renamed.includes(at.terminal)) {
      if (before === undefined && mine) out.push({ id: c.id, given: title });
      else if (before !== title) out.push({ id: c.id, name, given: title });
      else if (c.named && !mine && name !== c.name) out.push({ id: c.id, name });
      continue;
    }
    const seen = before === undefined ? { given: "" } : {};
    if (c.named && !mine && name !== c.name) out.push({ id: c.id, name, ...seen });
    else if (before === undefined) out.push({ id: c.id, ...seen });
  }
  return out;
}
