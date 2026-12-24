// Past conversations, for the mods that list or resume them: Search and New
// thread. mt-search's history.py reads the agents' transcripts.
// install.py copies this file into each mod, as it does ui.js.

import { spaces, panes, run, exec, appHome, home, settings } from "herdr";
import { autoNamed } from "./ui.js";

// Agents with a searchable history: its key in history.py, its name, its
// program keys in panes(), and the commands that resume a conversation and
// that go on from a copy of it. Codex needs --no-daemon to run in its own terminal.
export const AGENTS = [
  { key: "claude", name: "Claude", icon: "icons/claude.svg", program: /claude/i, resume: (id) => ["claude", "--resume", id], fork: (id) => ["claude", "--resume", id, "--fork-session"] },
  { key: "codex", name: "Codex", icon: "icons/codex.svg", program: /codex/i, resume: (id) => ["codex", "--no-daemon", "resume", id], fork: (id) => ["codex", "--no-daemon", "fork", id] },
];

export const base = (path) => (path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";

export function age(ms) {
  const m = Math.floor(Math.max(0, Date.now() - ms) / 60e3);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return m < 1440 * 60 ? `${Math.floor(m / 1440)}d` : `${Math.floor(m / 43200)}mo`;
}

/** Whether an open thread's folder is a project's, or in a worktree Herdr made of it. */
export function inside(cwd, project) {
  if (!cwd) return false;
  const trees = (settings().worktrees?.directory ?? "~/.herdr/worktrees").replace(/^~(?=\/|$)/, home()).replace(/\/+$/, "");
  return cwd === project || cwd.startsWith(`${project}/`) || cwd.startsWith(`${trees}/${base(project)}/`);
}

/** history.py's answer, or an error that says why there is none. */
export async function history(args, timeout = 120e3) {
  const r = await exec("python3", ["-I", `${appHome()}/mods/mt-search/history.py`, ...args], { timeout });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "history.py failed");
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

/** Resumes a conversation in a new tab, or a copy of it. Beside the project's
 *  other threads if it has a space here, else in a new one. */
export function resume(s, copy = false) {
  const agent = AGENTS.find((a) => a.key === s.agent);
  const argv = copy ? agent.fork(s.id) : agent.resume(s.id);
  const tabs = new Set(panes().filter((p) => p.cwd === s.cwd).map((p) => p.tab));
  const w = spaces().find((x) => !x.machine && (x.folder === s.cwd || x.tabs.some((c) => tabs.has(c.id))));
  if (s.title) autoNamed(s.title);
  if (w) run("tab.new", { space: w.id, folder: s.cwd, name: s.title, argv });
  else run("space.new", { machine: "", folder: s.cwd, tab: s.title, argv });
}

/** Goes to a conversation that is open already (`live`: history.py's), or
 *  resumes it. One running without a tab is only looked at: another agent started it. */
export function visit(s, live) {
  const terminal = live[`${s.agent}:${s.id}`];
  if (!terminal) return resume(s);
  if (panes().some((p) => p.terminal === terminal)) run("pane.focus", { terminal });
  else run("terminal.peek", { terminal });
}
