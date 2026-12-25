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
// files add their paths. Esc closes and keeps the draft; Clear empties it. Projects are the open spaces' repos, then the
// folders of past conversations (mt-search's history.py, if it is installed).
// Typing in the picker also finds folders beside those, or any path.
// @ adds a past conversation for the agent to read, # an issue or pull request
// (from `gh`; a pull request's worktree has its branch), / a saved prompt: at a
// word's start, or with the buttons (the option "new_triggers" is the typing).
// Two agents can start on the same message, each in its own worktree. Below the
// text: earlier conversations about the same thing ("new_similar"). A project
// brings back the agent, model and worktree it was last started with
// ("new_memory"). ⌘⇧Enter starts and stays open for the next one. Search hands
// over what was typed there, in shared "mt.handoff".

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, ScrollHandle } from "gpui-base";
import { spaces, focused, run, props, closeOverlay, shared, setShared, exec, knownAgents, pickFolder, readTextFile, appHome, home, checking, nextCommand, window as win } from "herdr";
import { readdir } from "fs/promises";
import { R, paint, nameOf, autoNamed, enabled } from "./ui.js";
import { AGENTS as PAST, age, history, visit } from "./past.js";
import { modelsOf, takesModel, withModel } from "./models.js";
import { trigger, compose, itemLabel, saved, PROMPTS } from "./message.js";
import { levels, command } from "./effort.js";
import { dirsFor, match, exact } from "./paths.js";
import { isImage, copyName, withImages, canRead, oldCopies } from "./images.js";

