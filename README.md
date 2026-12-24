# herdr-threads

All your Claude Code and Codex threads in one place, for the [Herdr](https://herdr.dev) app.

- **Inbox**: see what's working, done or waiting for you, and which model each thread uses. Settle a thread to put it away while it keeps running; open it to bring it back.
- **Titles**: a thread is called what its conversation is about, and follows it when you `/clear` and start on something else. Rename it yourself and your name stays.
- **New thread**: pick a project, agent, effort level and worktree, then say what you want done. Paste or drop in images to attach them.
- **New terminal**: the prompt icon opens a plain terminal beside the thread you're on.
- **Filter**: with two or more projects open, show the threads of just one.
- **Search**: find any past conversation by what was said, and resume it.
- **Threads settings**: the sliders at the bottom of the sidebar. Turn the Settled and Working shelves on or off, choose how much is animated, and change the look. With settled threads off, Settle becomes Close, which ends the thread and its terminals.
- **Colors**: choose a preset or make your own with a color wheel.

## Install

Requires Herdr, `git` and `python3`. Add `gh` for pull requests and, on Linux, `wl-clipboard` or `xclip` to paste images.

```sh
git clone git@github.com:ReeceRose/herdr-threads.git
cd herdr-threads
./install.py
herdr-app do layout.switch --name my-threads
```

To add only New thread and Search to another layout, run `./install.py --mods-only`.

## Shortcuts

| | macOS | Linux |
| --- | --- | --- |
| New thread | `⌘N` | `Ctrl+Shift+N` |
| New thread, from any layout | `⌘⇧N` | `Ctrl+Alt+N` |
| New terminal | `⌘T` | `Ctrl+Shift+T` |
| Search | `⌘K` | `Ctrl+Shift+K` |

In New thread, use `⌘` or `Ctrl` with `P` for project, `G` for agent, `E` for effort and `B` for worktree.

## Privacy

Search only reads your conversations. Its index stays on your computer, in `~/.cache/herdr-threads`, and is safe to delete.

Images you attach to a new thread are copied to `~/.config/herdr-app/data/mt-new/images`, or to `~/.cache/herdr-threads/images` on another machine. Removing one from the message deletes its copy. The rest are deleted after 3 days: here the next time you open New thread, on another machine the next time you send it an image. An unsent draft keeps its images.

## Development

Edit the files here, then run `./install.py` again. Herdr reloads by itself.

```sh
for t in tests/*.py; do python3 "$t"; done
for t in tests/*.mjs; do node "$t"; done
```

## License

[Apache 2.0](LICENSE). See [NOTICE](NOTICE).
