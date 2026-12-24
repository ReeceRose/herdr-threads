// Modified from herdr-layout-examples (Apache-2.0); see NOTICE.
//
// my-threads' sidebar: every tab of every space as one inbox
// of work. Pinned on top (the option "pinned"), then the threads that need you, then the other active ones (newest
// first; other activity never reshuffles), then the shelves: working (its agent is busy; the option
// "working"), snoozed and settled. A shelf stays folded or open as you left
// it; folded, it hides all its rows. A row is two lines: its name, and its
// status (needs you, done, working for how long) or how long since it last
// changed; then its project, its branch, its agent's model (read from the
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
// you clear it; the prompt opens a plain terminal, the pen a new thread. A branch with a pull request shows its number and state (from
// `gh`, refreshed every few minutes); click it to open. Pins and snoozes
// are this layout's own (shared "mt.pins", "mt.snoozed"); a snoozed thread
// wakes on time or when its agent needs you. Settling puts the thread on the
// settled shelf, still running: opening it, or its agent needing you, brings it
// back (Herdr's tab.settle), and Close there ends it. With the option "settled"
// off, the row's button is Close instead: the tab goes and its terminals end (a
// busy agent's asks for a second click). Search finds a closed conversation again
// and resumes it. The options are set in mt-settings.
// A busy agent's icon spins; a row that changes shelf slides in, and one that
// is done or needs you lights up once in that color (the option "motion").

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Popover } from "gpui-base";
import { spaces, panes, run, shared, setShared, openOverlay, notify, exec, appHome, layoutOptions, keys, home, window as win } from "herdr";
import { C, R, paint, compact, spaceColor, threadName, nameOf, autoNamed, enabled, inUse } from "./ui.js";
import { modelName } from "./model.js";
import { changes } from "./motion.js";
import { renames } from "./titles.js";
import { shortcut } from "./keys.js";

const PR = {
  OPEN: { icon: "git-pull-request", color: "add" },
  MERGED: { icon: "git-merge", color: "merged" },
  CLOSED: { icon: "git-pull-request-closed", color: "del" },
};
const PR_EVERY = 180e3;
const MODELS_EVERY = 3e3;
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

const num = (id) => Number(String(id).replace(/\D/g, "")) || 0;

