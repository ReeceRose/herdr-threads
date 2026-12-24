import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/mt-threads/keys.js", import.meta.url), "utf8");
const { spell, shortcut } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
assert.equal(spell("cmd-shift-n", true), "⇧⌘N");
assert.equal(spell("ctrl-shift-n", false), "Ctrl+Shift+N");
assert.equal(spell("cmd--", true), "⌘-");
assert.equal(spell("ctrl-tab", false), "Ctrl+Tab");
const keys = [
  { section: "global", keys: "cmd-n", action: "space.new" },
  { section: "global", keys: "cmd-t", action: "tab.new" },
  { section: "global", keys: "cmd-shift-n", action: "mod.open:mt-new" },
  { section: "layout:my-threads", keys: "cmd-n", action: "mod.open:mt-new" },
];
assert.equal(shortcut(keys, "mod.open:mt-new", "my-threads", true), "⌘N");
assert.equal(shortcut(keys, "tab.new", "my-threads", true), "⌘T");
assert.equal(shortcut(keys, "space.new", "my-threads", true), ""); // the layout took its key
assert.equal(shortcut(keys, "nothing", "my-threads", true), "");
console.log("ok");
