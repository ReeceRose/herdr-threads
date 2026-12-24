// Modified from herdr-layout-examples (Apache-2.0); see NOTICE.
//
// my-threads' diff panel: what changed in the shown tab's folder
// since the last commit (staged, unstaged and new files). The top says the
// totals; each file says how much changed; click one to read its diff,
// colored. Refreshes every few seconds while shown. The Diff surface of
// the layout's right panel (the header's panel toggle shows it).
//
// Click a line to write a note on it; the bar below sends a thread's notes to
// its agent as one message (option "diff_notes"). They are kept in shared
// "mt.notes" until sent or deleted, each with its thread, and follow their
// lines as files change (notes.js).

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea } from "gpui-base";
import { exec, focused, panes, spaces, settings, readTextFile, shared, setShared, notify, checking } from "herdr";
import { C, R, paint, enabled } from "./ui.js";
import { rows, anchor, place, split, notesOf, inOrder, where, compose } from "./notes.js";
import { send } from "./send.js";

const MAX_LINES = 1500;
const NOTES = "mt.notes";
const FORGET = 30 * 86400e3; // a closed thread's notes, after this
const I = (name) => `mods/mt-threads/${name}.svg`;

const stored = () => shared(NOTES) ?? [];
const agents = () => panes().filter((p) => p.terminal && p.status).map((p) => p.terminal);

// The shown thread: its tab, its agent if one runs there (the focused one of
// several), and the folder and machine to show.
function here() {
  const f = focused();
  if (!f) return null;
  const mine = panes().filter((p) => p.tab === f.tab && p.terminal);
  const pane = mine.find((p) => p.terminal === f.terminal);
  const agent = pane?.status ? pane : mine.find((p) => p.status);
  const terminal = f.terminal ?? (agent ?? mine[0])?.terminal;
  return {
    tab: f.tab,
    to: agent?.terminal ?? null,
    name: agent?.program?.name ?? null,
    cwd: f.cwd ?? (agent ?? mine[0])?.cwd ?? null,
    on: terminal?.includes("/") ? terminal.split("/")[0] : null,
  };
}

export default class Diff extends View {
  init(_props, cx) {
    this.key = null; // the folder and machine shown
    this.clear();
    this.draft = null; // a note not kept yet
    this.editing = null; // the id of the note being written
    this.sending = {}; // tab -> true
    this.said = {}; // tab -> { text, bad }, about the last try
    this.seen = new Map(); // file -> its lines when its notes were last placed, and which those were
    this.text = this.before = "";
    this.area = TextareaState.new({ placeholder: "Write a note…" });
    this.area.set_auto_grow(2, 10);
    this.area.on("change", (_e, _cx) => {
      this.before = this.text;
      this.text = this.area.value();
    });
    this.area.on("submit", (e, cx) => {
      if (e?.shift) return;
      this.finish(this.entered());
      cx.notify();
    });
    // Sending was cut off, by a reload or by quitting.
    if (stored().some((n) => n.trying)) setShared(NOTES, stored().map((n) => (n.trying ? { ...n, trying: false, maybe: true } : n)));
    this.refresh(cx);
    cx.timer.every(3000, (cx) => this.refresh(cx));
  }

  async close() {
    this.finish();
  }

  clear() {
    this.root = null;
    this.files = [];
    this.open = null;
    this.rows = [];
    this.error = null;
    this.loaded = false;
  }

