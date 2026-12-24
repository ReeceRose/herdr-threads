import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
const src = readFileSync(new URL("../mods/mt-new/images.js", import.meta.url), "utf8");
const { isImage, copyName, withImages, canRead, oldCopies } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
assert(isImage("/a/b.PNG") && isImage("x.jpeg") && !isImage("/a/png") && !isImage("a.svg"));
assert.equal(copyName("/a/Screen Shot (1).png", "s1"), "s1-Screen-Shot-1-.png");
assert.equal(withImages("fix", []), "fix");
assert.equal(withImages("fix", [{ path: "/i/a.png" }]), "fix\n\nAttached image, look at it first:\n- /i/a.png");
assert.equal(withImages("", [{ path: "/i/a.png", from: "/d/a.png" }, { path: "/i/b.png" }]), "Attached images, look at them first:\n- /i/a.png (copied from /d/a.png)\n- /i/b.png");
assert.deepEqual(canRead(["/bin/claude", "--effort", "low"], "/i"), ["/bin/claude", "--effort", "low", "--allowedTools=Read(//i/**)"]);
assert.deepEqual(canRead(["codex"], "/i"), ["codex"]);
const dir = mkdtempSync(`${tmpdir()}/mt-images-`);
for (const [name, days] of [["new.png", 0], ["kept.png", 2.9], ["old.png", 3.1]]) {
  writeFileSync(`${dir}/${name}`, "");
  const at = Date.now() / 1000 - days * 86400;
  utimesSync(`${dir}/${name}`, at, at);
}
execFileSync("find", oldCopies(dir));
assert.deepEqual(readdirSync(dir).sort(), ["kept.png", "new.png"]);
rmSync(dir, { recursive: true });
console.log("ok");
