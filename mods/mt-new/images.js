// Images given with the first message: the agent gets their paths and reads
// them itself. Plain functions: tests/test_images.mjs.

/** The kinds agents can look at; other files are added as paths. */
export const isImage = (path) => /\.(png|jpe?g|gif|webp)$/i.test(path);

/** `find`'s arguments to delete the copies in `dir` older than three days. In
 *  minutes: -mtime counts whole days, so "+3" would be four. */
export const oldCopies = (dir) => [dir, "-type", "f", "-mmin", `+${3 * 24 * 60}`, "-delete"];

/** What a kept copy is called. `stamp` keeps two of the same name apart. */
export const copyName = (path, stamp) => `${stamp}-${path.split("/").pop().replace(/[^\w.-]+/g, "-")}`;

/** The message with its images. `from`: where a dropped one was copied from. */
export function withImages(text, images) {
  if (!images.length) return text;
  const list = images.map((i) => `- ${i.path}${i.from ? ` (copied from ${i.from})` : ""}`).join("\n");
  return `${text}${text ? "\n\n" : ""}Attached image${images.length > 1 ? "s" : ""}, look at ${images.length > 1 ? "them" : "it"} first:\n${list}`;
}

/** The agent's command, allowed to read `dir` without asking. Not --add-dir:
 *  Claude Code asks whether you trust the folder every time. The rule's extra
 *  "/" makes the path absolute; "=", as the option would otherwise take the
 *  message for another rule. */
export const canRead = (argv, dir) => (argv[0].split("/").pop() === "claude" ? [...argv, `--allowedTools=Read(/${dir}/**)`] : argv);
