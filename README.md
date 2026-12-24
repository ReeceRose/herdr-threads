# herdr-threads

All your Claude Code and Codex threads in one place, for the [Herdr](https://herdr.dev) app.

- **Inbox**: see what's working, done or waiting for you. Settle a thread to close it and its terminals.
- **New thread**: pick a project, agent, effort level and worktree, then say what you want done.
- **Search**: find any past conversation by what was said, and resume it.
- **Colors**: choose a preset or make your own with a color wheel.

## Install

Requires Herdr, `git` and `python3`. Add `gh` for pull requests.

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
| Search | `⌘K` | `Ctrl+Shift+K` |

In New thread, use `⌘` or `Ctrl` with `P` for project, `G` for agent, `E` for effort and `B` for worktree.

## Privacy

Search only reads your conversations. Its index stays on your computer, in `~/.cache/herdr-threads`, and is safe to delete.

## Development

Edit the files here, then run `./install.py` again. Herdr reloads by itself.

```sh
for t in tests/*.py; do python3 "$t"; done
for t in tests/*.mjs; do node "$t"; done
```

## License

[Apache 2.0](LICENSE). See [NOTICE](NOTICE).
