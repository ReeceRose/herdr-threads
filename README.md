# herdr-threads

All your Claude Code and Codex threads in one place, for the [Herdr](https://herdr.dev) app.

![The sidebar lists threads that need you, are done or are working, beside the open one](docs/threads.png)

- **Inbox**: see what's working, done or waiting for you, and which model each thread uses. Threads that need you come first. Settle a thread to put it away while it keeps running; open it to bring it back.
- **Titles**: a thread is called what its conversation is about, and follows it when you `/clear` and start on something else. Rename it yourself and your name stays, unless you `/rename` the conversation later.
- **After a reboot**: threads keep the time they were last active, latest first. The ones whose agent was cut off wait under **Interrupted**: hover one and choose **Resume** to go on in the same terminal, or **Resume all**. Threads on other machines have no Resume.
- **New thread**: pick a project, agent, effort level and worktree, then say what you want done. Stay in the window to start several. Paste or drop in images to attach them. More below.
- **Subagents**: a thread whose agent started others shows how many are at work. Click the count to list them, and one to see what it does beside the thread, or its terminal if it has one. One that needs you always shows. **Open subagents by themselves** in Threads settings opens Claude Code's as they start. An agent started with `hc run --outlive-parent` is a thread of its own, not a subagent, and gets its own tab.
- **New terminal**: the prompt icon opens a plain terminal beside the thread you're on.
- **Filter**: with two or more projects open, show the threads of just one.
- **Search**: find any past conversation by what was said, read it beside the list, and resume it. More below.
- **Notes on diffs**: click a line in the Diff panel, write what you think, and send all your notes to the thread's agent at once. More below.
- **Pull requests**: a thread on a branch with a pull request shows its number and what matters most about it, like failing checks or conflicts. Send the problem to its agent with a click, and clean up once it's merged. More below.
- **Threads settings**: the sliders at the bottom of the sidebar. Turn the Settled and Working shelves on or off, turn on pinned threads, choose how much is animated, and change the look. With settled threads off, Settle becomes Close, which ends the thread and its terminals.
- **Colours**: in Threads settings, choose a preset, or **Customize** to make your own with a colour wheel. Trying a preset keeps your own colours under **Custom**.

![Threads settings](docs/settings.png)

## Install

Requires Herdr, `git` and `python3`. Add [`gh`](https://cli.github.com), signed in, for pull requests and, on Linux, `wl-clipboard` or `xclip` to paste images.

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

## Notes on diffs

Open the panel on the right (**Files and changes**, at the top) and its **Diff** tab, then a file. Click a line to write a note. `Enter` saves it, `Shift+Enter` makes a new line and `Esc` cancels. Going on to another line, file or thread saves it too. Click a note to change it, or its × to delete it.

**Send** at the bottom gives the thread's agent all of them as one message, with each file, line number and the line itself.

- Notes belong to the thread you wrote them in, and stay until you send or delete them, also when Herdr restarts.
- They follow their lines while the agent edits. If a line changed or is gone, its note moves to the top of the file and says so, and so does the message. Notes on files that no longer have changes are above the list.
- If the agent is waiting for your answer, nothing is sent and your notes stay. If sending breaks off halfway, they also stay, and it asks you to look in the thread first: it never sends twice by itself.
- In a tab without an agent you can write notes, and send them once one runs there.

Turn off **Notes on diffs** in Threads settings to only read. Notes you had come back when you turn it on again.

## Pull requests

The number beside a thread shows one thing, the first of these that is true:

1. It has conflicts.
2. Checks are failing.
3. Changes are requested.
4. Checks are still running.
5. It's ready to merge, by the repo's own rules.

Otherwise it only shows that it's open, a draft (grey), merged or closed. Point at it for everything at once, or click it for the details, the names of the failing checks and these buttons:

- **Fix CI** sends the thread's agent the names of the failing checks, and the part of their logs where they failed. Logs come from GitHub Actions; for other checks it sends the link.
- **Resolve conflicts** asks it to bring in the base branch.
- **Send review** sends the review comments nobody has resolved.

Logs and comments are marked as quoted, so the agent can tell them from what you ask. Nothing is sent until you click. If two agents share the thread, the one you're in gets it, and the details say which.

Once a pull request is merged and its agent has stopped, a line under the thread offers to settle it, once. If the thread has a worktree to itself, you can delete that too. It first says what would be lost, and which commits aren't pushed. With settled threads off, it offers to close the thread instead.

It asks GitHub every few minutes, more often while checks run, and not while the window is hidden. **Pull request status** and **Offer to settle merged threads** in Threads settings turn these off.

## Worktrees

Closing the last thread in a worktree, with its Close button in the sidebar, asks whether to keep or delete the worktree. Keep is the default. Before you delete, it says what would be lost: uncommitted changes, commits on no branch and ignored files such as `.env`. It also says how many commits aren't pushed. The branch always stays. If the worktree is already deleted, it doesn't ask.

Turn off **Ask about leftover worktrees** in Threads settings to always keep them, with only a notification.

## Privacy

Search only reads your conversations. Its index stays on your computer, in `~/.cache/herdr-threads`, and is safe to delete.

Images you attach to a new thread are copied to `~/.config/herdr-app/data/mt-new/images`, or to `~/.cache/herdr-threads/images` on another machine. Removing one from the message deletes its copy. The rest are deleted after 3 days: here the next time you open New thread, on another machine the next time you send it an image. An unsent draft keeps its images until you send or clear it. Past conversations you add with `@` are written to the same folders when you start the thread, and deleted the same way.

Notes on diffs are kept in `~/.config/herdr-app/shared.json`, with the lines they are on, until you send or delete them.

Pull requests are read with your own `gh`. Logs and review comments are only fetched when you click to send them, and go to that thread's agent. Which pull requests were offered is kept in `~/.config/herdr-app/shared.json`.

## Development

Edit the files here, then run `./install.py` again. Herdr reloads by itself.

```sh
for t in tests/*.py; do python3 "$t"; done
for t in tests/*.mjs; do node "$t"; done
```

## License

[Apache 2.0](LICENSE). See [NOTICE](NOTICE).