const KEPT = "mt.new"; // shared: { agent, also, models, worktree, draft, images, refs, item, effort, project, by }
const TERMINAL = { key: "shell", name: "Terminal", icon: "icons/shell.svg", tint: true, run: null };
const IMAGES = "data/mt-new/images"; // in the app's folder, where image() can show them
const I = (name) => `mods/mt-new/${name}.svg`;
const known = {}; // machine -> its installed agents, kept while the app runs: asking takes a moment
const base = (path) => (path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
const tilde = (path) => (path?.startsWith(home()) ? `~${path.slice(home().length)}` : path ?? "");

// `suffix` tells two agents' branches apart.
function branchOf(name, suffix = "") {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");
  return `${slug || `thread-${Date.now().toString(36)}`}${suffix && `-${suffix}`}`;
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
    this.old = this.text; // the draft from last time, to say so while it is untouched
    this.images = kept.images ?? []; // { name, from }: a copy in IMAGES, and the dropped file it is of
    this.refs = kept.refs ?? []; // past conversations to read: { agent, id, title }
    this.item = kept.item ?? null; // the issue or pull request it is about, and its project's key
    this.wasKept = this.drafted();
    this.also = kept.also ?? null; // a second agent's key
    this.models = kept.models ?? {}; // agent -> its picked model
    this.by = kept.by ?? {}; // project -> what it was last started with
    this.past = []; // the conversations the @ picker shows
    this.items = {}; // project -> its open issues and pull requests, once asked
    this.like = []; // conversations about the same thing
    this.typed = null; // the @, # or / that opened the picker: { kind, at }
    this.said = ""; // what was just started, when staying open
    this.big = null; // the name of the image shown large
    this.projects = spaces().filter((s) => s.active).map((s) => this.entry({ ...s, folder: focused()?.cwd || s.folder }, null));
    this.last = kept.project ? this.lastOf(kept.project) : null; // the project this had last time
    this.project = this.last ?? this.projects[0] ?? null;
    this.branches = []; // the project's, newest first
    this.current = null; // the branch checked out there
    this.from = null; // the new worktree's base
    this.listing = {}; // folder -> the names of the folders in it
    this.open = null; // the shown picker: "project" | "agent" | "model" | "effort" | "branch" | "thread" | "item" | "prompt"
    this.at = 0;
    this.error = "";
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();

    this.area = TextareaState.new({ value: this.text });
    this.area.set_auto_grow(4, 14);
    this.area.on("change", (_e, cx) => {
      this.before = this.text;
      this.text = this.area.value();
      this.error = this.said = "";
      const hit = this.open || !enabled("new_triggers") ? null : trigger(this.before, this.text, this.area.selected_range().start);
      if (hit && (hit.kind !== "item" || this.project?.main)) {
        this.show(hit.kind, cx);
        this.typed = hit;
      }
      this.suggest(cx);
      cx.notify();
    });
    this.area.on("submit", (e, cx) => {
      if (!e?.shift) this.start(cx, this.entered());
    });
    this.area.on("paste_other", (_e, cx) => this.attach(cx, () => this.copied()));
    this.filter = InputState.new({ placeholder: "Search…" });
    this.filter.on("change", (_e, cx) => {
      this.at = 0;
      this.waiting = false;
      // A space, and nothing found: it was only text.
      const q = this.filter.value();
      if (this.typed && q.endsWith(" ") && (!q.trim() || (!this.finding && !this.options().length))) this.untype(q);
      this.look(cx);
      cx.notify();
    });
    // Wait for folders still being listed: Enter is for what they turn up.
    this.filter.on("submit", (_e, cx) => {
      cx.spawn(async (cx) => {
        await this.looking;
        // The conversations listed may still be an older search's.
        if (this.open === "thread" && this.finding) this.waiting = true;
        else this.enter(cx);
        cx.notify();
      });
    });
    this.area.focus();
    if (checking()) return;

    this.take(cx);
    cx.timer.every(1000, (cx) => {
      this.take(cx);
      this.keep();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "start") this.start(cx, this.area.value());
        else if (c === "more") this.start(cx, this.area.value(), true);
        else if (c === "worktree") this.toggle();
        else if (c === "project" || c === "agent" || (c === "effort" && levels(this.agent()).length) || (c === "model" && takesModel(this.agent()))) this.show(this.open === c ? null : c, cx);
        cx.notify();
      }
    });
    cx.spawn(async (cx) => this.findProjects(cx));
    cx.spawn(async (cx) => {
      try {
        this.codex = JSON.parse(await readTextFile(`${home()}/.codex/models_cache.json`));
        cx.notify();
      } catch {} // no Codex here, or it never asked
    });
    cx.spawn(async (cx) => this.tidy(cx));
    this.picked(cx);
  }

  // Enter in a picker.
  enter(cx) {
    const o = this.options()[this.at];
    if (o || !this.typed) this.choose(o, cx);
    else if (!this.finding) this.untype(this.filter.value());
  }

  // What Search handed over, added to a draft rather than in its place.
  take(cx) {
    const h = shared("mt.handoff");
    if (!h) return;
    setShared("mt.handoff", null);
    if (Date.now() - h.at > 10e3) return; // from a time this didn't open
    if (h.text) this.write(h.text);
    for (const r of h.refs ?? []) this.refer(r);
    if (h.folder) cx.spawn(async (cx) => this.use(h.folder, cx));
    cx.notify();
  }

  // Puts text after what is there.
  write(text) {
    const now = this.area.value().trimEnd();
    this.area.set_value(now ? `${now}\n${text}` : text);
    this.text = this.before = this.area.value();
    this.area.set_selected_range({ start: this.text.length, end: this.text.length });
  }

  refer({ agent, id, title }) {
    if (!this.refs.some((r) => r.agent === agent && r.id === id)) this.refs = [...this.refs, { agent, id, title }];
  }

  // The @, # or / was text after all: what was typed in the picker goes after it.
  untype(more) {
    const { at } = this.typed;
    this.show(null);
    this.area.set_selected_range({ start: at, end: at });
    if (more) this.area.replace(more);
  }

  // Past conversations about what is being written, once you pause.
  suggest(cx) {
    const turn = (this.turn = (this.turn ?? 0) + 1);
    const p = this.project;
    const text = this.text;
    if (!enabled("new_similar") || !p || p.machine || text.trim().length < 12) {
      this.like = [];
      return;
    }
    cx.timer.after(600, (cx) => {
      if (turn !== this.turn) return;
      cx.spawn(async (cx) => {
        const like = (await history([`--similar=${text.slice(0, 2000)}`, `--project=${p.main ?? p.folder}`], 20e3).catch(() => [])) ?? [];
        if (turn !== this.turn) return;
        this.like = like;
        cx.notify();
      });
    });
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
    const next = { agent: this.agentKey, worktree: this.worktree, draft, images: this.done ? [] : this.images, effort: this.done ? null : this.effort, project, refs: this.done ? [] : this.refs, item: this.done ? null : this.item, also: this.also, models: this.models, by: this.by };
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

  drafted() {
    return Boolean(this.text || this.images.length || this.refs.length || this.item);
  }

  // Empties the message; the project, agent and other picks stay.
  clear(cx) {
    if (this.busy) return; // it is being sent
    cx.spawn(async (cx) => {
      await this.attaching; // or a file still being copied turns up after
      if (this.busy) return;
      const names = this.images.map((i) => `${appHome()}/${IMAGES}/${i.name}`);
      this.area.set_value("");
      this.text = this.before = "";
      this.wasKept = false;
      this.images = [];
      this.refs = [];
      this.item = null;
      this.like = [];
      this.big = null;
      this.error = this.said = "";
      this.keep();
      this.show(null);
      cx.notify();
      if (names.length) exec("rm", ["-f", ...names]).catch(() => {}); // else they go when old
    });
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

  // Writes the past conversations to files beside the images; they go when old too.
  async written() {
    const out = [];
    for (const r of this.refs) {
      const name = copyName(`${r.title.slice(0, 40)}.md`, this.stamp());
      await must("mkdir", ["-p", `${appHome()}/${IMAGES}`]);
      await history([`--export=${r.agent}:${r.id}`, `--out=${appHome()}/${IMAGES}/${name}`]);
      out.push({ name, title: r.title });
    }
    return out;
  }

  // Where the agent finds these files of IMAGES: on another machine, copied
  // there, and the old copies there go.
  async placed(on, files) {
    const from = `${appHome()}/${IMAGES}`;
    if (!on) return from;
    const dir = `${await homeOf(on)}/.cache/herdr-threads/images`;
    for (const { name } of files) await must("sh", ["-c", 'hc file write --on "$1" "$2" < "$3"', "sh", on, `${dir}/${name}`, `${from}/${name}`], { timeout: 120e3 });
    await exec("find", oldCopies(dir), { on }).catch(() => {}); // the thread starts all the same
    return dir;
  }

  leave() {
    this.keep();
    closeOverlay(props().overlay);
  }

  entry(space, repo) {
    const folder = repo?.top ?? space.folder;
    return {
      key: JSON.stringify([space.machine ?? null, repo?.main ?? folder]),
      name: base(repo?.top) || space.name, // a worktree's own name, not its repo's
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

  // One entry a repo: the shown space's checkout, else the one used last time,
  // else its main one's.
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
    const have = last && found.get(last.key);
    if (last && !have?.shown && have?.folder !== last.folder && (await this.exists(last))) found.set(last.key, last);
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
      this.projects = [...this.projects, ...past.filter((p) => !this.projects.some((x) => !x.machine && x.folder === p.folder))];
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

  // The second agent, where it can have a worktree of its own.
  second() {
    const first = this.agent();
    if (!this.also || !first?.run || !this.canBranch()) return null;
    return this.choices().find((a) => a.key === this.also && a.key !== first.key && a.run) ?? null;
  }

  // Adds an agent to the picked one, or takes it off again.
  pair(o) {
    if (!o?.a?.run || !this.canBranch() || !this.agent()?.run || o.a.key === this.agent().key) return;
    this.also = this.second()?.key === o.a.key ? null : o.a.key;
  }

  model(agent = this.agent()) {
    return (agent && this.models[agent.key]) ?? null;
  }

  // Whether it starts in a worktree of its own; two agents always do.
  tree() {
    return this.canBranch() && (this.worktree || Boolean(this.second()));
  }

  // The issue or pull request, while its project is picked.
  about() {
    return this.item && this.item.project === this.project?.key ? this.item : null;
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
    if (!this.canBranch() || this.second()) return;
    this.worktree = !this.worktree;
    if (this.open === "branch") this.show(null);
  }

  show(what, cx) {
    this.open = what;
    this.typed = null;
    this.waiting = false; // Enter was pressed, for what is being looked up
    this.finding = false;
    this.filter.set_value("");
    this.at = 0;
    if (what) {
      this.at = Math.max(0, this.options().findIndex((o) => o.on));
      this.scroll.scroll_to_item(this.at);
      this.filter.focus();
      if (cx) this.look(cx);
    } else this.area.focus();
  }

  // The @ picker's conversations, by what was said in them; the first time,
  // with what changed since the index was last read.
  findPast(cx) {
    const turn = (this.askedPast = (this.askedPast ?? 0) + 1);
    const q = this.filter.value().trim();
    this.finding = true;
    cx.timer.after(q ? 90 : 0, (cx) => {
      if (turn !== this.askedPast) return;
      cx.spawn(async (cx) => {
        let done = false;
        try {
          const found = await history([`--query=${q}`, "--limit=20", ...(this.synced ? [] : ["--sync"])]);
          this.synced = true;
          if (turn === this.askedPast) this.past = found.sessions;
          done = true;
        } catch (error) {
          this.error = String(error?.message ?? error);
        }
        if (turn === this.askedPast) {
          this.finding = false;
          if (this.waiting && done) this.enter(cx);
          this.waiting = false;
        }
        cx.notify();
      });
    });
  }

  // The project's open issues and pull requests, asked once.
  findItems(cx) {
    const p = this.project;
    if (!p?.main || this.items[p.key]) return;
    this.finding = true;
    cx.spawn(async (cx) => {
      const list = async (kind, fields) => JSON.parse(await must("gh", [kind, "list", "--limit", "60", "--json", `number,title,url,body,updatedAt${fields}`], { cwd: p.folder, on: p.machine }));
      try {
        // A repo can have its issues turned off.
        const [pulls, issues] = await Promise.all([list("pr", ",headRefName,isCrossRepository"), list("issue", "").catch(() => [])]);
        this.items[p.key] = [...pulls.map((x) => ({ ...x, pull: true })), ...issues].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      } catch (error) {
        this.error = `Couldn't list issues: ${error?.message ?? error}`;
      }
      this.finding = false;
      cx.notify();
    });
  }

  // One by its number: closed ones aren't listed.
  async fetchItem(p, number) {
    const get = async (kind, fields) => JSON.parse(await must("gh", [kind, "view", number, "--json", `number,title,url,body${fields}`], { cwd: p.folder, on: p.machine }));
    return get("pr", ",headRefName,isCrossRepository").then((x) => ({ ...x, pull: true }), () => get("issue", ""));
  }

  setItem(p, { number, title, url, body, pull, headRefName, isCrossRepository }) {
    this.item = { project: p.key, number, title, url, body, pull: pull === true, branch: headRefName, fork: isCrossRepository };
    if (pull && this.canBranch()) this.worktree = true; // its branch, not yours
  }

  prompts() {
    return shared("mt.prompts") ?? PROMPTS;
  }

  // Where this machine's projects are: their siblings are likely ones too.
  near() {
    const dirs = this.projects.filter((p) => !p.machine).map((p) => (p.main ?? p.folder).replace(/\/[^/]*$/, ""));
    return [...new Set(dirs)].filter((d) => d.startsWith(`${home()}/`));
  }

  // Lists the folders that what is typed needs, once each.
  look(cx) {
    if (this.open === "thread") return this.findPast(cx);
    if (this.open === "item") return this.findItems(cx);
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
    p.space = spaces().find((s) => s.folder === p.folder && !s.machine)?.id ?? null;
    // This very checkout: another one of its repo makes way for it.
    const same = this.projects.find((x) => !x.machine && x.folder === p.folder && x.key === p.key);
    this.project = same ?? p;
    if (!same) this.projects = [p, ...this.projects.filter((x) => x.key !== p.key && (x.machine || x.folder !== p.folder))];
    this.error = "";
    this.remember();
    this.picked(cx);
    this.show(null);
    this.suggest(cx);
    cx.notify();
  }

  // What this project was last started with.
  remember() {
    const last = enabled("new_memory") && this.by[this.project?.key];
    if (!last) return;
    this.agentKey = last.agent;
    this.also = last.also ?? null;
    this.worktree = last.worktree;
    this.models = { ...this.models, [last.agent]: last.model ?? null };
  }

  options() {
    const typed = this.filter.value().trim();
    const q = this.filter.value().trim().toLowerCase();
    let all = [];
    if (this.open === "project") {
      all = this.projects.map((p) => ({ key: JSON.stringify([p.machine, p.folder]), label: p.name, note: [p.machine, tilde(p.folder)].filter(Boolean).join(" · "), icon: I("folder"), tint: true, on: p.folder === this.project?.folder && p.machine === this.project.machine, p }));
      const have = new Set(this.projects.filter((p) => !p.machine).map((p) => p.folder));
      const found = match(typed, this.near(), home(), this.listing).filter((f) => !have.has(f));
      all.push(...found.map((f) => ({ key: f, label: base(f) || f, note: tilde(f), icon: I("folder"), tint: true, folder: f, always: true })));
      // A path typed out is what Enter takes.
      const spelled = (o) => exact(typed, o.folder ?? (o.p.machine ? "" : o.p.folder), home());
      all.sort((a, b) => spelled(b) - spelled(a));
      all.push({ key: "browse", label: "Choose a folder…", note: "", icon: I("folder-plus"), tint: true, browse: true, always: true });
    } else if (this.open === "agent") all = this.choices().map((a) => ({ key: a.key, label: a.name, note: "", icon: a.icon, tint: a.tint, on: a.key === this.agent()?.key, also: a.key === this.second()?.key, pairs: Boolean(a.run && this.canBranch() && this.agent()?.run && a.key !== this.agent().key), a }));
    else if (this.open === "model") {
      all = modelsOf(this.agent(), this.codex, this.model()).map((m) => ({ key: m.model ?? "default", label: m.label, note: m.model ? "" : "the agent's own setting", icon: I("box"), tint: true, on: m.model === this.model(), model: m }));
      if (typed && !all.some((o) => `${o.key} ${o.label}`.toLowerCase().includes(q))) all.push({ key: "custom", label: `Use “${typed}”`, note: "a model's full name", icon: I("box"), tint: true, model: { model: typed }, always: true });
    } else if (this.open === "thread") {
      all = this.past.map((s) => {
        const a = PAST.find((x) => x.key === s.agent);
        return { key: `${s.agent}:${s.id}`, label: s.title, note: [a.name, base(s.cwd), age(s.updated)].filter(Boolean).join(" · "), icon: a.icon, tint: a.key === "codex", on: this.refs.some((r) => r.id === s.id), ref: s, always: true };
      });
    } else if (this.open === "item") {
      const bare = q.replace(/^#/, "");
      const list = this.items[this.project?.key] ?? [];
      all = list.map((x) => ({ key: `i${x.number}`, label: itemLabel(x), note: x.pull ? `pull request · ${x.headRefName}` : "issue", icon: I(x.pull ? "git-branch" : "hash"), tint: true, on: x.number === this.about()?.number, item: x }));
      if (/^\d+$/.test(bare) && !list.some((x) => String(x.number) === bare)) all.push({ key: "number", label: `Look up #${bare}`, note: "", icon: I("search"), tint: true, number: bare, always: true });
    } else if (this.open === "prompt") {
      all = this.prompts().map((p) => ({ key: p.name, label: p.name, note: p.text.replace(/\s+/g, " "), icon: I("slash"), tint: true, prompt: p }));
      if (!this.typed && this.text.trim()) all.push({ key: "save", label: "Save this message as a prompt", note: "with its agent, model and worktree", icon: I("plus"), tint: true, save: true, always: true });
    }
    else if (this.open === "effort") all = levels(this.agent()).map((l) => ({ key: l.label, label: l.label, note: l.level ? "" : "the agent's own setting", icon: I("gauge"), tint: true, on: l.level === this.level(), effort: l }));
    else if (this.open === "branch") all = this.branches.map((b) => ({ key: b, label: b, note: b === this.current ? "current" : "", icon: I("git-branch"), tint: true, on: b === this.from, b }));
    return all.filter((o) => o.always || !q || `${o.label} ${o.note}`.toLowerCase().includes(q));
  }

  choose(o, cx) {
    if (!o) return;
    this.said = "";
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
    if (o.number) {
      const p = this.project;
      if (this.finding) return;
      this.finding = true;
      cx.spawn(async (cx) => {
        try {
          const item = await this.fetchItem(p, o.number);
          this.finding = false;
          if (this.project === p && this.open === "item") this.choose({ item }, cx);
        } catch (error) {
          this.finding = false;
          this.error = `#${o.number}: ${error?.message ?? error}`;
        }
        cx.notify();
      });
      return;
    }
    // The letter that opened the picker did its work.
    if (this.typed) {
      const { at } = this.typed;
      this.area.set_selected_range({ start: at - 1, end: at });
      this.area.replace("");
      this.text = this.before = this.area.value();
    }
    if (o.p) {
      this.project = o.p;
      this.remember();
      this.picked(cx);
      this.suggest(cx);
    } else if (o.a) {
      this.agentKey = o.a.key;
      if (this.also === o.a.key) this.also = null;
    } else if (o.model) this.models = { ...this.models, [this.agent().key]: o.model.model };
    else if (o.ref) {
      if (o.on) this.refs = this.refs.filter((r) => r.id !== o.ref.id);
      else this.refer(o.ref);
    } else if (o.item) this.setItem(this.project, o.item);
    else if (o.prompt) {
      const { text, agent, model, effort, worktree } = o.prompt;
      this.write(text);
      if (agent) {
        this.agentKey = agent;
        this.models = { ...this.models, [agent]: model ?? null };
        this.effort = effort ?? null;
        this.worktree = worktree === true;
      }
    } else if (o.save) {
      const text = this.area.value().trim();
      const agent = this.agent();
      setShared("mt.prompts", saved(this.prompts(), { name: nameOf(text), text, agent: agent?.key, model: this.model(), effort: this.level(), worktree: this.worktree }));
      this.said = "Saved. Type / to use it.";
    }
    else if (o.effort) this.effort = o.effort.level;
    else if (o.b) this.from = o.b;
    this.error = "";
    this.show(null);
    cx.notify();
  }

  // `more`: stay here, and open for the next one; the thread starts behind.
  start(cx, text, more = false) {
    const p = this.project;
    if (this.busy || this.open || !p) return;
    const item = this.about();
    const written = this.area.value(); // as it is there, Enter's newline and all
    const name = nameOf(text) || (item ? nameOf(itemLabel(item)) : "") || undefined;
    this.busy = true;
    this.error = this.said = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const made = []; // worktrees, to take back if the rest fails
      try {
        if (!this.agent()) await this.findAgents(p.machine);
        const agents = [this.agent(), this.second()].filter(Boolean);
        await this.attaching;
        const reads = agents.some((a) => a.run);
        const { images, refs: past } = this;
        const refs = reads ? await this.written() : [];
        const files = reads ? [...images, ...refs] : [];
        const dir = files.length ? await this.placed(p.machine, files) : null;
        const at = (f) => ({ ...f, path: `${dir}/${f.name}`, from: p.machine ? undefined : f.from });
        // An empty message starts the agent and leaves it waiting for you.
        const task = withImages(compose(text.trim(), item, refs.map(at)), files.length ? images.map(at) : []) || undefined;
        const tree = this.tree();
        const jobs = [];
        for (const agent of agents) {
          const suffix = agents.length > 1 ? agent.key : "";
          let folder = p.folder;
          if (tree) {
            const got = item?.pull ? await this.pullWorktree(p, item, suffix) : await this.addWorktree(p, name ?? "", suffix);
            if (got.branch !== undefined) made.push(got);
            folder = got.path;
          }
          const argv = agent.run ? withModel(command(agent, this.effort), agent, this.model(agent)) : undefined;
          jobs.push({ folder, name: suffix && name ? `${name} (${agent.name})` : name, argv: argv && dir ? canRead(argv, dir) : argv, task: agent.run ? task : undefined });
        }
        jobs.forEach(({ folder, name, ...what }, i) => {
          if (name) autoNamed(name);
          const focus = !more && i === 0;
          const space = tree ? spaces().find((s) => s.folder === folder && (s.machine ?? null) === p.machine)?.id : p.space;
          if (space && spaces().some((s) => s.id === space)) run("tab.new", { space, folder, name, focus, ...what });
          else run("space.new", { folder, machine: p.machine ?? "", tab: name, focus, ...what });
        });
        made.length = 0;
        this.agentKey = agents[0].key;
        const last = { agent: agents[0].key, also: agents[1]?.key ?? null, worktree: this.worktree, model: this.model(agents[0]) };
        this.by = Object.fromEntries([...Object.entries(this.by).filter(([key]) => key !== p.key), [p.key, last]].slice(-50));
        if (more) {
          // What was added meanwhile is for the next one.
          this.images = this.images.filter((x) => !images.includes(x));
          this.refs = this.refs.filter((x) => !past.includes(x));
          this.like = [];
          if (this.about() === item) this.item = null;
          const now = this.area.value();
          this.area.set_value(now.startsWith(written) ? now.slice(written.length).trimStart() : now);
          this.text = this.before = this.area.value();
          this.area.set_selected_range({ start: this.text.length, end: this.text.length });
          this.said = `Started ${name ? `“${name}”` : agents[0].name}. What's next?`;
          this.area.focus();
        } else {
          this.done = true;
          this.leave();
        }
      } catch (error) {
        // The text stays: fix it and press Enter again.
        this.error = String(error?.message ?? error);
        if (this.area.value() === written) this.area.set_value(text);
        for (const w of made) await this.takeBack(p, w);
      }
      this.busy = false;
      cx.notify();
    });
  }

  // A worktree made just now, and its branch if it was new. Without force: git
  // keeps one that has anything in it.
  async takeBack(p, { path, branch }) {
    try {
      await git(p.folder, p.machine, "worktree", "remove", path);
      if (branch) await git(p.folder, p.machine, "branch", "-D", branch);
    } catch {} // what went wrong first is said
  }

  // Where Herdr's own worktrees go: settings.json's worktrees.directory.
  async treeDir(p) {
    const settings = JSON.parse((await readTextFile(`${appHome()}/settings.json`)) ?? "{}");
    let dir = settings.worktrees?.directory ?? "~/.herdr/worktrees";
    if (dir === "~" || dir.startsWith("~/")) {
      dir = (await homeOf(p.machine)) + dir.slice(1);
    }
    return `${dir.replace(/\/+$/, "")}/${base(p.main)}`;
  }

  // { path, branch }: a new branch in a new worktree.
  async addWorktree(p, name, suffix = "", from = this.from ?? "HEAD") {
    // A free name: every branch counts, whatever its case.
    const taken = new Set((await git(p.folder, p.machine, "for-each-ref", "--format=%(refname:short)", "refs/heads")).toLowerCase().split("\n"));
    const wanted = branchOf(name, suffix);
    let branch = wanted;
    for (let n = 2; taken.has(branch); n++) branch = `${wanted}-${n}`;
    const path = `${await this.treeDir(p)}/${branch}`;
    await git(p.folder, p.machine, "worktree", "add", "-b", branch, path, from);
    return { path, branch };
  }

  // Where to fetch a pull request from: the remote of the repo it was made in,
  // which in a clone of a fork isn't origin.
  async remoteOf(p, item) {
    const [url, repo] = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)(?=\/pull\/)/.exec(item.url) ?? [];
    if (!repo) return "origin";
    for (const line of (await git(p.folder, p.machine, "remote", "-v")).split("\n")) {
      const [name, at = ""] = line.split(/\s+/);
      if (new RegExp(`[:/]${repo.replace(/\./g, "\\.")}(\\.git)?/?$`, "i").test(at)) return name;
    }
    return url;
  }

  // A pull request's own branch, where it is checked out already or in a new
  // worktree. Two agents can't share it: each gets a new branch from its end.
  async pullWorktree(p, item, suffix) {
    if (suffix) {
      await git(p.folder, p.machine, "fetch", await this.remoteOf(p, item), `pull/${item.number}/head`);
      return this.addWorktree(p, `pr ${item.number} ${item.title}`, suffix, await git(p.folder, p.machine, "rev-parse", "FETCH_HEAD"));
    }
    const path = `${await this.treeDir(p)}/${branchOf(`pr ${item.number} ${item.branch ?? ""}`)}`;
    let tree = null;
    for (const line of (await git(p.folder, p.machine, "worktree", "list", "--porcelain")).split("\n")) {
      if (line.startsWith("worktree ")) tree = line.slice(9);
      // A fork's branch may only share its name with one here: the one made for it, then.
      const its = tree === path || (!item.fork && line === `branch refs/heads/${item.branch}`);
      if (its && (await this.exists({ folder: tree, machine: p.machine }))) return { path: tree };
    }
    await git(p.folder, p.machine, "worktree", "add", "--detach", path);
    try {
      await must("gh", ["pr", "checkout", String(item.number)], { cwd: path, on: p.machine, timeout: 600e3 });
    } catch (error) {
      await this.takeBack(p, { path });
      throw error;
    }
    return { path, branch: null };
  }

  key(e, cx) {
    if (e.key === "escape") {
      if (this.big) this.big = null;
      else if (this.typed) this.untype(this.filter.value());
      else if (this.open) this.show(null);
      else return this.leave();
    } else if (this.open === "agent" && e.key === "tab") {
      this.pair(this.options()[this.at]);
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
        click(cx);
        cx.notify();
      })
      .child(this.icon(t, icon, tint, 14))
      .child(div().min_w(0).truncate().child(label))
      .when(menu, (el) => el.child(svg(I("chevron-down")).size(12).flex_none().text_color(t.dim)));
  }

  // The buttons for what @, # and / do.
  add(t, what, icon, tip) {
    return h_flex()
      .id(`mn-add-${what}`)
      .w(28)
      .h(28)
      .items_center()
      .justify_center()
      .rounded(R(8))
      .cursor_pointer()
      .text_color(t.muted)
      .when(this.open === what, (el) => el.bg(t.selected).text_color(t.foreground))
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .accessibility_label(tip)
      .on_click((_e, cx) => {
        this.show(this.open === what ? null : what, cx);
        cx.notify();
      })
      .child(svg(I(icon)).size(14));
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

  // A small button in a picker's row, that leaves the picker open.
  aside(t, id, label, tip, click) {
    return div()
      .id(id)
      .flex_none()
      .px(7)
      .py(2)
      .rounded(R(6))
      .text_size(12)
      .text_color(t.dim)
      .hover((s) => s.text_color(t.foreground).bg(t.background))
      .tooltip(tip)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        click(cx);
        cx.notify();
      })
      .child(label);
  }

  // What goes with the message: click to take it off.
  tag(t, id, icon, label, drop) {
    return h_flex()
      .id(id)
      .h(26)
      .max_w(340)
      .px(9)
      .gap(6)
      .items_center()
      .rounded(R(7))
      .bg(t.raised)
      .text_size(12)
      .text_color(t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip("Take it off")
      .on_click((_e, cx) => {
        if (this.busy) return; // it is being sent
        drop();
        this.area.focus();
        cx.notify();
      })
      .child(svg(I(icon)).size(13).flex_none())
      .child(div().min_w(0).truncate().child(label))
      .child(svg(I("x")).size(11).flex_none());
  }

  // An earlier conversation about the same thing: open it, or give it along.
  similar(t, s) {
    return h_flex()
      .flex_none()
      .h(30)
      .px(18)
      .gap(8)
      .items_center()
      .text_size(12)
      .text_color(t.dim)
      .child(svg(I("history")).size(13).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(`Similar: ${s.title} · ${age(s.updated)}`))
      .when(s.there, (el) =>
        el.child(
          this.aside(t, `mn-go-${s.id}`, "Open", "Go on there; what you wrote is kept as a draft", (cx) => {
            cx.spawn(async (cx) => {
              try {
                const { live } = await history(["--limit=1", "--live"], 20e3);
                this.leave();
                visit(s, live);
              } catch (error) {
                this.error = String(error?.message ?? error);
                cx.notify();
              }
            });
          }),
        ),
      )
      .child(this.aside(t, `mn-ref-${s.id}`, "Use as context", "The agent reads it first", () => this.refer(s)));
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
                .when(Boolean(o.pairs), (el) => el.child(this.aside(t, `mn-pair-${o.key}`, o.also ? "Added" : "Add", "Start both on this, each in its own worktree (Tab)", () => this.pair(o)).when(o.also, (el) => el.text_color(t.accent))))
                .when(Boolean(o.prompt), (el) => el.child(this.aside(t, `mn-drop-${o.key}`, "Remove", "Remove this prompt", () => setShared("mt.prompts", this.prompts().filter((x) => x.name !== o.prompt.name)))))
                .when(Boolean(o.on), (el) => el.child(svg(I("check")).size(14).flex_none().text_color(t.foreground))),
            ),
          )
          .when(all.length === 0, (el) => el.child(div().px(10).py(8).text_color(t.dim).child(this.finding ? "Looking…" : this.typed ? "Nothing found. Esc keeps it as text." : "Nothing found."))),
      );
  }

  render() {
    const t = paint();
    const mod = (win()?.platform ?? "macos") === "macos" ? "⌘" : "Ctrl+"; // as keys.json and keys.linux.json bind them
    const p = this.project;
    const agent = this.agent();
    const efforts = levels(agent);
    const tree = this.tree();
    const item = this.about();
    const second = this.second();
    const like = this.open ? [] : this.like.filter((s) => !this.refs.some((r) => r.id === s.id));
    const ask = !agent ? "What should we do?" : agent.run ? `What should ${agent.name} do${p ? ` in ${p.name}` : ""}?` : "Name this terminal (optional)";
    const menu = (what) => ({ menu: true, on: this.open === what, click: (cx) => this.show(this.open === what ? null : what, cx) });
    const name = nameOf(this.text);
    const fromLast = this.wasKept && this.drafted() && this.text === this.old;
    const pull = item?.pull && tree && !second;
    const note = this.said ? this.said : this.busy ? (tree ? "Creating worktree…" : "Starting…") : this.big ? "Esc closes the preview" : fromLast ? "Unsent draft from last time" : pull ? `On #${item.number}'s branch, in a worktree` : second ? "Each agent gets its own worktree and branch" : tree ? `New branch ${name ? branchOf(name) : "named after the first line"}` : "Shift+Enter for a new line";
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
      .when(Boolean(item) || this.refs.length > 0, (el) =>
        el.child(
          h_flex()
            .flex_wrap()
            .px(18)
            .pb(10)
            .gap(6)
            .when(Boolean(item), (el) => el.child(this.tag(t, "mn-item", item.pull ? "git-branch" : "hash", itemLabel(item), () => { this.item = null; })))
            .children(this.refs.map((r) => this.tag(t, `mn-ref-tag-${r.id}`, "at-sign", r.title, () => { this.refs = this.refs.filter((x) => x !== r); }))),
        ),
      )
      .when((this.images.length > 0 || Boolean(item) || this.refs.length > 0) && Boolean(agent) && !agent.run, (el) => el.child(div().px(18).pb(8).text_size(12).text_color(t.dim).child("A terminal only gets a name; pick an agent to send the rest.")))
      .children(like.map((s) => this.similar(t, s)))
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
              .child(this.pill(t, "mn-agent", agent?.icon, agent?.tint, agent ? [agent, second].filter(Boolean).map((a) => a.name).join(" + ") : "Finding agents…", menu("agent")))
              .when(takesModel(agent), (el) => el.child(this.pill(t, "mn-model", I("box"), true, `Model · ${modelsOf(agent, this.codex, this.model()).find((m) => m.model === this.model()).label}`, menu("model"))))
              .when(efforts.length > 0, (el) => el.child(this.pill(t, "mn-effort", I("gauge"), true, `Effort · ${efforts.find((l) => l.level === this.level()).label}`, menu("effort"))))
              .when(this.canBranch(), (el) =>
                el
                  .child(this.pill(t, "mn-tree", I(tree ? "layers" : "git-branch"), true, second ? "Two worktrees" : tree ? "New worktree" : `Current · ${this.current ?? "detached"}`, { click: () => this.toggle() }))
                  .when(tree && !item?.pull, (el) => el.child(this.pill(t, "mn-from", I("git-branch"), true, `from ${this.from}`, menu("branch")))),
              )
              .child(this.add(t, "thread", "at-sign", "Add a past conversation"))
              .when(Boolean(p?.main), (el) => el.child(this.add(t, "item", "hash", "Add an issue or pull request")))
              .child(this.add(t, "prompt", "slash", "Saved prompts")),
          )
          .when(this.drafted() && !this.busy, (el) => el.child(this.pill(t, "mn-clear", I("x"), true, "Clear", { click: (cx) => this.clear(cx) }).flex_none()))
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
          .when(takesModel(agent), (el) => el.child(`${mod}L model`))
          .when(efforts.length > 0, (el) => el.child(`${mod}E effort`))
          .when(this.canBranch(), (el) => el.child(`${mod}B worktree`)),
      );
  }
}
