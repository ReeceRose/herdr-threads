// Search: every open thread, whatever runs in
// it, and every past Claude Code and Codex conversation on this computer, by
// what was said in it. Open threads come first; Enter goes there. A past
// conversation resumes in a new tab, in its folder. Empty, it lists what you
// did lately. "Quoted words" are found as they stand; in:, branch:, agent:,
// since: and before: narrow it (query.js), and so do the chips. The last row
// starts a new thread with what you typed. ↑/↓ move, Tab changes the agent, Esc closes.
// Beside the list, the picked conversation (the option "search_preview"): what
// it began with, where the words are in it and how it ended; go on from a copy
// of it, copy its last reply, or start a new thread that knows about it. When
// its worktree was removed, it can be made again if the branch is still there.
// history.py reads the agents' transcripts (see there to add an agent).

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle, TextView } from "gpui-base";
import { spaces, panes, focused, run, exec, props, closeOverlay, setShared, checking, nextCommand, notify, keys, window as win } from "herdr";
import { R, paint, threadName, enabled } from "./ui.js";
import { AGENTS, base, age, history, inside, resume } from "./past.js";
import { parse, parts, marks } from "./query.js";

const LIMIT = 40;
const WAIT = 90; // ms after a key before searching
const START = "\x02"; // around the matching words of a snippet
const END = "\x03";
const LIST = 680; // the list's width; the preview gets the rest
const I = (name) => `mods/mt-search/${name}.svg`;
// The time chip's choices, as `since:` takes them.
const TIMES = [[null, "Any time"], ["today", "Today"], ["week", "This week"], ["month", "This month"]];
const spelled = (key) => key.split("-").map((k) => ({ cmd: "⌘", shift: "⇧", enter: "↩", ctrl: win()?.platform === "macos" ? "⌃" : "Ctrl+" })[k] ?? k.toUpperCase()).join("");
const id = (s) => `${s.agent}:${s.id}`;

