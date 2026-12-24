// Modified from herdr-layout-examples (Apache-2.0); see NOTICE.
//
// my-threads' top: on the left the brand over the sidebar (the name; the layout
// paints the blue band), in the middle "project / thread" over the
// terminal (the project is the repo, from git), and on the right three
// toggles: thread details (the floating card, shared "mt.details"), the
// terminal drawer (shells under the agent: a first one splits in, then
// zooming the agent hides or shows them), the right panel (the layout's
// hidden "panel" column); then the window buttons where the system draws
// none. Both halves are this mod with props { part: "brand" | "crumbs" };
// the layout makes them drag the window, and the controls here keep their
// press.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, run, shared, props, layout, window as win, setShared, exec } from "herdr";
import { C, R, paint, spaceColor, threadName } from "./ui.js";

const I = (name) => `mods/mt-threads/${name}.svg`;

function own(el) {
  return el.on_mouse_down("left", (_e, cx) => cx.stop_propagation());
}

// Whether a layout node is shown.
function shown(node, id) {
  if (!node) return false;
  if (node.id === id) return !node.hidden;
  return (node.children ?? []).some((c) => shown(c, id));
}

// The drawer: the shown tab's panes beside its agent's, and whether they show.
function drawer() {
  const p = spaces().find((x) => x.active);
  const c = p?.tabs.find((x) => x.active);
  const mine = panes().filter((x) => x.tab === c?.id && x.terminal);
  const lead = mine.find((x) => x.program?.agent) ?? mine[0];
  return { mine, lead, open: mine.length > 1 && !lead?.zoomed };
}

function toggleDrawer() {
  const { mine, lead } = drawer();
  if (!lead) return;
  if (mine.length === 1) run("pane.split", { direction: "down", pane: lead.pane });
  else {
    run("pane.zoom", { pane: lead.pane });
    if (!lead.zoomed) run("pane.focus", { pane: lead.pane });
  }
}

function button(id, icon, label, onClick, on = false, frame = true) {
  return own(
    h_flex()
      .id(id)
      .h(28)
      .px(label ? 10 : 7)
      .gap(6)
      .items_center()
      .rounded(R(8))
      .when(frame, (el) => el.border_1().border_color(C.line))
      .text_size(13)
      .text_color(on ? C.text : C.muted)
      .when(on, (el) => el.bg(C.chip))
      .cursor_pointer()
      .hover((s) => s.bg(C.chip).text_color(C.text))
      .on_click(onClick)
      .child(svg(I(icon)).size(14))
      .when(Boolean(label), (el) => el.child(label)),
  );
}

export default class Head extends View {
  init(_props, cx) {
    this.repos = {}; // folder -> repo name | null
  }

  // Name the repo where the thread's terminal is now, else the space's folder.
  project(p, cx) {
    const at = drawer().lead?.cwd || p.folder;
    const location = JSON.stringify([p.machine ?? null, at]);
    if (!(location in this.repos)) {
      this.repos[location] = undefined;
      cx.spawn(async (cx) => {
        const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: at, on: p.machine }).catch(() => ({ code: 1 }));
        const key = r.code === 0 ? r.stdout.trim() : null;
        this.repos[location] = key && (key.endsWith("/.git") ? key.slice(0, -5) : key).split("/").pop();
        cx.notify();
      });
    }
    return this.repos[location] ?? p.name;
  }

  brand(w) {
    const mac = w.platform === "macos" && !w.fullscreen;
    return h_flex()
      .size_full()
      .pl(mac ? 80 : 18)
      .gap(10)
      .items_center()
      .text_size(16)
      .font_semibold()
      .text_color(C.text)
      .child(svg("icons/agent.svg").size(16).text_color(C.accent))
      .child("Herdr")
      ;
  }

  crumbs(t, w, cx) {
    const p = spaces().find((x) => x.active);
    const c = p?.tabs.find((x) => x.active);
    const toggle = (id, icon, name, on, onClick) => button(id, icon, "", onClick, on, false).tooltip(name).accessibility_label(name);
    return h_flex()
      .size_full()
      .pl(20)
      .pr(10)
      .gap(10)
      .items_center()
      .text_size(15)
      .when(Boolean(p), (el) =>
        el
          .child(div().w(10).h(10).rounded(R(3)).bg(spaceColor(t, p)))
          .child(div().text_color(C.muted).child(this.project(p, cx)))
          .child(div().text_color(C.dim).child("/"))
          .child(div().flex_1().truncate().font_medium().text_color(C.text).child(threadName(c, drawer().lead?.program))),
      )
      .when(!p, (el) => el.child(div().flex_1()))
      .child(
        h_flex()
          .gap(2)
          .child(toggle("mt-h-details", "file-text", "Thread details", shared("mt.details") === true, () => setShared("mt.details", shared("mt.details") !== true)))
          .child(toggle("mt-h-drawer", "panel-bottom", "Terminal below", drawer().open, toggleDrawer))
          .child(toggle("mt-h-panel", "panel-right", "Files and changes", shown(layout(), "panel"), () => run("layout.toggle", { id: "panel" }))),
      )
      .when(Boolean(w.buttons), (el) =>
        el.child(
          h_flex()
            .pl(8)
            .gap(6)
            .child(button("mt-h-min", "minus", "", () => run("window.minimize")))
            .child(button("mt-h-max", "square", "", () => run("window.maximize")))
            .child(button("mt-h-close", "x", "", () => run("window.close"))),
        ),
      );
  }

  render(cx) {
    const t = paint();
    const w = win() ?? {};
    return props()?.part === "brand" ? this.brand(w) : this.crumbs(t, w, cx);
  }
}
