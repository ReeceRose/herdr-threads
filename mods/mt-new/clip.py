"""What was copied, on Linux: files as they are, or an image, saved as a PNG at
the path given. Prints {"files": [...]} or {"image": path} or {}."""

import json
import os
import subprocess
import sys
from urllib.parse import unquote, urlparse

WAYLAND = bool(os.environ.get("WAYLAND_DISPLAY"))
TYPES = ["wl-paste", "--list-types"] if WAYLAND else ["xclip", "-selection", "clipboard", "-t", "TARGETS", "-o"]


def read(kind):
    ask = ["wl-paste", "--no-newline", "--type", kind] if WAYLAND else ["xclip", "-selection", "clipboard", "-t", kind, "-o"]
    return subprocess.run(ask, capture_output=True, timeout=10).stdout


def main(out):
    try:
        kinds = subprocess.run(TYPES, capture_output=True, text=True, timeout=10).stdout.split()
    except FileNotFoundError:
        sys.exit(f"Install {'wl-clipboard' if WAYLAND else 'xclip'} to paste images")
    if "text/uri-list" in kinds:
        urls = [urlparse(u) for u in read("text/uri-list").decode().splitlines()]
        files = [unquote(u.path) for u in urls if u.scheme == "file"]
        if files:
            return {"files": files}
    if "image/png" in kinds:
        data = read("image/png")
        if data:
            with open(out, "wb") as f:
                f.write(data)
            return {"image": out}
    return {}


if __name__ == "__main__":
    print(json.dumps(main(sys.argv[1])))
