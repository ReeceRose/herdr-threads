import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/mt-new/effort.js", import.meta.url), "utf8");
const { levels, command } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
const claude = { run: ["claude"] };
const codex = { run: ["/opt/bin/codex"] };
const other = { run: ["opencode"] };
assert.deepEqual(command(claude, null), ["claude"]);
assert.deepEqual(command(claude, "max"), ["claude", "--effort", "max"]);
assert.deepEqual(command(codex, "high"), ["/opt/bin/codex", "-c", "model_reasoning_effort=high"]);
assert.deepEqual(command(codex, "max"), ["/opt/bin/codex"]); // Claude's, not Codex's
assert.deepEqual(command(other, "high"), ["opencode"]);
assert.equal(command({ run: null }, "high"), null);
assert.equal(levels(claude)[0].label, "Default");
assert.deepEqual([levels(other), levels(null), levels({ run: null })], [[], [], []]);
console.log("ok");
