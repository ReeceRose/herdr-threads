import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/mt-colors/color.js", import.meta.url), "utf8");
const { hsv, hex, mix, contrast, readable } = await import(`data:text/javascript,${encodeURIComponent(src)}`);

for (const c of ["#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#fb923c", "#60a5fa", "#09090b", "#123456", "#fedcba", "#c084fc"]) assert.equal(hex(hsv(c)), c);
assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
assert.equal(Math.round(contrast("#000000", "#ffffff")), 21);
assert.equal(readable("#fb923c"), "#18181b");
assert.equal(readable("#09090b"), "#ececee");
console.log("ok");
