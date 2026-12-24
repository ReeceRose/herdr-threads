// Search: every open thread, whatever runs in
// it, and every past Claude Code and Codex conversation on this computer, by
// what was said in it. Open threads come first; Enter goes there. A past
// conversation resumes in a new tab, in its folder. Empty, it lists what you
// did lately. ↑/↓ move, Tab changes the agent, Esc closes.
// history.py reads the agents' transcripts (see there to add an agent).

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { spaces, panes, run, exec, props, closeOverlay, appHome, checking } from "herdr";
import { R, paint, threadName, autoNamed } from "./ui.js";

// Agents with a searchable history: its key in history.py, its name, its
// program keys in panes(), and the command that resumes a conversation.
const AGENTS = [
  { key: "claude", name: "Claude", icon: "icons/claude.svg", program: /claude/i, resume: (id) => ["claude", "--resume", id] },
  { key: "codex", name: "Codex", icon: "icons/codex.svg", program: /codex/i, resume: (id) => ["codex", "resume", id] },
];
const LIMIT = 40;
const WAIT = 90; // ms after a key before searching
const START = "\x02"; // around the matching words of a snippet
const END = "\x03";
const I = (name) => `mods/mt-search/${name}.svg`;
const base = (path) => (path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";

function age(ms) {
  const m = Math.floor(Math.max(0, Date.now() - ms) / 60e3);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return m < 1440 * 60 ? `${Math.floor(m / 1440)}d` : `${Math.floor(m / 43200)}mo`;
}

export default class Search extends View {
  init(_props, cx) {
    this.query = "";
    this.agent = null; // a key of AGENTS, or null: all
    this.at = 0;
    this.sessions = [];
    this.live = {}; // "claude:<session>" -> terminal
    this.answered = null; // the query the sessions answer
    this.error = "";
    this.asked = 0;
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Search threads and conversations…" });
    this.input.on("change", (_e, cx) => {
      this.query = this.input.value();
      this.changed(cx, WAIT);
    });
    this.input.on("submit", (_e, cx) => {
      // Enter before the answer: wait for it, or it would open an older hit.
      if (this.answered === this.query || this.error) this.go(this.rows()[this.at], cx);
      else this.entered = true;
    });
    this.input.focus();
    if (!checking()) this.look(cx, true);
  }

  changed(cx, wait) {
    this.at = 0;
    this.entered = false;
    this.scroll.scroll_to_item(0);
    const turn = ++this.asked;
    cx.timer.after(wait, (cx) => {
      if (turn === this.asked) this.look(cx, false);
    });
    cx.notify();
  }

  // Asks history.py. Only the newest question's answer is shown. Opening
  // shows what is indexed at once, then again with what changed since.
  look(cx, opening) {
    const turn = ++this.asked;
    const query = this.query;
    const args = ["-I", `${appHome()}/mods/mt-search/history.py`, `--query=${query}`, "--limit", String(LIMIT)];
    if (this.agent) args.push("--agent", this.agent);
    const ask = async (cx, more) => {
      const r = await exec("python3", [...args, ...more], { timeout: 120e3 });
      if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "history.py failed");
      const found = JSON.parse(r.stdout);
      if (found.live) this.live = found.live;
      if (turn === this.asked) {
        this.sessions = found.sessions;
        this.answered = query;
        this.error = "";
        if (this.entered) {
          this.entered = false;
          this.go(this.rows()[this.at], cx);
        }
      }
      cx.notify();
    };
    cx.spawn(async (cx) => {
      try {
        if (opening) {
          await ask(cx, []);
          this.syncing = true;
          cx.notify();
          await ask(cx, ["--sync", "--live"]);
          this.syncing = false;
          // Typed meanwhile: that answer may predate the sync.
          if (turn !== this.asked) this.look(cx, false);
        } else await ask(cx, []);
      } catch (error) {
        this.syncing = false;
        if (turn === this.asked) this.error = String(error?.message ?? error);
      }
      cx.notify();
    });
  }

  // What the list shows, in order: open threads, then past conversations.
  rows() {
    const all = panes();
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    const filter = AGENTS.find((a) => a.key === this.agent);
    const tabOf = new Map(all.filter((p) => p.terminal).map((p) => [p.terminal, p.tab]));
    const said = new Map(); // tab -> its conversation, when that is a hit
    const past = [];
    for (const s of this.sessions) {
      const terminal = this.live[`${s.agent}:${s.id}`];
      const tab = tabOf.get(terminal);
      if (!tab) past.push({ kind: "past", key: `${s.agent}:${s.id}`, s, terminal });
      else if (!said.has(tab)) said.set(tab, { ...s, terminal });
    }
    const open = spaces()
      .flatMap((w) => w.tabs.map((c) => {
        const mine = all.filter((p) => p.tab === c.id && p.terminal);
        const lead = mine.find((p) => p.program?.agent) ?? mine.find((p) => p.focused) ?? mine[0];
        return { kind: "open", key: c.id, w, c, mine, lead, s: said.get(c.id) };
      }))
      .filter((r) => !filter || r.mine.some((p) => filter.program.test(`${p.program?.key} ${p.app}`)))
      .filter((r) => {
        const text = [r.c.name, r.w.name, r.w.machine, ...r.mine.flatMap((p) => [p.title, p.name, p.program?.name, p.branch, base(p.cwd)])].join(" ").toLowerCase();
        return words.every((x) => text.includes(x)) || (r.s && this.answered === this.query);
      })
      // Where you are goes last, so Enter goes back to the thread before.
      .sort((a, b) => (a.w.active && a.c.active) - (b.w.active && b.c.active) || (b.c.changed_at ?? 0) - (a.c.changed_at ?? 0));
    return [...open, ...past];
  }

  go(r, cx) {
    if (!r) return;
    if (r.kind === "open") {
      closeOverlay(props().overlay);
      if (r.s?.terminal) run("pane.focus", { terminal: r.s.terminal });
      else run("tab.select", { id: r.c.id });
      return;
    }
    const { s } = r;
    // Running without a tab (another agent's helper): look at it, don't start it twice.
    if (r.terminal) {
      closeOverlay(props().overlay);
      run("terminal.peek", { terminal: r.terminal });
      return;
    }
    if (!s.there) {
      this.error = `Can't resume: ${s.cwd ?? "its folder"} is gone.`;
      cx.notify();
      return;
    }
    closeOverlay(props().overlay);
    const argv = AGENTS.find((a) => a.key === s.agent).resume(s.id);
    // Beside the project's other threads if it has a space here, else a new one.
    const tabs = new Map(panes().filter((p) => p.cwd === s.cwd).map((p) => [p.tab, p]));
    const w = spaces().find((x) => !x.machine && (x.folder === s.cwd || x.tabs.some((c) => tabs.has(c.id))));
    if (s.title) autoNamed(s.title);
    if (w) run("tab.new", { space: w.id, folder: s.cwd, name: s.title, argv });
    else run("space.new", { machine: "", folder: s.cwd, tab: s.title, argv });
  }

  key(e, cx) {
    const n = this.rows().length;
    if (e.key === "escape") return closeOverlay(props().overlay);
    if (e.key === "down" || e.key === "up") {
      if (n) this.at = (this.at + (e.key === "down" ? 1 : n - 1)) % n;
      this.reveal = true;
    } else if (e.key === "tab") {
      const keys = [null, ...AGENTS.map((a) => a.key)];
      this.pick(keys[(keys.indexOf(this.agent) + (e.modifiers.shift ? keys.length - 1 : 1)) % keys.length], cx);
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  pick(agent, cx) {
    this.agent = agent;
    this.input.focus();
    this.changed(cx, 0);
  }

  // "…the \x02login\x03 page…" with the matches lit.
  snippet(t, s) {
    const parts = s.snippet.split(START).flatMap((part, i) => {
      if (i === 0) return [[part, false]];
      const [hit, rest = ""] = part.split(END);
      return [[hit, true], [rest, false]];
    });
    return h_flex()
      .min_w(0)
      .overflow_hidden()
      .whitespace_nowrap()
      .child(div().flex_none().text_color(t.muted).child(s.role === "user" ? "You:\u00a0" : ""))
      // Spaces at a part's ends would collapse.
      .children(parts.filter(([x]) => x).map(([x, hit]) => div().flex_none().text_color(hit ? t.accent : t.dim).when(hit, (el) => el.font_semibold()).child(x.replace(/^ | $/g, "\u00a0"))));
  }

  icon(t, icon, tint, size) {
    if (!icon) return svg(I("folder")).size(size).flex_none().text_color(t.dim);
    return tint ? svg(icon).size(size).flex_none().text_color(t.muted) : image(icon).w(size).h(size).flex_none();
  }

  row(t, r, i, programs) {
    const open = r.kind === "open";
    const on = i === this.at;
    const { s } = r;
    const program = open ? r.lead?.program : programs.get(s.agent);
    const title = open ? (r.c.named ? r.c.name : s?.title || r.lead?.title || threadName(r.c, r.lead?.program)) : s.title;
    const where = open ? [base(r.lead?.cwd) || r.w.name, r.w.machine, r.lead?.branch] : [base(s.cwd), s.branch];
    const status = open && { blocked: ["Needs you", t.blocked], working: ["Working", t.working], done: ["Done", t.done] }[r.c.status];
    const right = status || [open ? (r.w.active && r.c.active ? "Here" : r.c.settled ? "Settled" : "Open") : r.terminal ? "Running" : s.there ? age(s.updated) : "Folder gone", t.dim];
    return h_flex()
      .id(`ms-${r.key}`)
      .flex_none()
      .mx(8)
      .px(10)
      .py(7)
      .gap(10)
      .items_center()
      .rounded(R(8))
      .cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((x) => x.bg(t.hover)))
      .on_click((_e, cx) => this.go(r, cx))
      .child(this.icon(t, program?.icon, program?.tint, 16))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(1)
          .child(div().truncate().text_color(!open && !s.there ? t.dim : t.foreground).child(title))
          .child(div().truncate().text_size(12).text_color(t.dim).child(where.filter(Boolean).join(" · ")))
          .when(Boolean(s?.snippet) && this.query.trim() !== "", (el) => el.child(div().text_size(12).overflow_hidden().child(this.snippet(t, s)))),
      )
      .child(div().flex_none().text_size(12).text_color(right[1]).child(right[0]));
  }

  chip(t, key, name) {
    const on = this.agent === key;
    return div()
      .id(`ms-agent-${key ?? "all"}`)
      .px(9)
      .py(3)
      .rounded(R(7))
      .text_size(12)
      .cursor_pointer()
      .text_color(on ? t.foreground : t.dim)
      .when(on, (el) => el.bg(t.selected))
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => this.pick(key, cx))
      .child(name);
  }

  render() {
    const t = paint();
    const rows = this.rows();
    this.at = Math.max(0, Math.min(this.at, rows.length - 1));
    const programs = new Map(AGENTS.map((a) => [a.key, panes().find((p) => a.program.test(p.program?.key ?? ""))?.program ?? { icon: a.icon, tint: a.key === "codex" }]));
    const head = (label) => div().flex_none().px(18).pt(8).pb(4).text_size(12).text_color(t.dim).child(label);
    const list = [];
    rows.forEach((r, i) => {
      if (r.kind !== rows[i - 1]?.kind) list.push(head(r.kind === "open" ? "Open threads" : this.query.trim() ? "Past conversations" : "Recent conversations"));
      if (i === this.at && this.reveal) this.scroll.scroll_to_item(i === 0 ? 0 : list.length);
      list.push(this.row(t, r, i, programs));
    });
    this.reveal = false;
    const waiting = this.answered !== this.query;
    const past = rows[this.at]?.kind === "past";
    const hint = (k, what) => h_flex().gap(5).items_center().child(div().px(5).rounded(R(4)).border_1().border_color(t.border).child(k)).child(what);
    return v_flex()
      .id("mt-search")
      .track_focus(this.handle)
      .size_full()
      .min_h(0)
      .rounded(R(16))
      .overflow_hidden()
      .border(1)
      .border_color(t.border)
      .bg(t.popover)
      .shadow_2xl()
      .text_size(14)
      .text_color(t.foreground)
      .on_key_down((e, cx) => this.key(e, cx))
      .child(
        h_flex()
          .h(50)
          .flex_none()
          .px(18)
          .gap(10)
          .items_center()
          .child(svg(I("search")).size(16).flex_none().text_color(t.dim))
          .child(Input.new(this.input).flex_1().h_full().text_size(14).text_color(t.foreground)),
      )
      .child(
        h_flex()
          .flex_none()
          .px(12)
          .pb(8)
          .gap(4)
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(this.chip(t, null, "All"))
          .children(AGENTS.map((a) => this.chip(t, a.key, a.name)))
          .child(div().flex_1())
          .when(Boolean(this.syncing), (el) => el.child(div().pr(6).text_size(12).text_color(t.dim).child("Updating…"))),
      )
      .child(
        v_flex()
          .id("ms-list")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .track_scroll(this.scroll)
          .pb(8)
          .children(list)
          .when(rows.length === 0, (el) => el.child(div().py(48).w_full().text_center().text_color(t.dim).child(waiting && !this.error ? "Searching…" : "Nothing found."))),
      )
      .when(Boolean(this.error), (el) => el.child(div().flex_none().px(18).py(6).text_size(12).text_color(t.blocked).child(this.error)))
      .child(
        h_flex()
          .h(38)
          .flex_none()
          .px(16)
          .gap(16)
          .items_center()
          .border_t(1)
          .border_color(t.border)
          .text_size(12)
          .text_color(t.dim)
          .child(hint("↑↓", "Navigate"))
          .child(hint("Enter", past ? "Resume" : "Go"))
          .child(hint("Tab", "Agent"))
          .child(hint("Esc", "Close"))
          .child(div().flex_1())
          .child(
            h_flex()
              .id("ms-new")
              .gap(6)
              .items_center()
              .cursor_pointer()
              .hover((s) => s.text_color(t.foreground))
              .on_click(() => {
                closeOverlay(props().overlay);
                run("mod.open", { name: "mt-new" });
              })
              .child(svg(I("square-pen")).size(14))
              .child("New thread"),
          ),
      );
  }
}
