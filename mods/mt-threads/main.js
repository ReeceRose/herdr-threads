// Modified from herdr-layout-examples (Apache-2.0); see NOTICE.
//
// my-threads' sidebar: every tab of every space as one inbox
// of work. Pinned on top (the option "pinned"), then the threads that need you, then the other active ones (last
// active first), then the shelves: interrupted (a reboot ended its agent), working (its agent is busy; the option
// "working"), snoozed and settled. A shelf stays folded or open as you left
// it; folded, it hides all its rows. A row is two lines: its name, and its
// status (needs you, done, working for how long) or how long since its
// conversation's last message; then its project, its branch, its agent's model (read from the
// transcript by mt-search's history.py, so from the first reply on, and only
// on this computer) and the icons of what runs in it. Snoozed and settled rows,
// and every row with the option "compact", are one line: no project name, branch or model.
// A thread New thread or Search named follows its conversation's title, read
// the same way; one you renamed keeps your name, until you use /rename in it.
// A project is a repo, worked out from git (a worktree's space belongs
// to its repo); a space outside git is its own. Quiet rows recede so the
// ones that need you stand out. Hover a row to snooze, pin or settle it;
// right-click for the tab menu. Search opens mt-search; the filter (there
// once you have two projects) narrows the list to one, named under Search until
// you clear it; the prompt opens a plain terminal, the pen a new thread. A branch with a pull request shows its number and the one
// thing that matters most about it (pr.js, from `gh`, asked more often while
// checks run); click it for the rest, and to send what's wrong to the thread's
// agent (fix.js; nothing is sent without a click). With the option "pr_status"
// off it shows only open, merged or closed, and a click opens it. Once it is
// merged, a line under the thread offers to settle it (the option "pr_merged"),
// once per pull request, kept in shared "mt.prs". Pins and snoozes
// are this layout's own (shared "mt.pins", "mt.snoozed"); a snoozed thread
// wakes on time or when its agent needs you. Settling puts the thread on the
// settled shelf, still running: opening it, or its agent needing you, brings it
// back (Herdr's tab.settle), and Close there ends it. With the option "settled"
// off, the row's button is Close instead: the tab goes and its terminals end (a
// busy agent's asks for a second click). Search finds a closed conversation again
// and resumes it. The options are set in mt-settings.
// An agent with subagents shows how many are at work; click that to list them,
// and one to open it. Those inside Claude Code are read by history.py too.
// One started to outlive it (`hc run --outlive-parent`) is no subagent but a
// thread of its own, and gets a tab.
// Herdr brings terminals back after a reboot, as shells. What ran in them and
// when is kept here (last.js), so those threads keep their times and wait on
// the interrupted shelf, where Resume opens the conversation in the same terminal.
// A busy agent's icon spins; a row that changes shelf slides in, and one that
// is done or needs you lights up once in that color (the option "motion").

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Popover } from "gpui-base";
import { spaces, panes, agents, terminals, run, shared, setShared, openOverlay, notify, exec, appHome, layoutOptions, keys, home, window as win } from "herdr";
import { C, R, paint, compact, spaceColor, threadName, nameOf, autoNamed, enabled, inUse, forget, gone } from "./ui.js";
import { modelName } from "./model.js";
import { changes } from "./motion.js";
import { renames } from "./titles.js";
import { helperState, ownThreads } from "./helpers.js";
import { remember, quits, cutOff, line as shellLine } from "./last.js";
import { AGENTS } from "./past.js";
import { shortcut } from "./keys.js";
import { ask, learn, pause, pending, signal, details } from "./pr.js";
import { failures, reviews, composeFailing, composeReview, composeConflicts } from "./fix.js";
import { send } from "./send.js";

const PR = {
  OPEN: { icon: "git-pull-request", color: "add" },
  MERGED: { icon: "git-merge", color: "merged" },
  CLOSED: { icon: "git-pull-request-closed", color: "del" },
};
// What a pull request's badge shows instead while something matters, by signal().
const SIGNAL = {
  conflicts: { icon: "git-merge-conflict", color: "del" },
  failing: { icon: "circle-x", color: "del" },
  changes: { icon: "message-square-warning", color: "mod" },
  running: { icon: "circle-dashed", color: "mod" },
  ready: { icon: "circle-check", color: "add" },
};
// The button for each, and what is said while it works.
const FIX = {
  failing: { label: "Fix CI", busy: "Reading the logs…", over: "The checks aren't failing any more." },
  conflicts: { label: "Resolve conflicts", busy: "Checking…", over: "The conflicts are gone." },
  changes: { label: "Send review", busy: "Reading the review…", over: "No changes are requested any more." },
};
const PR_AGAIN = 20e3; // between two questions about one branch, whatever happens
const PR_KEEP = 90 * 86400e3; // what was answered about a pull request
const MODELS_EVERY = 3e3;
const RESUMING = 20e3; // for the agent to show up, before Resume is offered again
const FRESH = 50; // long enough for a changed row's first frame to be drawn
const DEFAULT_BRANCHES = ["main", "master", "trunk", "develop"];
const I = (name) => `mods/mt-threads/${name}.svg`;

// Snooze choices: label and when it wakes. Edit to taste.
const SNOOZE = [
  ["1 hour", () => Date.now() + 3600e3],
  ["Tonight", () => at(Date.now(), 19)],
  ["Tomorrow", () => at(Date.now() + 86400e3, 9)],
];
function at(ms, hour) {
  const d = new Date(ms);
  d.setHours(hour, 0, 0, 0);
  return d.getTime() > Date.now() ? d.getTime() : d.getTime() + 86400e3;
}
function until(ms) {
  const m = Math.max(1, Math.round((ms - Date.now()) / 60e3));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}

