# herdr-threads

All your Claude Code and Codex threads in one place, for the [Herdr](https://herdr.dev) app.

![The sidebar lists threads that need you, are done or are working, beside the open one](docs/threads.png)

- **Inbox**: see what's working, done or waiting for you, and which model each thread uses. Threads that need you come first. Settle a thread to put it away while it keeps running; open it to bring it back.
- **Titles**: a thread is called what its conversation is about, and follows it when you `/clear` and start on something else. Rename it yourself and your name stays, unless you `/rename` the conversation later.
- **New thread**: pick a project, agent, effort level and worktree, then say what you want done. Stay in the window to start several. Paste or drop in images to attach them. More below.
- **New terminal**: the prompt icon opens a plain terminal beside the thread you're on.
- **Filter**: with two or more projects open, show the threads of just one.
- **Search**: find any past conversation by what was said, read it beside the list, and resume it. More below.
- **Threads settings**: the sliders at the bottom of the sidebar. Turn the Settled and Working shelves on or off, turn on pinned threads, choose how much is animated, and change the look. With settled threads off, Settle becomes Close, which ends the thread and its terminals.
- **Colours**: in Threads settings, choose a preset, or **Customize** to make your own with a colour wheel. Trying a preset keeps your own colours under **Custom**.

![Threads settings](docs/settings.png)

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

In New thread, use `⌘` or `Ctrl` with `P` for project, `G` for agent, `L` for model, `E` for effort and `B` for worktree. Add `Shift` to `Enter` with it to start a thread and stay for the next one. Closing it keeps what you wrote for next time; **Clear** empties it.

In Search, use them with `Enter` to continue a copy, `N` to use the conversation in a new thread, `Shift+C` to copy its last reply, `P` for only this project and `D` for how far back.

## New thread

![New thread, with a message, a past conversation added and a similar one suggested](docs/new-thread.png)

- **`@`** adds a past conversation for the agent to read first.
- **`#`** adds an issue or pull request, with [`gh`](https://cli.github.com). A pull request's worktree has its branch checked out.
- **`/`** at the start puts in a saved prompt. The button beside it also saves the message you wrote, with its agent, model and worktree.
- **Two agents** can start on the same message, each in its own worktree: choose **Add** beside the second one.
- While you write, it shows past conversations about the same thing, to open or to add.
- Each project brings back the agent, model and worktree you last used there.

## Search

![Search results for a word, with the picked conversation beside them](docs/search.png)

Type words, or `"exact words"` in quotes. Narrow it with `in:folder`, `branch:name`, `agent:codex`, `since:3d` (or `today`, `yesterday`, `week`, `month`, `2026-01-31`) and `before:`. The last row starts a new thread with what you typed. If a conversation's worktree was removed but its branch is still there, Search can make the worktree again.

It covers what you and the agent wrote, not the output of tools.

Threads settings can turn off the preview, typing `@`, `#` and `/`, similar conversations and remembering choices per project.

## Worktrees

Closing the last thread in a worktree, with its Close button in the sidebar, asks whether to keep or delete the worktree. Keep is the default. Before you delete, it says what would be lost: uncommitted changes, commits on no branch and ignored files such as `.env`. The branch always stays.

Turn off **Ask about leftover worktrees** in Threads settings to always keep them, with only a notification.

## Privacy

Search only reads your conversations. Its index stays on your computer, in `~/.cache/herdr-threads`, and is safe to delete.

Images you attach to a new thread are copied to `~/.config/herdr-app/data/mt-new/images`, or to `~/.cache/herdr-threads/images` on another machine. Removing one from the message deletes its copy. The rest are deleted after 3 days: here the next time you open New thread, on another machine the next time you send it an image. An unsent draft keeps its images until you send or clear it. Past conversations you add with `@` are written to the same folders when you start the thread, and deleted the same way.

## Development

Edit the files here, then run `./install.py` again. Herdr reloads by itself.

```sh
for t in tests/*.py; do python3 "$t"; done
for t in tests/*.mjs; do node "$t"; done
```

## License

[Apache 2.0](LICENSE). See [NOTICE](NOTICE).
