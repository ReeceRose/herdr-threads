// Asks what to do with a worktree whose last thread was just closed: keep it,
// or delete it. Opened by mt-threads as a modal dialog, with props { folder,
// machine, tab, terminals } (the closed thread's, which may take a moment to
// end). Keeping is what Enter and Esc do; only the button deletes, and it says
// what goes: uncommitted changes, commits on no branch, ignored files. The
// branch stays either way. The option "ask_worktree" turns this off.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, openOverlay, nextCommand, terminals, exec, home, checking } from "herdr";
import { R, paint, inUse } from "./ui.js";

const base = (path) => path.split(/[\\/]/).filter(Boolean).pop();
const tilde = (path) => (path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);

export default class Worktree extends View {
  init(_props, cx) {
    this.tree = null; // { top, common, branch, loose, changes, ignored, submodules }, once read
    this.error = "";
    this.busy = false;
    this.handle = cx.focus_handle();
    if (checking()) return;
    this.handle.focus();
    cx.spawn(async () => {
      for (;;) if ((await nextCommand()) === "close") this.close();
    });
    cx.spawn(async (cx) => {
      try {
        this.tree = await this.read();
      } catch (error) {
        this.error = String(error?.message ?? error);
      }
      cx.notify();
    });
  }

  async git(cwd, ...args) {
    const r = await exec("git", args, { cwd, on: props().machine, timeout: 600e3 });
    if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `git ${args[0]} failed`);
    return r.stdout.trimEnd();
  }

  async read() {
    const { folder } = props();
    const [top, common] = (await this.git(folder, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir")).split("\n");
    const branch = await this.git(top, "branch", "--show-current");
    // Commits no branch, tag or remote has go with the worktree.
    const loose = !branch && !(await this.git(top, "for-each-ref", "--count=1", "--contains", "HEAD"));
    const status = (await this.git(top, "--no-optional-locks", "status", "--porcelain", "--ignored")).split("\n").filter(Boolean);
    const changes = status.filter((l) => !l.startsWith("!!"));
    const ignored = status.filter((l) => l.startsWith("!!")).map((l) => l.slice(3));
    // One that is checked out has its own history in there ("-": it isn't).
    const submodules = (await this.git(top, "submodule", "status")).split("\n").some((l) => l && !l.startsWith("-"));
    return { top, common, branch, loose, changes, ignored, submodules };
  }

  close() {
    if (!this.busy) closeOverlay(props().overlay);
  }

  remove(cx) {
    if (this.busy || !this.tree) return;
    const { folder, machine, overlay, tab, terminals: ending = [] } = props();
    // Herdr's own dialog knows which submodule commits would be lost.
    if (this.tree.submodules) {
      closeOverlay(overlay);
      openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { folder, machine, action: "remove" } });
      return;
    }
    this.busy = true;
    this.error = "";
    cx.spawn(async (cx) => {
      try {
        // Its programs may still be writing.
        const deadline = Date.now() + 10e3;
        while (terminals().some((t) => t.state === "live" && ending.includes(t.address))) {
          if (Date.now() > deadline) throw new Error("The thread hasn't stopped yet. Try again in a moment.");
          await cx.sleep(100);
        }
        const now = await this.read();
        const what = (x) => JSON.stringify([x.changes, x.ignored, x.loose]);
        const same = what(now) === what(this.tree);
        this.tree = now;
        if (!same) throw new Error("Its files changed since this opened. Check again before deleting.");
        if (inUse([folder, now.top], machine, tab)) throw new Error("Another thread is open in it now.");
        await this.git(now.common, "worktree", "remove", ...(now.changes.length ? ["--force"] : []), now.top);
        this.busy = false;
        return this.close();
      } catch (error) {
        this.error = String(error?.message ?? error);
      }
      this.busy = false;
      cx.notify();
    });
  }

  render(_cx) {
    const t = paint();
    const tree = this.tree;
    const n = tree?.changes.length ?? 0;
    const lost = [n && `${n} uncommitted ${n === 1 ? "change" : "changes"}`, tree?.loose && "commits on no branch"].filter(Boolean).join(" and ");
    const ignored = tree?.ignored ?? [];
    const button = (id, label, click) =>
      h_flex().id(id).h(32).px(14).items_center().rounded(R(8)).border(1).cursor_pointer().hover((s) => s.opacity(0.85)).on_click(click).child(label);
    return v_flex()
      .id("mt-worktree")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "enter" && e.key !== "escape") return;
        cx.stop_propagation();
        this.close();
      })
      .w_full()
      .p(18)
      .gap(12)
      .rounded(R(14))
      .border(1)
      .border_color(t.border)
      .bg(t.popover)
      .shadow_2xl()
      .text_size(13)
      .text_color(t.muted)
      .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Keep this worktree?"))
      .child(div().line_height("19px").child(`You closed its last thread. The worktree is still here, and you can delete it if you're done with it.${tree?.branch ? " Its branch stays either way." : ""}`))
      .child(
        v_flex()
          .px(12)
          .py(10)
          .gap(3)
          .rounded(R(8))
          .bg(t.background)
          .child(div().truncate().text_color(t.foreground).child(tree?.branch || base(props()?.folder ?? "worktree")))
          .child(div().truncate().text_size(12).text_color(t.dim).child(tilde(tree?.top ?? props()?.folder ?? "")))
          .child(
            div()
              .text_size(12)
              .text_color(lost ? t.blocked : t.muted)
              .child(!tree ? (this.error ? "Couldn't check for changes" : "Checking for changes…") : lost ? `${lost[0].toUpperCase()}${lost.slice(1)}, lost if you delete it` : "No uncommitted changes"),
          )
          .when(ignored.length > 0, (el) =>
            el.child(div().text_size(12).line_height("17px").text_color(t.muted).child(`Ignored files would go too: ${ignored.slice(0, 4).join(", ")}${ignored.length > 4 ? ` and ${ignored.length - 4} more` : ""}`)),
          ),
      )
      .when(Boolean(this.error), (el) => el.child(div().text_size(12).text_color(t.blocked).child(this.error)))
      .child(
        h_flex()
          .pt(2)
          .gap(8)
          .justify_end()
          .child(
            button("mtw-delete", this.busy ? "Deleting…" : tree?.loose ? "Delete and lose work" : n ? "Delete and lose changes" : "Delete worktree", (_e, cx) => {
              this.remove(cx);
              cx.notify();
            })
              .border_color(t.input)
              .text_color(t.ansi1)
              .when(!tree || this.busy, (el) => el.opacity(0.5)),
          )
          .child(button("mtw-keep", "Keep", () => this.close()).border_color(t.accent).bg(t.accent).text_color(t.accent_foreground)),
      );
  }
}
