// The layout's own colors, in themes/my-threads.json: a normal Herdr theme, so
// terminals and Herdr's own screens change too. Threads settings puts presets
// there and Colours what you mix. The shades between (borders, hovers, dialogs)
// are Herdr's, worked out from background and text.
// install.py copies this file into each mod, as it does ui.js.

import { readFile, writeFile } from "fs/promises";
import { theme, settings, run, appHome } from "herdr";
import { mix, readable } from "./color.js";
import { PRESETS } from "./presets.js";

const NAME = "my-threads";
const PATH = () => `${appHome()}/themes/${NAME}.json`;
const NAMED = ["accent", "surface", "working", "blocked", "done"];

/** The colors that show, whatever theme they are of. */
export function shownColors() {
  const t = theme();
  return {
    ...Object.fromEntries(["background", "foreground", ...NAMED].map((k) => [k, t[k].slice(0, 7)])),
    ansi: Array.from({ length: 16 }, (_, i) => t[`ansi${i}`].slice(0, 7)),
  };
}

function fileOf(m) {
  return {
    background: m.background,
    foreground: m.foreground,
    selection: mix(m.background, m.accent, 0.35),
    cursor: m.foreground,
    ansi: m.ansi,
    colors: { accent: m.accent, accent_foreground: readable(m.accent), surface: m.surface, chrome: m.surface, working: m.working, blocked: m.blocked, done: m.done },
  };
}

/** Whether our theme is the one that shows. */
export const ours = () => settings().theme === NAME;

/** Our theme as written, or null: theme() has Herdr's adjustments for contrast. */
export async function savedColors() {
  try {
    const { background, foreground, ansi, colors } = JSON.parse(await readFile(PATH(), "utf8"));
    const m = { background, foreground, ...Object.fromEntries(NAMED.map((k) => [k, colors[k]])), ansi };
    return Object.values(m).every(Boolean) ? m : null;
  } catch {
    return null; // not there, or edited by hand into something else
  }
}

/** Writes the colors, and shows our theme if another is. */
export async function saveColors(m, cx) {
  // Herdr keeps a theme for light and one for dark, and app.theme sets the
  // one our colors are. To take the place of what shows, be like it first.
  if (!ours()) {
    await writeFile(PATH(), JSON.stringify(fileOf(shownColors())));
    await cx.sleep(400);
    run("app.theme", { name: NAME });
    await cx.sleep(200);
  }
  await writeFile(PATH(), `${JSON.stringify(fileOf(m), null, 2)}\n`);
}

/** The preset these colors are, if they are one. */
export const presetOf = (m) => PRESETS.find((p) => Object.keys(m).every((k) => String(p[k]) === String(m[k])));
