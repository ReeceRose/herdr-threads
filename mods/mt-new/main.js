// Modified from herdr-layout-examples (Apache-2.0); see NOTICE.
//
// New thread: write what you want done, Enter starts
// an agent on it. Under the text: the project, the agent, how hard it thinks
// (its own default, for each new thread, unless picked) and where it works
// (the current checkout, or a new worktree from a branch you pick). The
// thread and the worktree's branch are named after the first line. Works from
// any layout. Opens on the project it had last time. Shift+Enter: a new line.
// Paste or drop images to attach them: copies are kept for three days in
// data/mt-new/images (a draft's for as long as it is there), and the agent is told where. Click one to see it large. Other
// files add their paths. Esc closes and keeps the draft. Projects are the open spaces' repos, then the
// folders of past conversations (mt-search's history.py, if it is installed).
// Typing in the picker also finds folders beside those, or any path.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, ScrollHandle } from "gpui-base";
import { spaces, focused, run, props, closeOverlay, shared, setShared, exec, knownAgents, pickFolder, readTextFile, appHome, home, checking, nextCommand, window as win } from "herdr";
import { readdir } from "fs/promises";
import { R, paint } from "./ui.js";
import { levels, command } from "./effort.js";
import { dirsFor, match, exact } from "./paths.js";
import { isImage, copyName, withImages, canRead, oldCopies } from "./images.js";

