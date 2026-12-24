// What was typed in Search: words, "exact words" and filters.
//   in:herdr     from a folder with that in its name
//   branch:fix   on a branch with that in its name
//   agent:codex
//   since:today  or yesterday, week, month, 3d, 2w, 2026-01-31; before: too
// A filter that makes no sense is searched for as text.
// Plain functions: tests/test_query.mjs.

const DAY = 86400e3;

/** When a word like "3d" or "today" was, in ms, or null. */
export function when(word, now = Date.now()) {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const named = { today: midnight, yesterday: midnight - DAY, week: now - 7 * DAY, month: now - 30 * DAY };
  if (Object.hasOwn(named, word)) return named[word];
  const [, n, unit] = /^(\d{1,4})([hdwm])$/.exec(word) ?? [];
  if (unit) return now - n * { h: 3600e3, d: DAY, w: 7 * DAY, m: 30 * DAY }[unit];
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(word) ?? [];
  return y ? new Date(+y, m - 1, +d).getTime() : null;
}

/** { text, within, branch, agent, since, until }: what is left to search for, and the filters. */
export function parse(typed, agents, now) {
  const out = { text: "", within: null, branch: null, agent: null, since: null, until: null };
  const text = typed.replace(/(^|\s)(in|branch|agent|since|before):(?:"([^"]*)"|([^\s"]+))(?=\s|$)/gi, (all, _gap, key, quoted, word) => {
    const value = (quoted ?? word).toLowerCase();
    const k = key.toLowerCase();
    if (!value) return all;
    if (k === "in") out.within = value;
    else if (k === "branch") out.branch = value;
    else if (k === "agent") {
      const agent = agents.find((a) => a.startsWith(value));
      if (!agent) return all;
      out.agent = agent;
    } else {
      const ms = when(value, now);
      if (ms === null) return all;
      out[k === "since" ? "since" : "until"] = ms;
    }
    return " ";
  });
  out.text = text.trim().replace(/\s+/g, " ");
  return out;
}

/** The words and "exact words" of a text, in lower case. */
export const parts = (text) => [...text.toLowerCase().matchAll(/"([^"]*)"|([^"\s]+)/g)].map((m) => (m[1] ?? m[2]).trim()).filter(Boolean);

/** Where history.py's `terms` are in a text: [start, end] pairs, in order. */
export function marks(text, terms) {
  if (!terms.length) return [];
  const one = (t) => t.words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^\\p{L}\\p{N}]+") + (t.whole ? "(?![\\p{L}\\p{N}])" : "[\\p{L}\\p{N}]*");
  return [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.map(one).join("|")})`, "giu"))].slice(0, 50).map((m) => [m.index, m.index + m[0].length]);
}
