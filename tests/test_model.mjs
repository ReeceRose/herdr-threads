import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../mods/mt-threads/model.js", import.meta.url), "utf8");
const { modelName } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
for (const [id, name] of [
  ["claude-opus-5-6", "Opus 5.6"],
  ["claude-haiku-4-5-20251001", "Haiku 4.5"],
  ["claude-sonnet-4-20250514", "Sonnet 4"],
  ["us.anthropic.claude-opus-5-6-v1:0", "Opus 5.6"],
  ["gpt-5.2-codex", "gpt-5.2-codex"],
  [undefined, ""],
]) assert.equal(modelName(id), name);
console.log("ok");