const KEPT = "mt.new"; // shared: { agent, worktree, draft, images, effort, project }
const MAX_NAME = 48;
const TERMINAL = { key: "shell", name: "Terminal", icon: "icons/shell.svg", tint: true, run: null };
const IMAGES = "data/mt-new/images"; // in the app's folder, where image() can show them
const I = (name) => `mods/mt-new/${name}.svg`;
const known = {}; // machine -> its installed agents, kept while the app runs: asking takes a moment
const base = (path) => (path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
const tilde = (path) => (path?.startsWith(home()) ? `~${path.slice(home().length)}` : path ?? "");

// The first line with something in it, cut at a word.
function nameOf(text) {
  const line = (text.split("\n").find((l) => l.trim()) ?? "").trim().replace(/\s+/g, " ");
  if (line.length <= MAX_NAME) return line;
  const cut = line.slice(0, MAX_NAME - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : undefined)}…`;
}
function branchOf(name) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");
  return slug || `thread-${Date.now().toString(36)}`;
}

async function git(folder, on, ...args) {
  const r = await exec("git", args, { cwd: folder, on, timeout: 600e3 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `git ${args[0]} failed`);
  return r.stdout.trim();
}

// A folder's checkout and the repo it belongs to, or null outside git.
async function repoOf(folder, on) {
  try {
    const [top, common] = (await git(folder, on, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir")).split("\n");
    return { top, main: common.endsWith("/.git") ? common.slice(0, -5) : common };
  } catch {
    return null;
  }
}

async function must(command, args, options) {
  const r = await exec(command, args, options);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `${command} failed`);
  return r.stdout.trim();
}

const homeOf = async (on) => (on ? must("sh", ["-c", 'printf %s "$HOME"'], { on }) : home());

export default class NewThread extends View {
  init(_props, cx) {
    const kept = shared(KEPT) ?? {};
    this.agentKey = kept.agent ?? null;
    this.worktree = kept.worktree === true;
    this.effort = kept.effort ?? null; // null: the agent's default
    this.text = this.before = kept.draft ?? "";
    this.images = kept.images ?? []; // { name, from }: a copy in IMAGES, and the dropped file it is of
    this.big = null; // the name of the image shown large
    this.projects = spaces().filter((s) => s.active).map((s) => this.entry({ ...s, folder: focused()?.cwd || s.folder }, null));
    this.last = kept.project ? this.lastOf(kept.project) : null; // the project this had last time
    this.project = this.last ?? this.projects[0] ?? null;
    this.branches = []; // the project's, newest first
    this.current = null; // the branch checked out there
    this.from = null; // the new worktree's base
    this.listing = {}; // folder -> the names of the folders in it
    this.open = null; // the shown picker: "project" | "agent" | "effort" | "branch"
    this.at = 0;
    this.error = "";
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();

    this.area = TextareaState.new({ value: this.text });
    this.area.set_auto_grow(4, 14);
    this.area.on("change", (_e, cx) => {
      this.before = this.text;
      this.text = this.area.value();
      this.error = "";
      cx.notify();
    });
    this.area.on("submit", (e, cx) => {
      if (!e?.shift) this.start(cx, this.entered());
    });
    this.area.on("paste_other", (_e, cx) => this.attach(cx, () => this.copied()));
    this.filter = InputState.new({ placeholder: "Search…" });
    this.filter.on("change", (_e, cx) => {
      this.at = 0;
      this.look(cx);
      cx.notify();
    });
    // Wait for folders still being listed: Enter is for what they turn up.
    this.filter.on("submit", (_e, cx) => {
      cx.spawn(async (cx) => {
        await this.looking;
        this.choose(this.options()[this.at], cx);
      });
    });
    this.area.focus();
    if (checking()) return;

    cx.timer.every(1000, () => this.keep());
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "start") this.start(cx, this.area.value());
        else if (c === "worktree") this.toggle();
        else if (c === "project" || c === "agent" || (c === "effort" && levels(this.agent()).length)) this.show(this.open === c ? null : c);
        cx.notify();
      }
    });
    cx.spawn(async (cx) => this.findProjects(cx));
    cx.spawn(async (cx) => this.tidy(cx));
    this.picked(cx);
  }

  // Enter may put its newline in before saying so: the text without it.
  entered() {
    const now = this.area.value();
    const before = now === this.text ? this.before : this.text;
    const at = this.area.selected_range().start;
    return now[at - 1] === "\n" && now.slice(0, at - 1) + now.slice(at) === before ? before : now;
  }

  // What to remember; written only when it changed, since it redraws every mod.
  keep(draft = this.done ? "" : this.area.value()) {
    const p = this.project;
    const project = p && { name: p.name, folder: p.folder, main: p.main, machine: p.machine };
    const next = { agent: this.agentKey, worktree: this.worktree, draft, images: this.done ? [] : this.images, effort: this.done ? null : this.effort, project };
    if (JSON.stringify(next) !== JSON.stringify(shared(KEPT))) setShared(KEPT, next);
  }

  // Old copies go, but not the kept draft's: those count as new again.
  async tidy(cx) {
    const dir = `${appHome()}/${IMAGES}`;
    try {
      await must("mkdir", ["-p", dir]);
      if (this.images.length) await must("touch", ["-c", ...this.images.map((i) => `${dir}/${i.name}`)]);
      await must("find", oldCopies(dir));
      const have = new Set(await readdir(dir));
      this.images = this.images.filter((i) => have.has(i.name));
      cx.notify();
    } catch {} // attaching one says what's wrong
  }

  // Adds the files `find` gives: images as attachments, others as paths.
  // One at a time, and Start waits for them.
  attach(cx, find) {
    const before = this.attaching;
    this.error = "";
    const work = async (cx) => {
      await before;
      try {
        await must("mkdir", ["-p", `${appHome()}/${IMAGES}`]);
        const paths = [];
        for (const f of await find()) {
          if (f.name) this.images = [...this.images, f];
          else if (isImage(f.path)) {
            const name = copyName(f.path, this.stamp());
            await must("cp", [f.path, `${appHome()}/${IMAGES}/${name}`]);
            await must("touch", [`${appHome()}/${IMAGES}/${name}`]);
            this.images = [...this.images, { name, from: f.path }];
          } else paths.push(/\s/.test(f.path) ? `"${f.path}"` : f.path);
        }
        if (paths.length) this.area.replace(`${paths.join(" ")} `);
      } catch (error) {
        this.error = String(error?.message ?? error);
      }
      cx.notify();
    };
    // A task can't be awaited; this can.
    this.attaching = new Promise((done) => cx.spawn(async (cx) => work(cx).finally(done)));
  }

  stamp() {
    this.count = (this.count ?? 0) + 1;
    return `${Date.now().toString(36)}-${this.count}`;
  }

  // The clipboard's files, or its image, saved.
  async copied() {
    const platform = win()?.platform ?? "macos";
    if (platform === "windows") throw new Error("Pasting images doesn't work on Windows yet; drop the file in");
    const name = copyName("pasted.png", this.stamp());
    const here = `${appHome()}/mods/mt-new`;
    const out = `${appHome()}/${IMAGES}/${name}`;
    const got = JSON.parse(platform === "macos" ? await must("osascript", ["-l", "JavaScript", `${here}/clip.jxa`, out]) : await must("python3", ["-I", `${here}/clip.py`, out]));
    return got.image ? [{ name }] : (got.files ?? []).map((path) => ({ path }));
  }

  // Where the agent finds the images: on another machine, copied there, and
  // the old copies there go.
  async placed(on) {
    const from = `${appHome()}/${IMAGES}`;
    if (!on) return { dir: from, images: this.images.map((i) => ({ path: `${from}/${i.name}`, from: i.from })) };
    const dir = `${await homeOf(on)}/.cache/herdr-threads/images`;
    for (const { name } of this.images) await must("sh", ["-c", 'hc file write --on "$1" "$2" < "$3"', "sh", on, `${dir}/${name}`, `${from}/${name}`], { timeout: 120e3 });
    await exec("find", oldCopies(dir), { on }).catch(() => {}); // the thread starts all the same
    return { dir, images: this.images.map((i) => ({ path: `${dir}/${i.name}` })) };
  }

  leave() {
    this.keep();
    closeOverlay(props().overlay);
  }

  entry(space, repo) {
    const folder = repo?.top ?? space.folder;
    return {
      key: JSON.stringify([space.machine ?? null, repo?.main ?? folder]),
      name: base(repo?.main) || space.name,
      folder,
      main: repo?.main ?? null,
      machine: space.machine ?? null,
      space: space.id ?? null,
    };
  }

  // A remembered project, in its space if that is still open.
  lastOf({ name, folder, main, machine }) {
    const space = spaces().find((s) => s.folder === folder && (s.machine ?? null) === machine);
    return this.entry({ id: space?.id, name, folder, machine }, main ? { top: folder, main } : null);
  }

  async exists(p) {
    try {
      return (await exec("test", ["-d", p.folder], { on: p.machine, timeout: 10e3 })).code === 0;
    } catch {
      return false; // its machine is away
    }
  }

  // One entry a repo: the shown space's checkout, else its main one's.
  async findProjects(cx) {
    const first = this.project;
    const list = [...spaces()].sort((a, b) => b.active - a.active);
    // The shown space: first where its terminal is now, which may be elsewhere.
    const at = focused()?.cwd;
    if (list[0]?.active && at && at !== list[0].folder) list.splice(0, 1, { ...list[0], folder: at }, { ...list[0], active: false });
    const repos = await Promise.all(list.map((s) => repoOf(s.folder, s.machine)));
    const found = new Map();
    list.forEach((s, i) => {
      const p = this.entry(s, repos[i]);
      const have = found.get(p.key);
      if (!have || (!have.shown && p.folder === p.main && have.folder !== have.main)) found.set(p.key, { ...p, shown: s.active });
    });
    // Last time's project may have no open space, or be gone from the disk.
    const last = this.last;
    if (last && !found.has(last.key) && (await this.exists(last))) found.set(last.key, last);
    this.projects = [...found.values()];
    // The same project, now with its repo, unless another was picked meanwhile.
    if (this.project === first) {
      this.project = found.get(last?.key) ?? this.projects[0] ?? null;
      this.picked(cx);
    }
    cx.notify();
    try {
      const r = await exec("python3", ["-I", `${appHome()}/mods/mt-search/history.py`, "--projects"], { timeout: 60e3 });
      if (r.code !== 0) return;
      const past = JSON.parse(r.stdout).projects.map((folder) => this.entry({ folder, name: base(folder), machine: null }, null));
      this.projects = [...this.projects, ...past.filter((p) => !found.has(p.key))];
      if (!this.project) {
        this.project = this.projects[0] ?? null;
        this.picked(cx);
      }
      cx.notify();
    } catch {} // only the open ones, then
  }

  // The project changed: its branches, and the agents on its machine.
  picked(cx) {
    const p = this.project;
    this.branches = [];
    this.current = this.from = null;
    if (!p) return;
    cx.spawn(async (cx) => {
      await this.findAgents(p.machine);
      cx.notify();
    });
    cx.spawn(async (cx) => {
      try {
        const repo = await repoOf(p.folder, p.machine);
        const head = repo && (await git(p.folder, p.machine, "branch", "--show-current"));
        const all = repo ? await git(p.folder, p.machine, "for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads") : "";
        if (this.project !== p) return;
        p.main = repo?.main ?? null;
        this.branches = all.split("\n").filter(Boolean);
        this.current = head || null;
        this.from = head || "HEAD";
      } catch (error) {
        if (this.project === p) this.error = String(error?.message ?? error);
      }
      cx.notify();
    });
  }

  async findAgents(on) {
    try {
      known[on] = (await knownAgents({ on })).filter((a) => a.installed);
    } catch {
      known[on] ??= [];
    }
  }

  choices() {
    return [...(known[this.project?.machine ?? null] ?? []), TERMINAL];
  }

  // Null until it is known what is installed there.
  agent() {
    if (!known[this.project?.machine ?? null] && this.project) return null;
    const all = this.choices();
    return all.find((a) => a.key === this.agentKey) ?? all[0];
  }

  // The picked effort, if this agent has it.
  level() {
    return levels(this.agent()).find((l) => l.level === this.effort)?.level ?? null;
  }

  // Worktrees need a repo with a commit to start from.
  canBranch() {
    return Boolean(this.project?.main && this.branches.length);
  }

  toggle() {
    if (!this.canBranch()) return;
    this.worktree = !this.worktree;
    if (this.open === "branch") this.show(null);
  }

  show(what) {
    this.open = what;
    this.filter.set_value("");
    this.at = 0;
    if (what) {
      this.at = Math.max(0, this.options().findIndex((o) => o.on));
      this.scroll.scroll_to_item(this.at);
      this.filter.focus();
    } else this.area.focus();
  }

  // Where this machine's projects are: their siblings are likely ones too.
  near() {
    const dirs = this.projects.filter((p) => !p.machine).map((p) => (p.main ?? p.folder).replace(/\/[^/]*$/, ""));
    return [...new Set(dirs)].filter((d) => d.startsWith(`${home()}/`));
  }

  // Lists the folders that what is typed needs, once each.
  look(cx) {
    if (this.open !== "project") return;
    const dirs = dirsFor(this.filter.value().trim(), this.near(), home()).filter((d) => !(d in this.listing));
    if (!dirs.length) return;
    const one = async (dir) => {
      try {
        this.listing[dir] = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
      } catch {
        this.listing[dir] = []; // not there, or not ours to read
      }
    };
    this.looking = Promise.all(dirs.map(one));
    cx.spawn(async (cx) => {
      await this.looking;
      cx.notify();
    });
  }

  async use(folder, cx) {
    const p = this.entry({ folder, name: base(folder), machine: null }, await repoOf(folder, null));
    this.project = this.projects.find((x) => x.key === p.key) ?? p;
    if (!this.projects.includes(this.project)) this.projects = [this.project, ...this.projects];
    this.error = "";
    this.picked(cx);
    this.show(null);
    cx.notify();
  }

  options() {
    const typed = this.filter.value().trim();
    const q = this.filter.value().trim().toLowerCase();
    let all = [];
    if (this.open === "project") {
      all = this.projects.map((p) => ({ key: p.key, label: p.name, note: [p.machine, tilde(p.folder)].filter(Boolean).join(" · "), icon: I("folder"), tint: true, on: p.key === this.project?.key, p }));
      const have = new Set(this.projects.filter((p) => !p.machine).flatMap((p) => [p.folder, p.main]));
      const found = match(typed, this.near(), home(), this.listing).filter((f) => !have.has(f));
      all.push(...found.map((f) => ({ key: f, label: base(f) || f, note: tilde(f), icon: I("folder"), tint: true, folder: f, always: true })));
      // A path typed out is what Enter takes.
      const spelled = (o) => exact(typed, o.folder ?? (o.p.machine ? "" : o.p.folder), home());
      all.sort((a, b) => spelled(b) - spelled(a));
      all.push({ key: "browse", label: "Choose a folder…", note: "", icon: I("folder-plus"), tint: true, browse: true, always: true });
    } else if (this.open === "agent") all = this.choices().map((a) => ({ key: a.key, label: a.name, note: "", icon: a.icon, tint: a.tint, on: a.key === this.agent()?.key, a }));
    else if (this.open === "effort") all = levels(this.agent()).map((l) => ({ key: l.label, label: l.label, note: l.level ? "" : "the agent's own setting", icon: I("gauge"), tint: true, on: l.level === this.level(), effort: l }));
    else if (this.open === "branch") all = this.branches.map((b) => ({ key: b, label: b, note: b === this.current ? "current" : "", icon: I("git-branch"), tint: true, on: b === this.from, b }));
    return all.filter((o) => o.always || !q || `${o.label} ${o.note}`.toLowerCase().includes(q));
  }

  choose(o, cx) {
    if (!o) return;
    if (o.browse) {
      cx.spawn(async (cx) => {
        const folder = await pickFolder({ prompt: "Use folder" }).catch(() => null);
        if (folder) return this.use(folder, cx);
        this.show(null);
        cx.notify();
      });
      return;
    }
    if (o.folder) {
      cx.spawn(async (cx) => this.use(o.folder, cx));
      return;
    }
    if (o.p) {
      this.project = o.p;
      this.picked(cx);
    } else if (o.a) this.agentKey = o.a.key;
    else if (o.effort) this.effort = o.effort.level;
    else this.from = o.b;
    this.error = "";
    this.show(null);
    cx.notify();
  }

  start(cx, text) {
    const p = this.project;
    if (this.busy || this.open || !p) return;
    const name = nameOf(text) || undefined;
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (!this.agent()) await this.findAgents(p.machine);
        const agent = this.agent();
        // An empty message starts the agent and leaves it waiting for you.
        await this.attaching;
        let argv = command(agent, this.effort) ?? undefined;
        let task = (agent.run && text.trim()) || undefined;
        if (agent.run && this.images.length) {
          const { dir, images } = await this.placed(p.machine);
          argv = canRead(argv, dir);
          task = withImages(text.trim(), images);
        }
        const what = { argv, task };
        if (this.worktree && this.canBranch()) {
          const folder = await this.addWorktree(p, name ?? "");
          run("space.new", { folder, machine: p.machine ?? "", tab: name, ...what });
        } else if (p.space && spaces().some((s) => s.id === p.space)) run("tab.new", { space: p.space, folder: p.folder, name, ...what });
        else run("space.new", { folder: p.folder, machine: p.machine ?? "", tab: name, ...what });
        this.done = true;
        this.agentKey = agent.key;
        this.leave();
      } catch (error) {
        // The text stays: fix it and press Enter again.
        this.error = String(error?.message ?? error);
        this.area.set_value(text);
      }
      this.busy = false;
      cx.notify();
    });
  }

  // Where Herdr's own worktrees go: settings.json's worktrees.directory.
  async addWorktree(p, name) {
    const settings = JSON.parse((await readTextFile(`${appHome()}/settings.json`)) ?? "{}");
    let dir = settings.worktrees?.directory ?? "~/.herdr/worktrees";
    if (dir === "~" || dir.startsWith("~/")) {
      dir = (await homeOf(p.machine)) + dir.slice(1);
    }
    // A free name: every branch counts, whatever its case.
    const taken = new Set((await git(p.folder, p.machine, "for-each-ref", "--format=%(refname:short)", "refs/heads")).toLowerCase().split("\n"));
    const wanted = branchOf(name);
    let branch = wanted;
    for (let n = 2; taken.has(branch); n++) branch = `${wanted}-${n}`;
    const path = `${dir.replace(/\/+$/, "")}/${base(p.main)}/${branch}`;
    await git(p.folder, p.machine, "worktree", "add", "-b", branch, path, this.from ?? "HEAD");
    return path;
  }

  key(e, cx) {
    if (e.key === "escape") {
      if (this.big) this.big = null;
      else if (this.open) this.show(null);
      else return this.leave();
    } else if (this.open && (e.key === "down" || e.key === "up")) {
      const n = this.options().length;
      if (n) this.at = (this.at + (e.key === "down" ? 1 : n - 1)) % n;
      this.scroll.scroll_to_item(this.at);
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  icon(t, icon, tint, size) {
    return tint || !icon ? svg(icon ?? "icons/shell.svg").size(size).flex_none().text_color(t.muted) : image(icon).w(size).h(size).flex_none();
  }

  pill(t, id, icon, tint, label, { on = false, menu = false, click }) {
    return h_flex()
      .id(id)
      .h(28)
      .px(9)
      .gap(6)
      .items_center()
      .rounded(R(8))
      .max_w(210)
      .cursor_pointer()
      .text_color(on ? t.foreground : t.muted)
      .when(on, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        click();
        cx.notify();
      })
      .child(this.icon(t, icon, tint, 14))
      .child(div().min_w(0).truncate().child(label))
      .when(menu, (el) => el.child(svg(I("chevron-down")).size(12).flex_none().text_color(t.dim)));
  }

  thumb(t, shot, i) {
    return div()
      .id(`mn-img-${shot.name}`)
      .relative()
      .flex_none()
      .w(56)
      .h(56)
      .rounded(R(8))
      .overflow_hidden()
      .border(1)
      .border_color(this.big === shot.name ? t.accent : t.border)
      .bg(t.hover)
      .cursor_pointer()
      .on_click((_e, cx) => {
        this.big = this.big === shot.name ? null : shot.name;
        this.area.focus();
        cx.notify();
      })
      .child(image(`${IMAGES}/${shot.name}`).size_full())
      .child(
        h_flex()
          .id(`mn-unimg-${shot.name}`)
          .absolute()
          .top(3)
          .right(3)
          .w(18)
          .h(18)
          .items_center()
          .justify_center()
          .rounded(R(9))
          .bg(t.popover)
          .cursor_pointer()
          .hover((s) => s.bg(t.selected))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            if (this.busy) return; // it is being sent
            this.images = this.images.filter((_, n) => n !== i);
            exec("rm", ["-f", `${appHome()}/${IMAGES}/${shot.name}`]).catch(() => {}); // else it goes when old
            if (this.big === shot.name) this.big = null;
            this.area.focus();
            cx.notify();
          })
          .child(svg(I("x")).size(11).text_color(t.foreground)),
      );
  }

  // The clicked image, large; click it or press Esc to close it.
  preview(t, name) {
    return div()
      .id("mn-big")
      .mx(18)
      .mb(10)
      .h(420)
      .flex_none()
      .rounded(R(10))
      .overflow_hidden()
      .border(1)
      .border_color(t.border)
      .bg(t.hover)
      .cursor_pointer()
      .on_click((_e, cx) => {
        this.big = null;
        this.area.focus();
        cx.notify();
      })
      // A size of its own, or a tall image is cropped to the width.
      .child(h_flex().size_full().justify_center().child(image(`${IMAGES}/${name}`).w(640).h(418).flex_none()));
  }

  picker(t) {
    const all = this.options();
    this.at = Math.max(0, Math.min(this.at, all.length - 1));
    return v_flex()
      .flex_none()
      .border_t(1)
      .border_color(t.border)
      .child(
        h_flex().h(38).flex_none().px(18).gap(9).items_center()
          .child(svg(I("search")).size(14).flex_none().text_color(t.dim))
          .child(Input.new(this.filter).flex_1().h_full().text_size(13).text_color(t.foreground)),
      )
      .child(
        v_flex()
          .id("mn-options")
          .max_h(232)
          .overflow_y_scrollbar()
          .track_scroll(this.scroll)
          .px(8)
          .pb(8)
          .children(
            all.map((o, i) =>
              h_flex()
                .id(`mn-o-${o.key}`)
                .flex_none()
                .h(32)
                .px(10)
                .gap(9)
                .items_center()
                .rounded(R(7))
                .cursor_pointer()
                .when(i === this.at, (el) => el.bg(t.selected))
                .when(i !== this.at, (el) => el.hover((s) => s.bg(t.hover)))
                .on_click((_e, cx) => this.choose(o, cx))
                .child(this.icon(t, o.icon, o.tint, 14))
                .child(div().flex_none().max_w(320).truncate().text_color(t.foreground).child(o.label))
                .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(o.note))
                .when(Boolean(o.on), (el) => el.child(svg(I("check")).size(14).flex_none().text_color(t.foreground))),
            ),
          )
          .when(all.length === 0, (el) => el.child(div().px(10).py(8).text_color(t.dim).child("Nothing found."))),
      );
  }

  render() {
    const t = paint();
    const mod = (win()?.platform ?? "macos") === "macos" ? "⌘" : "Ctrl+"; // as keys.json and keys.linux.json bind them
    const p = this.project;
    const agent = this.agent();
    const efforts = levels(agent);
    const tree = this.worktree && this.canBranch();
    const ask = !agent ? "What should we do?" : agent.run ? `What should ${agent.name} do${p ? ` in ${p.name}` : ""}?` : "Name this terminal (optional)";
    const menu = (what) => ({ menu: true, on: this.open === what, click: () => this.show(this.open === what ? null : what) });
    const name = nameOf(this.text);
    const note = this.busy ? (tree ? "Creating worktree…" : "Starting…") : tree ? `New branch ${name ? branchOf(name) : "named after the first line"}` : this.big ? "Esc closes the preview" : "Shift+Enter for a new line";
    return v_flex()
      .id("mt-new")
      .track_focus(this.handle)
      .w_full()
      .rounded(R(16))
      .overflow_hidden()
      .border(1)
      .border_color(t.border)
      .bg(t.popover)
      .shadow_2xl()
      .text_size(13)
      .text_color(t.foreground)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_drop((e, cx) => {
        const files = (e.paths ?? []).map((path) => ({ path }));
        if (files.length) this.attach(cx, () => files);
        this.area.focus();
        cx.notify();
      })
      .child(
        div()
          .relative()
          .px(18)
          .pt(16)
          .pb(10)
          .text_size(15)
          .when(!this.text, (el) => el.child(div().absolute().left(18).top(16).text_color(t.dim).child(ask)))
          .child(Textarea.new(this.area).w_full().text_size(15).text_color(t.foreground)),
      )
      .when(this.images.length > 0, (el) => el.child(h_flex().flex_wrap().px(18).pb(10).gap(8).children(this.images.map((x, i) => this.thumb(t, x, i)))))
      .when(this.images.some((x) => x.name === this.big), (el) => el.child(this.preview(t, this.big)))
      .when(this.images.length > 0 && Boolean(agent) && !agent.run, (el) => el.child(div().px(18).pb(8).text_size(12).text_color(t.dim).child("A terminal won't get the images; pick an agent.")))
      .when(Boolean(this.error), (el) => el.child(div().px(18).pb(8).text_size(12).text_color(t.blocked).child(this.error)))
      .child(
        h_flex()
          .flex_none()
          .px(10)
          .pb(10)
          .gap(2)
          .items_end()
          .child(
            // Long names wrap to a second line, so Start always stays in view.
            h_flex()
              .flex_1()
              .min_w(0)
              .flex_wrap()
              .gap(2)
              .items_center()
              .child(this.pill(t, "mn-project", I("folder"), true, p?.name ?? "Choose a project", menu("project")))
              .child(this.pill(t, "mn-agent", agent?.icon, agent?.tint, agent?.name ?? "Finding agents…", menu("agent")))
              .when(efforts.length > 0, (el) => el.child(this.pill(t, "mn-effort", I("gauge"), true, `Effort · ${efforts.find((l) => l.level === this.level()).label}`, menu("effort"))))
              .when(this.canBranch(), (el) =>
                el
                  .child(this.pill(t, "mn-tree", I(tree ? "layers" : "git-branch"), true, tree ? "New worktree" : `Current · ${this.current ?? "detached"}`, { click: () => this.toggle() }))
                  .when(tree, (el) => el.child(this.pill(t, "mn-from", I("git-branch"), true, `from ${this.from}`, menu("branch")))),
              ),
          )
          .child(
            div()
              .id("mn-start")
              .flex_none()
              .px(12)
              .py(5)
              .rounded(R(8))
              .cursor_pointer()
              .bg(t.accent)
              .text_color(t.accent_foreground)
              .font_medium()
              .when(Boolean(this.busy || !p), (el) => el.opacity(0.5))
              .hover((s) => s.opacity(0.88))
              .on_click((_e, cx) => {
                this.show(null);
                this.start(cx, this.area.value());
              })
              .child("Start"),
          ),
      )
      .when(Boolean(this.open), (el) => el.child(this.picker(t)))
      .child(
        h_flex()
          .h(32)
          .flex_none()
          .px(18)
          .gap(14)
          .items_center()
          .border_t(1)
          .border_color(t.border)
          .text_size(11.5)
          .text_color(t.dim)
          .child(div().flex_1().min_w(0).truncate().child(note))
          .child(`${mod}P project`)
          .child(`${mod}G agent`)
          .when(efforts.length > 0, (el) => el.child(`${mod}E effort`))
          .when(this.canBranch(), (el) => el.child(`${mod}B worktree`)),
      );
  }
}
