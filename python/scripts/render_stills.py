"""Render every video card as a 1920x1080 PNG, ready to drop into an editor.

    python scripts/render_stills.py --name "Your Name" --school "Your High School" \
        --repo github.com/you/sentinel

Uses headless Google Chrome on the HTML cards in docs/video/ (cards.html,
code.html) and writes docs/video/stills/. Photos in footage/people/ (JPG or
PNG, only of people who agreed) become people.png. Run make_code_cards.py first so the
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
    "demo-breathing": ("Sentinel demo", "It sees you breathe.", "Lying in bed, across the room. Ten seconds without a breath and Sentinel flags it."),
    "demo-fall": ("Reenactment", "It asks first.", "Did you fall? 20 seconds to answer, then the family is alerted."),
    "demo-design": ("Simple on purpose", "One question.", "Giant letters. Tap anywhere on the screen for \u201cI'm okay.\u201d"),
}
STAT = {"card": "stat", "big": "1 in 4", "text": "Americans over 65 fall every year.",
        "sub": "More than 14 million people. Falls are the leading cause of injury at that age.",
        "source": "CDC, Older Adult Falls Data"}
PEOPLE = ROOT / "footage/people"
TRANSPARENT = {"label-reenactment"}
CODE = ["chirp", "cnn", "phone", "claude", "bug"]


def shots(name: str, school: str, repo: str) -> dict[str, str]:
    who = {k: v for k, v in {"names": name, "school": school}.items() if v}
    s = {
        "title": "cards.html?" + urlencode({"card": "title", **who}),
        "stat-cdc": "cards.html?" + urlencode(STAT),
        "three": "cards.html?card=three",
        "label-reenactment": "cards.html?card=label&text=Reenactment",
        "tests": "tests.html",
        "diagram": "diagram.html?scene=breathing&t=9",
        "end": "cards.html?" + urlencode({"card": "end", **who, **({"repo": repo} if repo else {})}),
    }
    for k, (kicker, title, sub) in DEMOS.items():
        s[k] = "cards.html?" + urlencode({"card": "demo", "kicker": kicker, "title": title, "sub": sub})
    photos = sorted(f for f in PEOPLE.glob("*") if f.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}) if PEOPLE.is_dir() else []
    if photos:
        s["people"] = "cards.html?" + urlencode({"card": "people", "title": "Families who tested Sentinel",
                                                 "sub": "Bangalore and Frisco",
                                                 "photos": ",".join(f"../../footage/people/{f.name}" for f in photos)})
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
                 *(["--default-background-color=00000000"] if name in TRANSPARENT else []),
                 f"--screenshot={png}", f"{VIDEO.as_uri()}/{page}"],
                check=True, capture_output=True, timeout=60,
            )
            print(png.relative_to(ROOT))
    finally:
        shutil.rmtree(profile, ignore_errors=True)


if __name__ == "__main__":
    main()
