// The shortcut of an action as a person reads it: "⌘N", or "Ctrl+Shift+N" off
// macOS. Read from their keys, so a tooltip never names one they changed.
// Plain functions: tests/test_keys.mjs.

const MAC = { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘" };
const PC = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", cmd: "Super" };

export function spell(keys, mac) {
  const parts = keys.split(/-(?=.)/);
  const key = parts.pop();
  const names = mac ? MAC : PC;
  const mods = Object.keys(MAC).filter((m) => parts.includes(m)).map((m) => names[m]);
  return [...mods, key.length > 1 ? key[0].toUpperCase() + key.slice(1) : key.toUpperCase()].join(mac ? "" : "+");
}

// The layout's own keys win over the global ones, so a global key it uses for
// something else doesn't count.
export function shortcut(all, action, layout, mac) {
  const own = all.filter((k) => k.section === `layout:${layout}`);
  const found = own.find((k) => k.action === action) ?? all.find((k) => k.section === "global" && k.action === action && !own.some((o) => o.keys === k.keys));
  return found ? spell(found.keys, mac) : "";
}
