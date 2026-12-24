// The look every mod here shares. install.py copies this file into each mod
// (a mod can only import from its own folder), so edit it in shared/.
//
// Colors are the theme's: whatever is picked in Settings > Look, or made in
// Colors (mt-colors). The layout's own options there (layouts/my-threads.json)
// add corners and density; in another layout those are the defaults.
//
// Call paint() first in render(): it reads the look, and C and R follow.

import { theme, layoutOptions, spaces, shared, setShared } from "herdr";

const CORNERS = { round: 1, subtle: 0.5, square: 0 };
const alpha = (color, aa) => color.slice(0, 7) + aa;

export let C = {};
export let compact = false;
let corners = 1;

/** A corner radius, as the person likes them. */
export const R = (px) => Math.round(px * corners);

/** Reads the look. Returns the theme. */
export function paint() {
  const o = layoutOptions() ?? {};
  corners = CORNERS[o.corners] ?? 1;
  compact = o.compact === true;
  const t = theme();
  C = {
    bg: t.surface,
    field: t.background,
    row: t.raised,
    rowOn: t.selected,
    chip: t.raised,
    hover: t.hover,
    line: t.border,
    text: t.foreground,
    muted: t.muted,
    dim: t.dim,
    accent: t.accent,
    on: alpha(t.accent, "2e"),
    working: t.working,
    blocked: t.blocked,
    done: t.done,
    blockedBg: alpha(t.blocked, "38"),
    doneBg: alpha(t.done, "38"),
    add: t.ansi2,
    del: t.ansi1,
    mod: t.ansi3,
    merged: t.ansi5,
    addBg: alpha(t.ansi2, "24"),
    delBg: alpha(t.ansi1, "24"),
  };
  return t;
}

/** What a thread is called. Herdr calls one nobody named by its number: say
 *  what runs in it instead, or that it's a plain terminal. */
export function threadName(c, program) {
  if (!c) return "";
  if (c.named || !/^\d+$/.test(c.name)) return c.name;
  return program && !program.shell ? program.name : `Terminal ${c.name}`;
}

// Space colors, kept by space id in shared "space.colors": a theme
// color name ("ansi6") or a picked #rrggbb. A space seen without one gets
// the theme color fewest spaces use, once; Herdr's mods do the same in the
// same order, so they agree, and adding or renaming spaces moves nothing.
const PROJECT_COLORS = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
function spaceColors() {
  const ids = new Set(spaces().map((p) => p.id));
  const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
  let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
  for (const p of spaces()) {
    if (kept[p.id] || p.name === "~") continue;
    const uses = (c) => Object.values(kept).filter((v) => v === c).length;
    kept[p.id] = PROJECT_COLORS.reduce((best, c) => (uses(c) < uses(best) ? c : best));
    changed = true;
  }
  if (changed) setShared("space.colors", kept);
  return kept;
}
export function spaceColor(t, p) {
  if (p.name === "~") return t.dim;
  const c = spaceColors()[p.id] ?? PROJECT_COLORS[0];
  return c.startsWith("#") ? c : t[c];
}