  refresh(cx) {
    const at = here();
    if (this.left(at)) this.finish();
    if (!at?.cwd) {
      if (at && at.tab !== this.tab) {
        this.key = this.busy = null;
        this.clear();
        this.tab = at.tab;
        cx.notify();
      }
      return;
    }
    this.tab = at.tab;
    const { cwd, on } = at;
    const key = JSON.stringify([cwd, on]);
    if (key !== this.key) {
      this.key = key;
      this.on = on;
      this.busy = null; // what still loads is another folder's
      this.clear();
    }
    if (this.busy) return;
    const job = (this.busy = {});
    const current = () => this.busy === job;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!current()) return;
        if (top.code !== 0) {
          this.clear();
          this.error = "not a git folder";
          this.loaded = true;
          return;
        }
        const root = top.stdout.trim();
        // Paths as they are, for the notes: a rename as two files, no quoting.
        const stat = await exec("git", ["-c", "core.quotePath=false", "diff", "HEAD", "--numstat", "--no-renames"], { cwd: root, on });
        const files = stat.stdout
          .split("\n")
          .filter(Boolean)
          .map((l) => {
            const [a, d, ...p] = l.split("\t");
            return { path: p.join("\t"), add: a === "-" ? 0 : +a, del: d === "-" ? 0 : +d, binary: a === "-" };
          });
        const fresh = await exec("git", ["-c", "core.quotePath=false", "ls-files", "--others", "--exclude-standard"], { cwd: root, on });
        if (!current()) return;
        for (const path of fresh.stdout.split("\n").filter(Boolean)) files.push({ path, add: 0, del: 0, fresh: true });
        this.root = root;
        this.files = files;
        this.error = null;
        if (this.open) await this.load(this.open, current);
        if (current() && enabled("diff_notes")) await this.track();
        if (current()) this.loaded = true;
      } catch (error) {
        if (!current()) return;
        this.files = [];
        this.error = String(error);
      } finally {
        if (current()) this.busy = null;
        cx.notify();
      }
    });
  }

  async load(path, current = () => true) {
    const { root, on } = this;
    const f = this.files.find((x) => x.path === path);
    let lines = [];
    if (f?.fresh) {
      // A new file is all added: read it here (no /dev/null on Windows).
      const body = split((await readTextFile(`${root}/${path}`, { on })) ?? "");
      lines = [`@@ new file, ${body.length} lines @@`, ...body.map((l) => `+${l}`)];
    } else if (f) {
      const r = await exec("git", ["diff", "HEAD", "--no-renames", "--no-ext-diff", "--no-color", "--", path], { cwd: root, on });
      // Skip the header down to the first hunk.
      const all = r.stdout.split("\n");
      const start = all.findIndex((l) => l.startsWith("@@"));
      lines = start < 0 ? [] : all.slice(start);
    }
    if (!current() || this.open !== path || this.root !== root || this.on !== on) return;
    if (!f) this.open = null;
    this.rows = rows(lines).slice(0, MAX_LINES);
  }

  pick(path, cx) {
    this.finish();
    this.open = this.open === path ? null : path;
    this.rows = [];
    cx.spawn(async (cx) => {
      if (this.open) await this.load(this.open).catch((error) => { this.error = String(error); });
      cx.notify();
    });
    cx.notify();
  }

  // ---- notes

  // The shown thread's: kept ones and the one being written.
  notes(at = here()) {
    if (!at || !enabled("diff_notes")) return [];
    return notesOf(this.draft ? [...stored(), this.draft] : stored(), at, agents());
  }

  change(ids, how) {
    setShared(NOTES, stored().flatMap((n) => (ids.includes(n.id) ? how(n) : [n])));
  }

  // Puts notes where their lines are now. One at a time, since each starts
  // from where the one before left them.
  track(notes = this.notes()) {
    const run = async () => {
      const files = new Map();
      for (const n of notes) {
        const key = JSON.stringify([n.on, n.root, n.side, n.path]);
        files.set(key, [...(files.get(key) ?? []), n.id]);
      }
      const read = await Promise.all([...files].map(async ([key, ids]) => [key, ids, await this.read(...JSON.parse(key))]));
      const moved = new Map();
      const now = this.draft ? [...stored(), this.draft] : stored();
      for (const [key, ids, lines] of read) {
        if (lines === undefined) continue; // can't tell now
        const last = this.seen.get(key);
        for (const n of now) if (ids.includes(n.id)) moved.set(n.id, place(n, lines, last?.ids.includes(n.id) ? last.lines : null));
        this.seen.set(key, { lines: lines ?? [], ids });
      }
      for (const [key, { ids }] of this.seen) if (!now.some((n) => ids.includes(n.id))) this.seen.delete(key);
      if (this.draft) this.draft = moved.get(this.draft.id) ?? this.draft;
      const next = stored().map((n) => moved.get(n.id) ?? n);
      if (next.some((n, i) => n !== stored()[i] && JSON.stringify(n) !== JSON.stringify(stored()[i]))) setShared(NOTES, next);
    };
    this.tracking = (this.tracking ?? Promise.resolve()).then(run, run);
    return this.tracking;
  }

  // A file's lines, null when it's gone, undefined when it can't be read.
  async read(on, root, side, path) {
    try {
      if (side === "new") {
        const text = await readTextFile(`${root}/${path}`, { on });
        return text === null ? null : split(text);
      }
      const r = await exec("git", ["show", `HEAD:${path}`], { cwd: root, on });
      return r.code === 0 ? split(r.stdout) : r.code === 128 ? null : undefined;
    } catch {
      return undefined;
    }
  }

  // Whether the note being written belongs to a thread no longer shown.
  left(at) {
    if (!this.editing) return false;
    const n = this.draft ?? stored().find((x) => x.id === this.editing);
    return !n || !at || n.tab !== at.tab || Boolean(n.to && at.to && n.to !== at.to && agents().includes(n.to));
  }

  write(id, body) {
    this.editing = id;
    this.area.set_value(body);
    this.text = this.before = body;
    this.area.set_selected_range({ start: body.length, end: body.length });
    this.area.focus();
  }

  begin(i, cx) {
    const at = here();
    this.finish();
    // The diff may still be the last thread's for a moment.
    if (!at || !this.root || JSON.stringify([at.cwd, at.on]) !== this.key) return;
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.draft = { id, tab: at.tab, to: at.to, on: this.on, root: this.root, path: this.open, ...anchor(this.rows, i), body: "", at: Date.now() };
    this.write(id, "");
    cx.notify();
  }

  // Keeps what is written: also when you go on to another line, file or
  // thread without saying so. Emptied, a new note goes and a kept one stays.
  finish(text = this.area.value()) {
    if (!this.editing) return;
    const body = text.trim();
    const { draft, editing } = this;
    this.draft = this.editing = null;
    if (body && draft) {
      const tabs = new Set(spaces().flatMap((s) => s.tabs.map((c) => c.id)));
      setShared(NOTES, [...stored().filter((n) => tabs.has(n.tab) || Date.now() - n.at < FORGET), { ...draft, body }]);
    } else if (body) this.change([editing], (n) => [{ ...n, body }]);
    this.area.blur();
  }

  // Enter may put its newline in before saying so: the text without it.
  entered() {
    const now = this.area.value();
    const before = now === this.text ? this.before : this.text;
    const at = this.area.selected_range().start;
    return now[at - 1] === "\n" && now.slice(0, at - 1) + now.slice(at) === before ? before : now;
  }

  cancel() {
    this.draft = this.editing = null;
    this.area.blur();
  }

  // All of the thread's notes, to its agent, once.
  deliver(cx) {
    const at = here();
    if (this.left(at)) this.finish();
    if (!at?.to || this.sending[at.tab]) return;
    this.finish();
    const ids = this.notes(at).map((n) => n.id);
    if (!ids.length) return;
    this.sending[at.tab] = true;
    delete this.said[at.tab];
    this.change(ids, (n) => [{ ...n, trying: true }]);
    cx.notify();
    cx.spawn(async (cx) => {
      let r;
      let typing = false;
      try {
        await this.track(stored().filter((n) => ids.includes(n.id)));
        typing = true;
        r = await send(exec, at.to, compose(stored().filter((n) => ids.includes(n.id))));
      } catch (error) {
        r = { sent: typing ? null : false, why: String(error?.message ?? error) };
      }
      delete this.sending[at.tab];
      const some = ids.length > 1 ? `${ids.length} notes` : "1 note";
      if (r.sent) {
        this.change(ids, () => []);
        const said = (this.said[at.tab] = { text: `Sent ${some} to ${at.name}.` });
        cx.timer.after(5000, (cx) => {
          if (this.said[at.tab] === said) delete this.said[at.tab];
          cx.notify();
        });
      } else {
        this.change(ids, (n) => [{ ...n, trying: false, maybe: r.sent === null }]);
        const text = r.sent === null ? `Couldn't tell if they arrived (${r.why}).` : `Not sent. ${r.why}`;
        this.said[at.tab] = { text, bad: true };
        if (here()?.tab !== at.tab) notify({ title: `${some} not sent`, body: text, level: "warning", action: { name: "pane.focus", args: { terminal: at.to } } });
      }
      cx.notify();
    });
  }

  button(id, label, click, main = false) {
    return div()
      .id(id)
      .flex_none()
      .px(10)
      .py(4)
      .rounded(R(7))
      .text_size(12)
      .cursor_pointer()
      .when(main, (el) => el.bg(C.solid).text_color(C.onSolid).hover((s) => s.opacity(0.9)))
      .when(!main, (el) => el.text_color(C.muted).hover((s) => s.bg(C.hover).text_color(C.text)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        click(cx);
        cx.notify();
      })
      .child(label);
  }

  // A note, or the field while it is written. `about` says where it is when
  // that can't be seen from the line above it.
  note(n, about) {
    const writing = this.editing === n.id;
    const locked = Boolean(n.trying);
    return v_flex()
      .id(`dn-${n.id}`)
      .mx(8)
      .my(4)
      .px(10)
      .py(8)
      .gap(6)
      .rounded(R(8))
      .border_1()
      .border_color(writing ? C.accent : C.line)
      .bg(C.field)
      .text_size(13)
      .text_color(C.text)
      .when(Boolean(about), (el) =>
        el.child(
          v_flex()
            .gap(2)
            .text_size(12)
            .child(div().text_color(n.lost ? C.blocked : C.dim).child(about))
            .child(div().truncate().font_family(settings().font_family ?? "JetBrains Mono").text_color(C.muted).child(n.text.trim() || " ")),
        ),
      )
      .when(writing, (el) =>
        el
          .on_key_down((e, cx) => {
            if (e.key !== "escape") return;
            cx.stop_propagation();
            this.cancel();
            cx.notify();
          })
          .child(Textarea.new(this.area).w_full().text_size(13).text_color(C.text))
          .child(
            h_flex()
              .gap(4)
              .items_center()
              .child(div().flex_1())
              .child(this.button("dn-cancel", "Cancel", () => this.cancel()))
              .child(this.button("dn-save", "Save", () => this.finish(), true)),
          ),
      )
      .when(!writing, (el) =>
        el
          .when(!locked, (el) =>
            el
              .cursor_pointer()
              .hover((s) => s.border_color(C.dim))
              .on_click((_e, cx) => {
                this.finish();
                this.write(n.id, n.body);
                cx.notify();
              }),
          )
          .child(
            h_flex()
              .gap(8)
              .items_start()
              .child(div().flex_1().min_w(0).child(n.body))
              .when(!locked, (el) =>
                el.child(
                  div()
                    .id(`dn-x-${n.id}`)
                    .flex_none()
                    .p(3)
                    .rounded(R(5))
                    .text_color(C.dim)
                    .hover((s) => s.bg(C.hover).text_color(C.text))
                    .tooltip("Delete note")
                    .on_click((_e, cx) => {
                      cx.stop_propagation();
                      this.change([n.id], () => []);
                      cx.notify();
                    })
                    .child(svg(I("x")).size(12)),
                ),
              ),
          ),
      );
  }

  line(r, i, notes, can) {
    const k = r.kind;
    const color = k === "+" ? C.add : k === "-" ? C.del : k === "@" ? C.accent : C.muted;
    const el = div()
      .id(`dl-${i}`)
      .px(12)
      .min_h(18)
      .font_family(settings().font_family ?? "JetBrains Mono")
      .when(k === "+", (el) => el.bg(C.addBg))
      .when(k === "-", (el) => el.bg(C.delBg))
      .when(k === "@", (el) => el.mt(i ? 6 : 0))
      .when(can && Boolean(r.side), (el) => el.cursor_pointer().hover((s) => s.bg(C.hover)).on_click((_e, cx) => this.begin(i, cx)))
      .text_color(color)
      .child(r.raw || " ");
    return [el, ...notes.map((n) => this.note(n))];
  }

  // The open file's diff, with the notes under their lines. Those whose line
  // isn't in it come first.
  body(notes) {
    const can = enabled("diff_notes");
    const left = new Set(notes);
    const under = this.rows.map((r) => {
      if (!r.side || !left.size) return [];
      const mine = [...left].filter((n) => !n.lost && n.side === r.side && n.line === r.line && n.text.trim() === r.text.trim());
      for (const n of mine) left.delete(n);
      return mine;
    });
    return v_flex()
      .mx(6)
      .my(4)
      .py(6)
      .rounded(R(6))
      .border_1()
      .border_color(C.line)
      .text_size(12)
      .when(this.rows.length > 0, (el) => el.children([...left].map((n) => this.note(n, this.about(n)))))
      .children(this.rows.flatMap((r, i) => this.line(r, i, under[i], can)))
      .when(this.rows.length >= MAX_LINES, (el) => el.child(div().px(12).pt(6).text_color(C.dim).child("\u2026 more lines not shown")));
  }

  about(n) {
    const at = where(n);
    return n.lost ? `This line changed or is gone (${at})` : `${at[0].toUpperCase()}${at.slice(1)}, not in this diff`;
  }

  // Notes on files that aren't in the list: committed, undone, or in the
  // folder this thread was in before.
  elsewhere(notes) {
    return v_flex()
      .pb(6)
      .child(div().px(16).py(4).text_size(12).text_color(C.dim).child("Notes on files with no changes now"))
      .children(notes.map((n) => this.note(n, `${n.root === this.root ? "" : `${n.root}/`}${n.path}, ${where(n)}`)));
  }

  // What there is to send, and to whom.
  bar(at, notes) {
    const said = this.said[at.tab];
    const kept = notes.filter((n) => n !== this.draft);
    const busy = Boolean(this.sending[at.tab]);
    const maybe = !busy && kept.some((n) => n.maybe);
    if (!notes.length && !said) return null;
    const hint = busy
      ? "Sending\u2026 If you were typing in the thread, this waits a moment."
      : maybe
        ? `${said?.text ?? "Sending was cut off."} Look in the thread before you send again.`
        : said?.text ?? (at.to ? null : "No agent runs in this thread. Start one here to send your notes.");
    return v_flex()
      .flex_none()
      .px(16)
      .py(8)
      .gap(6)
      .border_t(1)
      .border_color(C.line)
      .text_size(12)
      .when(Boolean(hint), (el) => el.child(div().text_color(!busy && (maybe || said?.bad) ? C.blocked : C.muted).child(hint)))
      .when(notes.length > 0, (el) =>
        el.child(
          h_flex()
            .gap(6)
            .items_center()
            .child(div().flex_1().text_color(C.muted).child(notes.length === 1 ? "1 note" : `${notes.length} notes`))
            .when(maybe, (el) => el.child(this.button("dn-drop", "Delete them", () => {
              this.change(kept.filter((n) => n.maybe).map((n) => n.id), () => []);
              delete this.said[at.tab];
            })))
            .when(Boolean(at.to) && !busy, (el) => el.child(this.button("dn-send", maybe ? "Send again" : `Send to ${at.name ?? "agent"}`, (cx) => this.deliver(cx), true))),
        ),
      );
  }

  render(cx) {
    paint();
    const at = here();
    // Another thread: read its folder now, not at the next tick.
    // A task starts at once, while this still draws: hence the pause.
    if (!this.turning && !checking() && at && (this.left(at) || at.tab !== this.tab || (at.cwd && JSON.stringify([at.cwd, at.on]) !== this.key))) {
      this.turning = true;
      cx.spawn(async (cx) => {
        await cx.sleep(1);
        this.turning = false;
        this.refresh(cx);
      });
    }
    const stale = Boolean(at?.cwd) && JSON.stringify([at.cwd, at.on]) !== this.key;
    const files = stale ? [] : this.files;
    const notes = this.notes(at);
    const mine = (f) => notes.filter((n) => n.root === this.root && (n.on ?? null) === (this.on ?? null) && n.path === f.path);
    const away = this.loaded && !stale ? inOrder(notes.filter((n) => !files.some((f) => mine(f).includes(n)))) : [];
    const bar = at ? this.bar(at, notes) : null;
    const add = files.reduce((n, f) => n + f.add, 0);
    const del = files.reduce((n, f) => n + f.del, 0);
    const name = (p) => p.split("/").pop();
    const dir = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "");
    return v_flex()
      .size_full()
      .bg(C.bg)
      .text_color(C.text)
      .child(
        h_flex()
          .h(36)
          .flex_none()
          .px(16)
          .gap(10)
          .items_center()
          .border_b(1)
          .border_color(C.line)
          .child(div().flex_1().text_size(12).text_color(C.dim).truncate().child(this.root ? `Changes in ${this.root.split("/").pop()}` : ""))
          .when(files.length > 0, (el) =>
            el
              .when(add > 0, (el) => el.child(div().text_size(12).text_color(C.add).child(`+${add}`)))
              .when(del > 0, (el) => el.child(div().text_size(12).text_color(C.del).child(`\u2212${del}`))),
          ),
      )
      .when(Boolean(this.error), (el) => el.child(div().p(16).text_size(13).text_color(C.dim).child(this.error)))
      .when(!this.error && this.loaded && !stale && files.length === 0, (el) => el.child(div().p(16).text_size(13).text_color(C.dim).child("No changes since the last commit.")))
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .py(6)
          .when(away.length > 0, (el) => el.child(this.elsewhere(away)))
          .children(
            files.flatMap((f) => {
              const on = f.path === this.open;
              const own = mine(f);
              const row = h_flex()
                .id(`df-${f.path}`)
                .mx(6)
                .px(10)
                .h(28)
                .gap(8)
                .items_center()
                .rounded(R(6))
                .text_size(13)
                .cursor_pointer()
                .when(on, (el) => el.bg(C.row))
                .hover((s) => s.bg(C.row))
                .on_click((_e, cx) => this.pick(f.path, cx))
                .child(svg(`mods/mt-threads/${on ? "chevron-down" : "chevron-right"}.svg`).size(13).text_color(C.dim))
                .child(
                  h_flex()
                    .flex_1()
                    .min_w(0)
                    .child(div().truncate().text_color(C.dim).child(dir(f.path)))
                    .child(div().flex_none().text_color(C.text).child(name(f.path))),
                )
                .when(own.length > 0, (el) => el.child(h_flex().flex_none().gap(3).items_center().text_size(12).text_color(C.accent).child(svg("mods/mt-diff/message.svg").size(12)).child(String(own.length))))
                .when(Boolean(f.fresh), (el) => el.child(div().text_size(11).text_color(C.add).child("new")))
                .when(Boolean(f.binary), (el) => el.child(div().text_size(11).text_color(C.dim).child("binary")))
                .when(f.add > 0, (el) => el.child(div().text_size(12).text_color(C.add).child(`+${f.add}`)))
                .when(f.del > 0, (el) => el.child(div().text_size(12).text_color(C.del).child(`\u2212${f.del}`)));
              if (!on) return [row];
              return [row, this.body(own)];
            }),
          ),
      )
      .when(Boolean(bar), (el) => el.child(bar));
  }
}
