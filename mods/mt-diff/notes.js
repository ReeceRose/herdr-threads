// Notes on lines of a diff: which line is which, keeping a note on its line
// while the file changes, and the message that sends them.
// Plain functions: tests/test_notes.mjs.
//
// A note: { id, tab, to, on, root, path, side, line, text, before, after,
// twins, nth, lost, body, at }. `side` is "new" (the file as it is) or "old"
// (the last commit's, for removed lines); `line` counts from 1 on that side.

const CONTEXT = 3; // lines kept on each side of a noted one
const MAX_QUOTE = 300;

const same = (a, b) => a.trim() === b.trim(); // indenting a line leaves it the same line
const word = (s) => /[\p{L}\p{N}]/u.test(s); // says something, unlike "}" or an empty line

/** A diff's lines, with the line numbers its hunks give them. */
export function rows(lines) {
  let old = 1;
  let now = 1;
  const all = lines.length && lines[lines.length - 1] === "" ? lines.slice(0, -1) : lines;
  return all.map((raw) => {
    const kind = raw[0] ?? " ";
    if (kind === "@") {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(raw);
      if (m) [old, now] = [+m[1], +m[2]];
      return { kind, raw };
    }
    if (kind === "+") return { kind, raw, side: "new", line: now++, text: raw.slice(1) };
    if (kind === "-") return { kind, raw, side: "old", line: old++, text: raw.slice(1) };
    if (kind !== " ") return { kind, raw }; // "\ No newline at end of file"
    old++;
    return { kind, raw, side: "new", line: now++, text: raw.slice(1) };
  });
}

/** Where a new note on row `i` goes: its line and what is around it. */
export function anchor(all, i) {
  const { side, line, text } = all[i];
  // An unchanged line is on both sides, so it is context for either.
  const on = (r) => r.side === side || r.kind === " ";
  const near = (step) => {
    const out = [];
    for (let j = i + step; all[j] && all[j].kind !== "@" && out.length < CONTEXT; j += step) if (all[j].side && on(all[j])) out.push(all[j].text);
    return out;
  };
  return { side, line, text, before: near(-1), after: near(1), twins: null, nth: null, lost: false };
}

// The same, of a line of a whole file. `from` and `to` bound where its twins count.
function describe(lines, line, from = 0, to = lines.length) {
  const at = line - 1;
  const twins = [];
  for (let i = from; i < to; i++) if (same(lines[i], lines[at])) twins.push(i);
  return {
    line,
    text: lines[at],
    before: lines.slice(Math.max(0, at - CONTEXT), at).reverse(),
    after: lines.slice(at + 1, at + 1 + CONTEXT),
    twins: twins.length,
    nth: twins.indexOf(at),
  };
}

// How much of what was around the line is around this one, outwards until it differs.
function likeness(note, lines, at) {
  const side = (around, step) => {
    let n = 0;
    for (let k = 0; k < around.length; k++) {
      const l = lines[at + step * (k + 1)];
      if (l === undefined || !same(l, around[k])) break;
      n += word(l) ? 2 : l.trim() ? 1 : 0;
    }
    return n;
  };
  return side(note.before, -1) + side(note.after, 1);
}

/** The line a note is on now, or null when it can't be told. `prev`: the file
 *  as it was when the note was last placed, if known. Never a guess: another
 *  line with the same text only counts if what is around it says so. */
export function locate(note, lines, prev = null) {
  let from = 0;
  let to = lines.length;
  let was = note;
  if (prev && !note.lost && prev[note.line - 1] !== undefined && same(prev[note.line - 1], note.text)) {
    // Outside what changed, a line has only moved with the file.
    const most = Math.min(prev.length, lines.length);
    let head = 0;
    while (head < most && same(prev[head], lines[head])) head++;
    let tail = 0;
    while (tail < most - head && same(prev[prev.length - 1 - tail], lines[lines.length - 1 - tail])) tail++;
    if (note.line <= head) return note.line;
    if (note.line > prev.length - tail) return note.line + lines.length - prev.length;
    from = head;
    to = lines.length - tail;
    was = describe(prev, note.line, head, prev.length - tail);
  }
  const at = [];
  for (let i = from; i < to; i++) if (same(lines[i], note.text)) at.push(i);
  if (!at.length) return null;
  // Just written: the file is most likely still the one that was clicked.
  if (was.twins === null && at.includes(note.line - 1)) return note.line;
  if (word(note.text) && at.length === 1 && was.twins === 1) return at[0] + 1;
  const score = at.map((i) => likeness(was, lines, i));
  const best = Math.max(...score);
  if (best < 2) return null;
  const top = at.filter((_, i) => score[i] === best);
  if (top.length === 1) return top[0] + 1;
  return was.twins === at.length && top.includes(at[was.nth]) ? at[was.nth] + 1 : null;
}

/** The note, placed in the file as it is now; the same object if nothing changed.
 *  `lines` null: the file is gone. A lost note keeps what it knew, so it is
 *  found again when its line comes back. */
export function place(note, lines, prev = null) {
  const line = lines && locate(note, lines, prev);
  if (!line) return note.lost ? note : { ...note, lost: true };
  const next = { ...note, ...describe(lines, line), lost: false };
  return JSON.stringify(next) === JSON.stringify(note) ? note : next;
}

/** A file's lines, as git counts them. */
export const split = (text) => (text ? text.replace(/\n$/, "").split("\n") : []);

/** The notes of a thread, for one of its agents: what was written for that
 *  agent, and for one that has since left the tab (or before there was one). */
export const notesOf = (notes, { tab, to }, agents) => notes.filter((n) => n.tab === tab && (n.to === to || !agents.includes(n.to)));

/** Where a note is, for people. */
export function where(note) {
  if (note.lost) return `was line ${note.line}`;
  return note.side === "old" ? `removed line ${note.line}` : `line ${note.line}`;
}

export const inOrder = (notes) =>
  [...notes].sort((a, b) => a.root.localeCompare(b.root) || a.path.localeCompare(b.path) || a.line - b.line || a.at - b.at);

// What a terminal would take for a key or the end of the paste.
const plain = (s) => s.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");

/** The message that sends notes: one, with each file, line and the line itself. */
export function compose(notes) {
  const out = [];
  let n = 0;
  for (const root of [...new Set(inOrder(notes).map((x) => x.root))]) {
    const mine = inOrder(notes.filter((x) => x.root === root));
    const items = mine.map((x) => {
      const at = x.lost
        ? `${x.path} (was line ${x.line}; I can't find that line any more, it has changed or gone)`
        : x.side === "old"
          ? `${x.path} (removed; it was line ${x.line} in the last commit)`
          : `${x.path}:${x.line}`;
      const text = plain(x.text).replace(/\n/g, " ").trim();
      const quote = text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE)}…` : text || "(an empty line)";
      return [`${++n}. ${plain(at)}`, `   > ${quote}`, ...plain(x.body).trim().split("\n").map((l) => (l ? `   ${l}` : ""))].join("\n");
    });
    out.push(`${mine.length > 1 ? "Notes" : "A note"} on the changes in ${plain(root)}:\n\n${items.join("\n\n")}`);
  }
  return out.join("\n\n");
}
