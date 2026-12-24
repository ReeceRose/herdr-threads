// Colors: a preset, or your own with a color wheel. Pick what to color on the
// left, drag on the wheel and the brightness bar, or type a hex. The
// window follows as you drag: it writes themes/my-threads.json, a normal Herdr
// theme, so terminals and Herdr's own screens change too. The shades between
// (borders, hovers, dialogs) are Herdr's, worked out from background and text.
// Changing something while another theme shows starts from that theme.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { readFile, writeFile } from "fs/promises";
import { theme, settings, run, props, closeOverlay, appHome, checking } from "herdr";
import { R, paint } from "./ui.js";
import { PRESETS } from "./presets.js";
import { hsv, hex, mix, contrast, readable } from "./color.js";

const NAME = "my-threads";
const PATH = () => `${appHome()}/themes/${NAME}.json`;
const ROLES = [
  ["accent", "Accent"],
  ["background", "Background"],
  ["surface", "Sidebar"],
  ["foreground", "Text"],
  ["working", "Working"],
  ["blocked", "Needs you"],
  ["done", "Done"],
];
const WHEEL = 200;
const BAR = 18;
const I = (name) => `mods/mt-colors/${name}`;
const sidebar = (m) => mix(m.background, m.foreground, 0.025);

// A theme's colors as we edit them.
function modelOf(t) {
  return {
    background: t.background.slice(0, 7),
    foreground: t.foreground.slice(0, 7),
    accent: t.accent.slice(0, 7),
    surface: t.surface.slice(0, 7),
    working: t.working.slice(0, 7),
    blocked: t.blocked.slice(0, 7),
    done: t.done.slice(0, 7),
    ansi: Array.from({ length: 16 }, (_, i) => t[`ansi${i}`].slice(0, 7)),
  };
}

function fileOf(m) {
  return {
    background: m.background,
    foreground: m.foreground,
    selection: mix(m.background, m.accent, 0.35),
    cursor: m.foreground,
    ansi: m.ansi,
    colors: { accent: m.accent, accent_foreground: readable(m.accent), surface: m.surface, chrome: m.surface, working: m.working, blocked: m.blocked, done: m.done },
  };
}

