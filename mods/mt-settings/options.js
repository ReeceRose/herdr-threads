// The layout's options, as this panel groups them and as settings.json keeps them.

// Sections and their options, in order. An option of the layout named in none
// goes to the last one, so a new one shows up here by itself.
const SECTIONS = [
  ["Threads", ["settled", "working", "compact"]],
  ["Look", ["corners", "motion", "band"]],
];

/** [title, [[key, option]]] of a layout's declared options; empty sections are left out. */
export function sections(options) {
  const all = Object.entries(options ?? {}).filter(([, o]) => o.kind === "switch" || o.kind === "choice");
  const named = new Set(SECTIONS.flatMap(([, keys]) => keys));
  return SECTIONS.map(([title, keys], i) => [
    title,
    [
      ...keys.flatMap((key) => all.filter(([k]) => k === key)),
      ...(i === SECTIONS.length - 1 ? all.filter(([k]) => !named.has(k)) : []),
    ],
  ]).filter(([, rows]) => rows.length);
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
