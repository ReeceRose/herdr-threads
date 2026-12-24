// Finding a folder from what was typed. Plain functions: tests/test_paths.mjs.

const isPath = (q) => /^(~$|~\/|\/)/.test(q);
const full = (q, home) => (q === "~" || q.startsWith("~/") ? home + q.slice(1) : q);
const trim = (path) => path.replace(/(.)\/+$/, "$1");
const join = (dir, name) => `${dir === "/" ? "" : dir}/${name}`;

/** The folders to list for `q`: a path's own, else `near` (where projects are). */
export function dirsFor(q, near, home) {
  if (!isPath(q)) return q ? near : [];
  const path = q === "~" ? `${home}/` : full(q, home);
  return [trim(path.slice(0, path.lastIndexOf("/") + 1))];
}

/** The folders `q` could mean. `listing`: folder -> the names of those in it. */
export function match(q, near, home, listing) {
  const typed = isPath(q);
  const last = (typed ? (q === "~" ? "" : q.slice(q.lastIndexOf("/") + 1)) : q).toLowerCase();
  const out = [];
  for (const dir of dirsFor(q, near, home)) {
    const names = listing[dir];
    if (!names) continue;
    if (typed && !last) out.push(dir);
    const fits = names.filter((n) => (typed ? n.toLowerCase().startsWith(last) : n.toLowerCase().includes(last)) && (last.startsWith(".") || !n.startsWith(".")));
    out.push(...fits.sort((a, b) => a.length - b.length || a.localeCompare(b)).map((n) => join(dir, n)));
  }
  return out.slice(0, 50);
}

/** Whether `q` spells out `folder`. */
export const exact = (q, folder, home) => isPath(q) && trim(full(q, home)).toLowerCase() === folder.toLowerCase();
