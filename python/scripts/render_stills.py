"""Render every video card as a 1920x1080 PNG, ready to drop into an editor.

    python scripts/render_stills.py --name "Your Name" --school "Your High School" \
        --repo github.com/you/sentinel

Uses headless Google Chrome on the HTML cards in docs/video/ (cards.html,
code.html) and writes docs/video/stills/. Run make_code_cards.py first so the
code cards show the current source. Code cards come in two versions: NAME-0.png
shows every line, NAME.png dims all but the highlighted ones; dissolve from the
first to the second for a "look here" moment.
"""

import argparse
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlencode

ROOT = Path(__file__).resolve().parents[2]
VIDEO = ROOT / "docs/video"
OUT = VIDEO / "stills"
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

DEMOS = {
    "demo-breathing": ("It sees you breathe.", "Lying in bed, across the room. Hold your breath and the line goes flat."),
    "demo-fall": ("It asks first.", "Did you fall? 20 seconds to answer, then the family is alerted."),
    "demo-morning": ("A note every morning.", "In English, Hindi, or Kannada."),
}
CODE = ["chirp", "cnn", "phone", "claude", "bug"]


def shots(name: str, school: str, repo: str) -> dict[str, str]:
    who = {k: v for k, v in {"names": name, "school": school}.items() if v}
    s = {
        "title": "cards.html?" + urlencode({"card": "title", **who}),
        "tools": "cards.html?card=tools",
        "tests": "tests.html",
        "diagram": "diagram.html?scene=breathing&t=9",
        "end": "cards.html?" + urlencode({"card": "end", **who, **({"repo": repo} if repo else {})}),
    }
    for k, (title, sub) in DEMOS.items():
        s[k] = "cards.html?" + urlencode({"card": "demo", "title": title, "sub": sub})
    for k in CODE:
        s[f"code-{k}-0"] = f"code.html?s={k}&focus=0"
        s[f"code-{k}"] = f"code.html?s={k}&still=1"
    return s


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", default="", help="your name, as it should appear on the title and end cards")
    ap.add_argument("--school", default="")
    ap.add_argument("--repo", default="", help="public repository address for the end card")
    args = ap.parse_args()
    if not Path(CHROME).exists():
        raise SystemExit(f"Google Chrome not found at {CHROME}")
    OUT.mkdir(exist_ok=True)
    profile = tempfile.mkdtemp(prefix="sentinel-stills-")
    try:
        for name, page in shots(args.name, args.school, args.repo).items():
            png = OUT / f"{name}.png"
            subprocess.run(
                [CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
                 "--window-size=1920,1080", "--virtual-time-budget=6000", f"--user-data-dir={profile}",
                 f"--screenshot={png}", f"{VIDEO.as_uri()}/{page}"],
                check=True, capture_output=True, timeout=60,
            )
            print(png.relative_to(ROOT))
    finally:
        shutil.rmtree(profile, ignore_errors=True)


if __name__ == "__main__":
    main()