export default class Colors extends View {
  init(_props, cx) {
    this.role = "accent";
    this.m = modelOf(theme());
    this.undo = [];
    this.drag = null; // "wheel" | "bar"
    this.hex = InputState.new({ value: this.m.accent });
    this.hex.on("change", (_e, cx) => {
      const c = this.hex.value().trim().replace(/^#?/, "#").toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(c) || c === this.m[this.role]) return;
      this.remember();
      this.set(c);
      this.at = hsv(c);
      cx.notify();
    });
    this.at = hsv(this.m.accent); // kept apart: black and gray have no hue
    if (checking()) return;
    cx.timer.every(80, (cx) => this.flush(cx));
    // Our own theme as written: theme() has Herdr's adjustments for contrast.
    if (settings().theme !== NAME) return;
    cx.spawn(async (cx) => {
      try {
        const { background, foreground, ansi, colors } = JSON.parse(await readFile(PATH(), "utf8"));
        const { accent, surface, working, blocked, done } = colors;
        if (this.undo.length || [accent, surface, working, blocked, done].some((c) => !c)) return;
        this.m = { background, foreground, accent, surface, working, blocked, done, ansi };
        this.pick(this.role);
        cx.notify();
      } catch {} // edited by hand into something else: what shows will do
    });
  }

  pick(role) {
    this.role = role;
    this.at = hsv(this.m[role]);
    this.hex.set_value(this.m[role]);
  }

  remember() {
    this.undo = [...this.undo.slice(-49), { ...this.m }];
  }

  set(color) {
    const m = this.m;
    const follows = m.surface === sidebar(m);
    const next = { ...m, [this.role]: color };
    // Text stays readable, and a sidebar nobody colored goes with the background.
    if (this.role === "background" && contrast(next.foreground, color) < 4) next.foreground = readable(color);
    if (this.role !== "surface" && (follows || contrast(next.surface, next.foreground) < 4)) next.surface = sidebar(next);
    this.m = next;
    this.dirty = true;
  }

  whole(m) {
    this.m = m;
    this.dirty = true;
    this.pick(this.role);
  }

  // One write at a time, the newest colors; then show the theme if another is.
  flush(cx) {
    if (!this.dirty || this.writing) return;
    this.dirty = false;
    this.writing = true;
    const text = `${JSON.stringify(fileOf(this.m), null, 2)}\n`;
    cx.spawn(async (cx) => {
      try {
        // Herdr keeps a theme for light and one for dark, and app.theme sets the
        // one our colors are. To take the place of what shows, be like it first.
        if (settings().theme !== NAME) {
          await writeFile(PATH(), JSON.stringify(fileOf(modelOf(theme()))));
          await cx.sleep(400);
          run("app.theme", { name: NAME });
          await cx.sleep(200);
        }
        await writeFile(PATH(), text);
        this.error = "";
      } catch (error) {
        this.error = String(error?.message ?? error);
      }
      this.writing = false;
      cx.notify();
    });
  }

  move(what, p) {
    if (!p) return;
    const zoom = settings().zoom || 1;
    const x = p.x / zoom;
    const y = p.y / zoom;
    if (what === "wheel") {
      const dx = x - WHEEL / 2;
      const dy = WHEEL / 2 - y;
      this.at.h = (Math.atan2(dy, dx) / (2 * Math.PI) + 1) % 1;
      this.at.s = Math.min(1, Math.hypot(dx, dy) / (WHEEL / 2));
      if (this.at.v < 0.02) this.at.v = 1; // on black the wheel would do nothing
    } else this.at.v = Math.max(0, Math.min(1, 1 - y / WHEEL));
    const c = hex(this.at);
    if (c === this.m[this.role]) return;
    this.set(c);
    this.hex.set_value(c);
  }

  dragging(el, what) {
    return el
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation(); // else it drags the window
        this.remember();
        this.drag = what;
        this.move(what, e.local_position);
        cx.notify();
      })
      .on_window_mouse_move((e, cx) => {
        if (this.drag !== what) return;
        if (e.pressed_button !== "left") this.drag = null;
        else this.move(what, e.local_position);
        cx.notify();
      })
      .on_window_mouse_up("left", () => {
        if (this.drag === what) this.drag = null;
      });
  }

  button(t, id, label, click) {
    return div()
      .id(id)
      .px(9)
      .py(4)
      .rounded(R(7))
      .cursor_pointer()
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        click(cx);
        cx.notify();
      })
      .child(label);
  }

  render() {
    const t = paint();
    const { h, s, v } = this.at;
    const now = this.m[this.role];
    const knob = (x, y) => div().absolute().left(x - 7).top(y - 7).size(14).rounded(7).border_2().border_color("#ffffff").bg(now).shadow_md();
    const angle = h * 2 * Math.PI;
    const same = (x) => Object.keys(this.m).every((k) => String(x[k]) === String(this.m[k]));
    const preset = PRESETS.find(same);
    return v_flex()
      .id("mt-colors")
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
          .child(div().flex_1().font_semibold().child("Colors"))
          .when(this.undo.length > 0, (el) => el.child(this.button(t, "mc-undo", "Undo", () => {
            const last = this.undo.pop();
            if (last) this.whole(last);
          })))
          .child(this.button(t, "mc-close", svg(I("x.svg")).size(15), () => closeOverlay(props().overlay))),
      )
      .child(
        h_flex().px(12).pb(12).gap(4).children(
          [...PRESETS, null].map((x) => {
            const on = x === (preset ?? null);
            const c = x ?? this.m;
            return v_flex()
              .id(`mc-p-${x?.name ?? "custom"}`)
              .flex_1()
              .p(4)
              .gap(5)
              .items_center()
              .rounded(R(9))
              .text_size(11.5)
              .text_color(on ? t.foreground : t.muted)
              .when(on, (el) => el.bg(t.selected))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .when(Boolean(x), (el) =>
                el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => {
                  this.remember();
                  const { name, ...m } = x;
                  this.whole(m);
                  cx.notify();
                }),
              )
              .child(
                h_flex().w_full().h(30).px(7).gap(4).items_center().rounded(R(6)).border(1).border_color(t.input).bg(c.background)
                  .child(div().flex_1().h(4).rounded(2).bg(c.foreground))
                  .child(div().size(9).flex_none().rounded(5).bg(c.accent)),
              )
              .child(x?.name ?? "Custom");
          }),
        ),
      )
      .child(
        h_flex()
          .px(16)
          .py(16)
          .border_t(1)
          .border_color(t.border)
          .gap(20)
          .items_start()
          .child(
            v_flex().w(178).flex_none().gap(2).children(
              ROLES.map(([key, label]) =>
                h_flex()
                  .id(`mc-${key}`)
                  .h(32)
                  .px(8)
                  .gap(10)
                  .items_center()
                  .rounded(R(8))
                  .cursor_pointer()
                  .when(key === this.role, (el) => el.bg(t.selected))
                  .when(key !== this.role, (el) => el.hover((x) => x.bg(t.hover)))
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                  .on_click((_e, cx) => {
                    this.pick(key);
                    cx.notify();
                  })
                  .child(div().size(18).flex_none().rounded(R(5)).border(1).border_color(t.input).bg(this.m[key]))
                  .child(label),
              ),
            ),
          )
          .child(
            v_flex()
              .gap(14)
              .child(
                h_flex()
                  .gap(18)
                  .child(
                    this.dragging(div().id("mc-wheel").relative().size(WHEEL).flex_none().cursor_pointer(), "wheel")
                      .child(image(I("wheel.png")).w(WHEEL).h(WHEEL))
                      .child(knob(WHEEL / 2 + (Math.cos(angle) * s * WHEEL) / 2, WHEEL / 2 - (Math.sin(angle) * s * WHEEL) / 2)),
                  )
                  .child(
                    this.dragging(div().id("mc-bar").relative().w(BAR).h(WHEEL).flex_none().cursor_pointer(), "bar")
                      .bg(hex({ h, s, v: 1 }))
                      .child(image(I("shade.png")).w(BAR).h(WHEEL))
                      .child(knob(BAR / 2, (1 - v) * WHEEL)),
                  ),
              )
              .child(
                h_flex()
                  .h(30)
                  .w(118)
                  .px(10)
                  .items_center()
                  .rounded(R(7))
                  .border(1)
                  .border_color(t.input)
                  .bg(t.background)
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                  .child(Input.new(this.hex).flex_1().h_full().text_size(13).text_color(t.foreground)),
              ),
          ),
      )
      .when(Boolean(this.error), (el) => el.child(div().px(16).pb(10).text_size(12).text_color(t.blocked).child(this.error)));
  }
}
