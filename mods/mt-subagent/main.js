// my-threads' view of a subagent inside Claude Code, in a pane beside its
// thread: what it was asked, what it does and says, and its report. Read-only:
// it has no terminal, so there is nothing to type to. mt-threads opens it and
// says which one to show (shared "mt.subagent", by tab, since a
// thread can have several Claude Code sessions, not all in panes);
// mt-search's history.py reads its transcript.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, TextView } from "gpui-base";
import { exec, appHome, shared, setShared, panes, props, run, checking } from "herdr";
import { C, R, paint } from "./ui.js";

const EVERY = 2000;
const I = (name) => `mods/mt-threads/${name}.svg`;

export default class Subagent extends View {
  init(_props, cx) {
    this.scroll = ScrollHandle.new();
    this.at = null; // the path that `got` is about
    this.got = null;
    this.failed = false;
    this.terminal = props()?.terminal;
    if (checking()) return;
    this.load(cx);
    cx.timer.every(EVERY, (cx) => this.load(cx));
  }

  // The thread this is in: the tab of the terminal it was opened beside.
  tab() {
    return (this.last = panes().find((p) => p.terminal && p.terminal === this.terminal)?.tab ?? this.last);
  }

  picked() {
    return (shared("mt.subagent") ?? {})[this.tab()];
  }

  load(cx) {
    const a = this.picked();
    if (!a || this.loading) return;
    // Done: nothing more comes, unless it is resumed, and then it is listed as at work.
    if (this.at === a.path && this.got?.done && this.listed().find((x) => x.id === a.id)?.state !== "working") return;
    this.loading = true;
    cx.spawn(async (cx) => {
      let got = null;
      try {
        const r = await exec("python3", ["-I", `${appHome()}/mods/mt-search/history.py`, "--subagent", a.path], { timeout: 30e3 });
        if (r.code === 0) got = JSON.parse(r.stdout);
      } catch {}
      this.loading = false;
      if (this.picked()?.path !== a.path) return this.load(cx); // another was picked meanwhile
      const other = this.at !== a.path;
      const more = other || JSON.stringify(got) !== JSON.stringify(this.got);
      if (!got && !other) return; // the last answer stays
      const s = this.scroll;
      const end = s.offset().y + s.viewport_size().height >= s.content_size().height - 20;
      this.failed = !got;
      this.at = a.path;
      this.got = got;
      if (!more) return;
      // Keep up with it, unless you scrolled up to read.
      const last = got ? got.steps.length + (got.task ? 1 : 0) + (got.skipped ? 1 : 0) - 1 : 0;
      if ((end || other) && last > 0) s.scroll_to_item(last);
      cx.notify();
    });
  }

  listed() {
    return (shared("mt.subs") ?? {})[this.picked()?.parent] ?? [];
  }

  step(s) {
    if (s.kind === "tool")
      return h_flex()
        .flex_none()
        .w_full()
        .gap(7)
        .text_size(12)
        .text_color(C.dim)
        .child(div().flex_none().text_color(C.muted).child(s.name))
        .child(div().flex_1().min_w(0).truncate().child(s.text));
    const boxed = s.kind !== "said";
    const label = { task: "Task", asked: "Message", report: "Report" }[s.kind];
    return v_flex()
      .flex_none()
      .w_full()
      .gap(3)
      .when(boxed, (el) => el.px(10).py(8).rounded(R(8)).bg(C.row))
      .when(boxed, (el) => el.child(div().text_size(11).text_color(C.dim).child(label)))
      .child(div().w_full().text_size(12.5).text_color(C.text).child(TextView.markdown(`mt-sa-${this.at}-${s.n}`, s.text).raw_html(false)));
  }

  render(cx) {
    paint();
    const a = this.picked();
    const list = this.listed();
    const here = this.at === a?.path;
    const got = here ? this.got : null;
    if (a && !here) this.load(cx);
    const state = list.find((x) => x.id === a?.id)?.state;
    const working = state === "working";
    const pane = panes().find((p) => p.mod === "mt-subagent" && p.tab === this.tab())?.pane;
    const chip = (x) =>
      h_flex()
        .id(`mt-sa-pick-${x.id}`)
        .flex_none()
        .max_w(200)
        .h(24)
        .px(8)
        .gap(6)
        .items_center()
        .rounded(R(6))
        .cursor_pointer()
        .text_size(12)
        .text_color(x.id === a?.id ? C.text : C.muted)
        .when(x.id === a?.id, (el) => el.bg(C.rowOn))
        .hover((s) => s.text_color(C.text))
        .on_click((_e, cx) => {
          setShared("mt.subagent", { ...(shared("mt.subagent") ?? {}), [this.tab()]: { id: x.id, name: x.name, path: x.path, model: x.model, parent: a?.parent } });
          this.load(cx);
          cx.notify();
        })
        .child(svg(I({ done: "circle-check", stopped: "x" }[x.state] ?? "circle-dashed")).size(12).flex_none().text_color(x.state === "working" ? C.working : C.dim))
        .child(div().min_w(0).truncate().child(x.name));
    const steps = got ? [...(got.task ? [{ kind: "task", n: "task", text: got.task }] : []), ...got.steps] : [];
    return v_flex()
      .size_full()
      .bg(C.field)
      .text_color(C.text)
      .child(
        h_flex()
          .flex_none()
          .h(38)
          .px(12)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(C.line)
          .child(svg(I("bot")).size(14).flex_none().text_color(working ? C.working : C.dim))
          .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(a?.name ?? "Subagent"))
          .child(div().flex_none().text_size(12).text_color(working ? C.working : C.dim).child(working ? "Working" : state === "stopped" ? "Stopped" : got?.done ? "Finished" : ""))
          .child(
            div()
              .id("mt-sa-close")
              .flex_none()
              .p(4)
              .rounded(R(6))
              .cursor_pointer()
              .text_color(C.muted)
              .hover((s) => s.bg(C.hover).text_color(C.text))
              .tooltip("Close")
              .accessibility_label("Close")
              .on_click(() => pane && run("pane.close", { pane }))
              .child(svg(I("x")).size(13)),
          ),
      )
      .when(list.length > 1, (el) => el.child(h_flex().flex_none().flex_wrap().px(8).py(6).gap(4).border_b(1).border_color(C.line).children(list.map(chip))))
      .child(
        v_flex()
          .id("mt-sa-steps")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .track_scroll(this.scroll)
          .px(14)
          .py(12)
          .gap(9)
          .when(!steps.length, (el) => el.child(div().text_size(12).text_color(C.dim).child(!a ? "Pick a subagent in the sidebar." : here && this.failed ? "What it did can't be read any more." : "Reading…")))
          .children(steps.slice(0, got?.task ? 1 : 0).map((s) => this.step(s)))
          .when(Boolean(got?.skipped), (el) => el.child(div().flex_none().text_size(11).text_color(C.dim).child(`${got?.skipped} earlier steps`)))
          .children(steps.slice(got?.task ? 1 : 0).map((s) => this.step(s))),
      );
  }
}
