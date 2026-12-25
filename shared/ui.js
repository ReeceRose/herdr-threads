// The look every mod here shares. install.py copies this file into each mod
// (a mod can only import from its own folder), so edit it in shared/.
//
// Colors are the theme's: whatever is picked in Settings > Look, or made in
// Colours (mt-colors). The layout's own options there (layouts/my-threads.json)
// add corners and density; in another layout those are the defaults.
//
// Call paint() first in render(): it reads the look, and C and R follow.

import { theme, layoutOptions, spaces, panes, shared, setShared, exec } from "herdr";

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
    solid: t.solid,
    onSolid: t.solid_foreground,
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

/** Whether a switch of this layout is on. In a layout without it, it is. */
export const enabled = (key) => layoutOptions()?.[key] !== false;

/** What a thread is called. Herdr calls one nobody named by its number: say
 *  what runs in it instead, or that it's a plain terminal. */
export function threadName(c, program) {
  if (!c) return "";
  if (c.named || !/^\d+$/.test(c.name)) return c.name;
  return program && !program.shell ? program.name : `Terminal ${c.name}`;
}

/** Whether a tab besides `tab` is in one of these folders on that machine, by
 *  its space's folder or a terminal's. */
export function inUse(folders, machine, tab) {
  const inside = (dir) => folders.some((f) => f && (dir === f || dir?.startsWith(`${f}/`)));
  const all = panes();
  return spaces()
    .filter((s) => (s.machine ?? null) === (machine ?? null))
    .some((s) => s.tabs.some((c) => c.id !== tab && (inside(s.folder) || all.some((p) => p.tab === c.id && inside(p.cwd)))));
}

/** Whether a folder is no longer there. Not when that can't be told: its
 *  machine may be away. */
export async function gone(folder, machine) {
  const r = await exec("test", ["-d", folder], { on: machine, timeout: 10e3 }).catch(() => null);
  return r?.code === 1;
}

/** Drops a thread's pin and snooze, as it is settled or closed. */
export function forget(id) {
  const pins = shared("mt.pins") ?? [];
  if (pins.includes(id)) setShared("mt.pins", pins.filter((p) => p !== id));
  const { [id]: snoozed, ...rest } = shared("mt.snoozed") ?? {};
  if (snoozed) setShared("mt.snoozed", rest);
}

const MAX_NAME = 48;
// The first line with something in it, cut at a word.
export function nameOf(text) {
  const line = (text.split("\n").find((l) => l.trim()) ?? "").trim().replace(/\s+/g, " ");
  if (line.length <= MAX_NAME) return line;
  const cut = line.slice(0, MAX_NAME - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : undefined)}…`;
}

/** Remembers a name a thread was given automatically, in shared "mt.auto"
 *  (name -> when): the sidebar renames those as their conversation's title
 *  changes. Call it before naming the tab. Names no tab has are dropped after
 *  an hour, since a new tab takes a moment to appear. */
export function autoNamed(name) {
  const used = new Set(spaces().flatMap((s) => s.tabs.map((c) => c.name)));
  const kept = Object.entries(shared("mt.auto") ?? {}).filter(([n, at]) => used.has(n) || Date.now() - at < 3600e3);
  setShared("mt.auto", { ...Object.fromEntries(kept), [name]: Date.now() });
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
