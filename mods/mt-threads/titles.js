// Which threads to rename: those still wearing a name they were given
// automatically (`auto`, see autoNamed in ui.js) whose conversation is now
// called something else. One you named yourself is left alone.
// Plain functions: tests/test_titles.mjs.

/** [{ id, name }]. titles: terminal -> its conversation's title. */
export function renames(tabs, panes, titles, auto, nameOf) {
  const out = [];
  for (const c of tabs) {
    if (!c.named || !Object.hasOwn(auto, c.name)) continue;
    const at = panes.find((p) => p.tab === c.id && titles[p.terminal]);
    const name = at && nameOf(titles[at.terminal]);
    if (name && name !== c.name) out.push({ id: c.id, name });
  }
  return out;
}