export default class Search extends View {
  init(_props, cx) {
    this.query = "";
    this.agent = null; // a key of AGENTS, or null: all
    this.time = 0; // which of TIMES
    this.project = null; // the main folder of the project you are in
    this.here = false; // only that project's
    this.shown = null; // the previewed conversation, from history.py
    this.wanted = null; // the one asked for
    this.width = 0;
    this.at = 0;
    this.sessions = [];
    this.live = {}; // "claude:<session>" -> terminal
    this.answered = null; // the question() the sessions answer
    this.then = null; // what to do once they do
    this.error = "";
    this.asked = 0;
    this.scroll = ScrollHandle.new();
    this.reading = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Search threads and conversations…" });
    this.input.on("change", (_e, cx) => {
      this.query = this.input.value();
      this.changed(cx, WAIT);
    });
    this.input.on("submit", (_e, cx) => {
      // Enter before the answer: wait for it, or it would open an older hit.
      this.ready(cx, (cx) => this.go(this.rows()[this.at], cx));
    });
    this.input.focus();
    if (checking()) return;
    this.look(cx, true);
    this.findProject(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "here") this.toggleHere(cx);
        else if (c === "time") this.nextTime(cx);
        else this.ready(cx, (cx) => this.act(c, cx));
        cx.notify();
      }
    });
  }

  findProject(cx) {
    const f = focused();
    if (!f?.cwd || f.terminal?.includes("/")) return; // history is this computer's
    cx.spawn(async (cx) => {
      const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: f.cwd }).catch(() => ({ code: 1 }));
      const dir = r.code === 0 ? r.stdout.trim() : "";
      this.project = dir ? (dir.endsWith("/.git") ? dir.slice(0, -5) : dir) : null;
      cx.notify();
    });
  }

  toggleHere(cx) {
    if (!this.project) return;
    this.here = !this.here;
    this.input.focus();
    this.changed(cx, 0);
  }

  nextTime(cx) {
    this.time = (this.time + 1) % TIMES.length;
    this.input.focus();
    this.changed(cx, 0);
  }

  // What to look for: the typed filters win over the chips.
  asking() {
    const q = parse(this.query, AGENTS.map((a) => a.key));
    const chip = TIMES[this.time][0];
    return { ...q, agent: q.agent ?? this.agent, since: q.since ?? (chip && parse(`since:${chip}`, []).since), project: this.here ? this.project : null };
  }

  // The words and the chips. Not asking(): "3d" is another time each time.
  question() {
    return JSON.stringify([this.query, this.agent, this.time, this.here && this.project]);
  }

  current() {
    return this.answered === this.question();
  }

  // Now, or when the answer is in: until then the rows are an older one's.
  ready(cx, what) {
    if (this.current() || this.error) what(cx);
    else this.then = what;
  }

  changed(cx, wait) {
    this.at = 0;
    this.then = null;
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
    const question = this.question();
    const q = this.asking();
    const args = [`--query=${q.text}`, "--limit", String(LIMIT)];
    for (const [name, value] of [["agent", q.agent], ["in", q.within], ["branch", q.branch], ["project", q.project], ["since", q.since], ["until", q.until]]) {
      if (value !== null) args.push(`--${name}=${typeof value === "number" ? Math.round(value) : value}`);
    }
    const ask = async (cx, more) => {
      const found = await history([...args, ...more]);
      if (found.live) this.live = found.live;
      if (turn === this.asked) {
        this.sessions = found.sessions;
        this.answered = question;
        this.error = "";
        const then = this.then;
        this.then = null;
        then?.(cx);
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
    const q = this.asking();
    const words = parts(q.text);
    const filter = AGENTS.find((a) => a.key === q.agent);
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
        if (r.s && this.current()) return true; // history.py looked at the filters
        const folders = [...new Set([r.w.folder, ...r.mine.map((p) => p.cwd)])].filter(Boolean);
        if (q.project && (r.w.machine || !folders.some((f) => inside(f, q.project)))) return false;
        if (q.within && ![r.w.name, ...folders.map(base)].some((x) => x.toLowerCase().includes(q.within))) return false;
        if (q.branch && !r.mine.some((p) => p.branch?.toLowerCase().includes(q.branch))) return false;
        if ((q.since !== null && (r.c.changed_at ?? 0) < q.since) || (q.until !== null && (r.c.changed_at ?? 0) >= q.until)) return false;
        const text = [r.c.name, r.w.name, r.w.machine, ...r.mine.flatMap((p) => [p.title, p.name, p.program?.name, p.branch, base(p.cwd)])].join(" ").toLowerCase();
        return words.every((x) => text.includes(x));
      })
      // Where you are goes last, so Enter goes back to the thread before.
      .sort((a, b) => (a.w.active && a.c.active) - (b.w.active && b.c.active) || (b.c.changed_at ?? 0) - (a.c.changed_at ?? 0));
    // Once the answer is in, or Enter would beat it.
    const fresh = q.text && this.current() ? [{ kind: "new", key: "new", text: q.text }] : [];
    return [...open, ...past, ...fresh];
  }

  close() {
    closeOverlay(props().overlay);
  }

  // Opens New thread with a message, a folder or conversations to know about.
  begin(what) {
    this.close();
    setShared("mt.handoff", { ...what, at: Date.now() });
    run("mod.open", { name: "mt-new" });
  }

  // The preview follows the picked row, once it stays put for a moment.
  preview(r, cx) {
    const s = r?.s ?? null;
    const want = s && JSON.stringify([id(s), this.asking().text, s.updated]);
    if (want === this.wanted) return;
    this.wanted = want;
    if (!s) {
      this.shown = null;
      return;
    }
    cx.timer.after(60, (cx) => {
      if (this.wanted !== want) return;
      cx.spawn(async (cx) => {
        let found = null;
        try {
          found = await history([`--show=${id(s)}`, `--query=${JSON.parse(want)[1]}`], 20e3);
        } catch (error) {
          this.error = String(error?.message ?? error);
        }
        if (this.wanted !== want) return;
        this.shown = found;
        this.reading.scroll_to_item(0);
        cx.notify();
      });
    });
  }

  // What can be done with the picked conversation besides opening it.
  act(what, cx) {
    const r = this.rows()[this.at];
    const s = r?.s;
    if (what === "new") {
      if (!s) return this.begin({ text: this.asking().text });
      const full = this.shown && id(this.shown) === id(s) ? this.shown : null;
      return this.begin({ folder: s.there ? s.cwd : full?.rescue ?? null, refs: [{ agent: s.agent, id: s.id, title: s.title }] });
    }
    if (!s) return;
    if (what === "fork") {
      if (!s.there) return this.gone(s);
      this.close();
      resume(s, true);
    } else if (what === "copy") {
      cx.spawn(async (cx) => {
        try {
          const { reply } = (await history([`--show=${id(s)}`], 20e3)) ?? {};
          if (!reply) throw new Error("There is no reply in it yet.");
          cx.write_to_clipboard(reply);
          this.close();
          notify({ title: "Copied the last reply", body: s.title, level: "success", timeout: 2500 });
        } catch (error) {
          this.error = String(error?.message ?? error);
        }
        cx.notify();
      });
    } else if (what === "rescue") this.rescue(s, cx);
  }

  gone(s) {
    const can = this.shown && id(this.shown) === id(s) && this.shown.rescue;
    this.error = `Can't resume: ${s.cwd ?? "its folder"} is gone.${can ? " Its branch is still there: make the worktree again." : " Start a new thread that knows about it instead."}`;
  }

  // Makes the removed worktree again, where it was, and resumes there. -f: git
  // may still have the old one registered; history.py checked the branch is free.
  rescue(s, cx) {
    const repo = this.shown && id(this.shown) === id(s) && this.shown.rescue;
    if (!repo || this.rescuing) return;
    this.rescuing = true;
    this.error = "";
    cx.spawn(async (cx) => {
      try {
        const r = await exec("git", ["worktree", "add", "-f", s.cwd, s.branch], { cwd: repo, timeout: 600e3 });
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "git worktree add failed");
        this.close();
        resume(s);
      } catch (error) {
        this.error = String(error?.message ?? error);
      }
      this.rescuing = false;
      cx.notify();
    });
  }

  go(r, cx) {
    if (!r) return;
    if (r.kind === "new") return this.begin({ text: r.text });
    if (r.kind === "open") {
      this.close();
      if (r.s?.terminal) run("pane.focus", { terminal: r.s.terminal });
      else run("tab.select", { id: r.c.id });
      return;
    }
    // Running without a tab (another agent's helper): look at it, don't start it twice.
    if (r.terminal) {
      this.close();
      run("terminal.peek", { terminal: r.terminal });
    } else if (!r.s.there) {
      this.gone(r.s);
      cx.notify();
    } else {
      this.close();
      resume(r.s);
    }
  }

  key(e, cx) {
    const n = this.rows().length;
    if (e.key === "escape") return this.close();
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

  // The last row: a new thread with what was typed.
  fresh(t, r, i) {
    return h_flex()
      .id("ms-fresh")
      .flex_none()
      .mx(8)
      .px(10)
      .py(9)
      .gap(10)
      .items_center()
      .rounded(R(8))
      .cursor_pointer()
      .when(i === this.at, (el) => el.bg(t.selected))
      .when(i !== this.at, (el) => el.hover((x) => x.bg(t.hover)))
      .on_click((_e, cx) => this.go(r, cx))
      .child(svg(I("square-pen")).size(16).flex_none().text_color(t.muted))
      .child(div().flex_none().child("New thread:"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(r.text));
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

  chip(t, key, name, on, click, tip) {
    return div()
      .id(`ms-chip-${key}`)
      .flex_none()
      .max_w(180)
      .truncate()
      .px(9)
      .py(3)
      .rounded(R(7))
      .text_size(12)
      .cursor_pointer()
      .text_color(on ? t.foreground : t.dim)
      .when(on, (el) => el.bg(t.selected))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => click(cx))
      .child(name);
  }

  // The picked conversation: its messages, a gap where some are left out.
  reader(t, r) {
    const s = r?.s;
    const d = s && this.shown && id(this.shown) === id(s) ? this.shown : null;
    const pane = v_flex().flex_1().min_w(0).min_h(0).border_l(1).border_color(t.border).bg(t.background);
    if (!d) return pane.items_center().justify_center().text_size(12).text_color(t.dim).child(s ? "" : r?.kind === "open" ? "Search for words to see where they were said" : "");
    const agent = AGENTS.find((a) => a.key === d.agent);
    const rows = d.messages.flatMap((m, i) => {
      const skipped = m.n - (d.messages[i - 1]?.n ?? -1) - 1;
      // Plain marks on the source: the text is Markdown.
      const text = marks(m.text, d.terms).reduce((el, [a, b]) => el.highlight_range(a, b, `${t.accent.slice(0, 7)}55`), TextView.markdown(`ms-m-${d.id}-${m.n}`, m.text).raw_html(false));
      return [
        ...(skipped > 0 ? [div().flex_none().py(4).text_size(11).text_color(t.dim).child(`${skipped} more message${skipped === 1 ? "" : "s"}`)] : []),
        v_flex()
          .flex_none()
          .w_full()
          .gap(3)
          .when(m.role === "user", (el) => el.px(10).py(8).rounded(R(8)).bg(t.raised))
          .child(div().text_size(11).text_color(t.dim).child(m.role === "user" ? "You" : agent.name))
          .child(div().w_full().text_size(12.5).text_color(m.role === "user" ? t.foreground : t.muted).child(text)),
      ];
    });
    return pane
      .child(
        v_flex()
          .flex_none()
          .px(16)
          .py(10)
          .gap(2)
          .border_b(1)
          .border_color(t.border)
          .child(div().truncate().font_medium().child(d.title))
          .child(div().truncate().text_size(12).text_color(t.dim).child([agent.name, base(d.cwd), d.branch, `${d.count} messages`, age(d.updated)].filter(Boolean).join(" · "))),
      )
      .child(v_flex().id("ms-reader").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.reading).px(16).py(12).gap(10).children(rows))
      .child(
        h_flex()
          .flex_none()
          .flex_wrap()
          .px(12)
          .py(8)
          .gap(4)
          .border_t(1)
          .border_color(t.border)
          .when(!d.there && Boolean(d.rescue), (el) => el.child(this.button(t, "rescue", this.rescuing ? "Making it…" : "Make its worktree again")))
          .when(d.there, (el) => el.child(this.button(t, "fork", "Continue a copy")))
          .child(this.button(t, "new", "Use in a new thread"))
          .when(Boolean(d.reply), (el) => el.child(this.button(t, "copy", "Copy last reply"))),
      );
  }

  button(t, what, label) {
    const key = keys().find((k) => k.section === "mod:mt-search" && k.action === `mt-search.${what}`)?.keys;
    return div()
      .id(`ms-do-${what}`)
      .px(9)
      .py(4)
      .rounded(R(7))
      .text_size(12)
      .text_color(t.muted)
      .cursor_pointer()
      .hover((x) => x.bg(t.hover).text_color(t.foreground))
      .when(Boolean(key), (el) => el.tooltip(spelled(key)))
      .on_click((_e, cx) => {
        this.act(what, cx);
        cx.notify();
      })
      .child(label);
  }

  render(cx) {
    const t = paint();
    const rows = this.rows();
    this.at = Math.max(0, Math.min(this.at, rows.length - 1));
    const programs = new Map(AGENTS.map((a) => [a.key, panes().find((p) => a.program.test(p.program?.key ?? ""))?.program ?? { icon: a.icon, tint: a.key === "codex" }]));
    const head = (label) => div().flex_none().px(18).pt(8).pb(4).text_size(12).text_color(t.dim).child(label);
    const list = [];
    rows.forEach((r, i) => {
      if (r.kind !== "new" && r.kind !== rows[i - 1]?.kind) list.push(head(r.kind === "open" ? "Open threads" : this.asking().text ? "Past conversations" : "Recent conversations"));
      if (i === this.at && this.reveal) this.scroll.scroll_to_item(i === 0 ? 0 : list.length);
      list.push(r.kind === "new" ? this.fresh(t, r, i) : this.row(t, r, i, programs));
    });
    this.reveal = false;
    const waiting = !this.current();
    const kind = rows[this.at]?.kind;
    const wide = enabled("search_preview") && this.width >= LIST + 240;
    if (!checking() && enabled("search_preview")) this.preview(rows[this.at], cx);
    const hint = (k, what) => h_flex().gap(5).items_center().child(div().px(5).rounded(R(4)).border_1().border_color(t.border).child(k)).child(what);
    const panel = v_flex()
      .id("mt-search")
      .track_focus(this.handle)
      .h_full()
      .w_full()
      .when(!wide, (el) => el.max_w(LIST))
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
          .child(this.chip(t, "all", "All", !this.asking().agent, (cx) => this.pick(null, cx)))
          .children(AGENTS.map((a) => this.chip(t, a.key, a.name, this.asking().agent === a.key, (cx) => this.pick(a.key, cx))))
          .child(div().w(1).h(14).mx(4).bg(t.border))
          .when(Boolean(this.project), (el) => el.child(this.chip(t, "here", `Only ${base(this.project)}`, this.here, (cx) => this.toggleHere(cx), "The project you're in")))
          .child(this.chip(t, "time", TIMES[this.time][1], this.time > 0, (cx) => this.nextTime(cx), "Or type since:3d, before:2026-01-31"))
          .child(div().flex_1())
          .when(Boolean(this.syncing), (el) => el.child(div().pr(6).text_size(12).text_color(t.dim).child("Updating…"))),
      )
      .child(
        h_flex()
          .flex_1()
          .min_h(0)
          .items_stretch()
          .child(
            v_flex()
              .id("ms-list")
              .when(wide, (el) => el.w(Math.round(this.width * 0.46)).flex_none())
              .when(!wide, (el) => el.flex_1().min_w(0))
              .min_h(0)
              .overflow_y_scrollbar()
              .track_scroll(this.scroll)
              .pb(8)
              .children(list)
              .when(rows.every((r) => r.kind === "new"), (el) => el.child(div().py(40).w_full().text_center().text_color(t.dim).child(waiting && !this.error ? "Searching…" : "Nothing found."))),
          )
          .when(wide, (el) => el.child(this.reader(t, rows[this.at]))),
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
          .child(hint("Enter", { past: "Resume", new: "Start" }[kind] ?? "Go"))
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
                this.close();
                run("mod.open", { name: "mt-new" });
              })
              .child(svg(I("square-pen")).size(14))
              .child("New thread"),
          ),
      );
    // Without the preview, or room for it, the list is alone in the middle.
    return h_flex()
      .id("ms-root")
      .size_full()
      .items_stretch()
      .justify_center()
      .on_size_change((size, cx) => {
        this.width = size.width;
        cx.notify();
      })
      .child(panel);
  }
}
