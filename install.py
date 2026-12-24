#!/usr/bin/env python3
"""Copy the layout and its mods into the Herdr app. Run it again after a change.

    ./install.py               everything
    ./install.py --mods-only   New thread and Search, for any layout
"""

import json
import os
import re
import shutil
import subprocess
import sys

REPO = os.path.dirname(os.path.abspath(__file__))
APP = os.environ.get("HERDR_APP_HOME") or os.path.expanduser("~/.config/herdr-app")
MODS_ONLY = "--mods-only" in sys.argv[1:]
MODS = ["mt-new", "mt-search"] if MODS_ONLY else sorted(m for m in os.listdir(f"{REPO}/mods") if m.startswith("mt-"))


def merge(text, ours):
    """keys.json with our keys added, as text: the rest stays as it is, and a key already used keeps its action."""
    have = json.loads(text)
    for section, keys in reversed(ours.items()):
        new = {k: v for k, v in keys.items() if k not in have.get(section, {})}
        if not new:
            continue
        if section in have:
            at = re.search(re.escape(json.dumps(section)) + r"\s*:\s*\{", text).end()
            lines = "".join(f"\n    {json.dumps(k)}: {json.dumps(v)}," for k, v in new.items())
            text = text[:at] + (lines if have[section] else lines.rstrip(",") + "\n  ") + text[at:]
        else:
            body = json.dumps({section: new}, indent=2)[1:-2]
            at = text.index("{") + 1
            text = text[:at] + body + ("," if have else "\n") + text[at:]
        have.setdefault(section, {}).update(new)
    if json.loads(text) != have:
        raise ValueError("keys.json couldn't be merged; add the keys by hand")
    return text


def main():
    for mod in MODS:
        # Files Herdr writes there (types, jsconfig.json) stay.
        shutil.copytree(f"{REPO}/mods/{mod}", f"{APP}/mods/{mod}", dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__", ".DS_Store"))
        for name in os.listdir(f"{REPO}/shared"):
            shutil.copy(f"{REPO}/shared/{name}", f"{APP}/mods/{mod}/{name}")
    if not MODS_ONLY:
        os.makedirs(f"{APP}/layouts", exist_ok=True)
        shutil.copy(f"{REPO}/layouts/my-threads.json", f"{APP}/layouts/my-threads.json")
        # The colors are the person's once Colours has changed them.
        if not os.path.exists(f"{APP}/themes/my-threads.json"):
            os.makedirs(f"{APP}/themes", exist_ok=True)
            shutil.copy(f"{REPO}/themes/my-threads.json", f"{APP}/themes/my-threads.json")

    path = f"{APP}/keys.json"
    # Cmd is the Super key elsewhere, which desktops keep for themselves.
    with open(f"{REPO}/{'keys.json' if sys.platform == 'darwin' else 'keys.linux.json'}") as f:
        ours = {s: k for s, k in json.load(f).items() if not (MODS_ONLY and s.startswith("layout:")) and (not s.startswith("mod:") or s[4:] in MODS)}
    if os.path.exists(path):
        with open(path) as f:
            text = f.read()
        merged = merge(text, ours)
        if merged != text:
            if not os.path.exists(f"{path}.before-my-threads"):
                shutil.copy(path, f"{path}.before-my-threads")
            with open(path, "w") as f:
                f.write(merged)

    checks = {m: subprocess.Popen(["herdr-app", "check", f"{APP}/mods/{m}"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) for m in MODS}
    failed = False
    for mod, check in checks.items():
        out = check.communicate()[0]
        print(f"{mod}: {'ok' if check.returncode == 0 else out}")
        failed |= check.returncode != 0
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
