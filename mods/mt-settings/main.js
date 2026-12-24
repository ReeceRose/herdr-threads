// Settings of this layout and its mods, in one panel. The options are the ones
// the layout declares (layouts/my-threads.json, "options"): declare another
// there and it shows up here, and in Settings > Look, which holds the same
// ones. Both write settings.json, under layouts.<layout>. A window, so the
// layout is seen changing beside it. Esc closes.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { writeFile } from "fs/promises";
import { run, props, closeOverlay, appHome, readTextFile, layout, layoutOptions, shared, checking } from "herdr";
import { R, paint } from "./ui.js";
import { sections, withOption } from "./options.js";

const PATH = () => `${appHome()}/settings.json`;
const own = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation()); // else it drags the window

export default class Settings extends View {
  init(_props, cx) {
    this.error = "";
    this.queue = [];
    this.handle = cx.focus_handle();
    if (!checking()) this.handle.focus();
  }

  close() {
    closeOverlay(props().overlay);
  }

  // One write at a time, each on the file as it is by then.
  set(key, value, cx) {
    this.queue.push([shared("layout"), key, value]);
    if (this.writing) return;
    this.writing = true;
    cx.spawn(async (cx) => {
      try {
        while (this.queue.length) await writeFile(PATH(), withOption(await readTextFile(PATH()), ...this.queue.shift()));
        this.error = "";
      } catch (error) {
        this.queue = [];
        this.error = `Couldn't save: ${error?.message ?? error}`;
      }
      this.writing = false;
      cx.notify();
    });
  }

  toggle(t, key, on) {
    return own(div().id(`mst-${key}`))
      .w(36)
      .h(20)
      .p(2)
      .flex()
      .rounded(R(10))
      .cursor_pointer()
      .bg(on ? t.accent : t.hover)
      .when(on, (el) => el.justify_end())
      .on_click((_e, cx) => this.set(key, !on, cx))
      .child(div().size(16).rounded(R(8)).bg(on ? t.accent_foreground : t.muted));
  }

  choice(t, key, option, value) {
    return h_flex()
      .p(2)
      .gap(2)
      .rounded(R(8))
      .border(1)
      .border_color(t.border)
      .bg(t.background)
      .children(
        option.choices.map((c) =>
          own(div().id(`mst-${key}-${c.value}`))
            .px(10)
            .py(3)
            .rounded(R(6))
            .text_size(12)
            .cursor_pointer()
            .text_color(c.value === value ? t.foreground : t.muted)
            .when(c.value === value, (el) => el.bg(t.selected))
            .hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => this.set(key, c.value, cx))
            .child(c.label),
        ),
      );
  }

  row(t, title, about, control) {
    return h_flex()
      .px(16)
      .py(10)
      .gap(20)
      .items_center()
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(div().child(title))
          .when(Boolean(about), (el) => el.child(div().text_size(12).line_height("17px").text_color(t.muted).child(about))),
      )
      .child(div().flex_none().child(control));
  }

  button(t, id, label, click) {
    return own(div().id(id))
      .px(9)
      .py(4)
      .rounded(R(7))
      .cursor_pointer()
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(click)
      .child(label);
  }

  render() {
    const t = paint();
    const now = layoutOptions() ?? {};
    const groups = sections(layout()?.options);
    return v_flex()
      .id("mt-settings")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        this.close();
      })
      .w_full()
      .rounded(R(14))
      .overflow_hidden()
      .border(1)
      .border_color(t.border)
      .bg(t.popover)
      .shadow_2xl()
      .text_size(13)
      .text_color(t.foreground)
      .child(
        h_flex()
          .h(44)
          .pl(16)
          .pr(8)
          .items_center()
          .child(div().flex_1().font_semibold().child("Threads settings"))
          .child(this.button(t, "mst-close", svg("mods/mt-threads/x.svg").size(15), () => this.close())),
      )
      .when(groups.length === 0, (el) => el.child(div().px(16).pb(14).text_color(t.muted).child("This layout has no options.")))
      .children(
        groups.map(([title, rows]) =>
          v_flex()
            .py(6)
            .border_t(1)
            .border_color(t.border)
            .child(div().px(16).pt(6).pb(2).text_size(12).text_color(t.dim).child(title))
            .children(
              rows.map(([key, option]) => {
                const value = now[key] ?? option.default;
                return this.row(t, option.label, option.description, option.kind === "switch" ? this.toggle(t, key, value) : this.choice(t, key, option, value));
              }),
            ),
        ),
      )
      .when(Boolean(this.error), (el) => el.child(div().px(16).pb(10).text_size(12).text_color(t.blocked).child(this.error)))
      .child(
        h_flex()
          .px(8)
          .py(8)
          .gap(2)
          .border_t(1)
          .border_color(t.border)
          .child(this.button(t, "mst-colors", "Colors…", () => {
            this.close();
            run("mod.open", { name: "mt-colors" });
          }))
          .child(this.button(t, "mst-keys", "Shortcuts…", () => {
            this.close();
            run("app.help");
          }))
          .child(div().flex_1())
          .child(this.button(t, "mst-herdr", "Herdr settings…", () => {
            this.close();
            run("app.settings", { section: "look" });
          })),
      );
  }
}
