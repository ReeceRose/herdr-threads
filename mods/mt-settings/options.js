// The layout's options, as this panel groups them and as settings.json keeps them.

// Sections and their options, in order. An option of the layout named in none
// goes to REST, so a new one shows up here by itself.
const SECTIONS = [
  ["Threads", ["settled", "working", "pinned", "compact", "follow_subagents", "ask_worktree"]],
  ["Search and New thread", ["search_preview", "new_triggers", "new_similar", "new_memory"]],
  ["Look", ["corners", "motion", "band"]],
  ["Pull requests and diffs", ["pr_status", "pr_merged", "diff_notes"]],
];
const REST = "Look";

/** [title, [[key, option]]] of a layout's declared options; empty sections are left out. */
export function sections(options) {
  const all = Object.entries(options ?? {}).filter(([, o]) => o.kind === "switch" || o.kind === "choice");
  const named = new Set(SECTIONS.flatMap(([, keys]) => keys));
  return SECTIONS.map(([title, keys]) => [
    title,
    [
      ...keys.flatMap((key) => all.filter(([k]) => k === key)),
      ...(title === REST ? all.filter(([k]) => !named.has(k)) : []),
    ],
  ]).filter(([, rows]) => rows.length);
}

const COLORS = 3; // the room the color presets take under the right column, in options

/** The sections in two columns, each in the one with less in it so far. */
export function columns(sections) {
  const out = [[], []];
  const size = (column) => column.reduce((n, [, rows]) => n + rows.length, column === out[1] ? COLORS : 0);
  for (const s of sections) out[size(out[1]) < size(out[0]) ? 1 : 0].push(s);
  return out.filter((c) => c.length);
}

/** settings.json's text with one option of a layout set. Throws rather than lose what it can't read. */
export function withOption(text, layout, key, value) {
  const map = (x, path) => {
    if (x !== undefined && (!x || typeof x !== "object" || Array.isArray(x))) throw new Error(`${path} must be an object`);
    return x;
  };
  const all = map(JSON.parse(text?.trim() ? text : "{}"), "settings.json");
  const layouts = map(all.layouts, "layouts");
  const mine = map(layouts?.[layout], `layouts.${layout}`);
  return `${JSON.stringify({ ...all, layouts: { ...layouts, [layout]: { ...mine, [key]: value } } }, null, 2)}\n`;
}
