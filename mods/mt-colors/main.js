// Colours: your own, with a colour wheel. Pick what to color on the
// left, drag on the wheel and the brightness bar, or type a hex. The
// window follows as you drag (palette.js writes the theme). Threads settings
// opens this, and has the presets.
// Changing something while another theme shows starts from that theme.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { settings, props, closeOverlay, checking, shared } from "herdr";
import { R, paint } from "./ui.js";
import { hsv, hex, mix, contrast, readable } from "./color.js";
import { shownColors, savedColors, saveColors, ours } from "./palette.js";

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

export default class Colors extends View {
  init(_props, cx) {
    this.role = "accent";
    this.m = shownColors();
    this.undo = [];
    this.picked = shared("mt.picked")?.at; // the last preset picked in settings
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
    if (!ours()) return;
    cx.spawn(async (cx) => {
      const m = await savedColors();
      if (!m || this.undo.length) return;
      this.m = m;
      this.pick(this.role);
      cx.notify();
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

  // One write at a time, the newest colors.
  flush(cx) {
    // A preset picked in settings meanwhile: go on from that.
    const p = shared("mt.picked");
    if (p && p.at !== this.picked) {
      this.picked = p.at;
      this.remember();
      this.m = p.m;
      this.dirty = false;
      this.pick(this.role);
      cx.notify();
    }
    if (!this.dirty || this.writing) return;
    this.dirty = false;
    this.writing = true;
    const m = this.m;
    cx.spawn(async (cx) => {
      try {
        await saveColors(m, cx);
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
          .child(div().flex_1().font_semibold().child("Colours"))
          .when(this.undo.length > 0, (el) => el.child(this.button(t, "mc-undo", "Undo", () => {
            const last = this.undo.pop();
            if (last) this.whole(last);
          })))
          .child(this.button(t, "mc-close", svg(I("x.svg")).size(15), () => closeOverlay(props().overlay))),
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
