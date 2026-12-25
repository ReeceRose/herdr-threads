// Settings of this layout and its mods, in one panel. The options are the ones
// the layout declares (layouts/my-threads.json, "options"): declare another
// there and it shows up here, and in Settings > Look, which holds the same
// ones. Both write settings.json, under layouts.<layout>. The colors are apart,
// a theme (palette.js): a preset, or your own from mt-colors, which are kept
// when you try a preset (shared "mt.custom"). A window, so the
// layout is seen changing beside it. Esc closes.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { writeFile } from "fs/promises";
import { run, props, closeOverlay, appHome, readTextFile, layout, layoutOptions, settings, shared, setShared, checking } from "herdr";
import { R, paint } from "./ui.js";
import { PRESETS } from "./presets.js";
import { shownColors, savedColors, saveColors, presetOf, ours } from "./palette.js";
import { sections, columns, withOption } from "./options.js";

const PATH = () => `${appHome()}/settings.json`;
const AROUND = 120; // the head, the foot and a little of the window above and below
const own = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation()); // else it drags the window

export default class Settings extends View {
  init(_props, cx) {
    this.error = "";
    this.queue = [];
    this.colors = null; // what shows, as written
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

  // Reads the theme again when what shows has changed.
  follow(cx) {
    const now = JSON.stringify([ours(), shownColors()]);
    if (now === this.seen) return;
    this.seen = now;
    cx.spawn(async (cx) => {
      const m = (ours() && (await savedColors())) || shownColors();
      if (now !== this.seen) return;
      this.colors = m;
      cx.notify();
    });
  }

  // Your own colors are remembered before others take their place.
  color(m, cx) {
    if (this.coloring) return;
    this.coloring = true;
    cx.spawn(async (cx) => {
      try {
        const had = await savedColors();
        if (had && !presetOf(had)) setShared("mt.custom", had);
        await saveColors(m, cx);
        setShared("mt.picked", { at: Date.now(), m }); // for Colours, if it is open
        this.colors = m;
        this.error = "";
      } catch (error) {
        this.error = `Couldn't save: ${error?.message ?? error}`;
      }
      this.coloring = false;
      cx.notify();
    });
  }

  // The presets, and your own colors if you made some.
  palette(t, line) {
    const m = this.colors ?? shownColors();
    const preset = presetOf(m);
    const custom = preset ? shared("mt.custom") : m;
    const tiles = [...PRESETS, ...(custom ? [{ name: "Custom", ...custom }] : [])];
    const tile = (x) => {
      const on = x.name === (preset?.name ?? "Custom");
      return v_flex()
        .flex_1() // one row, to keep the panel low
        .min_w(0)
        .p(1)
        .child(
          own(v_flex().id(`mst-c-${x.name}`))
            .p(3)
            .gap(4)
            .items_center()
            .rounded(R(9))
            .text_size(11)
            .cursor_pointer()
            .text_color(on ? t.foreground : t.muted)
            .when(on, (el) => el.bg(t.selected))
            .hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => {
              if (on) return;
              const { name, ...colors } = x;
              this.color(colors, cx);
            })
            .child(
              h_flex().w_full().h(28).px(7).gap(4).items_center().rounded(R(6)).border(1).border_color(t.input).bg(x.background)
                .child(div().flex_1().h(4).rounded(2).bg(x.foreground))
                .child(div().size(8).flex_none().rounded(4).bg(x.accent)),
            )
            .child(x.name),
        );
    };
    return v_flex()
      .py(6)
      .when(line, (el) => el.border_t(1).border_color(t.border))
      .child(
        h_flex()
          .pl(16)
          .pr(8)
          .pt(2)
          .items_center()
          .child(div().flex_1().text_size(12).text_color(t.dim).child("Colours"))
          .child(this.button(t, "mst-colors", "Customize…", () => run("mod.open", { name: "mt-colors" }))),
      )
      .child(h_flex().px(11).pt(4).children(tiles.map(tile)));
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
      .py(5)
      .gap(20)
      .items_center()
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(1)
          .child(div().child(title))
          .when(Boolean(about), (el) => el.child(div().text_size(12).line_height("17px").text_color(t.muted).child(about))),
      )
      .child(div().flex_none().child(control));
  }

  group(t, title, rows, now, line) {
    return v_flex()
      .py(5)
      .when(line, (el) => el.border_t(1).border_color(t.border))
      .child(div().px(16).pt(4).pb(2).text_size(12).text_color(t.dim).child(title))
      .children(
        rows.map(([key, option]) => {
          const value = now[key] ?? option.default;
          return this.row(t, option.label, option.description, option.kind === "switch" ? this.toggle(t, key, value) : this.choice(t, key, option, value));
        }),
      );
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

  render(cx) {
    const t = paint();
    const now = layoutOptions() ?? {};
    const groups = sections(layout()?.options);
    const sides = columns(groups);
    if (!sides.length) sides.push([]);
    if (!checking()) this.follow(cx);
    const room = (globalThis.window?.viewport_size?.().height ?? 900) / (settings().zoom || 1) - AROUND;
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
      // Side by side, so that everything shows at once; in a low window, it scrolls.
      .child(
        div().id("mst-options").max_h(Math.max(200, room)).border_t(1).border_color(t.border).overflow_y_scroll().child(h_flex()
          .items_stretch()
          .children(sides.map((column, i) =>
            v_flex()
              .flex_1()
              .min_w(0)
              .when(i > 0, (el) => el.border_l(1).border_color(t.border))
              .children(column.map(([title, rows], n) => this.group(t, title, rows, now, n > 0)))
              .when(i === sides.length - 1, (el) => el.child(this.palette(t, column.length > 0))),
          ))),
      )
      .when(Boolean(this.error), (el) => el.child(div().px(16).pb(10).text_size(12).text_color(t.blocked).child(this.error)))
      .child(
        h_flex()
          .px(8)
          .py(8)
          .gap(2)
          .border_t(1)
          .border_color(t.border)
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
