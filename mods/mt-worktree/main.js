// Asks what to do with a worktree whose last thread was just closed: keep it,
// or delete it. Opened by mt-threads as a modal dialog, with props { folder,
// machine, tab, terminals } (the closed thread's, which may take a moment to
// end). Keeping is what Enter and Esc do; only the button deletes, and it says
// what goes: uncommitted changes, commits on no branch, ignored files. The
// branch stays either way. The option "ask_worktree" turns this off.
//
// With props.merged { number, url, how } the thread is still open: its pull
// request was merged, and mt-threads offered to settle it (or to close it, by
// `how`). Then this does both, or only that, and nothing until a click. A
// merged branch's commits count as pushed: props.head is the last one merged.
//
// A worktree that is deleted already, before this opened or since, leaves only
// the thread to settle or close, or nothing: then this closes by itself.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, openOverlay, nextCommand, terminals, panes, spaces, run, shared, setShared, exec, home, checking } from "herdr";
import { R, paint, inUse, forget, gone } from "./ui.js";

const base = (path) => path.split(/[\\/]/).filter(Boolean).pop();
const tilde = (path) => (path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);

export default class Worktree extends View {
  init(_props, cx) {
    this.tree = null; // { top, common, branch, loose, unpushed, changes, ignored, submodules }, once read
    this.gone = false; // the worktree, deleted by someone else
    this.error = "";
    this.busy = false;
    this.closed = false; // the thread, by us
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
        await this.failed(error);
      }
      cx.notify();
    });
  }

  // Says what went wrong, unless it's that the worktree isn't there any more.
  async failed(error) {
    const { folder, machine, merged, overlay } = props();
    this.gone = await gone(this.tree?.top ?? folder, machine);
    if (!this.gone) this.error = String(error?.message ?? error);
    else if (!merged || this.closed) closeOverlay(overlay);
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
    const unpushed = await this.unpushed(top);
    const status = (await this.git(top, "--no-optional-locks", "status", "--porcelain", "--ignored")).split("\n").filter(Boolean);
    const changes = status.filter((l) => !l.startsWith("!!"));
    const ignored = status.filter((l) => l.startsWith("!!")).map((l) => l.slice(3));
    // One that is checked out has its own history in there ("-": it isn't).
    const submodules = (await this.git(top, "submodule", "status")).split("\n").some((l) => l && !l.startsWith("-"));
    return { top, common, branch, loose, unpushed, changes, ignored, submodules };
  }

  // How many commits only this computer has. 0 in a repo without a remote,
  // where that says nothing.
  async unpushed(top) {
    if (!(await this.git(top, "remote"))) return 0;
    const count = (...merged) => this.git(top, "rev-list", "--count", "HEAD", "--not", "--remotes", ...merged);
    const { head } = props();
    // The commit isn't here if someone else pushed it.
    return Number(await (head ? count(head).catch(() => count()) : count()));
  }

  // Settles or closes the thread of a merged pull request.
  finish() {
    const { tab, merged } = props();
    if (merged.how === "close") run("tab.close", { id: tab, confirmed: true });
    else run("tab.settle", { id: tab });
    this.closed = true;
    forget(tab);
    const all = shared("mt.prs") ?? {};
    setShared("mt.prs", { ...all, [merged.url]: { ...all[merged.url], answered: Date.now() } });
  }

  // Why the thread can't be settled or closed now, if so.
  atWork(top) {
    const { tab, merged } = props();
    if (!merged || this.closed) return "";
    const status = spaces().flatMap((s) => s.tabs).find((c) => c.id === tab)?.status;
    if (status === "working" || status === "blocked") return "Its agent is at work again. Try when it has finished.";
    const shown = new Set(panes().map((p) => p.terminal));
    const helper = terminals().some((x) => x.state === "live" && !shown.has(x.address) && (x.status === "working" || x.status === "blocked") && top && (x.cwd === top || x.cwd?.startsWith(`${top}/`)));
    return helper ? "A subagent is still at work in it." : "";
  }

  only() {
    if (this.busy) return;
    this.error = this.atWork(null);
    if (this.error) return;
    this.finish();
    this.close();
  }

  close() {
    if (!this.busy) closeOverlay(props().overlay);
  }

  remove(cx) {
    if (this.busy || this.gone || !this.tree) return;
    const { folder, machine, overlay, tab, merged, terminals: ending = [] } = props();
    this.error = this.atWork(this.tree.top);
    if (this.error) return;
    // Herdr's own dialog knows which submodule commits would be lost.
    if (this.tree.submodules) {
      if (merged && !this.closed) this.finish();
      closeOverlay(overlay);
      openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { folder, machine, action: "remove" } });
      return;
    }
    this.busy = true;
    this.error = "";
    cx.spawn(async (cx) => {
      try {
        const check = async () => {
          const now = await this.read();
          const what = (x) => JSON.stringify([x.changes, x.ignored, x.loose, x.unpushed]);
          const same = what(now) === what(this.tree);
          this.tree = now;
          if (!same) throw new Error("Its files changed since this opened. Check again before deleting.");
          if (inUse([folder, now.top], machine, tab)) throw new Error("Another thread is open in it now.");
        };
        const settles = merged?.how === "settle" && !this.closed;
        if (merged && !settles && !this.closed) {
          await check(); // before the thread is gone, not only after
          this.finish();
        }
        // Its programs may still be writing.
        const deadline = Date.now() + 10e3;
        while (!settles && terminals().some((t) => t.state === "live" && ending.includes(t.address))) {
          if (Date.now() > deadline) throw new Error("The thread hasn't stopped yet. Try again in a moment.");
          await cx.sleep(100);
        }
        await check();
        const again = settles && this.atWork(this.tree.top);
        if (again) throw new Error(again);
        await this.git(this.tree.common, "worktree", "remove", ...(this.tree.changes.length ? ["--force"] : []), this.tree.top);
        if (settles) this.finish();
        this.busy = false;
        return this.close();
      } catch (error) {
        await this.failed(error);
      }
      this.busy = false;
      cx.notify();
    });
  }

  render(_cx) {
    const t = paint();
    const tree = this.tree;
    const n = this.gone ? 0 : (tree?.changes.length ?? 0);
    const lost = [n && `${n} uncommitted ${n === 1 ? "change" : "changes"}`, !this.gone && tree?.loose && "commits on no branch"].filter(Boolean).join(" and ");
    const ignored = this.gone ? [] : (tree?.ignored ?? []);
    const merged = this.closed ? null : props()?.merged;
    const settle = merged?.how === "settle";
    const verb = settle ? "Settle" : "Close";
    const stays = tree?.branch ? " Its branch stays either way." : "";
    const [title, about] = merged
      ? [`#${merged.number} is merged. ${verb} its thread?`, this.gone ? "Its worktree is already deleted, so only the thread is left." : `You can delete its worktree too, if you're done with it.${stays}${settle ? " A settled thread keeps running, but without its folder the agent can't do more work in it." : ""}`]
      : ["Keep this worktree?", `You closed its last thread. The worktree is still here, and you can delete it if you're done with it.${stays}`];
    const drop = tree?.loose ? "lose work" : n ? "lose changes" : "";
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
      .child(div().text_size(15).font_semibold().text_color(t.foreground).child(title))
      .child(div().line_height("19px").child(about))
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
              .child(this.gone ? "Already deleted" : !tree ? (this.error ? "Couldn't check for changes" : "Checking for changes…") : lost ? `${lost[0].toUpperCase()}${lost.slice(1)}, lost if you delete it` : "No uncommitted changes"),
          )
          .when(!this.gone && tree?.unpushed > 0 && !tree.loose, (el) =>
            el.child(div().text_size(12).text_color(t.blocked).child(`${tree.unpushed} ${tree.unpushed === 1 ? "commit isn't" : "commits aren't"} pushed${tree.branch ? ", only on its branch here" : ""}`)),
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
          .when(Boolean(merged), (el) => el.child(button("mtw-cancel", "Cancel", () => this.close()).border_color(t.input)))
          .when(!this.gone, (el) => el.child(
            button("mtw-delete", this.busy ? "Deleting…" : drop ? `${merged ? `${verb}, delete` : "Delete"} and ${drop}` : merged ? `${verb} and delete worktree` : "Delete worktree", (_e, cx) => {
              this.remove(cx);
              cx.notify();
            })
              .border_color(t.input)
              .text_color(t.ansi1)
              .when(!tree || this.busy, (el) => el.opacity(0.5)),
          ))
          .child(button("mtw-keep", merged ? (this.gone ? verb : `${verb} only`) : "Keep", (_e, cx) => {
            if (merged) this.only();
            else this.close();
            cx.notify();
          }).border_color(t.accent).bg(t.accent).text_color(t.accent_foreground)),
      );
  }
}
