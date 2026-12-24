# herdr-threads

My version of the [Threads](https://herdr.dev/layouts/herdrdev/threads/) layout for the
Herdr app. It installs as `my-threads`, beside the original.

## What's in it

- **`my-threads`, the layout**: every tab in every space as one inbox of threads.
- **`mt-new`, New thread** (`cmd-n` in the layout, `cmd-shift-n` anywhere): write what you
  want done and press Enter. Pick the project, the agent, and the current checkout or a
  new worktree; the thread and branch are named after your first line. Closing it keeps
  the draft.
- **`mt-search`, Search** (`cmd-k` or `cmd-p` in the layout): open threads, and every past
  Claude Code and Codex conversation on this computer by what was said in it. Enter goes
  to a thread or resumes a conversation.

New thread and Search work in any layout; the command palette lists both.

Changed from the original: **Settle closes the thread** (its tab and terminals; a busy
agent asks for a second click), and the message box under the terminal is gone.

## Look

The layout's gear opens Settings > Look. The theme there recolors everything; under it,
this layout has its own options: accent, corners, compact threads and the header band.
In code, all of that is `shared/ui.js`; the options are declared in
`layouts/my-threads.json`.

## Install

    ./install.py               # the layout and its mods
    ./install.py --mods-only   # New thread and Search, for the layout you have

Copies them into `~/.config/herdr-app`, adds shortcuts to `keys.json` without replacing
any you have, and checks every mod. Then:

    herdr-app do layout.switch --name my-threads

Edit here and run it again; the app reloads by itself.

## Search index

`mods/mt-search/history.py` reads `~/.claude/projects` and `~/.codex/sessions` (never
writes there) and keeps an index in `~/.cache/herdr-threads/history.db`, readable only by
you. It contains conversation text; delete it any time, it is rebuilt. To add an agent,
add it to `AGENTS` in `history.py` and in `main.js`.

    python3 tests/test_history.py; python3 tests/test_install.py

## Credit

Based on `threads` from [herdrdev/herdr-layout-examples](https://github.com/herdrdev/herdr-layout-examples)
(Apache-2.0, see LICENSE); the first commit is the unmodified original.