function age(ms) {
  if (!ms) return "";
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return "now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function duration(ms) {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

const pids = () => Object.fromEntries(terminals().filter((x) => x.state === "live").map((x) => [x.address, x.pid]));

function glyph(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Threads extends View {
  init(_props, cx) {
    this.hover = null;
    this.open = Object.fromEntries(["interrupted", "working", "snoozed", "settled"].map((s) => [s, (localStorage.getItem(`open.${s}`) ?? String(s === "working" || s === "interrupted")) === "true"]));
    this.snoozing = null; // the row showing its snooze choices
    this.stopping = null; // the busy row whose Close was clicked once
    this.picking = false;
    this.repos = {}; // folder -> { key, name } | null

    this.prs = {}; // a repo's branch -> what is known of its pull request: learn() in pr.js
    this.queue = new Map(); // the same -> a folder to ask in
    this.looking = null; // the thread whose pull request's details show
    this.telling = {}; // thread -> which of FIX is on its way to its agent
    this.said = {}; // thread -> how that went: { kind, head, text, bad }
    this.seen = {}; // tab -> its row at the last render
    this.fresh = {}; // tab -> what just changed, for the first frame of its animation
    this.models = {}; // terminal -> its agent's model
    this.subs = {}; // terminal -> the subagents inside its Claude Code session
    this.unfolded = {}; // tab -> whether its subagents are listed
    this.last = {}; // terminal -> the conversation in it: last.js
    try {
      this.last = JSON.parse(localStorage.getItem("last") ?? "{}") ?? {};
    } catch {}
    this.shells = {}; // terminal -> since when its agent is gone
    this.resuming = {}; // terminal -> when Resume was clicked
    // Durations tick: by the second while one shows seconds ("Working 12s"),
    // else twice a minute ("3m"). Each tick redraws this whole list.
    this.ticks = 0;
    cx.timer.every(1000, (cx) => {
      const now = Date.now();
      const seconds = spaces().some((w) => w.tabs.some((c) => c.status === "working" && c.working_since && now - c.working_since < 61000));
      if (seconds || ++this.ticks % 30 === 0) cx.notify();
    });
    cx.timer.every(1500, (cx) => this.lookup(cx));
    this.given = new Set(); // agents that were given a tab: ownThreads() in helpers.js
    try {
      this.given = new Set(JSON.parse(localStorage.getItem("given") ?? "[]"));
    } catch {}
    cx.timer.every(1500, (cx) => this.giveTabs(cx));
    this.findModels(cx);
    cx.timer.every(MODELS_EVERY, (cx) => this.findModels(cx));
  }

  // The option "motion": all, spinner (only that) or off.
  motion() {
    return layoutOptions()?.motion ?? "all";
  }

  // Rows that just changed are drawn once at the start of their animation;
  // the next render gives the end, and the app animates natively in between.
  notice(rows, cx) {
    const found = changes(this.seen, rows);
    this.seen = Object.fromEntries(rows.map((r) => [r.id, r]));
    if (this.motion() !== "all" || !Object.keys(found).length) return;
    Object.assign(this.fresh, found);
    cx.timer.after(FRESH, (cx) => {
      for (const [id, change] of Object.entries(found)) if (this.fresh[id] === change) delete this.fresh[id];
      cx.notify();
    });
  }

  setSubs(subs, cx) {
    if (JSON.stringify(subs) === JSON.stringify(this.subs)) return;
    this.subs = subs;
    setShared("mt.subs", subs); // for mt-subagent
    cx.notify();
  }

  // Asked again and again: /model changes it mid-thread, and /clear starts
  // another conversation, with its own title.
  findModels(cx) {
    this.keep(quits(this.last, panes(), pids(), this.shells, Date.now()), cx);
    if (this.modeling) return;
    if (!panes().some((p) => p.terminal && p.program?.agent)) return this.setSubs({}, cx);
    this.modeling = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", ["-I", `${appHome()}/mods/mt-search/history.py`, "--models"], { timeout: 30e3 });
        const { models, sessions, subagents, ...named } = JSON.parse(r.stdout);
        this.keep(remember(this.last, sessions, pids(), Date.now()), cx);
        if (JSON.stringify(models) !== JSON.stringify(this.models)) {
          this.models = models;
          cx.notify();
        }
        this.setSubs(subagents ?? {}, cx);
        this.follow();
        const tabs = spaces().flatMap((w) => w.tabs);
        const applied = shared("mt.renamed") ?? {};
        const changed = renames(tabs, panes(), named, shared("mt.auto") ?? {}, applied, nameOf);
        const given = changed.filter((x) => x.given !== undefined).map((x) => [x.id, x.given]);
        if (given.length) {
          const kept = Object.entries(applied).filter(([tab]) => tabs.some((c) => c.id === tab));
          setShared("mt.renamed", Object.fromEntries([...kept, ...given]));
        }
        for (const { id, name } of changed) {
          if (!name) continue;
          autoNamed(name);
          run("tab.rename", { id, name });
        }
      } catch {} // the last answer stays
      this.modeling = false;
    });
  }

  // New folders only: a folder's repo doesn't change. Asked on render too,
  // so a new space shows its project at once.
  findRepos(cx) {
    const here = [...spaces().map((s) => [s.machine ?? null, s.folder]), ...panes().filter((p) => p.terminal).map((p) => [p.terminal.includes("/") ? p.terminal.split("/")[0] : null, p.cwd])].filter(([, cwd]) => cwd).map((at) => JSON.stringify(at));
    const folders = [...new Set(here.filter((f) => f && !(f in this.repos)))];
    if (!folders.length || this.finding) return;
    this.finding = true;
    cx.spawn(async (cx) => {
      for (const location of folders) {
        const [on, f] = JSON.parse(location);
        try {
          const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: f, on });
          const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: f, on });
          const key = r.code === 0 ? r.stdout.trim() : null;
          this.repos[location] = key && {
            key: JSON.stringify([on, key]),
            name: (key.endsWith("/.git") ? key.slice(0, -5) : key).split("/").pop(),
            top: top.stdout.trim(),
            linked: key !== `${top.stdout.trim()}/.git`,
          };
        } catch { this.repos[location] = null; }
      }
      this.finding = false;
      cx.notify();
    });
  }

  keep(last, cx) {
    if (last === this.last) return;
    this.last = last;
    localStorage.setItem("last", JSON.stringify(last));
    cx.notify();
  }

  // When a thread was last active: its conversation's last message, else (on
  // another machine) its agent's last change. Kept over restarts and reboots.
  when(c, all) {
    const mine = all.filter((p) => p.tab === c.id && p.terminal).map((p) => p.terminal);
    const said = Math.max(0, ...mine.map((x) => this.last[x]?.at ?? 0));
    return said || Math.max(0, ...agents().filter((a) => mine.includes(a.address)).map((a) => a.since ?? 0)) || c.changed_at;
  }

  // Opens conversations again in the shells that took their place.
  resume(all, terminals, cx) {
    for (const terminal of terminals) {
      const s = this.last[terminal];
      const agent = AGENTS.find((a) => a.key === s?.agent);
      if (!agent || this.waiting(terminal)) continue;
      this.resuming[terminal] = Date.now();
      const text = shellLine(agent.resume(s.id), s.cwd, all.find((p) => p.terminal === terminal)?.cwd);
      cx.spawn(async (cx) => {
        const r = await exec("hc", ["send", "--json", "--", terminal, text], { timeout: 90e3 }).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
        if (r.code !== 0) {
          delete this.resuming[terminal];
          notify({ title: "Couldn't resume the thread", body: `Run this in it: ${text}`, level: "warning" });
        }
        cx.notify();
        cx.timer.after(RESUMING, (cx) => cx.notify());
      });
    }
  }

  waiting(terminal) {
    return Date.now() - (this.resuming[terminal] ?? 0) < RESUMING;
  }

  // The terminal a thread is about: the focused one, else its agent, else the first.
  lead(c, all = panes()) {
    const mine = all.filter((p) => p.tab === c.id && p.terminal);
    return mine.find((p) => p.focused) ?? mine.find((p) => p.program?.agent) ?? mine[0];
  }

  // A thread's project: the repo where its terminal is now (you cd'd there),
  // or the space itself when that is outside git. Colored as the first space of that repo.
  project(w, c, all) {
    const where = this.lead(c, all)?.cwd;
    const at = where && this.repos[JSON.stringify([w.machine ?? null, where])];
    const r = at === undefined || !where ? this.repos[JSON.stringify([w.machine ?? null, w.folder])] : at;
    if (!r) return { key: w.id, name: w.name, first: w, machine: w.machine };
    const first = spaces().find((s) => this.repos[JSON.stringify([s.machine ?? null, s.folder])]?.key === r.key) ?? w;
    return { key: r.key, name: r.name, first, machine: w.machine };
  }

  settle(w, c, cx) {
    if (layoutOptions().settled === false) return this.end(w, c, cx);
    run("tab.settle", { id: c.id });
    this.answered(c);
    forget(c.id);
  }

  // Closes the thread: the tab goes and its terminals end. An agent
  // in the middle of something is only stopped on a second click. A linked
  // worktree's last thread leaves the worktree, and asks whether to keep it
  // (mt-worktree), or only says so with the option "ask_worktree" off. One
  // that is deleted already leaves nothing to ask or say.
  end(w, c, cx) {
    if ((c.status === "working" || c.status === "blocked") && this.stopping !== c.id) {
      this.stopping = c.id;
      return;
    }
    this.stopping = null;
    const repo = this.repos[JSON.stringify([w.machine ?? null, w.folder])];
    const last = repo?.linked && !inUse([w.folder, repo.top], w.machine, c.id);
    const terminals = panes().filter((p) => p.tab === c.id && p.terminal).map((p) => p.terminal);
    const pr = this.known(c);
    run("tab.close", { id: c.id, confirmed: true });
    this.answered(c);
    forget(c.id);
    if (!last) return;
    const folder = repo.top || w.folder;
    const { machine } = w;
    cx.spawn(async (cx) => {
      if (await gone(folder, machine)) return;
      if (enabled("ask_worktree")) openOverlay({ mod: "mt-worktree", kind: "dialog", modal: true, frame: "none", width: 440, props: { folder, machine, tab: c.id, terminals, head: pr?.state === "MERGED" ? pr.head : null } });
      else this.remind({ folder, machine }, cx);
    });
  }

  // The worktree is still on disk, its space gone with the last tab: a
  // notification names it, and a click opens it again. Nothing is deleted.
  remind(w, cx) {
    const { folder, machine } = w;
    cx.spawn(async () => {
      const r = await exec("git", ["--no-optional-locks", "status", "--porcelain"], { cwd: folder, on: machine }).catch(() => ({ code: 1 }));
      const dirty = r.code === 0 && r.stdout.trim() !== "";
      notify({
        title: `Worktree kept: ${folder.split(/[\\/]/).filter(Boolean).pop()}`,
        body: dirty ? "Has uncommitted changes. Click to reopen." : "Click to reopen.",
        level: dirty ? "warning" : "info",
        action: { name: "space.new", args: { folder, machine: machine ?? "" } },
      });
    });
  }

  snoozed() {
    return shared("mt.snoozed") ?? {};
  }

  // Snoozed now: not yet due, and its agent hasn't asked for you since.
  asleep(c) {
    const s = this.snoozed()[c.id];
    if (!s || c.settled) return false;
    if (Date.now() >= s.until) return false;
    return !((c.status === "blocked" || c.status === "done") && (c.changed_at ?? 0) > s.at);
  }

  snooze(id, wake) {
    const all = { ...this.snoozed() };
    if (wake) all[id] = { until: wake, at: Date.now() };
    else delete all[id];
    setShared("mt.snoozed", all);
  }

  // A thread's branch, as the key its pull request is kept under: threads on
  // the same branch of a repo share one answer. Null: none to ask about.
  branch(c, all = panes()) {
    const lead = this.lead(c, all);
    if (!lead?.cwd || !lead.branch || DEFAULT_BRANCHES.includes(lead.branch)) return null;
    const on = spaces().find((w) => w.tabs.some((x) => x.id === c.id))?.machine ?? null;
    const repo = this.repos[JSON.stringify([on, lead.cwd])];
    return repo ? { key: JSON.stringify([on, repo.key, lead.branch]), cwd: lead.cwd, repo, on } : null;
  }

  known(c, all) {
    return this.prs[this.branch(c, all)?.key]?.pr ?? null;
  }

  // A thread's pull request, asked about again when it's time: sooner while
  // something is pending, and once when its agent stops, which may have pushed.
  pr(c, all) {
    const at = this.branch(c, all);
    if (!at) return null;
    const had = this.prs[at.key];
    const ago = Date.now() - (had?.at ?? 0);
    const others = () => Object.values(this.prs).filter((x) => pending(x) && Date.now() - x.at < 600e3).length;
    const stopped = c.status !== "working" && (c.changed_at ?? 0) > (had?.at ?? 0);
    if (!had || (ago > PR_AGAIN && stopped) || ago > pause(had, others())) this.queue.set(at.key, at.cwd);
    return had?.pr ?? null;
  }

  lookup(cx) {
    if (this.asking || !this.queue.size || win()?.visible === false) return;
    this.asking = true;
    cx.spawn(async (cx) => {
      // Each stays queued until it's answered: a render meanwhile would add it again.
      for (const [key, cwd] of this.queue) {
        await this.learn(key, cwd);
        this.queue.delete(key);
        cx.notify();
      }
      this.asking = false;
    });
  }

  async learn(key, cwd) {
    const [on, , branch] = JSON.parse(key);
    const answer = await ask(exec, branch, { cwd, on });
    this.prs[key] = learn(this.prs[key], answer, Date.now());
    const pr = answer.pr;
    if (pr?.state === "OPEN" && !(shared("mt.prs") ?? {})[pr.url]) this.note(pr.url, { seen: Date.now() });
    return answer;
  }

  // What is remembered of a pull request: that it was open here, and that its
  // offer to settle was answered.
  note(url, what) {
    const kept = Object.entries(shared("mt.prs") ?? {}).filter(([, x]) => Date.now() - Math.max(x.seen ?? 0, x.answered ?? 0) < PR_KEEP);
    const all = Object.fromEntries(kept);
    setShared("mt.prs", { ...all, [url]: { ...all[url], ...what } });
  }

  answered(c) {
    const pr = this.known(c);
    if (pr?.state === "MERGED") this.note(pr.url, { answered: Date.now() });
  }

  // The threads to offer to settle: thread -> its pull request and, if it is
  // the only one in a worktree, that. One per pull request, not answered yet,
  // and none while an agent on that branch is at work. One merged before the
  // thread was opened, and never seen open, is an old one of the same name.
  offers(every, all) {
    const out = {};
    if (!enabled("pr_merged")) return out;
    const opened = new Map(terminals().map((x) => [x.address, x.created_ms]));
    const kept = shared("mt.prs") ?? {};
    const found = {};
    for (const { w, c } of every) {
      if (c.settled) continue;
      const at = this.branch(c, all);
      const pr = this.prs[at?.key]?.pr;
      if (pr?.state !== "MERGED" || kept[pr.url]?.answered) continue;
      (found[pr.url] ??= []).push({ w, c, at, pr });
    }
    for (const list of Object.values(found)) {
      if (list.some(({ c }) => c.status === "working" || c.status === "blocked")) continue;
      const one = list.find(({ c, pr }) => {
        if (this.asleep(c)) return false;
        const since = Math.min(...all.filter((p) => p.tab === c.id).map((p) => opened.get(p.terminal) || Infinity));
        return kept[pr.url]?.seen || (pr.mergedAt ?? 0) > since;
      });
      if (!one) continue;
      const { w, c, at, pr } = one;
      out[c.id] = { pr, tree: at.repo.linked && !inUse([at.repo.top], w.machine, c.id) ? at.repo.top : null };
    }
    return out;
  }

  // The line that offers it. For a worktree, mt-worktree asks first: it says
  // what would be lost.
  offer(w, c, { pr, tree }) {
    const how = layoutOptions().settled === false ? "close" : "settle";
    const label = how === "close" ? "Close" : "Settle";
    return h_flex()
      .pt(3)
      .gap(5)
      .items_center()
      .text_size(12)
      .text_color(C.muted)
      .child(svg(I("git-merge")).size(12).flex_none().text_color(C.merged))
      .child(div().flex_1().min_w(0).truncate().child("Merged"))
      .child(
        this.button(`mt-merged-${c.id}`, tree ? `${label}…` : label, "", (cx) => {
          if (!tree) return this.settle(w, c, cx);
          const terminals = panes().filter((p) => p.tab === c.id && p.terminal).map((p) => p.terminal);
          openOverlay({ mod: "mt-worktree", kind: "dialog", modal: true, frame: "none", width: 460, props: { folder: tree, machine: w.machine, tab: c.id, terminals, head: pr.head, merged: { number: pr.number, url: pr.url, how } } });
        })
          .flex_none()
          .text_color(C.text)
          .bg(C.chip),
      )
      .child(this.button(`mt-unmerged-${c.id}`, "", "x", () => this.answered(c)).flex_none().tooltip("Don't ask again"));
  }

  visit(url) {
    const p = win()?.platform;
    if (p === "windows") exec("explorer.exe", [url]);
    else exec(p === "macos" ? "open" : "xdg-open", [url]);
  }

  // The agent a thread's button sends to: the focused one, else the one on the
  // branch the badge is about, else the first.
  agent(c, all = panes()) {
    const mine = all.filter((p) => p.tab === c.id && p.terminal && p.status);
    const lead = this.lead(c, all);
    return mine.find((p) => p.focused) ?? mine.find((p) => p.branch === lead?.branch && p.cwd === lead?.cwd) ?? mine[0];
  }

  // Sends what is wrong to that agent, once, as it is now and not as it was
  // when the badge was drawn.
  tell(c, kind, cx) {
    const at = this.branch(c);
    const to = this.agent(c);
    if (!at || !to || this.telling[c.id]) return;
    this.telling[c.id] = kind;
    delete this.said[c.id];
    cx.notify();
    cx.spawn(async (cx) => {
      let r = null;
      let head = "";
      try {
        const { pr, failed } = await this.learn(at.key, at.cwd);
        const where = { cwd: at.cwd, on: at.on };
        head = pr?.head ?? "";
        const still = pr?.state === "OPEN" && (kind === "failing" ? pr.failing.length > 0 : pr[kind]);
        if (failed) r = { sent: false, why: "GitHub didn't answer. Try again." };
        else if (!still) r = { sent: false, why: FIX[kind].over };
        else {
          const text =
            kind === "failing"
              ? composeFailing(pr, await failures(exec, pr, where, win()?.platform === "windows" && !at.on))
              : kind === "changes"
                ? composeReview(pr, await reviews(exec, pr, where))
                : composeConflicts(pr);
          r = await send(exec, to.terminal, text);
        }
      } catch (error) {
        r = { sent: false, why: String(error?.message ?? error) };
      }
      delete this.telling[c.id];
      const text = r.sent ? `Sent to ${to.program?.name ?? "the agent"}.` : r.sent === null ? `Couldn't tell if it arrived (${r.why}). Look in the thread before you send it again.` : `Not sent. ${r.why}`;
      this.said[c.id] = { kind: r.sent ? kind : null, head, text, bad: !r.sent };
      if (!r.sent && this.looking !== c.id) notify({ title: `${FIX[kind].label}: not sent`, body: text, level: "warning", action: { name: "pane.focus", args: { terminal: to.terminal } } });
      cx.notify();
    });
  }

  // What the badge opens: everything about the pull request, and the buttons.
  about(t, c, pr, all) {
    const to = this.agent(c, all);
    const several = all.filter((p) => p.tab === c.id && p.terminal && p.status).length > 1;
    const busy = this.telling[c.id];
    const said = this.said[c.id]?.head === pr.head || this.said[c.id]?.bad ? this.said[c.id] : null;
    const look = (kind) => SIGNAL[kind] ?? { merged: PR.MERGED, closed: PR.CLOSED }[kind];
    const facts = details(pr);
    const press = (id, label, main, click) =>
      div()
        .id(id)
        .px(9)
        .py(4)
        .rounded(R(7))
        .cursor_pointer()
        .bg(main ? t.accent : t.raised)
        .text_color(main ? t.accent_foreground : t.foreground)
        .hover((s) => s.opacity(0.85))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          click(cx);
          cx.notify();
        })
        .child(label);
    const fixes = to ? facts.filter((f) => FIX[f.kind]).map((f) => f.kind) : [];
    return v_flex()
      .id(`mt-about-${c.id}`)
      .w(300)
      .p(12)
      .gap(8)
      .text_size(12)
      .text_color(t.muted)
      .rounded(R(10))
      .border(1)
      .border_color(t.border)
      .bg(t.popover)
      .shadow_lg()
      .on_click((_e, cx) => cx.stop_propagation())
      .child(div().text_size(13).truncate().text_color(t.foreground).child(`#${pr.number} ${pr.title}`.trim()))
      .child(
        v_flex()
          .gap(5)
          .children(
            facts.map((f) =>
              v_flex()
                .gap(2)
                .child(
                  h_flex()
                    .gap(7)
                    .items_center()
                    .child(look(f.kind) ? svg(I(look(f.kind).icon)).size(13).flex_none().text_color(C[look(f.kind).color]) : div().w(13).flex_none())
                    .child(div().flex_1().min_w(0).text_color(look(f.kind) ? t.foreground : t.muted).child(f.text)),
                )
                .when(f.kind === "failing", (el) =>
                  el
                    .children(
                      pr.failing.slice(0, 4).map((x, i) =>
                        div()
                          .id(`mt-check-${c.id}-${i}`)
                          .ml(20)
                          .truncate()
                          .when(/^https?:/.test(x.url), (el) =>
                            el
                              .cursor_pointer()
                              .hover((s) => s.text_color(t.foreground))
                              .on_click((_e, cx) => {
                                cx.stop_propagation();
                                this.visit(x.url);
                              }),
                          )
                          .child(x.name),
                      ),
                    )
                    .when(pr.failing.length > 4, (el) => el.child(div().ml(20).text_color(t.dim).child(`and ${pr.failing.length - 4} more`))),
                ),
            ),
          ),
      )
      .child(
        h_flex()
          .flex_wrap()
          .gap(6)
          .children(
            busy
              ? [div().py(4).child(FIX[busy].busy)]
              : fixes.map((kind, i) => {
                  const sent = said?.kind === kind;
                  return press(`mt-fix-${c.id}-${kind}`, sent ? `${FIX[kind].label} again` : FIX[kind].label, i === 0 && !said?.kind, (cx) => this.tell(c, kind, cx));
                }),
          )
          .child(press(`mt-open-${c.id}`, "Open on GitHub", false, () => {
            this.looking = null;
            this.visit(pr.url);
          })),
      )
      .when(Boolean(said) && !busy, (el) => el.child(div().line_height("17px").text_color(said.bad ? t.blocked : t.muted).child(said.text)))
      .when(!busy && !said && fixes.length > 0, (el) => el.child(div().text_color(t.dim).child(`Goes to ${to.program?.name ?? "the agent"} in this thread${several ? `: ${to.name || to.title}` : ""}.`)))
      .when(!to && facts.some((f) => FIX[f.kind]), (el) => el.child(div().text_color(t.dim).child("No agent runs in this thread.")));
  }

  badge(t, c, pr, all) {
    const full = enabled("pr_status");
    const look = (full && SIGNAL[signal(pr)]) || PR[pr.state] || PR.OPEN;
    const badge = h_flex()
      .id(`mt-pr-${c.id}`)
      .flex_none()
      .gap(3)
      .items_center()
      .text_color(full && pr.draft && !signal(pr) ? C.dim : C[look.color])
      .cursor_pointer()
      .hover((s) => s.opacity(0.8))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!full) this.visit(pr.url);
      })
      .when(full && this.looking !== c.id, (el) => el.tooltip(details(pr).map((f) => f.text).join(", ")))
      .child(svg(I(look.icon)).size(12))
      .child(`#${pr.number}`);
    if (!full) return badge;
    return Popover.new(`mt-about-pr-${c.id}`)
      .anchor("top_right")
      .open(this.looking === c.id)
      .on_open_change((open, cx) => {
        this.looking = open ? c.id : null;
        if (open && this.said[c.id]?.bad) delete this.said[c.id];
        // What it says should be true now.
        const at = open && this.branch(c);
        if (at && Date.now() - (this.prs[at.key]?.at ?? 0) > PR_AGAIN) this.queue.set(at.key, at.cwd);
        cx.notify();
      })
      .trigger(badge)
      .content(this.about(t, c, pr, all));
  }

  // None with the option "pinned" off; they are kept for when it is on again.
  pins() {
    return layoutOptions().pinned === true ? (shared("mt.pins") ?? []) : [];
  }

  togglePin(id) {
    const pins = shared("mt.pins") ?? [];
    setShared("mt.pins", pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id]);
  }

  status(c) {
    if (c.status === "blocked") return { icon: "message-circle-question", label: "Needs you", color: C.blocked };
    if (c.status === "done") return { icon: "circle-check", label: "Done", color: C.done };
    if (c.status === "working") return { icon: this.motion() === "off" ? "circle-dashed" : "spinner", spin: this.motion() !== "off", label: `Working ${c.working_since ? duration(c.working_since) : ""}`, color: C.working };
    return null;
  }

  button(id, label, icon, onClick) {
    return h_flex()
      .id(id)
      .gap(4)
      .px(6)
      .py(1)
      .rounded(R(6))
      .items_center()
      .text_size(12)
      .text_color(C.muted)
      .cursor_pointer()
      .hover((s) => s.text_color(C.text).bg(C.hover))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
        cx.notify();
      })
      .when(Boolean(icon), (el) => el.child(svg(I(icon)).size(13)))
      .child(label);
  }

  // An icon alone: its name, and its shortcut if it has one, show on hover.
  icon(id, icon, name, action) {
    const key = action ? shortcut(keys(), action, "my-threads", win()?.platform === "macos") : "";
    return h_flex()
      .id(id)
      .w(28)
      .h(28)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(R(7))
      .text_color(C.muted)
      .cursor_pointer()
      .hover((s) => s.text_color(C.text).bg(C.hover))
      .tooltip(key ? `${name}  ${key}` : name)
      .accessibility_label(name)
      .child(svg(I(icon)).size(15));
  }

  // Beside the thread you're on, or in the project the list is narrowed to:
  // a new thread shouldn't start out hidden.
  terminal(rows, only) {
    const inside = !only || rows.some((r) => r.w.active && r.c.active);
    run("tab.new", inside ? {} : { space: only.first.id, folder: only.first.folder });
  }

  square(t, pj) {
    return div().w(8).h(8).rounded(R(2)).flex_none().bg(spaceColor(t, pj.first));
  }

  // The filter's button and its menu: every project, and how many threads
  // (settled ones aside) each has.
  filter(t, projects, every, scope) {
    const count = (key) => every.filter((r) => !r.c.settled && (!key || r.pj.key === key)).length;
    const choice = (pj) =>
      h_flex()
        .id(`mt-scope-${pj?.key ?? "all"}`)
        .h(32)
        .px(10)
        .gap(9)
        .items_center()
        .rounded(R(7))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          setShared("mt.project", pj?.key ?? null);
          this.picking = false;
          cx.notify();
        })
        .child(pj ? this.square(t, pj) : div().w(8).flex_none())
        .child(div().min_w(0).truncate().text_color(t.foreground).child(pj?.name ?? "All projects"))
        .when(Boolean(pj?.machine), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(pj.machine)))
        .child(div().flex_1())
        .child(div().flex_none().text_size(12).text_color(t.dim).child(String(count(pj?.key))))
        .child(h_flex().w(14).flex_none().when((scope ?? null) === (pj?.key ?? null), (el) => el.child(svg(I("check")).size(14).text_color(t.foreground))));
    return Popover.new("mt-filter-menu")
      .anchor("top_right")
      .open(this.picking)
      .on_open_change((open, cx) => {
        this.picking = open;
        cx.notify();
      })
      .trigger(
        this.icon("mt-filter", "list-filter", "Filter by project")
          .when(this.picking, (el) => el.bg(t.selected).text_color(C.text))
          .when(Boolean(scope), (el) => el.text_color(C.accent)),
      )
      .content(
        v_flex()
          .id("mt-scopes")
          .w(240)
          .max_h(360)
          .overflow_y_scrollbar()
          .p(6)
          .text_size(13)
          .rounded(R(10))
          .border(1)
          .border_color(t.border)
          .bg(t.popover)
          .shadow_lg()
          .children([null, ...projects].map(choice)),
      );
  }

  // Which project the list is narrowed to; a click shows them all again.
  narrowed(t, pj) {
    return h_flex()
      .id("mt-unscope")
      .mx(8)
      .mt(2)
      .px(10)
      .h(30)
      .gap(7)
      .items_center()
      .rounded(R(8))
      .bg(C.row)
      .text_size(12)
      .text_color(C.muted)
      .cursor_pointer()
      .hover((s) => s.bg(C.hover).text_color(C.text))
      .tooltip("Show all projects")
      .on_click((_e, cx) => {
        setShared("mt.project", null);
        cx.notify();
      })
      .child(this.square(t, pj))
      .child(div().flex_1().min_w(0).truncate().child(`Only ${pj.name}`))
      .child(svg(I("x")).size(13).flex_none());
  }

  // A tab for each agent that is a thread of its own. The label makes Herdr add
  // one, without going there. Once each: one you send back stays a subagent.
  giveTabs(cx) {
    const space = new Map(spaces().flatMap((w) => w.tabs.map((c) => [c.id, w.id])));
    const tabs = new Map(panes().filter((p) => p.terminal && space.has(p.tab)).map((p) => [p.terminal, space.get(p.tab)]));
    const fresh = ownThreads(terminals(), tabs).filter((x) => !this.given.has(x.key));
    if (!fresh.length) return;
    const live = new Set(terminals().map((x) => `${x.address}:${x.created_ms}`));
    this.given = new Set([...this.given].filter((k) => live.has(k)).concat(fresh.map((x) => x.key)));
    localStorage.setItem("given", JSON.stringify([...this.given]));
    for (const x of fresh) cx.spawn(async () => void (await exec("hc", ["label", x.address, `herdr.space=${x.space}`], { timeout: 30e3 }).catch(() => {})));
  }

  // What a thread's agent has working for it: the terminals it started with
  // `hc run`, and theirs, and Claude Code's own subagents in any of them.
  helpers(mine, all) {
    const placed = new Set(all.map((p) => p.terminal));
    const every = terminals();
    const out = [];
    const seen = new Set();
    const visit = (parent) => {
      if (seen.has(parent)) return;
      seen.add(parent);
      for (const x of every) {
        if (x.parent !== parent || placed.has(x.address) || x.state !== "live") continue;
        out.push({ id: x.address, terminal: x.address, name: x.name || x.title || x.program?.name || x.address, model: this.models[x.address], state: helperState(x.status) });
        visit(x.address);
      }
      out.push(...(this.subs[parent] ?? []).map((a) => ({ ...a, parent })));
    };
    mine.forEach((p) => visit(p.terminal));
    return out;
  }

  // A helper's terminal opens over the tab (Herdr's own peek); a subagent
  // inside Claude Code has none, so what it does shows beside its thread.
  openHelper(c, a) {
    if (a.terminal) return run("terminal.peek", { terminal: a.terminal });
    run("tab.select", { id: c.id });
    this.beside(c, a);
  }

  // mt-subagent, in a pane right of the thread: one for all its subagents.
  beside(c, a) {
    const all = panes();
    const tabs = new Set(spaces().flatMap((w) => w.tabs.map((x) => x.id)));
    setShared("mt.subagent", { ...Object.fromEntries(Object.entries(shared("mt.subagent") ?? {}).filter(([t]) => tabs.has(t))), [c.id]: { id: a.id, name: a.name, path: a.path, model: a.model, parent: a.parent } });
    if (all.some((p) => p.tab === c.id && p.mod === "mt-subagent")) return;
    const from = all.find((p) => p.terminal === a.parent) ?? this.lead(c, all);
    if (from) run("pane.split", { direction: "right", pane: from.pane, mod: "mt-subagent", props: { terminal: from.terminal } });
    return from;
  }

  // The option "follow_subagents": a subagent that starts in the thread you're
  // on opens by itself, and you keep typing where you were. In another thread it
  // waits until you go there. Those at work when Herdr starts don't.
  follow() {
    const now = Object.entries(this.subs).flatMap(([parent, list]) => list.filter((a) => a.state === "working").map((a) => ({ ...a, parent })));
    this.followed ??= new Set(now.map((a) => a.id));
    if (layoutOptions().follow_subagents !== true) {
      now.forEach((a) => this.followed.add(a.id));
      return;
    }
    const c = spaces().find((w) => w.active)?.tabs.find((c) => c.active);
    const all = panes();
    const fresh = now.filter((a) => !this.followed.has(a.id) && all.some((p) => p.tab === c?.id && p.terminal === a.parent));
    if (!fresh.length) return;
    fresh.forEach((a) => this.followed.add(a.id));
    const was = all.find((p) => p.focused);
    const opened = this.beside(c, fresh[fresh.length - 1]);
    if (opened && was) run("pane.focus", { pane: was.pane });
  }

  helper(c, a) {
    const [icon, color] = {
      blocked: ["message-circle-question", C.blocked],
      working: [this.motion() === "off" ? "circle-dashed" : "spinner", C.working],
      quiet: ["circle-dashed", C.dim],
      stopped: ["x", C.dim],
      done: ["circle-check", C.dim],
    }[a.state];
    return h_flex()
      .id(`mt-sub-${a.id}`)
      .h(22)
      .px(6)
      .gap(7)
      .items_center()
      .rounded(R(6))
      .text_size(12)
      .text_color(a.state === "working" || a.state === "blocked" ? C.muted : C.dim)
      .cursor_pointer()
      .hover((s) => s.bg(C.hover).text_color(C.text))
      .tooltip(a.state === "quiet" ? "Quiet for a while: it may have been stopped" : a.terminal ? "Open its terminal" : "See what it does")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.openHelper(c, a);
      })
      .child(svg(I(icon)).size(12).flex_none().text_color(color).when(icon === "spinner", (el) => el.spin(1000)))
      .child(div().flex_1().min_w(0).truncate().child(a.name))
      .when(Boolean(a.terminal), (el) => el.child(svg(I("terminal")).size(12).flex_none().text_color(C.dim)))
      .child(div().flex_none().text_color(C.dim).child(modelName(a.model)));
  }

  count(c, helpers) {
    const running = helpers.filter((a) => a.state === "working" || a.state === "blocked").length;
    return h_flex()
      .id(`mt-subs-${c.id}`)
      .flex_none()
      .gap(3)
      .items_center()
      .cursor_pointer()
      .text_color(helpers.some((a) => a.state === "blocked") ? C.blocked : running ? C.working : C.dim)
      .hover((s) => s.text_color(C.text))
      .tooltip(`${running} of ${helpers.length} subagents running`)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.unfolded[c.id] = !this.unfolded[c.id];
        cx.notify();
      })
      .child(svg(I("bot")).size(13))
      .child(`${running}/${helpers.length}`);
  }

  row(t, r, all, offers) {
    const { w, c, cut } = r;
    const mine = all.filter((p) => p.tab === c.id && p.terminal);
    const lead = mine.find((p) => p.focused) ?? mine.find((p) => p.program?.agent) ?? mine[0];
    const programs = [...new Map(mine.map((p) => [p.program?.key, p.program])).values()].filter((p) => p && !p.shell);
    const model = modelName(this.models[[lead, ...mine].find((p) => this.models[p?.terminal])?.terminal]);
    const st = this.status(c);
    const helpers = this.helpers(mine, all);
    // Folded, one that needs you still shows.
    const listed = this.unfolded[c.id] ? helpers : helpers.filter((a) => a.state === "blocked");
    const pr = this.pr(c, all);
    const here = w.active && c.active;
    const hovered = this.hover === c.id;
    const pinned = this.pins().includes(c.id);
    const asleep = this.asleep(c);
    const pj = this.project(w, c, all);
    // Quiet rows recede: what needs you (or what you're on) stays bright.
    const recede = !here && !hovered && c.status !== "blocked" && c.status !== "done";
    const keeps = layoutOptions().settled !== false; // off, the button closes, and says so
    const busy = cut.some((x) => this.waiting(x));
    const again = (el) => el.when(cut.length > 0, (el) => el.child(this.button(`mt-resume-${c.id}`, busy ? "Resuming…" : "Resume", "", (cx) => this.resume(all, cut, cx))));
    const right = hovered
      ? c.settled
        ? h_flex()
            .gap(2)
            .child(this.button(`mt-un-${c.id}`, "Unsettle", "", () => run("tab.unsettle", { id: c.id })))
            .child(this.button(`mt-settle-${c.id}`, this.stopping === c.id ? "Stop and close?" : "Close", "x", (cx) => this.end(w, c, cx)))
        : asleep
          ? this.button(`mt-wake-${c.id}`, "Wake", "clock", () => this.snooze(c.id, null))
          : again(h_flex().gap(2))
              .child(
                this.button(`mt-snooze-${c.id}`, "", "clock", () => {
                  this.snoozing = this.snoozing === c.id ? null : c.id;
                }).tooltip("Snooze"),
              )
              .when(layoutOptions().pinned === true, (el) =>
                el.child(this.button(`mt-pin-${c.id}`, pinned ? "Unpin" : "", "pin", () => this.togglePin(c.id)).tooltip(pinned ? "Unpin" : "Pin to top")),
              )
              .child(this.button(`mt-settle-${c.id}`, this.stopping === c.id ? "Stop and close?" : keeps ? "Settle" : "Close", keeps ? "check" : "x", (cx) => this.settle(w, c, cx)).when(this.stopping === c.id, (el) => el.text_color(C.blocked)))
      : asleep
        ? div().text_size(12).text_color(C.working).child(until(this.snoozed()[c.id].until))
        : st
          ? h_flex().gap(4).items_center().text_size(12).text_color(st.color).child(svg(I(st.icon)).size(13).flex_none().when(Boolean(st.spin), (el) => el.spin(1000))).child(st.label)
          : div().text_size(12).text_color(C.dim).child(busy ? "Resuming…" : age(c.settled ? c.settled_at : this.when(c, all)));
    const line = compact || c.settled || asleep; // one line, not two
    const folder = !lead?.cwd ? null : lead.cwd === home() ? "~" : lead.cwd.split("/").pop() || "/";
    const gone = cut.map((x) => AGENTS.find((a) => a.key === this.last[x].agent)).filter(Boolean).map((a) => ({ icon: a.icon, tint: a.key === "codex" }));
    const icons = [...programs, ...gone].filter((p) => p.icon).slice(0, 3).map((p) => glyph(p, 14, C.muted));
    // At the end of either line; alone on its line, the name needs the model's room.
    const facts = (el) =>
      el
        .when(helpers.length > 0, (el) => el.child(this.count(c, helpers)))
        .when(Boolean(pr), (el) => el.child(this.badge(t, c, pr, all)))
        .when(Boolean(model) && !line, (el) => el.child(div().flex_none().child(model)))
        .children(icons);
    const fresh = this.fresh[c.id];
    const arriving = Boolean(fresh?.moved);
    const ms = (n) => (this.motion() === "all" ? n : 1);
    return v_flex()
      .id(`mt-row-${c.id}`)
      .mx(8)
      .px(10)
      .py(line ? 5 : 6)
      .gap(line ? 0 : 1)
      .rounded(R(10))
      .cursor_pointer()
      .when(here, (el) => el.bg(C.rowOn))
      .when(!here, (el) => el.hover((s) => s.bg(C.row)))
      .relative()
      .left(arriving ? 12 : 0)
      .opacity(arriving ? 0 : recede ? 0.62 : 1)
      .transition("left", { duration: arriving ? 1 : ms(260), easing: "ease-out" })
      .transition("opacity", { duration: arriving ? 1 : ms(200), easing: "ease-out" })
      .on_hover((h, cx) => {
        if (h) this.hover = c.id;
        else if (this.hover === c.id) this.hover = null;
        if (!h && this.snoozing === c.id) this.snoozing = null;
        if (!h && this.stopping === c.id) this.stopping = null;
        cx.notify();
      })
      .on_click(() => run("tab.select", { id: c.id }))
      .on_mouse_down("right", () =>
        openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: w.id, settled: c.settled } } }),
      )
      .child(
        div()
          .id(`mt-wash-${c.id}`)
          .absolute()
          .inset_0()
          .rounded(R(10))
          .bg(c.status === "blocked" ? C.blockedBg : C.doneBg)
          .opacity(fresh?.wash ? 1 : 0)
          .transition("opacity", { duration: fresh?.wash ? 1 : ms(1600), easing: "ease-out" }),
      )
      .child(
        h_flex()
          .h(20)
          .gap(7)
          .items_center()
          .text_size(12)
          .text_color(C.dim)
          .when(line, (el) => el.child(this.square(t, pj)))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(line ? 13 : 14)
              .font_medium()
              .text_color(c.settled || asleep ? C.muted : C.text)
              .child(threadName(c, lead?.program)),
          )
          // Hovered, the buttons need the room; the pull request and the subagents are to click.
          .when(line, (el) => (hovered ? el.when(helpers.length > 0, (el) => el.child(this.count(c, helpers))).when(Boolean(pr), (el) => el.child(this.badge(t, c, pr, all))) : facts(el)))
          .when(pinned && !hovered, (el) => el.child(svg(I("pin")).size(12).flex_none().text_color(C.dim)))
          .child(div().flex_none().child(right)),
      )
      .when(!line, (el) =>
        el.child(
          h_flex()
            .h(18)
            .gap(6)
            .items_center()
            .text_size(12)
            .text_color(C.dim)
            .child(this.square(t, pj))
            .child(div().flex_none().max_w(110).truncate().child(pj.name))
            .when(Boolean(pj.machine), (el) => el.child(div().flex_none().px(5).rounded(R(4)).bg(C.row).text_size(11).child(pj.machine)))
            .when(Boolean(lead?.branch), (el) => el.child(svg(I("git-branch")).size(12).flex_none()).child(div().flex_1().min_w(0).truncate().child(lead.branch)))
            // A folder named like its project would say it twice.
            .when(!lead?.branch && Boolean(folder) && folder !== pj.name, (el) => el.child(svg(I("folder")).size(12).flex_none()).child(div().flex_1().min_w(0).truncate().child(folder)))
            .when(!lead?.branch && (!folder || folder === pj.name), (el) => el.child(div().flex_1()))
            .when(true, facts),
        ),
      )
      .when(listed.length > 0, (el) => el.child(v_flex().pt(3).pl(8).children(listed.map((a) => this.helper(c, a)))))
      .when(Boolean(offers[c.id]), (el) => el.child(this.offer(w, c, offers[c.id])))
      .when(this.snoozing === c.id, (el) =>
        el.child(
          h_flex()
            .gap(4)
            .pt(4)
            .children(
              SNOOZE.map(([label, wake], i) =>
                this.button(`mt-sn-${c.id}-${i}`, label, null, () => {
                  this.snoozing = null;
                  this.snooze(c.id, wake());
                }),
              ),
            ),
        ),
      );
  }

  // A shelf: its head, which folds it, and its rows.
  shelf(name, label, rows, draw, extra = null) {
    if (!rows.length) return [];
    const open = this.open[name];
    return [this.section(name, `${label} (${rows.length})`, open, extra), ...(open ? rows.map(draw) : [])];
  }

  section(name, label, open, extra) {
    return h_flex()
      .id(`mt-${name}`)
      .mx(18)
      .mt(10)
      .mb(4)
      .gap(8)
      .items_center()
      .text_size(12)
      .text_color(C.dim)
      .cursor_pointer()
      .hover((s) => s.text_color(C.muted))
      .on_click((_e, cx) => {
        this.open[name] = !open;
        localStorage.setItem(`open.${name}`, String(!open));
        cx.notify();
      })
      .child(label)
      .child(div().flex_1().h(1).bg(C.line))
      .when(Boolean(extra), (el) => el.child(extra))
      .child(svg(I(open ? "chevron-down" : "chevron-right")).size(13));
  }

  render(cx) {
    this.findRepos(cx);
    const t = paint();
    const all = panes();
    const ps = spaces();
    const lost = cutOff(this.last, all, pids());
    const every = ps.flatMap((w) => w.tabs.map((c) => ({ w, c, pj: this.project(w, c, all), cut: all.filter((p) => p.tab === c.id && lost.has(p.terminal)).map((p) => p.terminal) })));
    const projects = [...new Map(every.map((r) => [r.pj.key, r.pj])).values()];
    // A project with no threads left doesn't leave the list empty.
    const only = projects.find((p) => p.key === shared("mt.project"));
    const scope = only?.key;
    const rows = every.filter((r) => !scope || r.pj.key === scope);
    const pins = this.pins();
    const awake = (r) => !r.c.settled && !this.asleep(r.c);
    const pinned = pins.map((id) => rows.find((r) => r.c.id === id && awake(r))).filter(Boolean);
    const busy = (r) => layoutOptions().working !== false && r.c.status === "working";
    const rest = rows.filter((r) => awake(r) && !pins.includes(r.c.id));
    const needs = (r) => r.c.status === "blocked";
    // One with nothing said yet counts from when it was opened.
    const opened = new Map(terminals().map((x) => [x.address, x.created_ms]));
    const times = new Map(every.map((r) => [r.c.id, this.when(r.c, all) || Math.max(0, ...all.filter((p) => p.tab === r.c.id).map((p) => opened.get(p.terminal) ?? 0))]));
    const recent = (a, b) => times.get(b.c.id) - times.get(a.c.id);
    const cut = (r) => r.cut.length > 0 && !r.c.status; // beside a running agent, the row only offers Resume
    const active = rest.filter((r) => !busy(r) && !cut(r)).sort((a, b) => needs(b) - needs(a) || recent(a, b));
    const interrupted = rest.filter(cut).sort(recent);
    const working = rest.filter(busy).sort((a, b) => (b.c.working_since ?? 0) - (a.c.working_since ?? 0));
    const snoozed = rows.filter((r) => this.asleep(r.c)).sort((a, b) => this.snoozed()[a.c.id].until - this.snoozed()[b.c.id].until);
    const settled = rows.filter((r) => r.c.settled).sort((a, b) => (b.c.settled_at ?? 0) - (a.c.settled_at ?? 0));

    const place = (r) => (r.c.settled ? "settled" : this.asleep(r.c) ? "snoozed" : pins.includes(r.c.id) ? "pinned" : needs(r) ? "needs" : cut(r) ? "interrupted" : busy(r) ? "working" : "active");
    this.notice(every.map((r) => ({ id: r.c.id, status: r.c.status, place: place(r) })), cx);

    const offers = this.offers(every, all);
    const draw = (r) => this.row(t, r, all, offers);
    const tool = (id, icon, label, onClick) =>
      h_flex()
        .id(id)
        .mx(8)
        .px(10)
        .h(34)
        .gap(10)
        .items_center()
        .rounded(R(8))
        .text_size(14)
        .text_color(C.muted)
        .cursor_pointer()
        .hover((s) => s.bg(C.row).text_color(C.text))
        .on_click(onClick)
        .child(svg(I(icon)).size(16))
        .child(div().flex_1().child(label));

    return v_flex()
      .size_full()
      .bg(C.bg)
      .text_color(C.text)
      .pt(4)
      .child(
        h_flex()
          .child(div().flex_1().child(tool("mt-search", "search", "Search", () => run("mod.open", { name: "mt-search" }))))
          .when(projects.length > 1, (el) => el.child(this.filter(t, projects, every, scope)))
          .child(this.icon("mt-term", "terminal", "New terminal", "tab.new").on_click(() => this.terminal(rows, only)))
          .child(this.icon("mt-new", "square-pen", "New thread", "mod.open:mt-new").on_click(() => run("mod.open", { name: "mt-new" })))
          .pr(10),
      )
      .when(Boolean(only), (el) => el.child(this.narrowed(t, only)))
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .pt(8)
          .gap(2)
          .children(pinned.map(draw))
          .when(pinned.length > 0, (el) => el.child(div().mx(18).my(6).h(1).bg(C.line)))
          .children(active.map(draw))
          .children(this.shelf("interrupted", "Interrupted", interrupted, draw, interrupted.length > 1 ? this.button("mt-resume-all", "Resume all", "", (cx) => this.resume(all, interrupted.flatMap((r) => r.cut), cx)) : null))
          .children(this.shelf("working", "Working", working, draw))
          .children(this.shelf("snoozed", "Snoozed", snoozed, draw))
          .children(this.shelf("settled", "Settled", settled, draw))
          .child(div().h(12)),
      )
      .child(
        h_flex()
          .h(44)
          .px(14)
          .gap(4)
          .items_center()
          .border_t(1)
          .border_color(C.line)
          .child(this.icon("mt-settings", "settings", "Herdr settings", "app.settings").on_click(() => run("app.settings", { section: "look" })))
          .child(this.icon("mt-options", "sliders", "Threads settings").on_click(() => run("mod.open", { name: "mt-settings" })))
          .child(this.icon("mt-keys", "keyboard", "Keyboard shortcuts", "app.help").on_click(() => run("app.help"))),
      );
  }
}