function glyph(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Threads extends View {
  init(_props, cx) {
    this.hover = null;
    this.open = Object.fromEntries(["working", "snoozed", "settled"].map((s) => [s, (localStorage.getItem(`open.${s}`) ?? String(s === "working")) === "true"]));
    this.snoozing = null; // the row showing its snooze choices
    this.stopping = null; // the busy row whose Close was clicked once
    this.picking = false;
    this.repos = {}; // folder -> { key, name } | null

    this.prs = {}; // "folder|branch" -> { number, state, url } | null
    this.asked = {}; // "folder|branch" -> when
    this.queue = [];
    this.seen = {}; // tab -> its row at the last render
    this.fresh = {}; // tab -> what just changed, for the first frame of its animation
    this.models = {}; // terminal -> its agent's model
    // Durations tick: by the second while one shows seconds ("Working 12s"),
    // else twice a minute ("3m"). Each tick redraws this whole list.
    this.ticks = 0;
    cx.timer.every(1000, (cx) => {
      const now = Date.now();
      const seconds = spaces().some((w) => w.tabs.some((c) => c.status === "working" && c.working_since && now - c.working_since < 61000));
      if (seconds || ++this.ticks % 30 === 0) cx.notify();
    });
    cx.timer.every(1500, (cx) => this.lookup(cx));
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

  // Asked again and again: /model changes it mid-thread, and /clear starts
  // another conversation, with its own title.
  findModels(cx) {
    if (this.modeling || !panes().some((p) => p.terminal && p.program?.agent)) return;
    this.modeling = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", ["-I", `${appHome()}/mods/mt-search/history.py`, "--models"], { timeout: 30e3 });
        const { models, ...named } = JSON.parse(r.stdout);
        if (JSON.stringify(models) !== JSON.stringify(this.models)) {
          this.models = models;
          cx.notify();
        }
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
    this.forget(c.id);
  }

  // Its pin and snooze.
  forget(id) {
    if ((shared("mt.pins") ?? []).includes(id)) this.togglePin(id);
    if (this.snoozed()[id]) this.snooze(id, null);
  }

  // Closes the thread: the tab goes and its terminals end. An agent
  // in the middle of something is only stopped on a second click. A linked
  // worktree's last thread leaves the worktree, and asks whether to keep it
  // (mt-worktree), or only says so with the option "ask_worktree" off.
  end(w, c, cx) {
    if ((c.status === "working" || c.status === "blocked") && this.stopping !== c.id) {
      this.stopping = c.id;
      return;
    }
    this.stopping = null;
    const repo = this.repos[JSON.stringify([w.machine ?? null, w.folder])];
    const last = repo?.linked && !inUse([w.folder, repo.top], w.machine, c.id);
    const terminals = panes().filter((p) => p.tab === c.id && p.terminal).map((p) => p.terminal);
    run("tab.close", { id: c.id, confirmed: true });
    this.forget(c.id);
    if (!last) return;
    if (enabled("ask_worktree")) openOverlay({ mod: "mt-worktree", kind: "dialog", modal: true, frame: "none", width: 440, props: { folder: w.folder, machine: w.machine, tab: c.id, terminals } });
    else this.remind(w, cx);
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

  // The pull request of a branch, asked of `gh` at most every few minutes.
  pr(cwd, branch, on) {
    if (!cwd || !branch || DEFAULT_BRANCHES.includes(branch)) return null;
    const key = JSON.stringify([on ?? null, cwd, branch]);
    if (!(Date.now() - (this.asked[key] ?? 0) < PR_EVERY) && !this.queue.includes(key)) this.queue.push(key);
    return this.prs[key] ?? null;
  }

  lookup(cx) {
    if (this.looking || !this.queue.length) return;
    this.looking = true;
    const keys = this.queue.splice(0);
    cx.spawn(async (cx) => {
      for (const key of keys) {
        const [on, cwd, branch] = JSON.parse(key);
        this.asked[key] = Date.now();
        const r = await exec("gh", ["pr", "list", "--head", branch, "--state", "all", "--limit", "1", "--json", "number,state,url"], { cwd, on }).catch(() => ({ code: 1 }));
        let found = null;
        try {
          found = r.code === 0 ? (JSON.parse(r.stdout)[0] ?? null) : null;
        } catch {}
        this.prs[key] = found;
      }
      this.looking = false;
      cx.notify();
    });
  }

  badge(c, pr) {
    const look = PR[pr.state] ?? PR.OPEN;
    return h_flex()
      .id(`mt-pr-${c.id}`)
      .flex_none()
      .gap(3)
      .items_center()
      .text_color(C[look.color])
      .cursor_pointer()
      .hover((s) => s.opacity(0.8))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        const p = win()?.platform;
        if (p === "windows") exec("explorer.exe", [pr.url]);
        else exec(p === "macos" ? "open" : "xdg-open", [pr.url]);
      })
      .child(svg(I(look.icon)).size(12))
      .child(`#${pr.number}`);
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

  row(t, r, all) {
    const { w, c } = r;
    const mine = all.filter((p) => p.tab === c.id && p.terminal);
    const lead = mine.find((p) => p.focused) ?? mine.find((p) => p.program?.agent) ?? mine[0];
    const programs = [...new Map(mine.map((p) => [p.program?.key, p.program])).values()].filter((p) => p && !p.shell);
    const model = modelName(this.models[[lead, ...mine].find((p) => this.models[p?.terminal])?.terminal]);
    const st = this.status(c);
    const pr = this.pr(lead?.cwd, lead?.branch, w.machine);
    const here = w.active && c.active;
    const hovered = this.hover === c.id;
    const pinned = this.pins().includes(c.id);
    const asleep = this.asleep(c);
    const pj = this.project(w, c, all);
    // Quiet rows recede: what needs you (or what you're on) stays bright.
    const recede = !here && !hovered && c.status !== "blocked" && c.status !== "done";
    const keeps = layoutOptions().settled !== false; // off, the button closes, and says so
    const right = hovered
      ? c.settled
        ? h_flex()
            .gap(2)
            .child(this.button(`mt-un-${c.id}`, "Unsettle", "", () => run("tab.unsettle", { id: c.id })))
            .child(this.button(`mt-settle-${c.id}`, this.stopping === c.id ? "Stop and close?" : "Close", "x", (cx) => this.end(w, c, cx)))
        : asleep
          ? this.button(`mt-wake-${c.id}`, "Wake", "clock", () => this.snooze(c.id, null))
          : h_flex()
              .gap(2)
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
          : div().text_size(12).text_color(C.dim).child(age(c.settled ? c.settled_at : c.changed_at));
    const line = compact || c.settled || asleep; // one line, not two
    const folder = !lead?.cwd ? null : lead.cwd === home() ? "~" : lead.cwd.split("/").pop() || "/";
    const icons = programs.filter((p) => p.icon).slice(0, 3).map((p) => glyph(p, 14, C.muted));
    // At the end of either line; alone on its line, the name needs the model's room.
    const facts = (el) =>
      el
        .when(Boolean(pr), (el) => el.child(this.badge(c, pr)))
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
          // Hovered, the buttons need the room; the pull request is one to click.
          .when(line, (el) => (hovered ? el.when(Boolean(pr), (el) => el.child(this.badge(c, pr))) : facts(el)))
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
  shelf(name, label, rows, draw) {
    if (!rows.length) return [];
    const open = this.open[name];
    return [this.section(name, `${label} (${rows.length})`, open), ...(open ? rows.map(draw) : [])];
  }

  section(name, label, open) {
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
      .child(svg(I(open ? "chevron-down" : "chevron-right")).size(13));
  }

  render(cx) {
    this.findRepos(cx);
    const t = paint();
    const all = panes();
    const ps = spaces();
    const every = ps.flatMap((w) => w.tabs.map((c) => ({ w, c, pj: this.project(w, c, all) })));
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
    const active = rest.filter((r) => !busy(r)).sort((a, b) => needs(b) - needs(a) || num(b.c.id) - num(a.c.id));
    const working = rest.filter(busy).sort((a, b) => (b.c.working_since ?? 0) - (a.c.working_since ?? 0));
    const snoozed = rows.filter((r) => this.asleep(r.c)).sort((a, b) => this.snoozed()[a.c.id].until - this.snoozed()[b.c.id].until);
    const settled = rows.filter((r) => r.c.settled).sort((a, b) => (b.c.settled_at ?? 0) - (a.c.settled_at ?? 0));

    const place = (r) => (r.c.settled ? "settled" : this.asleep(r.c) ? "snoozed" : pins.includes(r.c.id) ? "pinned" : needs(r) ? "needs" : busy(r) ? "working" : "active");
    this.notice(every.map((r) => ({ id: r.c.id, status: r.c.status, place: place(r) })), cx);

    const draw = (r) => this.row(t, r, all);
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
