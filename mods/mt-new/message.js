// What is typed in New thread, and what the agent is sent.
// Plain functions: tests/test_message.mjs.

const KINDS = { "@": "thread", "#": "item", "/": "prompt" };
const MAX_BODY = 6000;

/** The picker a keystroke asks for: "@" and "#" where a word starts, "/" as the
 *  message's first letter. `at`: the cursor, after the change. Null for
 *  anything else, a paste included. */
export function trigger(before, after, at) {
  const c = after[at - 1];
  if (!Object.hasOwn(KINDS, c ?? "") || after.slice(0, at - 1) + after.slice(at) !== before) return null;
  if (c === "/" ? at !== 1 || before.trim() : at > 1 && !/\s/.test(after[at - 2])) return null;
  return { kind: KINDS[c], at };
}

export const itemLabel = (item) => `#${item.number} ${item.title}`;

/** The message with the issue or pull request it is about and the earlier
 *  conversations (`refs`: { title, path }) to read. */
export function compose(text, item, refs) {
  const parts = [text];
  if (item) {
    const body = (item.body ?? "").trim();
    const quoted = (body.length > MAX_BODY ? `${body.slice(0, MAX_BODY)}\n[cut here; the rest is at the link]` : body).split("\n").map((l) => `> ${l}`).join("\n");
    const what = item.pull ? "pull request" : "issue";
    parts.push(`${text ? "This is about" : item.pull ? "Look at" : "Work on"} GitHub ${what} ${itemLabel(item)}\n${item.url}${body ? `\nIts description, quoted from GitHub:\n${quoted}` : ""}`);
  }
  if (refs.length) parts.push(`For context, read ${refs.length > 1 ? "these earlier conversations" : "this earlier conversation"} first:\n${refs.map((r) => `- ${r.path} (${r.title})`).join("\n")}`);
  return parts.filter(Boolean).join("\n\n");
}

/** What /-prompts there are until some are saved or removed. */
export const PROMPTS = [
  { name: "Review this branch", text: "Review what this branch changes compared with the main branch. List the real problems, worst first, with file and line. Don't change anything." },
  { name: "Fix the failing tests", text: "Run the tests, find out why any fail and fix the cause, not the test. Say what was wrong." },
  { name: "Explain this project", text: "Explain how this project is put together: what it does, its main parts and where to start reading. Don't change anything." },
];

/** The list with a prompt added; one of the same name is replaced. */
export const saved = (prompts, p) => [...prompts.filter((x) => x.name !== p.name), p];
