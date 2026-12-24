"""clip.py against a pretend wl-paste and xclip."""
import json, os, subprocess, sys, tempfile

CLIP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../mods/mt-new/clip.py")
FAKE = """#!/bin/sh
case "$*" in
  *--list-types*|*TARGETS*) printf '%s\\n' "$KINDS" ;;
  *uri-list*) printf 'file:///a/b%%20c.png\\r\\nfile:///d.txt\\r\\n' ;;
  *image/png*) printf 'PNG\\000data' ;;
esac
"""


def clip(env, path):
    with tempfile.TemporaryDirectory() as d:
        out = f"{d}/out.png"
        r = subprocess.run([sys.executable, "-I", CLIP, out], env={"PATH": path, **env}, capture_output=True, text=True)
        saved = open(out, "rb").read() if os.path.exists(out) else None
        return r, saved


with tempfile.TemporaryDirectory() as bin:
    for name in ("wl-paste", "xclip"):
        with open(f"{bin}/{name}", "w") as f:
            f.write(FAKE)
        os.chmod(f"{bin}/{name}", 0o755)
    for env in ({"WAYLAND_DISPLAY": "w"}, {}):
        r, _ = clip({**env, "KINDS": "text/uri-list"}, f"{bin}:/usr/bin:/bin")
        assert json.loads(r.stdout) == {"files": ["/a/b c.png", "/d.txt"]}, r
        r, saved = clip({**env, "KINDS": "image/png"}, f"{bin}:/usr/bin:/bin")
        assert "image" in json.loads(r.stdout) and saved == b"PNG\0data", r
        r, saved = clip({**env, "KINDS": "text/plain"}, f"{bin}:/usr/bin:/bin")
        assert json.loads(r.stdout) == {} and saved is None, r
r, _ = clip({}, "/nowhere")
assert r.returncode and "Install xclip" in r.stderr, r
print("ok")
