#!/opt/camou/bin/python
"""Print the Camoufox launch settings for one project as JSON.

Usage: camou_env.py <settings-file>
The fingerprint is generated once per project and then reused, so a project keeps
the same identity across sessions. Resetting the project deletes the file. Locale
and timezone are part of it, so changing them only affects new projects.
"""
import json
import os
import sys
import warnings

warnings.filterwarnings("ignore")
path = sys.argv[1]


def restore_fontconfig(settings):
    """The saved settings name a font config in the container's cache, which is lost when the container is recreated.

    Without it Camoufox silently falls back to the host's Linux fonts, contradicting its Windows fingerprint.
    The file name is a hash of its contents, so an identical name means an identical file.
    """
    wanted = settings["env"].get("FONTCONFIG_FILE")
    if not wanted or os.path.exists(wanted):
        return
    from pathlib import Path
    from camoucore.camoucat.utils import _generate_fontconfig
    exe = Path(settings["executable"])
    made = _generate_fontconfig(str(exe.parent / "fontconfig" / "windows"), path=exe, os_dir="windows")
    if made != wanted:
        sys.exit(f"Restored font config {made} does not match the saved fingerprint ({wanted})")


if os.path.exists(path):
    with open(path) as f:
        saved = f.read()
    restore_fontconfig(json.loads(saved))
    print(saved)
    sys.exit(0)

from camoufox.addons import DefaultAddons
from camoufox.fingerprints import Screen
from camoufox.utils import launch_options

o = launch_options(
    headless=False,
    locale=os.environ.get("BROWSER_LOCALE") or "en-US",
    os="windows",
    screen=Screen(min_width=1920, max_width=1920, min_height=1080, max_height=1080),
    config={"timezone": os.environ.get("BROWSER_TIMEZONE") or "UTC"},
    exclude_addons=[DefaultAddons.UBO],  # the bundled ad blocker hung the browser and alters page behaviour
    i_know_what_im_doing=True,
)
env = {k: v for k, v in o["env"].items() if k.startswith("CAMOU_") or k == "FONTCONFIG_FILE"}
out = json.dumps({"executable": o["executable_path"], "env": env, "prefs": o.get("firefox_user_prefs", {})})
os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
with open(path, "w") as f:
    f.write(out)
os.chmod(path, 0o600)
print(out)
